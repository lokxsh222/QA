import type { CodeScanRepoMeta, ProjectRepoConfig } from "@shared/schema";
import type { SelectedRepoFile } from "@shared/repoConfig";
import { resolveRepoBranch } from "@shared/repoUrl";
import { runCodeReaderFetchFiles } from "../clients/agentClient";
import { newRepoSnapshotId, writeRepoFileContent } from "./repoBlobStore";

export const BLOB_FETCH_BATCH_SIZE = 40;
const INGEST_BATCH_SIZE = BLOB_FETCH_BATCH_SIZE;
const INGEST_BATCH_DELAY_MS = 350;
const INGEST_FETCH_RETRIES = 4;
const INGEST_REPO_CONCURRENCY = 3;

/** Skip bulk paths that are never selected for code-scan — saves minutes on multi-repo ingest. */
const SKIP_INGEST_PATH_RE =
  /(?:^|\/)(?:node_modules|\.git|dist|build|coverage|venv|\.venv|__pycache__|\.next|target|vendor|\.turbo|\.cache)(?:\/|$)/i;

function shouldIngestBlob(path: string): boolean {
  return !SKIP_INGEST_PATH_RE.test(path);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableFetchError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|502|503|504|rate.?limit|timeout/i.test(msg);
}

async function fetchFilesWithRetry(
  payload: Parameters<typeof runCodeReaderFetchFiles>[0],
): Promise<Record<string, unknown>> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < INGEST_FETCH_RETRIES; attempt += 1) {
    try {
      return await runCodeReaderFetchFiles(payload);
    } catch (err) {
      lastErr = err;
      if (!isRetryableFetchError(err) || attempt === INGEST_FETCH_RETRIES - 1) break;
      await sleep(INGEST_BATCH_DELAY_MS * (attempt + 2));
    }
  }
  console.warn("[repo-ingest] fetch_files batch failed after retries:", lastErr);
  return { files: [] };
}

async function writeFetchedFiles(
  projectId: string,
  snapshotId: string,
  files: unknown[],
  defaultRepoId: string,
): Promise<void> {
  await Promise.all(
    files.map(async (f) => {
      const rid = String((f as { repoId?: string }).repoId || defaultRepoId);
      const filePath = String((f as { path?: string }).path || "");
      const content = String((f as { content?: string }).content || "");
      if (!filePath || !content.trim()) return;
      await writeRepoFileContent(projectId, snapshotId, rid, filePath, content);
    }),
  );
}

/** Batch-fetch selected paths from VCS and write to blob (code-scan backfill). */
export async function fetchAndWritePathsToBlob(
  projectId: string,
  snapshotId: string,
  repos: ProjectRepoConfig[],
  repoMeta: unknown[],
  paths: SelectedRepoFile[],
  defaultRepoId: string,
  emitProgress: (message: string, percent: number) => void,
  options?: { progressStart?: number; progressEnd?: number },
): Promise<void> {
  if (!paths.length) return;

  const seen = new Set<string>();
  const unique: SelectedRepoFile[] = [];
  for (const ref of paths) {
    const key = `${ref.repoId}::${ref.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(ref);
  }

  const repoInputs = repos.map((r) => ({
    id: r.id,
    url: r.url,
    branch: resolveRepoBranch(r.url, r.branch),
    label: r.label,
  }));

  const progressStart = options?.progressStart ?? 28;
  const progressEnd = options?.progressEnd ?? 34;
  const total = unique.length;
  let written = 0;
  const failedPaths: string[] = [];

  for (let i = 0; i < unique.length; i += BLOB_FETCH_BATCH_SIZE) {
    const chunk = unique.slice(i, i + BLOB_FETCH_BATCH_SIZE);
    const pct =
      progressStart +
      Math.floor(((i + chunk.length) / Math.max(total, 1)) * (progressEnd - progressStart));
    emitProgress(
      `Caching files to snapshot (${Math.min(i + chunk.length, total)}/${total})...`,
      pct,
    );
    const result = await fetchFilesWithRetry({
      repos: repoInputs,
      code_scan_repos: repoMeta as Array<Record<string, unknown>>,
      paths: chunk.map((ref) => ({ repoId: ref.repoId, path: ref.path })),
    });
    const files = Array.isArray(result.files) ? result.files : [];
    if (!files.length && chunk.length > 0) {
      failedPaths.push(...chunk.map((r) => `${r.repoId}/${r.path}`));
      continue;
    }
    await writeFetchedFiles(projectId, snapshotId, files, defaultRepoId);
    written += files.length;
    if (i + BLOB_FETCH_BATCH_SIZE < unique.length) {
      await sleep(INGEST_BATCH_DELAY_MS);
    }
  }

  if (written === 0) {
    const sample = unique.map((r) => `${r.repoId}/${r.path}`).slice(0, 20);
    throw new Error(
      `Could not load files from snapshot or VCS: ${sample.join(", ")}${
        unique.length > 20 ? "…" : ""
      }. Check Bitbucket access and retry.`,
    );
  }
  if (failedPaths.length > 0) {
    console.warn(
      `[repo-backfill] ${failedPaths.length} path(s) failed after retries:`,
      failedPaths.slice(0, 10),
    );
  }
}

type TreeEntry = { repoId?: string; path: string; type: string };

async function ingestRepoBlobs(
  projectId: string,
  snapshotId: string,
  repoId: string,
  blobs: TreeEntry[],
  repos: ProjectRepoConfig[],
  repoMeta: CodeScanRepoMeta[],
  emitProgress: (message: string, percent: number) => void,
  repoIndex: number,
  repoTotal: number,
): Promise<void> {
  if (!blobs.length) return;

  const repoInputs = repos.map((r) => ({
    id: r.id,
    url: r.url,
    branch: resolveRepoBranch(r.url, r.branch),
    label: r.label,
  }));

  for (let i = 0; i < blobs.length; i += INGEST_BATCH_SIZE) {
    const chunk = blobs.slice(i, i + INGEST_BATCH_SIZE);
    const pct =
      25 +
      Math.floor(
        ((repoIndex + i / Math.max(blobs.length, 1)) / Math.max(repoTotal, 1)) * 65,
      );
    emitProgress(
      `Caching repo ${repoId} (${Math.min(i + chunk.length, blobs.length)}/${blobs.length} files)...`,
      pct,
    );
    const result = await fetchFilesWithRetry({
      repos: repoInputs,
      code_scan_repos: repoMeta as Array<Record<string, unknown>>,
      paths: chunk.map((e) => ({
        repoId: e.repoId || repos[0]?.id || "r1",
        path: e.path,
      })),
    });
    const files = Array.isArray(result.files) ? result.files : [];
    if (!files.length && chunk.length > 0) {
      console.warn(
        `[repo-ingest] ${repoId}: no files returned for batch ${i}-${i + chunk.length}`,
      );
    }
    await writeFetchedFiles(projectId, snapshotId, files, repos[0]?.id || "r1");
    if (i + INGEST_BATCH_SIZE < blobs.length) {
      await sleep(INGEST_BATCH_DELAY_MS);
    }
  }
}

export async function ingestRepoTreeToBlob(
  projectId: string,
  tree: TreeEntry[],
  repos: ProjectRepoConfig[],
  repoMeta: CodeScanRepoMeta[],
  emitProgress: (message: string, percent: number) => void,
  existingSnapshotId?: string | null,
): Promise<string> {
  const snapshotId = existingSnapshotId?.trim() || newRepoSnapshotId(projectId);
  const blobs = tree.filter((e) => e.type === "blob" && shouldIngestBlob(e.path));
  if (!blobs.length) {
    return snapshotId;
  }

  const byRepo = new Map<string, TreeEntry[]>();
  for (const entry of blobs) {
    const rid = entry.repoId || repos[0]?.id || "r1";
    const list = byRepo.get(rid) ?? [];
    list.push(entry);
    byRepo.set(rid, list);
  }

  const repoIds = [...byRepo.keys()];
  const repoTotal = repoIds.length;

  for (let offset = 0; offset < repoIds.length; offset += INGEST_REPO_CONCURRENCY) {
    const batch = repoIds.slice(offset, offset + INGEST_REPO_CONCURRENCY);
    await Promise.all(
      batch.map((repoId, j) =>
        ingestRepoBlobs(
          projectId,
          snapshotId,
          repoId,
          byRepo.get(repoId) ?? [],
          repos,
          repoMeta,
          emitProgress,
          offset + j,
          repoTotal,
        ),
      ),
    );
  }

  emitProgress("Repository snapshot cached.", 92);
  return snapshotId;
}
