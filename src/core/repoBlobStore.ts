import fs from "fs/promises";
import path from "path";
import { ContainerClient } from "@azure/storage-blob";
import type { SelectedRepoFile } from "@shared/repoConfig";

const DEFAULT_ROOT = path.resolve(process.cwd(), "data", "repo-snapshots");

function snapshotRoot(): string {
  const configured = process.env.REPO_SNAPSHOT_LOCAL_PATH?.trim();
  return configured ? path.resolve(configured) : DEFAULT_ROOT;
}

function azureContainerSasUrl(): string | null {
  const url = process.env.REPO_SNAPSHOT_AZURE_CONTAINER_SAS_URL?.trim();
  return url || null;
}

/** `azure` when container SAS URL is set; otherwise local disk. */
export function repoSnapshotStorageMode(): "azure" | "local" {
  const forced = process.env.REPO_SNAPSHOT_BACKEND?.trim().toLowerCase();
  if (forced === "local") return "local";
  if (forced === "azure") {
    if (!azureContainerSasUrl()) {
      throw new Error("REPO_SNAPSHOT_BACKEND=azure requires REPO_SNAPSHOT_AZURE_CONTAINER_SAS_URL");
    }
    return "azure";
  }
  return azureContainerSasUrl() ? "azure" : "local";
}

let azureContainer: ContainerClient | null = null;

function getAzureContainer(): ContainerClient {
  if (!azureContainer) {
    const sasUrl = azureContainerSasUrl();
    if (!sasUrl) {
      throw new Error("REPO_SNAPSHOT_AZURE_CONTAINER_SAS_URL is not configured");
    }
    azureContainer = new ContainerClient(sasUrl);
  }
  return azureContainer;
}

/** Blob key / relative object path (same layout for Azure and local). */
function snapshotObjectKey(
  projectId: string,
  snapshotId: string,
  repoId: string,
  filePath: string,
): string {
  const safeRepoId = repoId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeRel = filePath.split("/").map((seg) => encodeURIComponent(seg)).join("/");
  return `${projectId}/${snapshotId}/${safeRepoId}/${safeRel}`;
}

function localFilePath(objectKey: string): string {
  return path.join(snapshotRoot(), ...objectKey.split("/"));
}

function parseRelativeSnapshotKey(relativeKey: string): { repoId: string; filePath: string } | null {
  const parts = relativeKey.split("/");
  if (parts.length < 2) return null;
  const repoId = parts[0];
  const filePath = parts
    .slice(1)
    .map((seg) => decodeURIComponent(seg))
    .join("/");
  return { repoId, filePath };
}

async function streamToString(stream: NodeJS.ReadableStream | undefined): Promise<string> {
  if (!stream) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function writeLocal(objectKey: string, content: string): Promise<void> {
  const dest = localFilePath(objectKey);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, content, "utf8");
}

async function readLocal(objectKey: string): Promise<string | null> {
  try {
    return await fs.readFile(localFilePath(objectKey), "utf8");
  } catch {
    return null;
  }
}

async function writeAzure(objectKey: string, content: string): Promise<void> {
  const client = getAzureContainer().getBlockBlobClient(objectKey);
  const body = Buffer.from(content, "utf8");
  await client.upload(body, body.length, {
    blobHTTPHeaders: { blobContentType: "text/plain; charset=utf-8" },
  });
}

async function readAzure(objectKey: string): Promise<string | null> {
  try {
    const client = getAzureContainer().getBlockBlobClient(objectKey);
    const res = await client.download(0);
    const text = await streamToString(res.readableStreamBody);
    return text || null;
  } catch (err: unknown) {
    const code = (err as { statusCode?: number }).statusCode;
    if (code === 404) return null;
    return null;
  }
}

async function listObjectKeys(prefix: string): Promise<string[]> {
  if (repoSnapshotStorageMode() === "azure") {
    const keys: string[] = [];
    for await (const item of getAzureContainer().listBlobsFlat({ prefix })) {
      if (item.name) keys.push(item.name);
    }
    return keys;
  }
  const base = localFilePath(prefix.replace(/\/$/, ""));
  const keys: string[] = [];
  async function walk(absDir: string, relPrefix: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      const abs = path.join(absDir, ent.name);
      if (ent.isDirectory()) {
        await walk(abs, rel);
      } else if (ent.isFile()) {
        keys.push(rel);
      }
    }
  }
  await walk(base, prefix.replace(/\/$/, ""));
  return keys;
}

export function newRepoSnapshotId(projectId: string): string {
  return `snap_${projectId}_${Date.now()}`;
}

export async function writeRepoFileContent(
  projectId: string,
  snapshotId: string,
  repoId: string,
  filePath: string,
  content: string,
): Promise<void> {
  const objectKey = snapshotObjectKey(projectId, snapshotId, repoId, filePath);
  if (repoSnapshotStorageMode() === "azure") {
    await writeAzure(objectKey, content);
  } else {
    await writeLocal(objectKey, content);
  }
}

export async function readRepoFileContent(
  projectId: string,
  snapshotId: string,
  repoId: string,
  filePath: string,
): Promise<string | null> {
  const objectKey = snapshotObjectKey(projectId, snapshotId, repoId, filePath);
  if (repoSnapshotStorageMode() === "azure") {
    return readAzure(objectKey);
  }
  return readLocal(objectKey);
}

export type PrefetchedRepoFile = {
  repoId: string;
  path: string;
  language: string;
  content: string;
  bytes?: number;
  truncated?: boolean;
};

function langFor(filePath: string): string {
  const p = filePath.toLowerCase();
  if (p.endsWith(".ts") || p.endsWith(".tsx")) return "typescript";
  if (p.endsWith(".js") || p.endsWith(".jsx")) return "javascript";
  if (p.endsWith(".py")) return "python";
  if (p.endsWith(".java")) return "java";
  if (p.endsWith(".go")) return "go";
  if (p.endsWith(".json")) return "json";
  if (p.endsWith(".md")) return "markdown";
  if (p.endsWith(".yaml") || p.endsWith(".yml")) return "yaml";
  return "text";
}

const MAX_FILE_CHARS = 16_000;

export async function readPrefetchedFilesFromSnapshot(
  projectId: string,
  snapshotId: string,
  refs: SelectedRepoFile[],
): Promise<PrefetchedRepoFile[]> {
  const out: PrefetchedRepoFile[] = [];
  for (const ref of refs) {
    const raw = await readRepoFileContent(projectId, snapshotId, ref.repoId, ref.path);
    if (!raw?.trim()) continue;
    out.push({
      repoId: ref.repoId,
      path: ref.path,
      language: langFor(ref.path),
      content: raw.slice(0, MAX_FILE_CHARS),
      bytes: raw.length,
      truncated: raw.length > MAX_FILE_CHARS,
    });
  }
  return out;
}

export type SnapshotTreeEntry = { repoId: string; path: string; type: string };

export async function findLatestSnapshotId(projectId: string): Promise<string | null> {
  const prefix = `${projectId}/`;
  const keys = await listObjectKeys(prefix);
  const snapshotIds = new Set<string>();
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    const snap = rest.split("/")[0];
    if (snap?.startsWith("snap_")) snapshotIds.add(snap);
  }
  const sorted = [...snapshotIds].sort().reverse();
  return sorted[0] ?? null;
}

export async function buildTreeFromSnapshot(
  projectId: string,
  snapshotId: string,
): Promise<SnapshotTreeEntry[]> {
  const prefix = `${projectId}/${snapshotId}/`;
  const keys = await listObjectKeys(prefix);
  const tree: SnapshotTreeEntry[] = [];
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    const parsed = parseRelativeSnapshotKey(key.slice(prefix.length));
    if (!parsed) continue;
    tree.push({ repoId: parsed.repoId, path: parsed.filePath, type: "blob" });
  }
  return tree;
}

export async function snapshotHasFiles(projectId: string, snapshotId: string): Promise<boolean> {
  const prefix = `${projectId}/${snapshotId}/`;
  const keys = await listObjectKeys(prefix);
  return keys.some((k) => k.startsWith(prefix));
}
