import { useCallback, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useWizardStore } from '@/store/wizardStore';
import { buildRequirementListFromJira } from '@/lib/jiraRequirementAdapters';
import { postJiraIssueComment, type JiraEpicRow, type JiraStoryRow } from '@/api/jiraBrowse';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

export type StoryRequirement = {
  kind: 'story';
  uid: string;
  key: string;
  title: string;
  readinessPct: number;
  acCount: number;
  narrative: string;
  asA: string;
  iWant: string;
  soThat: string;
  acceptanceCriteria: { code: string; text: string }[];
  /** Why score isn’t 100% — shown in readiness hover. */
  readinessGaps?: string[];
};

export type EpicRequirement = {
  kind: 'epic';
  uid: string;
  key: string;
  title: string;
  storyCount: number;
};

export type RequirementEntry = StoryRequirement | EpicRequirement;

const READY_FOR_TESTS_PCT = 85;

const MOCK_REQUIREMENTS: RequirementEntry[] = [
  {
    kind: 'story',
    uid: 's1001',
    key: 'S-1001',
    title: 'Email Verification',
    readinessPct: 95,
    acCount: 3,
    narrative:
      'As a new user, I want to verify my email so I can access my account securely.',
    asA: 'new user',
    iWant: 'Email Verification',
    soThat: 'I can use the system',
    acceptanceCriteria: [
      { code: 'AC-01', text: 'Must send OTP' },
      { code: 'AC-02', text: 'OTP expires in 5 mins' },
      { code: 'AC-03', text: 'Lock out after 3 failed attempts' },
    ],
    readinessGaps: ['Recovery flow after OTP expiry is mentioned only in design doc, not in story.'],
  },
  {
    kind: 'story',
    uid: 's1002',
    key: 'S-1002',
    title: 'Password Creation',
    readinessPct: 90,
    acCount: 3,
    narrative: 'As a new user, I want to create a strong password so my account stays protected.',
    asA: 'new user',
    iWant: 'Password Creation',
    soThat: 'my credentials meet security policy',
    acceptanceCriteria: [
      { code: 'AC-01', text: 'Enforce min length 12 characters' },
      { code: 'AC-02', text: 'Reject breached-password list matches' },
      { code: 'AC-03', text: 'Require mixed character classes' },
    ],
    readinessGaps: ['Biometric fallback not referenced in acceptance criteria.'],
  },
  {
    kind: 'story',
    uid: 's1009',
    key: 'S-1009',
    title: 'Social Login',
    readinessPct: 82,
    acCount: 2,
    narrative: 'As a user, I want to sign in with Google or Apple so registration is faster.',
    asA: 'user',
    iWant: 'Social Login',
    soThat: 'I can authenticate without a separate password',
    acceptanceCriteria: [
      { code: 'AC-01', text: 'Support OAuth2 providers as configured' },
      { code: 'AC-02', text: 'Link social identity to existing email when matched' },
    ],
    readinessGaps: [
      'Account merge conflict rules are unclear.',
      'Missing error states for revoked OAuth tokens.',
    ],
  },
  {
    kind: 'epic',
    uid: 'e102',
    key: 'E-102',
    title: 'KYC Document Upload',
    storyCount: 3,
  },
];

/** Insert line breaks before Gherkin-style steps when Jira exports them run-on (e.g. `...objectGiven the`). */
function formatAcceptanceCriteriaDisplay(text: string): string {
  let t = text.trim();
  if (!t) return t;
  t = t.replace(/(?<=\S)(Given|When|Then|And|But)(\s)/gi, '\n$1$2');
  t = t.replace(/(?<!\n)\bScenario:\s*/gi, '\nScenario: ');
  return t.replace(/^\n+/, '').trimEnd();
}

function ReadinessHintPanel({
  item,
  onJiraCommentClick,
  jiraCommentsEnabled,
}: {
  item: StoryRequirement;
  onJiraCommentClick: () => void;
  jiraCommentsEnabled: boolean;
}) {
  const [hover, setHover] = useState(false);
  const meetsBar = item.readinessPct >= READY_FOR_TESTS_PCT;
  const gaps = item.readinessGaps ?? [];

  return (
    <div
      className="relative inline-flex"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Badge variant="readiness" className="cursor-help tabular-nums">
        {item.readinessPct}% Ready
      </Badge>
      {hover && (
        <div
          className="absolute left-0 top-full z-[60] pt-1.5 animate-in fade-in-0 zoom-in-95 duration-150"
          role="tooltip"
        >
          <div
            className={cn(
              'w-[min(19rem,calc(100vw-2rem))] rounded-lg border shadow-xl space-y-3 p-3.5',
              'border-border/80 bg-popover text-popover-foreground'
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-foreground">
                {meetsBar ? 'Eligible for test drafting' : 'May block reliable tests'}
              </p>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {meetsBar
                  ? `Score ${item.readinessPct}% meets the ${READY_FOR_TESTS_PCT}% bar. You can still refine the story or leave a Jira note for the team.`
                  : `Score ${item.readinessPct}% is below ${READY_FOR_TESTS_PCT}%. Generated or executed tests risk gaps until requirements are clarified.`}
              </p>
              {gaps.length > 0 && (
                <ul className="text-xs text-muted-foreground space-y-1 list-disc pl-4 pt-1">
                  {gaps.map((g) => (
                    <li key={g}>{g}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-2 pt-0.5">
              {jiraCommentsEnabled ? (
                <Button
                  type="button"
                  size="sm"
                  className={cn('h-8 text-xs', ACCENT_BTN)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onJiraCommentClick();
                  }}
                >
                  Add Jira comment
                </Button>
              ) : (
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Fetch stories from Jira in the previous step to post comments on issues.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StoryBody({ item }: { item: StoryRequirement }) {
  return (
    <div className="space-y-6 px-4 pb-4 pt-0 sm:px-5">
      <p className="text-sm font-normal text-foreground leading-relaxed">{item.narrative}</p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4 rounded-xl border border-border/60 bg-card p-4 shadow-sm">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-foreground mb-1.5">As a</p>
          <p className="text-sm text-foreground">{item.asA}</p>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-foreground mb-1.5">I want</p>
          <p className="text-sm text-foreground">{item.iWant}</p>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-foreground mb-1.5">So that</p>
          <p className="text-sm text-foreground">{item.soThat}</p>
        </div>
      </div>

      <div className="space-y-3">
        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Acceptance criteria</p>
        {item.acceptanceCriteria.length === 0 ? (
          <p className="text-sm text-muted-foreground rounded-xl border border-border/60 bg-card px-4 py-3 shadow-sm">
            No acceptance criteria were returned from Jira for this story.
          </p>
        ) : (
          <ol className="list-none space-y-3 m-0 p-0">
            {item.acceptanceCriteria.map((ac) => (
              <li
                key={ac.code}
                className="rounded-xl border border-border/60 border-l-[3px] border-l-[#d4a574] bg-card px-4 py-3.5 shadow-sm"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
                  <span className="shrink-0 font-mono text-xs font-semibold text-[#d4a574] tabular-nums">
                    {ac.code}
                  </span>
                  <p className="min-w-0 flex-1 text-sm text-foreground leading-relaxed whitespace-pre-wrap break-words">
                    {formatAcceptanceCriteriaDisplay(ac.text)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function EpicBody({ item }: { item: EpicRequirement }) {
  return (
    <div className="px-4 pb-4 pt-0 sm:px-5 space-y-3">
      <p className="text-sm text-muted-foreground leading-relaxed">
        This epic groups <span className="text-foreground font-medium">{item.storyCount}</span> user stories under{' '}
        <span className="text-foreground font-medium">{item.title}</span>. Open linked stories from the backlog when
        they appear in your sprint.
      </p>
    </div>
  );
}

export function ReviewRequirementsStep({
  onBack,
  onConfirm,
}: {
  onBack: () => void;
  onConfirm: () => void;
}) {
  const jiraStories = useOrchestrationStore((s) => s.jiraStories);
  const jiraEpicOptions = useOrchestrationStore((s) => s.jiraEpicOptions);
  const jiraAccessToken = useOrchestrationStore((s) => s.jiraAccessToken);
  const selectedEpicKey = useWizardStore((s) => s.executionSetup.feature?.trim() ?? '');

  const filteredStories = useMemo(() => {
    const rows = (jiraStories as JiraStoryRow[]) || [];
    if (!selectedEpicKey) return rows;
    const k = selectedEpicKey.toUpperCase();
    const matched = rows.filter((s) => {
      const ek = (s.epic_key || '').trim().toUpperCase();
      return ek === k;
    });
    if (matched.length > 0) return matched;
    // Single-epic fetch often returns only that epic's issues; epic_key may be unset on the payload.
    if (rows.length > 0 && rows.every((s) => !(s.epic_key || '').trim())) return rows;
    return [];
  }, [jiraStories, selectedEpicKey]);

  const filteredEpics = useMemo(() => {
    const epics = (jiraEpicOptions as JiraEpicRow[]) || [];
    if (!selectedEpicKey) return epics;
    const k = selectedEpicKey.toUpperCase();
    const hit = epics.find((e) => e.key.trim().toUpperCase() === k);
    return hit ? [hit] : [];
  }, [jiraEpicOptions, selectedEpicKey]);

  const requirementList = useMemo(() => {
    const fromJira = buildRequirementListFromJira(filteredStories, filteredEpics);
    const hadFetch = (jiraStories as JiraStoryRow[]).length > 0;
    if (hadFetch) return fromJira;
    return fromJira.length > 0 ? fromJira : MOCK_REQUIREMENTS;
  }, [filteredStories, filteredEpics, jiraStories]);

  const [openId, setOpenId] = useState<string>('');
  const [commentDialogIssueKey, setCommentDialogIssueKey] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState('');
  const [commentPosting, setCommentPosting] = useState(false);
  const [commentDialogError, setCommentDialogError] = useState<string | null>(null);

  const handleOpenChange = (uid: string, open: boolean) => {
    if (open) setOpenId(uid);
    else if (openId === uid) setOpenId('');
  };

  const openJiraCommentDialog = useCallback((issueKey: string) => {
    setCommentDialogIssueKey(issueKey);
    setCommentDraft('');
    setCommentDialogError(null);
  }, []);

  const handlePostJiraComment = useCallback(async () => {
    if (!commentDialogIssueKey) return;
    const trimmed = commentDraft.trim();
    if (!trimmed) {
      setCommentDialogError('Comment cannot be empty.');
      return;
    }
    setCommentPosting(true);
    setCommentDialogError(null);
    try {
      await postJiraIssueComment(commentDialogIssueKey, trimmed, jiraAccessToken);
      setCommentDialogIssueKey(null);
      setCommentDraft('');
    } catch (e) {
      setCommentDialogError(e instanceof Error ? e.message : 'Failed to post comment to Jira.');
    } finally {
      setCommentPosting(false);
    }
  }, [commentDialogIssueKey, commentDraft, jiraAccessToken]);

  const hadJiraFetch = (jiraStories as JiraStoryRow[]).length > 0;

  return (
    <div className="flex flex-col gap-8 min-w-0">
      <div className="space-y-1 min-w-0">
        <h3 className="text-xl font-semibold text-foreground tracking-tight">Review Requirements</h3>
        <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
          AI has analyzed the fetched stories for readiness.
          {hadJiraFetch && selectedEpicKey ? (
            <>
              {' '}
              Only stories linked to epic <span className="font-medium text-foreground">{selectedEpicKey}</span> are
              listed.
            </>
          ) : null}
        </p>
      </div>

      <div className="flex flex-col gap-3">
        {requirementList.length === 0 && hadJiraFetch ? (
          <div
            className="rounded-xl border border-border/60 dark:border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground leading-relaxed"
            role="status"
          >
            {selectedEpicKey ? (
              <>
                No user stories in the fetched results are linked to epic{' '}
                <span className="font-medium text-foreground">{selectedEpicKey}</span>. Jira may store the epic link
                differently for some issue types, or this epic has no child stories yet. Try fetching with &quot;All
                epics&quot; or pick another epic.
              </>
            ) : (
              'No stories were returned from Jira for this fetch.'
            )}
          </div>
        ) : (
          requirementList.map((entry) => {
          const isOpen = openId === entry.uid;
          const displayStoryRow = entry.kind === 'story' ? entry : null;

          return (
            <Collapsible
              key={entry.uid}
              open={isOpen}
              onOpenChange={(open) => handleOpenChange(entry.uid, open)}
              className={cn(
                'rounded-xl border shadow-sm overflow-visible',
                'border-border/60 dark:border-border bg-card'
              )}
            >
              <CollapsibleTrigger
                className={cn(
                  'flex w-full items-center gap-3 px-4 py-4 text-left sm:px-5 sm:py-4',
                  'hover:bg-muted/30 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#d4a574]/50'
                )}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                  <span className="font-semibold text-foreground truncate">
                    {entry.key}: {displayStoryRow?.title ?? entry.title}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {entry.kind === 'story' ? (
                      <>
                        <ReadinessHintPanel
                          item={entry}
                          jiraCommentsEnabled={hadJiraFetch}
                          onJiraCommentClick={() => openJiraCommentDialog(entry.key)}
                        />
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {entry.acCount} AC{entry.acCount === 1 ? '' : 's'}
                        </span>
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">{entry.storyCount} Stories</span>
                    )}
                  </div>
                </div>
                <span className="shrink-0 text-muted-foreground">
                  {isOpen ? <ChevronUp className="h-5 w-5" aria-hidden /> : <ChevronDown className="h-5 w-5" aria-hidden />}
                </span>
              </CollapsibleTrigger>

              <CollapsibleContent>
                <div className="border-t border-border/50 dark:border-border pt-4">
                  {entry.kind === 'story' ? (
                    <StoryBody item={displayStoryRow!} />
                  ) : (
                    <EpicBody item={entry} />
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>
          );
        })
        )}
      </div>

      <Dialog
        open={commentDialogIssueKey !== null}
        onOpenChange={(o) => {
          if (!o) {
            setCommentDialogIssueKey(null);
            setCommentDialogError(null);
            setCommentPosting(false);
            setCommentDraft('');
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Comment on Jira</DialogTitle>
            <DialogDescription>
              {commentDialogIssueKey ? (
                <>
                  This comment will be posted to issue{' '}
                  <span className="font-medium text-foreground">{commentDialogIssueKey}</span> in Jira.
                </>
              ) : (
                'Add a comment visible on the Jira issue.'
              )}
            </DialogDescription>
          </DialogHeader>
          {commentDialogError ? (
            <p className="text-sm text-destructive leading-relaxed" role="alert">
              {commentDialogError}
            </p>
          ) : null}
          <Textarea
            value={commentDraft}
            onChange={(e) => setCommentDraft(e.target.value)}
            placeholder="e.g. Please clarify OAuth error handling before we automate social login."
            className="min-h-[120px] border-border/80 dark:bg-black/20"
            disabled={commentPosting}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={commentPosting}
              onClick={() => setCommentDialogIssueKey(null)}
            >
              Cancel
            </Button>
            <Button type="button" className={ACCENT_BTN} disabled={commentPosting} onClick={() => void handlePostJiraComment()}>
              {commentPosting ? 'Posting…' : 'Post to Jira'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <footer className="flex flex-col-reverse gap-3 border-t border-border/60 pt-6 dark:border-border sm:flex-row sm:justify-end sm:gap-3">
        <Button
          type="button"
          variant="outline"
          className="border-border/80 bg-background hover:bg-muted dark:bg-black/30"
          onClick={onBack}
        >
          Back
        </Button>
        <Button type="button" className={cn('gap-1.5 px-6', ACCENT_BTN)} onClick={onConfirm}>
          Confirm &amp; Generate Tests
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Button>
      </footer>
    </div>
  );
}
