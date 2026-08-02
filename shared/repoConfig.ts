import { parseRepoUrl } from "./repoUrl";

/** Soft warning threshold in UI — no hard selection cap. */
export const SELECTION_WARN_THRESHOLD = 1000;

export type ProjectRepoConfig = {
  id: string;
  url: string;
  branch?: string;
  label?: string;
};

export type SelectedRepoFile = {
  repoId: string;
  path: string;
};

export type RepoTreeEntry = {
  repoId: string;
  path: string;
  type: string;
};

export function repoLabel(repo: ProjectRepoConfig): string {
  if (repo.label?.trim()) return repo.label.trim();
  const parsed = parseRepoUrl(repo.url);
  if (parsed.provider === "github" || parsed.provider === "bitbucket") {
    const parts = parsed.baseUrl.replace(/\/$/, "").split("/");
    const slug = parts[parts.length - 1] || repo.url;
    return slug;
  }
  try {
    return new URL(repo.url).pathname.split("/").filter(Boolean).slice(-1)[0] || repo.url;
  } catch {
    return repo.url;
  }
}

/** Human-readable repo + branch for dropdowns (disambiguates same repo, different branches). */
export function repoDisplayLabel(
  repo: ProjectRepoConfig,
  resolvedBranch?: string,
): string {
  const name = repoLabel(repo);
  const branch =
    resolvedBranch?.trim() ||
    repo.branch?.trim() ||
    parseRepoUrl(repo.url).branch?.trim() ||
    "";
  return branch ? `${name} @ ${branch}` : name;
}

export function normalizeProjectRepos(config: {
  repos?: ProjectRepoConfig[];
  repoUrl?: string;
  repoBranch?: string;
}): ProjectRepoConfig[] {
  if (Array.isArray(config.repos) && config.repos.length > 0) {
    return config.repos;
  }
  const url = (config.repoUrl || "").trim();
  if (!url) return [];
  return [
    {
      id: "r1",
      url,
      branch: config.repoBranch?.trim() || undefined,
      label: repoLabel({ id: "r1", url, branch: config.repoBranch }),
    },
  ];
}

export function selectionKey(repoId: string, path: string): string {
  return `${repoId}::${path}`;
}

export function parseSelectionKey(key: string): SelectedRepoFile | null {
  const idx = key.indexOf("::");
  if (idx <= 0) return null;
  const repoId = key.slice(0, idx);
  const path = key.slice(idx + 2);
  if (!repoId || !path) return null;
  return { repoId, path };
}

export function selectedFilesFromKeys(keys: Iterable<string>): SelectedRepoFile[] {
  const out: SelectedRepoFile[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    const parsed = parseSelectionKey(key);
    if (!parsed) continue;
    const sig = selectionKey(parsed.repoId, parsed.path);
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(parsed);
  }
  return out;
}

/** Add file selections (no hard cap). */
export function addSelections(
  prev: Set<string>,
  candidates: SelectedRepoFile[],
): Set<string> {
  const next = new Set(prev);
  for (const { repoId, path } of candidates) {
    const key = selectionKey(repoId, path);
    if (!next.has(key)) next.add(key);
  }
  return next;
}

/** @deprecated Use addSelections — kept for tests */
export function addSelectionsUpToCap(
  prev: Set<string>,
  candidates: SelectedRepoFile[],
  _cap?: number,
): { next: Set<string>; truncated: boolean } {
  const next = addSelections(prev, candidates);
  return { next, truncated: false };
}
