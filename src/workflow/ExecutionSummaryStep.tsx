import { ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

const SUMMARY_STATS = [
  { label: 'Total executed', value: '30', valueClass: 'text-foreground' },
  { label: 'Passed', value: '25', valueClass: 'text-emerald-400' },
  { label: 'Failed', value: '5', valueClass: 'text-red-400' },
  { label: 'Pass rate', value: '85%', valueClass: 'text-foreground' },
] as const;

type Severity = 'Medium' | 'High' | 'Critical';

const FAILED_ROWS: {
  testCase: string;
  errorSnapshot: string;
  aiRootCause: string;
  severity: Severity;
}[] = [
  {
    testCase: 'TC-4: Password Confirmation Match',
    errorSnapshot: 'Locator not found: #confirm_password',
    aiRootCause: 'UI DOM changed. Element ID updated to #pwd_confirm.',
    severity: 'Medium',
  },
  {
    testCase: 'TC-12: API Rate Limiting',
    errorSnapshot: 'Expected 429, got 200 OK',
    aiRootCause: 'Rate limiting middleware disabled in QA environment.',
    severity: 'High',
  },
  {
    testCase: 'TC-8: Selfie Camera Access',
    errorSnapshot: 'Timeout waiting for camera stream',
    aiRootCause: 'Browser permissions prompt blocking execution.',
    severity: 'Critical',
  },
];

function SeverityBadge({ severity }: { severity: Severity }) {
  const styles: Record<Severity, string> = {
    Medium:
      'border-amber-500/45 bg-amber-950/40 text-amber-200 hover:bg-amber-950/40 border-transparent',
    High: 'border-orange-500/45 bg-orange-950/45 text-orange-200 hover:bg-orange-950/45 border-transparent',
    Critical: 'border-red-500/45 bg-red-950/50 text-red-200 hover:bg-red-950/50 border-transparent',
  };
  return (
    <Badge variant="outline" className={cn('font-semibold normal-case', styles[severity])}>
      {severity}
    </Badge>
  );
}

export function ExecutionSummaryStep({
  onBack,
  onPublishToJira,
}: {
  onBack: () => void;
  onPublishToJira: () => void;
}) {
  return (
    <div className="flex flex-col gap-8 min-w-0 pb-4">
      <div className="space-y-1">
        <h3 className="text-xl font-semibold text-foreground tracking-tight">Execution Summary</h3>
        <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
          Review the results of the completed test run.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {SUMMARY_STATS.map((s) => (
          <Card
            key={s.label}
            className={cn(
              'border-border/60 shadow-sm',
              'dark:border-border'
            )}
          >
            <CardContent className="p-4 sm:p-5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{s.label}</p>
              <p className={cn('mt-2 text-2xl font-bold tabular-nums', s.valueClass)}>{s.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="space-y-4">
        <div className="space-y-1">
          <h4 className="text-lg font-semibold text-foreground tracking-tight">Failed Test Cases Analysis</h4>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-3xl">
            AI has analyzed the failures and grouped them by likely root cause.
          </p>
        </div>

        <Card className={cn('border-border/60 shadow-sm overflow-hidden', 'dark:border-border')}>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="border-border/50 hover:bg-transparent dark:border-border">
                  <TableHead className="whitespace-normal min-w-[160px]">Test Case</TableHead>
                  <TableHead className="whitespace-normal min-w-[180px]">Error Snapshot</TableHead>
                  <TableHead className="whitespace-normal min-w-[200px]">AI Root Cause</TableHead>
                  <TableHead>Severity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {FAILED_ROWS.map((row) => (
                  <TableRow key={row.testCase} className="dark:border-border">
                    <TableCell className="whitespace-normal font-medium text-foreground align-top">{row.testCase}</TableCell>
                    <TableCell className="whitespace-normal text-red-400 align-top">{row.errorSnapshot}</TableCell>
                    <TableCell className="whitespace-normal text-muted-foreground align-top">{row.aiRootCause}</TableCell>
                    <TableCell className="align-top">
                      <SeverityBadge severity={row.severity} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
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
        <Button type="button" className={cn('gap-1.5 px-6', ACCENT_BTN)} onClick={onPublishToJira}>
          Publish Bugs to Jira
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Button>
      </footer>
    </div>
  );
}
