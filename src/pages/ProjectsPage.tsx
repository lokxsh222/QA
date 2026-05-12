import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Project } from '@shared/schema';
import { fetchDashboardExecutions } from '@/api/dashboard';
import {
  deleteProjectRegistrySession,
  readProjectRegistry,
  writeProjectRegistry,
  type ProjectRegistryEntry,
} from '@/lib/projectRegistry';
import { WelcomeHeaderBar } from '@/components/WelcomeHeaderBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

interface ProjectTableRow {
  id: string;
  /** Workspace session when this row is backed by a local registry entry */
  sessionId: string | null;
  executionUid: string | null;
  name: string;
  status: 'Active' | 'Paused';
  qaLead: string;
  epics: number;
  stories: number;
  testsGenerated: number;
  passRate: string;
  openBugs: number;
  qaConfidence: number;
  lastExecution: string;
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return String(iso);
  }
}

function registryToRow(r: ProjectRegistryEntry): ProjectTableRow {
  return {
    id: r.sessionId,
    sessionId: r.sessionId,
    executionUid: r.executionUid ?? null,
    name: r.name,
    status: 'Active',
    qaLead: r.qaLead || '—',
    epics: 0,
    stories: 0,
    testsGenerated: 0,
    passRate: '—',
    openBugs: 0,
    qaConfidence: 0,
    lastExecution: fmtDate(r.updatedAt),
  };
}

function rowToProject(row: ProjectTableRow): Project {
  return {
    id: row.sessionId || row.executionUid || row.id,
    workspaceSessionId: row.sessionId,
    name: row.name,
    domain: '',
    platform: '',
    description: '',
    pipelineStatus: (row.sessionId ? 'tested' : 'prd_analyzed') as Project['pipelineStatus'],
    currentStep: row.sessionId ? 7 : 1,
    stories: Array(row.stories).fill({}),
    epics: Array(row.epics).fill({}),
    testCases: Array(Math.max(0, Math.round(row.testsGenerated / 4))).fill({}),
  };
}

function buildReportMarkdown(row: ProjectTableRow): string {
  return [
    `# QA execution report — ${row.name}`,
    '',
    `**Generated:** ${new Date().toISOString()}`,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Status | ${row.status} |`,
    `| QA lead | ${row.qaLead} |`,
    `| Epics / stories | ${row.epics} / ${row.stories} |`,
    `| Tests generated | ${row.testsGenerated} |`,
    `| Pass rate | ${row.passRate} |`,
    `| Open bugs | ${row.openBugs} |`,
    `| QA confidence | ${row.qaConfidence}/100 |`,
    `| Last execution | ${row.lastExecution} |`,
    '',
    '_Demo export — replace with API-generated PDF/HTML later._',
    '',
  ].join('\n');
}

function downloadReport(row: ProjectTableRow) {
  const body = buildReportMarkdown(row);
  const safeName = row.name.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-') || 'project';
  const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}-qa-report.md`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const NEW_PROJECT_BTN =
  'border-[#d4a574] text-[#d4a574] bg-transparent hover:bg-[#d4a574]/10 hover:text-[#e8c088] dark:border-[#d4a574] dark:text-[#e8c088]';

const ICON_ACTION =
  'h-8 w-8 shrink-0 border-border/70 bg-background/50 p-0 hover:bg-muted/60 dark:border-border';

interface ProjectsPageProps {
  onStartNew: () => void;
  onOpenProject: (project: Project) => void;
}

export default function ProjectsPage({ onStartNew, onOpenProject }: ProjectsPageProps) {
  const [rows, setRows] = useState<ProjectTableRow[]>([]);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const reg = readProjectRegistry();
      const executions = await fetchDashboardExecutions();
      const linkedExec = new Set(reg.map((r) => r.executionUid).filter(Boolean) as string[]);
      const fromReg = reg.map(registryToRow);
      const fromEx = executions
        .filter((ex) => !linkedExec.has(ex.execution_uid))
        .map(
          (ex): ProjectTableRow => ({
            id: `ex:${ex.execution_uid}`,
            sessionId: null,
            executionUid: ex.execution_uid,
            name: ex.jira_issue_key || `Run ${ex.execution_uid.slice(0, 8)}…`,
            status: 'Active',
            qaLead: '—',
            epics: 0,
            stories: 0,
            testsGenerated: 0,
            passRate: '—',
            openBugs: 0,
            qaConfidence: 0,
            lastExecution: fmtDate(ex.started_at),
          })
        );
      setRows([...fromReg, ...fromEx]);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load projects');
      setRows(readProjectRegistry().map(registryToRow));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const [editRow, setEditRow] = useState<ProjectTableRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editQaLead, setEditQaLead] = useState('');

  const [deleteRow, setDeleteRow] = useState<ProjectTableRow | null>(null);

  const allIds = useMemo(() => rows.map((r) => r.id), [rows]);
  const allSelected = rows.length > 0 && allIds.every((id) => selectedIds.has(id));
  const someSelected = rows.some((r) => selectedIds.has(r.id));

  const setSelectionForAll = useCallback((select: boolean) => {
    setSelectedIds(select ? new Set(allIds) : new Set());
  }, [allIds]);

  const toggleRowSelected = useCallback((id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const openEdit = (row: ProjectTableRow) => {
    setEditRow(row);
    setEditName(row.name);
    setEditQaLead(row.qaLead);
  };

  const saveEdit = () => {
    if (!editRow) return;
    const trimmedName = editName.trim();
    const trimmedLead = editQaLead.trim();
    if (!trimmedName) return;
    if (editRow.sessionId) {
      const reg = readProjectRegistry();
      const ix = reg.findIndex((e) => e.sessionId === editRow.sessionId);
      if (ix >= 0) {
        const next = [...reg];
        next[ix] = { ...next[ix], name: trimmedName, qaLead: trimmedLead || next[ix].qaLead };
        writeProjectRegistry(next);
      }
    }
    setRows((prev) =>
      prev.map((r) =>
        r.id === editRow.id ? { ...r, name: trimmedName, qaLead: trimmedLead || r.qaLead } : r
      )
    );
    setEditRow(null);
  };

  const confirmDelete = () => {
    if (!deleteRow) return;
    if (deleteRow.sessionId) {
      deleteProjectRegistrySession(deleteRow.sessionId);
    }
    setRows((prev) => prev.filter((r) => r.id !== deleteRow.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(deleteRow.id);
      return next;
    });
    setDeleteRow(null);
  };

  const downloadSelectedReports = () => {
    const selected = rows.filter((r) => selectedIds.has(r.id));
    selected.forEach((row) => downloadReport(row));
  };

  const deleteSelected = () => {
    const toRemove = rows.filter((r) => selectedIds.has(r.id));
    toRemove.forEach((r) => {
      if (r.sessionId) deleteProjectRegistrySession(r.sessionId);
    });
    setRows((prev) => prev.filter((r) => !selectedIds.has(r.id)));
    setSelectedIds(new Set());
  };

  const headerCheckboxState = allSelected ? true : someSelected ? 'indeterminate' : false;

  return (
    <div className="min-h-full bg-background text-foreground">
      <WelcomeHeaderBar onQuickNew={onStartNew} />

        <div className="mx-auto max-w-[1600px] space-y-6 px-4 py-6 sm:px-6 lg:px-8 animate-in fade-in duration-300">
        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : null}
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading projects…
          </div>
        ) : null}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h2 className="text-2xl font-bold tracking-tight text-foreground">Projects</h2>
            <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
              Manage your QA automation projects and view their overall health.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className={cn('shrink-0 gap-2 font-medium', NEW_PROJECT_BTN)}
            onClick={onStartNew}
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
            New Project
          </Button>
        </div>

        {selectedIds.size > 0 && (
          <div
            className={cn(
              'flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm',
              'dark:border-border dark:bg-white/[0.04]'
            )}
          >
            <span className="font-medium text-foreground">{selectedIds.size} selected</span>
            <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={downloadSelectedReports}>
              <Download className="h-3.5 w-3.5" aria-hidden />
              Download reports
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={deleteSelected}>
              Delete selected
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
              Clear selection
            </Button>
          </div>
        )}

        <Card className={cn('overflow-hidden border-border/60 shadow-sm dark:border-border')}>
          <CardContent className="p-0">
            <div className="w-full overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-border/50 bg-muted/30 hover:bg-transparent dark:border-border dark:bg-white/[0.04]">
                    <TableHead className="w-10 pl-4">
                      <Checkbox
                        aria-label="Select all projects"
                        checked={headerCheckboxState}
                        onCheckedChange={(v) => setSelectionForAll(v === true)}
                      />
                    </TableHead>
                    <TableHead>Project Name</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>QA Lead</TableHead>
                    <TableHead>Epics / Stories</TableHead>
                    <TableHead className="text-right tabular-nums">Tests Generated</TableHead>
                    <TableHead className="text-right tabular-nums">Pass Rate</TableHead>
                    <TableHead className="text-right tabular-nums">Open Bugs</TableHead>
                    <TableHead className="text-right tabular-nums">QA Confidence</TableHead>
                    <TableHead>Last Execution</TableHead>
                    <TableHead className="text-center">Report</TableHead>
                    <TableHead className="text-right pr-4">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id} className="dark:border-border">
                      <TableCell className="pl-4 align-middle">
                        <Checkbox
                          aria-label={`Select ${row.name}`}
                          checked={selectedIds.has(row.id)}
                          onCheckedChange={(v) => toggleRowSelected(row.id, v === true)}
                        />
                      </TableCell>
                      <TableCell className="max-w-[220px] truncate font-medium text-foreground">
                        {row.name}
                      </TableCell>
                      <TableCell>
                        <Badge variant="success">{row.status}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{row.qaLead}</TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">
                        {row.epics} / {row.stories}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-foreground">
                        {row.testsGenerated}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-foreground">{row.passRate}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium text-red-500 dark:text-red-400">
                        {row.openBugs}
                      </TableCell>
                      <TableCell className="text-right tabular-nums font-medium text-emerald-600 dark:text-emerald-400">
                        {row.qaConfidence}/100
                      </TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{row.lastExecution}</TableCell>
                      <TableCell className="text-center align-middle">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 border-border/70 bg-background/50 px-2.5 font-normal hover:bg-muted/60 dark:border-border"
                          onClick={() => downloadReport(row)}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden />
                          Download
                        </Button>
                      </TableCell>
                      <TableCell className="text-right align-middle pr-4">
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className={ICON_ACTION}
                            aria-label={`Open ${row.name}`}
                            onClick={() => onOpenProject(rowToProject(row))}
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className={ICON_ACTION}
                            aria-label={`Edit ${row.name}`}
                            onClick={() => openEdit(row)}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className={cn(ICON_ACTION, 'hover:text-destructive')}
                            aria-label={`Delete ${row.name}`}
                            onClick={() => setDeleteRow(row)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={editRow !== null} onOpenChange={(open) => !open && setEditRow(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit project</DialogTitle>
            <DialogDescription>Update display fields for this row (demo — not persisted to a server).</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="space-y-2">
              <label htmlFor="edit-project-name" className="text-sm font-medium text-foreground">
                Project name
              </label>
              <input
                id="edit-project-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className={cn(
                  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm',
                  'ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                )}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="edit-qa-lead" className="text-sm font-medium text-foreground">
                QA lead
              </label>
              <input
                id="edit-qa-lead"
                value={editQaLead}
                onChange={(e) => setEditQaLead(e.target.value)}
                className={cn(
                  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm',
                  'ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                )}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditRow(null)}>
              Cancel
            </Button>
            <Button type="button" onClick={saveEdit} disabled={!editName.trim()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteRow !== null} onOpenChange={(open) => !open && setDeleteRow(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete project?</DialogTitle>
            <DialogDescription>
              This removes <span className="font-medium text-foreground">{deleteRow?.name}</span> from the table.
              Demo only — no backend call.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteRow(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={confirmDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
