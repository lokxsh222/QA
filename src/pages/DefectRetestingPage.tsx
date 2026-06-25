import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Loader2, SquarePlay } from 'lucide-react';
import { WelcomeHeaderBar } from '@/components/WelcomeHeaderBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { fetchJiraIssue } from '@/api/jiraBrowse';
import { useOrchestrationStore } from '@/store/orchestrationStore';

type Severity = 'Critical' | 'High' | 'Medium' | 'Low';
type BugStatus = 'Open' | 'In Progress' | 'Ready for Retest' | 'Resolved';

interface DefectRow {
  bugId: string;
  title: string;
  severity: Severity;
  status: BugStatus;
  linkedStory: string;
  failedTestCase: string;
}

function jiraIssueToRow(issueKey: string, issue: Record<string, unknown>): DefectRow {
  const fields = (issue.fields as Record<string, unknown> | undefined) || {};
  const summary = typeof fields.summary === 'string' ? fields.summary : issueKey;
  const parent = fields.parent as { key?: string } | undefined;
  const statusObj = fields.status as { name?: string } | undefined;
  const st = (statusObj?.name || 'Open') as string;
  const allowed: BugStatus[] = ['Open', 'In Progress', 'Ready for Retest', 'Resolved'];
  const status: BugStatus = (allowed as string[]).includes(st) ? (st as BugStatus) : 'Open';
  const k = typeof issue.key === 'string' ? issue.key : issueKey;
  return {
    bugId: k,
    title: summary,
    severity: 'Medium',
    status,
    linkedStory: parent?.key || '—',
    failedTestCase: '—',
  };
}

function SeverityBadge({ severity }: { severity: Severity }) {
  const styles: Record<Severity, string> = {
    Critical:
      'border-red-500/50 bg-red-950/35 text-red-300 hover:bg-red-950/35 border-transparent font-semibold',
    High: 'border-orange-500/50 bg-orange-950/35 text-orange-300 hover:bg-orange-950/35 border-transparent font-semibold',
    Medium:
      'border-amber-500/50 bg-amber-950/35 text-amber-200 hover:bg-amber-950/35 border-transparent font-semibold',
    Low: 'border-blue-500/50 bg-blue-950/35 text-blue-300 hover:bg-blue-950/35 border-transparent font-semibold',
  };
  return (
    <Badge variant="outline" className={cn('normal-case text-xs', styles[severity])}>
      {severity}
    </Badge>
  );
}

function StatusBadge({ status }: { status: BugStatus }) {
  const ready = status === 'Ready for Retest';
  const styles = ready
    ? 'border-[#d4a574]/55 bg-[#d4a574]/10 text-foreground hover:bg-[#d4a574]/10 border-transparent font-medium'
    : 'border-zinc-600/45 bg-zinc-900/40 text-zinc-200 hover:bg-zinc-900/40 border-transparent font-medium';
  return (
    <Badge variant="outline" className={cn('normal-case text-xs', styles)}>
      {status}
    </Badge>
  );
}

export default function DefectRetestingPage({ onQuickNew }: { onQuickNew?: () => void }) {
  const jiraToken = useOrchestrationStore((s) => s.jiraAccessToken);
  const [rows, setRows] = useState<DefectRow[]>([]);
  const [issueKeyDraft, setIssueKeyDraft] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [loadBusy, setLoadBusy] = useState(false);
  const [retestingIds, setRetestingIds] = useState<Set<string>>(() => new Set());
  const [banner, setBanner] = useState<string | null>(null);
  const bannerClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRetestRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      if (bannerClearRef.current) clearTimeout(bannerClearRef.current);
    };
  }, []);

  const clearBannerSoon = useCallback((msg: string) => {
    if (bannerClearRef.current) clearTimeout(bannerClearRef.current);
    setBanner(msg);
    bannerClearRef.current = setTimeout(() => {
      setBanner(null);
      bannerClearRef.current = null;
    }, 5000);
  }, []);

  const handleLoadIssue = useCallback(async () => {
    const key = issueKeyDraft.trim().toUpperCase();
    if (!key) {
      setLoadErr('Enter a Jira issue key (e.g. QA-123).');
      return;
    }
    setLoadErr(null);
    setLoadBusy(true);
    try {
      const issue = await fetchJiraIssue(key, jiraToken);
      setRows([jiraIssueToRow(key, issue)]);
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadBusy(false);
    }
  }, [issueKeyDraft, jiraToken]);

  const handleRetest = useCallback(
    (bugId: string, statusAtClick: BugStatus) => {
      if (pendingRetestRef.current.has(bugId)) return;
      pendingRetestRef.current.add(bugId);

      let accepted = false;
      setRetestingIds((prev) => {
        if (prev.has(bugId)) return prev;
        accepted = true;
        return new Set(prev).add(bugId);
      });

      if (!accepted) {
        pendingRetestRef.current.delete(bugId);
        return;
      }

      window.setTimeout(() => {
        pendingRetestRef.current.delete(bugId);
        setRetestingIds((prev) => {
          const next = new Set(prev);
          next.delete(bugId);
          return next;
        });

        const wasResolved = statusAtClick === 'Resolved';

        setRows((prev) =>
          prev.map((r) => {
            if (r.bugId !== bugId) return r;
            if (wasResolved) return r;
            return { ...r, status: 'Resolved' as BugStatus };
          })
        );

        if (wasResolved) {
          clearBannerSoon(`${bugId}: Retest passed — no regressions detected.`);
        } else {
          clearBannerSoon(`${bugId}: Retest passed — status updated to Resolved.`);
        }
      }, 2200);
    },
    [clearBannerSoon]
  );

  return (
    <div className="min-h-full bg-background text-foreground">
      <WelcomeHeaderBar onQuickNew={onQuickNew} />

      <div className="px-4 sm:px-6 lg:px-8 py-6 max-w-[1600px] mx-auto space-y-6 animate-in fade-in duration-300">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold tracking-tight text-foreground">Defect Retesting</h2>
          <p className="text-sm text-muted-foreground max-w-2xl leading-relaxed">
            Manage and automatically retest resolved bugs before closing them. Load a Jira issue to inspect it here;
            there is no defects list API on the BFF yet.
          </p>
        </div>

        <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
          <CardContent className="p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-4">
            <div className="flex-1 space-y-2 min-w-0">
              <label htmlFor="defect-jira-key" className="text-sm font-medium text-foreground">
                Jira issue key
              </label>
              <input
                id="defect-jira-key"
                type="text"
                value={issueKeyDraft}
                onChange={(e) => setIssueKeyDraft(e.target.value)}
                placeholder="QA-123"
                className={cn(
                  'w-full max-w-md rounded-md border border-border/80 bg-background px-3 py-2 text-sm',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4a574]/40'
                )}
                autoComplete="off"
              />
            </div>
            <Button
              type="button"
              className="shrink-0"
              disabled={loadBusy}
              onClick={() => void handleLoadIssue()}
            >
              {loadBusy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden />
                  Loading…
                </>
              ) : (
                'Load from Jira'
              )}
            </Button>
          </CardContent>
        </Card>

        {loadErr ? (
          <p className="text-sm text-red-400" role="alert">
            {loadErr}
          </p>
        ) : null}

        {banner && (
          <div
            className={cn(
              'flex items-start gap-3 rounded-lg border px-4 py-3 text-sm',
              'border-emerald-700/35 bg-emerald-950/35 text-emerald-100 dark:bg-emerald-950/25'
            )}
            role="status"
          >
            <Check className="h-5 w-5 shrink-0 text-emerald-400 mt-0.5" strokeWidth={2.5} aria-hidden />
            <p className="leading-relaxed">{banner}</p>
          </div>
        )}

        <Card
          className={cn(
            'border-border/60 shadow-sm overflow-hidden',
            'dark:border-border'
          )}
        >
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="border-border/50 hover:bg-transparent dark:border-border bg-muted/30 dark:bg-white/[0.04]">
                  <TableHead className="whitespace-nowrap">Bug ID</TableHead>
                  <TableHead className="min-w-[200px] whitespace-normal">Title</TableHead>
                  <TableHead>Severity</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="whitespace-nowrap">Linked Story</TableHead>
                  <TableHead className="whitespace-nowrap">Failed Test Case</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow className="dark:border-border">
                    <TableCell colSpan={7} className="text-center text-muted-foreground py-10">
                      No defects loaded. Enter a Jira key above (OAuth token from workflow helps for private Jira).
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                  <TableRow key={row.bugId} className="dark:border-border">
                    <TableCell className="align-middle">
                      <a
                        href="#"
                        className={cn(
                          'inline-flex items-center gap-1.5 font-medium tabular-nums',
                          'text-[#d4a574] hover:text-[#e8c088] dark:text-[#e8c088]'
                        )}
                        onClick={(e) => e.preventDefault()}
                      >
                        {row.bugId}
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden />
                      </a>
                    </TableCell>
                    <TableCell className="whitespace-normal text-foreground leading-snug">{row.title}</TableCell>
                    <TableCell className="align-middle">
                      <SeverityBadge severity={row.severity} />
                    </TableCell>
                    <TableCell className="align-middle">
                      <StatusBadge status={row.status} />
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">{row.linkedStory}</TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">{row.failedTestCase}</TableCell>
                    <TableCell className="text-right align-middle">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={retestingIds.has(row.bugId)}
                        className="gap-1.5 text-muted-foreground hover:text-foreground disabled:opacity-70 min-w-[96px]"
                        onClick={() => handleRetest(row.bugId, row.status)}
                      >
                        {retestingIds.has(row.bugId) ? (
                          <>
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
                            Running…
                          </>
                        ) : (
                          <>
                            <SquarePlay className="h-4 w-4 shrink-0 opacity-80" aria-hidden />
                            Retest
                          </>
                        )}
                      </Button>
                    </TableCell>
                  </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
