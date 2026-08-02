import type { CodeWorkspace } from "@shared/schema";
import type { ProjectRepoConfig } from "@shared/schema";
import {
  buildTreeFromSnapshot,
  findLatestSnapshotId,
  snapshotHasFiles,
} from "./repoBlobStore";

export async function recoverRepoWorkspaceFromSnapshot(
  projectId: string,
  repos: ProjectRepoConfig[],
  existing?: CodeWorkspace | null,
): Promise<CodeWorkspace | null> {
  const snapshotId =
    existing?.repoSnapshotId?.trim() || (await findLatestSnapshotId(projectId));
  if (!snapshotId) return null;
  if (!(await snapshotHasFiles(projectId, snapshotId))) return null;

  const tree = existing?.repoTree?.length
    ? existing.repoTree.map((e) => ({
        repoId: e.repoId || repos[0]?.id || "r1",
        path: e.path,
        type: e.type || "blob",
      }))
    : await buildTreeFromSnapshot(projectId, snapshotId);

  if (!tree.length) return null;

  const repoMeta =
    existing?.repoMeta?.length
      ? existing.repoMeta
      : repos.map((r) => ({
          id: r.id,
          url: r.url,
          branch: r.branch,
          label: r.label,
          file_count: tree.filter((e) => e.repoId === r.id).length,
          truncated: false,
        }));

  return {
    ...(existing ?? {}),
    repoTree: tree,
    repoMeta,
    repoSnapshotId: snapshotId,
  };
}
