import type { SelectedRepoFile } from "@shared/repoConfig";
import { readRepoFileContent } from "./repoBlobStore";

const PRIOR_ART_NAMES: Record<string, string[]> = {
  requirements: ["requirements.md"],
  design: ["design.md"],
  openapi: ["openapi.json", "openapi.yaml", "openapi.yml"],
};

type TreeEntry = { repoId?: string; path: string; type: string };

export function discoverPriorArtPaths(tree: TreeEntry[]): Array<SelectedRepoFile & { key: string }> {
  const best: Record<string, { score: number; repoId: string; path: string }> = {};
  for (const entry of tree) {
    if (entry.type !== "blob") continue;
    const base = entry.path.split("/").pop()?.toLowerCase() || "";
    const repoId = entry.repoId || "r1";
    for (const [key, names] of Object.entries(PRIOR_ART_NAMES)) {
      if (!names.includes(base)) continue;
      const score = entry.path.split("/").length;
      const compound = `${repoId}::${key}`;
      if (!best[compound] || score < best[compound].score) {
        best[compound] = { score, repoId, path: entry.path };
      }
    }
  }
  return Object.entries(best).map(([compound, v]) => {
    const key = compound.split("::")[1] || compound;
    return { key, repoId: v.repoId, path: v.path };
  });
}

export async function loadPriorArtFromSnapshot(
  projectId: string,
  snapshotId: string,
  tree: TreeEntry[],
): Promise<Partial<Record<"requirements" | "design" | "openapi", string>>> {
  const discovered = discoverPriorArtPaths(tree);
  const out: Partial<Record<"requirements" | "design" | "openapi", string>> = {};
  for (const item of discovered) {
    const key = item.key as "requirements" | "design" | "openapi";
    const body = await readRepoFileContent(projectId, snapshotId, item.repoId, item.path);
    if (body?.trim()) out[key] = body;
  }
  return out;
}
