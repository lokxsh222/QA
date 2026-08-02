import React, { useEffect, useMemo, useState } from 'react';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Checkbox } from '@/core-ui/components/atoms/ui/checkbox';
import { Progress } from '@/core-ui/components/atoms/ui/progress';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderGit2,
  FolderOpen,
  Loader2,
  Search,
} from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core-ui/components/atoms/ui/select';
import type { Project } from '@shared/schema';
import { apiFetchInit } from '@/core-api/api/axiosInstance';
import {
  SELECTION_WARN_THRESHOLD,
  addSelections,
  normalizeProjectRepos,
  repoDisplayLabel,
  selectionKey,
  type SelectedRepoFile,
} from '@shared/repoConfig';

/** Consistent repo picker checkbox styling (checked + indeterminate). */
const REPO_CHECKBOX_CLASS =
  'border-[#E8B867]/50 data-[state=checked]:bg-[#E8B867] data-[state=checked]:border-[#E8B867] data-[state=checked]:text-[#0a0a0a] data-[state=indeterminate]:bg-[#E8B867]/80 data-[state=indeterminate]:border-[#E8B867] data-[state=indeterminate]:text-[#0a0a0a]';

type RepoEntry = { repoId?: string; path: string; type: string };

type TreeNode = {
  name: string;
  path: string;
  kind: 'folder' | 'file';
  children?: TreeNode[];
};

type Props = {
  onComplete: (project: Project) => void;
};

function buildFileTree(entries: RepoEntry[]): TreeNode[] {
  const folderPaths = new Set<string>();
  const files: RepoEntry[] = [];

  for (const entry of entries) {
    if (entry.type === 'tree') {
      folderPaths.add(entry.path);
    } else if (entry.type === 'blob') {
      files.push(entry);
      const parts = entry.path.split('/');
      for (let i = 1; i < parts.length; i++) {
        folderPaths.add(parts.slice(0, i).join('/'));
      }
    }
  }

  const nodeByPath = new Map<string, TreeNode>();

  for (const folderPath of folderPaths) {
    const name = folderPath.includes('/') ? folderPath.split('/').pop()! : folderPath;
    nodeByPath.set(folderPath, { name, path: folderPath, kind: 'folder', children: [] });
  }

  for (const file of files) {
    const name = file.path.split('/').pop()!;
    nodeByPath.set(file.path, { name, path: file.path, kind: 'file' });
  }

  const roots: TreeNode[] = [];
  for (const [path, node] of nodeByPath) {
    const slash = path.lastIndexOf('/');
    if (slash === -1) {
      if (!roots.some((r) => r.path === path)) roots.push(node);
      continue;
    }
    const parentPath = path.slice(0, slash);
    const parent = nodeByPath.get(parentPath);
    if (parent?.children && !parent.children.some((c) => c.path === path)) {
      parent.children.push(node);
    }
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) {
      if (n.children?.length) sortNodes(n.children);
    }
  };
  sortNodes(roots);
  return roots;
}

function countFiles(nodes: TreeNode[]): number {
  let n = 0;
  for (const node of nodes) {
    if (node.kind === 'file') n += 1;
    else if (node.children) n += countFiles(node.children);
  }
  return n;
}

function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;

  const out: TreeNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'file') {
      if (node.path.toLowerCase().includes(q)) out.push(node);
      continue;
    }
    const children = filterTree(node.children ?? [], q);
    if (children.length > 0) {
      out.push({ ...node, children });
    } else if (node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q)) {
      out.push(node);
    }
  }
  return out;
}

function filesUnderFolder(folderPath: string, allBlobPaths: string[]): string[] {
  if (!folderPath) return allBlobPaths;
  const prefix = `${folderPath}/`;
  return allBlobPaths.filter((p) => p.startsWith(prefix));
}

function folderCheckState(
  folderPath: string,
  allBlobPaths: string[],
  selected: Set<string>,
  repoId: string,
): boolean | 'indeterminate' {
  const files = filesUnderFolder(folderPath, allBlobPaths);
  if (files.length === 0) return false;
  const n = files.filter((p) => selected.has(selectionKey(repoId, p))).length;
  if (n === 0) return false;
  if (n === files.length) return true;
  return 'indeterminate';
}

function collectBlobPathsFromTree(nodes: TreeNode[]): string[] {
  const paths: string[] = [];
  for (const node of nodes) {
    if (node.kind === 'file') paths.push(node.path);
    else if (node.children?.length) paths.push(...collectBlobPathsFromTree(node.children));
  }
  return paths;
}

function collectFolderPaths(nodes: TreeNode[]): string[] {
  const paths: string[] = [];
  for (const node of nodes) {
    if (node.kind === 'folder') {
      paths.push(node.path);
      if (node.children?.length) paths.push(...collectFolderPaths(node.children));
    }
  }
  return paths;
}

function RepoTreeRows({
  nodes,
  depth,
  expanded,
  allBlobPaths,
  onToggleFolder,
  onToggleFolderSelect,
  selected,
  onToggleFile,
  scanning,
  repoId,
}: {
  nodes: TreeNode[];
  depth: number;
  expanded: Set<string>;
  allBlobPaths: string[];
  onToggleFolder: (path: string) => void;
  onToggleFolderSelect: (folderPath: string) => void;
  selected: Set<string>;
  onToggleFile: (path: string) => void;
  scanning: boolean;
  repoId: string;
}) {
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === 'folder') {
          const isOpen = expanded.has(node.path);
          const folderFiles = filesUnderFolder(node.path, allBlobPaths);
          const checkState = folderCheckState(node.path, allBlobPaths, selected, repoId);
          const hasFiles = folderFiles.length > 0;
          const canToggleSelect = hasFiles && !scanning;
          return (
            <div key={node.path}>
              <div
                className="flex w-full items-center gap-1.5 py-1.5 pr-3 text-sm hover:bg-muted/40 text-foreground/90"
                style={{ paddingLeft: `${depth * 16 + 8}px` }}
              >
                <button
                  type="button"
                  onClick={() => onToggleFolder(node.path)}
                  className="shrink-0 rounded p-0.5 hover:bg-muted/60"
                  aria-label={isOpen ? 'Collapse folder' : 'Expand folder'}
                >
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                  )}
                </button>
                {hasFiles ? (
                  <label
                    className={`flex min-w-0 flex-1 items-center gap-1.5 ${
                      canToggleSelect ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'
                    }`}
                  >
                    <Checkbox
                      checked={checkState}
                      onCheckedChange={() => {
                        if (canToggleSelect) onToggleFolderSelect(node.path);
                      }}
                      disabled={!canToggleSelect}
                      className={REPO_CHECKBOX_CLASS}
                      aria-label={`Select all files in ${node.name}`}
                    />
                    {isOpen ? (
                      <FolderOpen className="h-4 w-4 shrink-0 text-[#E8B867]" />
                    ) : (
                      <Folder className="h-4 w-4 shrink-0 text-[#E8B867]" />
                    )}
                    <span className="truncate font-mono text-xs">{node.name}</span>
                  </label>
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleFolder(node.path)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left opacity-60"
                    title="Empty folder"
                  >
                    <span className="inline-block h-4 w-4 shrink-0" aria-hidden />
                    {isOpen ? (
                      <FolderOpen className="h-4 w-4 shrink-0 text-[#E8B867]" />
                    ) : (
                      <Folder className="h-4 w-4 shrink-0 text-[#E8B867]" />
                    )}
                    <span className="truncate font-mono text-xs">{node.name}</span>
                  </button>
                )}
              </div>
              {isOpen && node.children?.length ? (
                <RepoTreeRows
                  nodes={node.children}
                  depth={depth + 1}
                  expanded={expanded}
                  allBlobPaths={allBlobPaths}
                  onToggleFolder={onToggleFolder}
                  onToggleFolderSelect={onToggleFolderSelect}
                  selected={selected}
                  onToggleFile={onToggleFile}
                  scanning={scanning}
                  repoId={repoId}
                />
              ) : null}
            </div>
          );
        }

        return (
          <label
            key={node.path}
            className="flex cursor-pointer items-center gap-2 py-1.5 pr-3 text-sm hover:bg-muted/40"
            style={{ paddingLeft: `${depth * 16 + 28}px` }}
          >
            <Checkbox
              checked={selected.has(selectionKey(repoId, node.path))}
              onCheckedChange={() => onToggleFile(node.path)}
              disabled={scanning}
              className={REPO_CHECKBOX_CLASS}
            />
            <FileCode2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate font-mono text-xs" title={node.path}>
              {node.name}
            </span>
          </label>
        );
      })}
    </>
  );
}

export default function Step2_CodeFileBrowser({ onComplete }: Props) {
  const { project, runPipeline } = useProject();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [activeRepoId, setActiveRepoId] = useState('');
  const [loadingTree, setLoadingTree] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fetchedRepoTree, setFetchedRepoTree] = useState<RepoEntry[]>([]);

  const repoTree = useMemo(() => {
    const fromProject = project?.codeWorkspace?.repoTree ?? [];
    if (fromProject.length > 0) return fromProject;
    return fetchedRepoTree;
  }, [project?.codeWorkspace?.repoTree, fetchedRepoTree]);
  const codeContext = project?.codeWorkspace?.codeContext;
  const configuredRepos = useMemo(
    () => normalizeProjectRepos(project?.config ?? {}),
    [project?.config],
  );

  const repoOptions = useMemo(() => {
    if (configuredRepos.length > 0) return configuredRepos;
    const ids = new Set(
      repoTree.map((e) => e.repoId || 'r1').filter(Boolean),
    );
    return Array.from(ids).map((id) => ({ id, url: project?.config?.repoUrl || id }));
  }, [configuredRepos, repoTree, project?.config?.repoUrl]);

  const repoMetaById = useMemo(() => {
    const map = new Map<string, { branch?: string }>();
    for (const m of project?.codeWorkspace?.repoMeta ?? []) {
      if (m.id) map.set(m.id, m);
    }
    return map;
  }, [project?.codeWorkspace?.repoMeta]);

  const labelForRepo = (repo: (typeof repoOptions)[number]) =>
    repoDisplayLabel(repo, repoMetaById.get(repo.id)?.branch);

  const effectiveRepoId = activeRepoId || repoOptions[0]?.id || 'r1';

  const activeRepoTree = useMemo(
    () =>
      repoTree.filter((e) => (e.repoId || 'r1') === effectiveRepoId),
    [repoTree, effectiveRepoId],
  );

  const fileTree = useMemo(() => buildFileTree(activeRepoTree), [activeRepoTree]);
  const allBlobPaths = useMemo(
    () =>
      activeRepoTree
        .filter((e) => e.type === 'blob')
        .map((e) => e.path)
        .sort((a, b) => a.localeCompare(b)),
    [activeRepoTree],
  );
  const displayTree = useMemo(
    () => (search.trim() ? filterTree(fileTree, search) : fileTree),
    [fileTree, search],
  );
  const visibleFileCount = useMemo(() => countFiles(displayTree), [displayTree]);

  useEffect(() => {
    if (!fileTree.length) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const node of fileTree) {
        if (node.kind === 'folder') next.add(node.path);
      }
      return next;
    });
  }, [fileTree]);

  useEffect(() => {
    if (!search.trim() || !displayTree.length) return;
    setExpanded(new Set(collectFolderPaths(displayTree)));
  }, [search, displayTree]);

  useEffect(() => {
    if (!project?.id || codeContext) return;
    const fromProject = project?.codeWorkspace?.repoTree ?? [];
    if (fromProject.length > 0 || fetchedRepoTree.length > 0) return;
    const needsFetch =
      (project.codeWorkspace?.repoTreeFileCount ?? 0) > 0 ||
      Boolean(project.codeWorkspace?.repoSnapshotId);
    if (!needsFetch) return;

    let cancelled = false;
    (async () => {
      setLoadingTree(true);
      setError(null);
      try {
        const res = await fetch(`/api/projects/${project.id}/repo-tree`, apiFetchInit());
        if (!res.ok) {
          const text = await res.text();
          let msg = text;
          try { msg = JSON.parse(text)?.message || text; } catch {}
          throw new Error(msg);
        }
        const data = await res.json() as { repoTree?: RepoEntry[] };
        if (!cancelled && Array.isArray(data.repoTree)) {
          setFetchedRepoTree(data.repoTree);
        }
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Failed to load repository file tree');
        }
      } finally {
        if (!cancelled) setLoadingTree(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    project?.id,
    project?.codeWorkspace?.repoTree,
    project?.codeWorkspace?.repoTreeFileCount,
    project?.codeWorkspace?.repoSnapshotId,
    codeContext,
    fetchedRepoTree.length,
  ]);

  useEffect(() => {
    if (!project?.id || codeContext) return;
    if (repoTree.length > 0) return;
    if (
      (project.codeWorkspace?.repoTreeFileCount ?? 0) > 0 ||
      Boolean(project.codeWorkspace?.repoSnapshotId)
    ) {
      return;
    }

    let cancelled = false;
    (async () => {
      setLoadingTree(true);
      setError(null);
      const orch = useOrchestrationStore.getState();
      const runId = orch.ensureRun();
      orch.addEvent({
        runId,
        type: 'AGENT_STARTED',
        agentId: 'codereader',
        timestamp: new Date().toISOString(),
        message: 'Fetching repository file trees...',
      });
      try {
        await runPipeline.mutateAsync({
          step: 'repo-tree',
          onProgress: (msg, pct) => {
            setProgressMessage(msg);
            setProgress(pct);
          },
        });
      } catch (e: unknown) {
        if (!cancelled) {
          orch.addEvent({
            runId,
            type: 'RUN_FAILED',
            agentId: 'codereader',
            timestamp: new Date().toISOString(),
            message: e instanceof Error ? e.message : 'Failed to load repository files',
          });
          setError(e instanceof Error ? e.message : 'Failed to load repository files');
        }
      } finally {
        if (!cancelled) setLoadingTree(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [project?.id, codeContext, repoTree.length]);

  useEffect(() => {
    const prev = project?.codeWorkspace?.selectedRepoFiles;
    if (!prev?.length) return;
    setSelected((current) => {
      if (current.size > 0) return current;
      const keys = new Set<string>();
      for (const item of prev) {
        if (typeof item === 'string') {
          keys.add(selectionKey('r1', item));
        } else if (item?.repoId && item?.path) {
          keys.add(selectionKey(item.repoId, item.path));
        }
      }
      return keys;
    });
  }, [project?.codeWorkspace?.selectedRepoFiles]);

  useEffect(() => {
    if (!activeRepoId && repoOptions[0]?.id) {
      setActiveRepoId(repoOptions[0].id);
    }
  }, [activeRepoId, repoOptions]);

  const toggleFolder = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleFolderSelect = (folderPath: string) => {
    const files = filesUnderFolder(folderPath, allBlobPaths);
    if (!files.length) return;
    setSelected((prev) => {
      const next = new Set(prev);
      const allSelected = files.every((p) => next.has(selectionKey(effectiveRepoId, p)));
      if (allSelected) {
        for (const p of files) next.delete(selectionKey(effectiveRepoId, p));
      } else {
        for (const p of files) {
          const key = selectionKey(effectiveRepoId, p);
          if (!next.has(key)) next.add(key);
        }
      }
      return next;
    });
  };

  const clearAllSelections = () => {
    setSelected(new Set());
  };

  const selectAllInRepo = () => {
    const paths = search.trim() ? collectBlobPathsFromTree(displayTree) : allBlobPaths;
    const candidates = paths.map((path) => ({ repoId: effectiveRepoId, path }));
    setSelected((prev) => addSelections(prev, candidates));
  };

  const selectAllAcrossRepos = () => {
    const q = search.trim().toLowerCase();
    const candidates: SelectedRepoFile[] = [];
    for (const entry of repoTree) {
      if (entry.type !== 'blob') continue;
      if (q && !entry.path.toLowerCase().includes(q)) continue;
      candidates.push({ repoId: entry.repoId || 'r1', path: entry.path });
    }
    setSelected((prev) => addSelections(prev, candidates));
  };

  const toggleFile = (path: string) => {
    const key = selectionKey(effectiveRepoId, path);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectedFilesPayload = useMemo((): SelectedRepoFile[] => {
    const out: SelectedRepoFile[] = [];
    for (const key of selected) {
      const idx = key.indexOf('::');
      if (idx <= 0) continue;
      out.push({ repoId: key.slice(0, idx), path: key.slice(idx + 2) });
    }
    return out;
  }, [selected]);

  const handleContinue = async () => {
    if (!selected.size) {
      setError('Select at least one file to include in the code context.');
      return;
    }
    setScanning(true);
    setError(null);
    setProgress(10);
    setProgressMessage('Scanning selected files...');
    const orch = useOrchestrationStore.getState();
    const runId = orch.ensureRun();
    orch.addEvent({
      runId,
      type: 'AGENT_STARTED',
      agentId: 'codereader',
      timestamp: new Date().toISOString(),
      message: `Scanning ${selected.size} selected file(s)...`,
    });
    try {
      const updated = await runPipeline.mutateAsync({
        step: 'code-scan',
        onProgress: (msg, pct) => {
          setProgressMessage(msg);
          setProgress(Math.max(10, pct));
        },
        selected_files: selectedFilesPayload,
      });
      orch.addEvent({
        runId,
        type: 'AGENT_COMPLETED',
        agentId: 'codereader',
        timestamp: new Date().toISOString(),
        message: 'Code scan complete.',
      });
      setProgress(100);
      onComplete(updated);
    } catch (e: unknown) {
      orch.addEvent({
        runId,
        type: 'RUN_FAILED',
        agentId: 'codereader',
        timestamp: new Date().toISOString(),
        message: e instanceof Error ? e.message : 'Code scan failed',
      });
      setError(e instanceof Error ? e.message : 'Code scan failed');
    } finally {
      setScanning(false);
    }
  };

  if (codeContext) {
    return null;
  }

  const selectionWarn = selected.size > SELECTION_WARN_THRESHOLD;

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FolderGit2 className="w-5 h-5 text-[#E8B867]" />
            Select repository files for context
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Choose a repository, browse its files, and multi-select files across all repos.
            The structuring agent will use these files plus your uploaded documents.
          </p>

          {(project?.codeWorkspace?.repoTreeErrors?.length ?? 0) > 0 && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
              Some repositories failed to load:{' '}
              {project!.codeWorkspace!.repoTreeErrors!.join(' · ')}
              . Switch repos above — empty trees cannot be browsed; selections from other repos still apply.
            </div>
          )}

          {repoOptions.length > 1 && (
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Repository</Label>
              <Select value={effectiveRepoId} onValueChange={setActiveRepoId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select repository" />
                </SelectTrigger>
                <SelectContent>
                  {repoOptions.map((repo) => (
                    <SelectItem key={repo.id} value={repo.id}>
                      {labelForRepo(repo)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {repoOptions.length === 1 && (
            <p className="text-xs font-mono text-muted-foreground truncate" title={repoOptions[0]?.url}>
              {labelForRepo(repoOptions[0])}
            </p>
          )}

          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Search files by path..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              disabled={loadingTree || scanning}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>{visibleFileCount} file(s) shown</span>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="text-[#E8B867] hover:text-[#E8B867]/90 disabled:opacity-50 disabled:pointer-events-none"
                onClick={selectAllInRepo}
                disabled={scanning || loadingTree || visibleFileCount === 0}
              >
                Select all in repo
              </button>
              {repoOptions.length > 1 && (
                <button
                  type="button"
                  className="text-[#E8B867] hover:text-[#E8B867]/90 disabled:opacity-50 disabled:pointer-events-none"
                  onClick={selectAllAcrossRepos}
                  disabled={scanning || loadingTree}
                >
                  Select all
                </button>
              )}
              {selected.size > 0 && (
                <label className="flex cursor-pointer items-center gap-1.5 text-[#E8B867] hover:text-[#E8B867]/90">
                  <Checkbox
                    checked
                    onCheckedChange={(checked) => {
                      if (checked !== true) clearAllSelections();
                    }}
                    disabled={scanning || loadingTree}
                    className={REPO_CHECKBOX_CLASS}
                    aria-label="Clear all selections"
                  />
                  <span className="select-none">Clear all</span>
                </label>
              )}
              <span>{selected.size} selected</span>
            </div>
          </div>
          {selectionWarn && (
            <p className="text-xs text-amber-500/90">
              Large selection ({selected.size} files) — code scan may take longer.
            </p>
          )}

          <div className="border rounded-md max-h-[360px] overflow-y-auto py-1">
            {loadingTree && (
              <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading repository tree...
              </div>
            )}
            {!loadingTree && displayTree.length === 0 && (
              <div className="p-4 text-sm text-muted-foreground">No files match your search.</div>
            )}
            {!loadingTree && displayTree.length > 0 && (
              <RepoTreeRows
                nodes={displayTree}
                depth={0}
                expanded={expanded}
                allBlobPaths={allBlobPaths}
                onToggleFolder={toggleFolder}
                onToggleFolderSelect={toggleFolderSelect}
                selected={selected}
                onToggleFile={toggleFile}
                scanning={scanning}
                repoId={effectiveRepoId}
              />
            )}
          </div>

          {scanning && (
            <div className="space-y-2">
              <Progress value={progress} />
              <p className="text-xs text-muted-foreground">{progressMessage || 'Scanning...'}</p>
            </div>
          )}

          {error && (
            <div className="p-3 rounded bg-red-500/10 border border-red-500/20 text-red-500 text-sm flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end">
            <Button
              onClick={handleContinue}
              disabled={loadingTree || scanning || selected.size === 0}
              className="gap-2"
            >
              {scanning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Scanning...
                </>
              ) : (
                <>
                  Continue to PRD analysis <ArrowRight className="w-4 h-4" />
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
