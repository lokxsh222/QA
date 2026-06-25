import {
  Bug,
  ChevronRight,
  ClipboardList,
  MessageSquare,
  Paperclip,
  Send,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

type ResultKind = 'Passed' | 'Failed' | 'Blocked';

const MAPPING_ROWS: {
  epic: string;
  story: string;
  testCase: string;
  result: ResultKind;
  bugId: string;
  jiraStatus: string;
}[] = [
  {
    epic: 'E-102',
    story: 'S-1003',
    testCase: 'TC-1: Valid ID Upload',
    result: 'Passed',
    bugId: '—',
    jiraStatus: 'To Do',
  },
  {
    epic: 'E-101',
    story: 'S-1001',
    testCase: 'TC-3: Expired OTP',
    result: 'Failed',
    bugId: 'BUG-402',
    jiraStatus: 'To Do',
  },
  {
    epic: 'E-102',
    story: 'S-1004',
    testCase: 'TC-7: Liveness Check Retry',
    result: 'Passed',
    bugId: '—',
    jiraStatus: 'To Do',
  },
  {
    epic: 'E-103',
    story: 'S-1010',
    testCase: 'TC-11: Bank Link Timeout',
    result: 'Blocked',
    bugId: '—',
    jiraStatus: 'To Do',
  },
  {
    epic: 'E-101',
    story: 'S-1002',
    testCase: 'TC-4: Password Confirmation Match',
    result: 'Failed',
    bugId: 'BUG-403',
    jiraStatus: 'To Do',
  },
  {
    epic: 'E-104',
    story: 'S-1012',
    testCase: 'TC-8: Selfie Camera Access',
    result: 'Failed',
    bugId: 'BUG-404',
    jiraStatus: 'To Do',
  },
];

function ResultBadge({ result }: { result: ResultKind }) {
  const styles: Record<ResultKind, string> = {
    Passed:
      'border-emerald-500/40 bg-emerald-950/45 text-emerald-300 hover:bg-emerald-950/45 border-transparent font-semibold',
    Failed:
      'border-red-500/40 bg-red-950/45 text-red-300 hover:bg-red-950/45 border-transparent font-semibold',
    Blocked:
      'border-amber-500/45 bg-amber-950/45 text-amber-200 hover:bg-amber-950/45 border-transparent font-semibold',
  };
  return (
    <Badge variant="outline" className={cn('normal-case', styles[result])}>
      {result}
    </Badge>
  );
}

const PUBLISH_ACTIONS: {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel: string;
}[] = [
  {
    icon: Bug,
    title: 'Create bugs in Jira',
    description: 'Auto-create defect tickets for 3 failed test cases',
    actionLabel: 'Create',
  },
  {
    icon: Paperclip,
    title: 'Attach logs & screenshots',
    description: 'Attach relevant logs, videos, and console logs',
    actionLabel: 'Attach',
  },
  {
    icon: MessageSquare,
    title: 'Add execution comments',
    description: 'Post AI-generated execution summary to each story',
    actionLabel: 'Post',
  },
  {
    icon: ClipboardList,
    title: 'Update story QA status',
    description: "Set Jira story status to 'In QA' or 'Ready for Retest'",
    actionLabel: 'Update',
  },
  {
    icon: Send,
    title: 'Publish QA report',
    description: 'Push the consolidated QA report to the Jira project wiki',
    actionLabel: 'Publish',
  },
];

const AI_COMMENT = `Executed 30 test cases across the Customer Onboarding epic. 26 passed (86.7%), 3 failed, 1 blocked. Bugs PHTN-402, PHTN-403, PHTN-404 auto-created and linked. AI root-cause analysis suggests: 2 UI locator drifts and 1 environment configuration issue. Recommend dev triage on PHTN-404 (Critical).`;

export function PublishToJiraStep({
  onBack,
  onContinue,
}: {
  onBack: () => void;
  onContinue: () => void;
}) {
  return (
    <div className="flex flex-col gap-8 min-w-0 pb-4">
      <div className="space-y-1">
        <h3 className="text-xl font-semibold text-foreground tracking-tight">Publish to Jira</h3>
        <p className="text-sm text-muted-foreground leading-relaxed max-w-3xl">
          Review the test-to-defect mapping and publish results to your Jira project.
        </p>
      </div>

      <Card className={cn('border-border/60 shadow-sm overflow-hidden', 'dark:border-border')}>
        <CardContent className="p-0">
          <div className="border-b border-border/50 px-5 py-4 dark:border-border">
            <h4 className="text-sm font-semibold text-foreground">Execution → Jira mapping</h4>
          </div>
          <Table>
            <TableHeader>
              <TableRow className="border-border/50 hover:bg-transparent dark:border-border">
                <TableHead>Epic</TableHead>
                <TableHead>Story</TableHead>
                <TableHead className="whitespace-normal min-w-[200px]">Test Case</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>Bug ID</TableHead>
                <TableHead>Jira Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {MAPPING_ROWS.map((row) => (
                <TableRow key={`${row.story}-${row.testCase}`} className="dark:border-border">
                  <TableCell className="tabular-nums font-medium text-foreground">{row.epic}</TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">{row.story}</TableCell>
                  <TableCell className="whitespace-normal text-foreground">{row.testCase}</TableCell>
                  <TableCell>
                    <ResultBadge result={row.result} />
                  </TableCell>
                  <TableCell className={cn('tabular-nums', row.bugId !== '—' ? 'text-[#d4a574]' : 'text-muted-foreground')}>
                    {row.bugId}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{row.jiraStatus}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)] lg:gap-8 lg:items-start">
        <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
          <CardContent className="p-0">
            <div className="border-b border-border/50 px-5 py-4 dark:border-border">
              <h4 className="text-sm font-semibold text-foreground">Publish actions</h4>
              <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                Run each action when you are ready to sync with Jira.
              </p>
            </div>
            <ul className="divide-y divide-border/50 dark:divide-white/10">
              {PUBLISH_ACTIONS.map(({ icon: Icon, title, description, actionLabel }) => (
                <li key={title} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 gap-3">
                    <div
                      className={cn(
                        'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg',
                        'border border-white/10 bg-background/80 dark:bg-black/25'
                      )}
                      aria-hidden
                    >
                      <Icon className="h-5 w-5 text-[#d4a574]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-semibold text-foreground">{title}</p>
                      <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0 border-border/70 bg-background dark:bg-black/20 sm:ml-2"
                  >
                    {actionLabel}
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
          <CardContent className="p-5 sm:p-6 space-y-4">
            <h4 className="text-sm font-semibold text-foreground">AI-generated execution comment</h4>
            <div
              className={cn(
                'rounded-lg border border-border/50 bg-muted/30 px-4 py-3 text-sm leading-relaxed text-muted-foreground',
                'dark:border-border dark:bg-black/25 dark:text-zinc-300'
              )}
            >
              {AI_COMMENT}
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              This comment will be added to all targeted stories when you click &apos;Add execution comments&apos;.
            </p>
          </CardContent>
        </Card>
      </div>

      <footer className="flex flex-col-reverse gap-3 border-t border-border/60 pt-6 dark:border-border sm:flex-row sm:items-center sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground justify-start px-0 sm:px-4"
          onClick={onBack}
        >
          Back
        </Button>
        <Button type="button" className={cn('gap-1.5 px-6', ACCENT_BTN)} onClick={onContinue}>
          Continue to Retest &amp; Sign-off
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Button>
      </footer>
    </div>
  );
}
