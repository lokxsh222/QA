import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useWizardStore } from '@/store/wizardStore';
import { buildRequirementListFromJira } from '@/lib/jiraRequirementAdapters';
import type { JiraEpicRow, JiraStoryRow } from '@/api/jiraBrowse';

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

type StoryFieldOverrides = Partial<
  Pick<StoryRequirement, 'title' | 'narrative' | 'asA' | 'iWant' | 'soThat'>
>;

const READY_FOR_TESTS_PCT = 85;

const INPUT_FIELD =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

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

function mergeStory(base: StoryRequirement, overrides: StoryFieldOverrides | undefined): StoryRequirement {
  if (!overrides) return base;
  return { ...base, ...overrides };
}

function ReadinessHintPanel({
  item,
  onEditClick,
  onJiraCommentClick,
}: {
  item: StoryRequirement;
  onEditClick: () => void;
  onJiraCommentClick: () => void;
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
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="border-border/80 h-8 text-xs"
                onClick={(e) => {
                  e.stopPropagation();
                  onEditClick();
                }}
              >
                Edit story
              </Button>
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
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StoryBody({
  item,
  jiraComment,
  onJiraCommentChange,
}: {
  item: StoryRequirement;
  jiraComment: boolean;
  onJiraCommentChange: (checked: boolean) => void;
}) {
  const firstCode = item.acceptanceCriteria[0]?.code ?? '';
  const [selectedAcCode, setSelectedAcCode] = useState(firstCode);

  useEffect(() => {
    setSelectedAcCode(item.acceptanceCriteria[0]?.code ?? '');
  }, [item.uid, item.acceptanceCriteria]);

  const selectedAc = item.acceptanceCriteria.find((ac) => ac.code === selectedAcCode);

  return (
    <div className="space-y-6 px-4 pb-4 pt-0 sm:px-5">
      <p className="text-sm text-muted-foreground leading-relaxed">{item.narrative}</p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4 rounded-lg border border-border/50 bg-black/20 dark:bg-black/25 p-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">As a</p>
          <p className="text-sm text-foreground">{item.asA}</p>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">I want</p>
          <p className="text-sm text-foreground">{item.iWant}</p>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">So that</p>
          <p className="text-sm text-foreground">{item.soThat}</p>
        </div>
      </div>

      <div className="space-y-2">
        <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          Acceptance criteria
        </label>
        {item.acceptanceCriteria.length === 0 ? (
          <p className="text-sm text-muted-foreground rounded-lg border border-border/50 bg-black/10 dark:bg-black/20 px-4 py-3">
            No acceptance criteria were returned from Jira for this story.
          </p>
        ) : (
          <>
            <Select value={selectedAcCode || firstCode} onValueChange={setSelectedAcCode}>
              <SelectTrigger className="border-border/80 bg-background dark:bg-black/20 h-10">
                <SelectValue placeholder="Select an acceptance criterion" />
              </SelectTrigger>
              <SelectContent>
                {item.acceptanceCriteria.map((ac) => (
                  <SelectItem key={ac.code} value={ac.code}>
                    {`${ac.code}: ${ac.text}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedAc && (
              <div className="rounded-lg border border-border/50 bg-black/10 dark:bg-black/20 px-4 py-3 text-sm">
                <div className="flex items-start gap-3">
                  <span className="shrink-0 font-mono text-xs font-semibold text-[#d4a574] tabular-nums pt-0.5">
                    {selectedAc.code}
                  </span>
                  <p className="text-foreground/95 leading-relaxed">{selectedAc.text}</p>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex justify-end pt-1 border-t border-border/40 dark:border-border">
        <label className="flex items-center gap-2 cursor-pointer text-sm text-muted-foreground hover:text-foreground select-none">
          <Checkbox
            checked={jiraComment}
            onCheckedChange={(v) => onJiraCommentChange(v === true)}
            className="border-border data-[state=checked]:bg-[#d4a574] data-[state=checked]:text-[#1a1a1a] data-[state=checked]:border-[#d4a574]"
          />
          Add Comment to Jira
        </label>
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

  const [openId, setOpenId] = useState<string>('s1001');
  const [jiraCommentByStory, setJiraCommentByStory] = useState<Record<string, boolean>>({});
  const [jiraDraftByStory, setJiraDraftByStory] = useState<Record<string, string>>({});
  const [storyOverrides, setStoryOverrides] = useState<Record<string, StoryFieldOverrides>>({});
  const [editStoryUid, setEditStoryUid] = useState<string | null>(null);
  const [jiraDialogUid, setJiraDialogUid] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    title: '',
    narrative: '',
    asA: '',
    iWant: '',
    soThat: '',
  });
  const [jiraDraftInput, setJiraDraftInput] = useState('');
  const [analyzing, setAnalyzing] = useState(false);

  const setJiraComment = useCallback((uid: string, checked: boolean) => {
    setJiraCommentByStory((prev) => ({ ...prev, [uid]: checked }));
  }, []);

  const storyByUid = useCallback(
    (uid: string) => requirementList.find((e) => e.uid === uid && e.kind === 'story'),
    [requirementList]
  );

  useEffect(() => {
    const first = requirementList.find((e) => e.kind === 'story');
    if (first) setOpenId(first.uid);
  }, [requirementList]);

  useEffect(() => {
    if (!editStoryUid) return;
    const base = storyByUid(editStoryUid);
    if (!base || base.kind !== 'story') return;
    const merged = mergeStory(base, storyOverrides[editStoryUid]);
    setEditForm({
      title: merged.title,
      narrative: merged.narrative,
      asA: merged.asA,
      iWant: merged.iWant,
      soThat: merged.soThat,
    });
  }, [editStoryUid, storyOverrides, storyByUid]);

  useEffect(() => {
    if (!jiraDialogUid) return;
    setJiraDraftInput(jiraDraftByStory[jiraDialogUid] ?? '');
  }, [jiraDialogUid, jiraDraftByStory]);

  const handleAnalyze = () => {
    setAnalyzing(true);
    window.setTimeout(() => setAnalyzing(false), 1100);
  };

  const handleOpenChange = (uid: string, open: boolean) => {
    if (open) setOpenId(uid);
    else if (openId === uid) setOpenId('');
  };

  const handleSaveEdit = () => {
    if (!editStoryUid) return;
    setStoryOverrides((prev) => ({
      ...prev,
      [editStoryUid]: {
        title: editForm.title,
        narrative: editForm.narrative,
        asA: editForm.asA,
        iWant: editForm.iWant,
        soThat: editForm.soThat,
      },
    }));
    setEditStoryUid(null);
  };

  const handleSaveJiraDraft = () => {
    if (!jiraDialogUid) return;
    const trimmed = jiraDraftInput.trim();
    setJiraDraftByStory((prev) => ({ ...prev, [jiraDialogUid]: trimmed }));
    setJiraComment(jiraDialogUid, true);
    setJiraDialogUid(null);
  };

  const hadJiraFetch = (jiraStories as JiraStoryRow[]).length > 0;

  return (
    <div className="flex flex-col gap-8 min-w-0">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1 min-w-0">
          <h3 className="text-xl font-semibold text-foreground tracking-tight">Review Requirements</h3>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
            AI has analyzed the fetched stories for readiness.
            {hadJiraFetch && selectedEpicKey ? (
              <>
                {' '}
                Only stories linked to epic <span className="font-medium text-foreground">{selectedEpicKey}</span>{' '}
                are listed.
              </>
            ) : null}
          </p>
        </div>
        <Button
          type="button"
          className={cn('shrink-0 gap-2 px-5', ACCENT_BTN)}
          onClick={handleAnalyze}
          disabled={analyzing}
        >
          {analyzing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Analyzing…
            </>
          ) : (
            'Analyze Requirements'
          )}
        </Button>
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
          const displayStoryRow =
            entry.kind === 'story' ? mergeStory(entry, storyOverrides[entry.uid]) : null;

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
                          onEditClick={() => setEditStoryUid(entry.uid)}
                          onJiraCommentClick={() => setJiraDialogUid(entry.uid)}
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
                    <StoryBody
                      item={displayStoryRow!}
                      jiraComment={jiraCommentByStory[entry.uid] ?? false}
                      onJiraCommentChange={(c) => setJiraComment(entry.uid, c)}
                    />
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

      <Dialog open={editStoryUid !== null} onOpenChange={(o) => !o && setEditStoryUid(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit story</DialogTitle>
            <DialogDescription>
              Local edits help clarify requirements before generating tests. They are not synced to Jira in this demo.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-1">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Title</label>
              <input
                className={INPUT_FIELD}
                value={editForm.title}
                onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Description</label>
              <Textarea
                value={editForm.narrative}
                onChange={(e) => setEditForm((f) => ({ ...f, narrative: e.target.value }))}
                className="min-h-[88px] border-border/80 dark:bg-black/20"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">As a</label>
                <input
                  className={INPUT_FIELD}
                  value={editForm.asA}
                  onChange={(e) => setEditForm((f) => ({ ...f, asA: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">I want</label>
                <input
                  className={INPUT_FIELD}
                  value={editForm.iWant}
                  onChange={(e) => setEditForm((f) => ({ ...f, iWant: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">So that</label>
                <input
                  className={INPUT_FIELD}
                  value={editForm.soThat}
                  onChange={(e) => setEditForm((f) => ({ ...f, soThat: e.target.value }))}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditStoryUid(null)}>
              Cancel
            </Button>
            <Button type="button" className={ACCENT_BTN} onClick={handleSaveEdit}>
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={jiraDialogUid !== null} onOpenChange={(o) => !o && setJiraDialogUid(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Comment on Jira</DialogTitle>
            <DialogDescription>
              Draft a comment for the team when requirements are not ready for testing. Saving enables &quot;Add Comment to
              Jira&quot; for this story.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={jiraDraftInput}
            onChange={(e) => setJiraDraftInput(e.target.value)}
            placeholder="e.g. Please clarify OAuth error handling before we automate social login."
            className="min-h-[120px] border-border/80 dark:bg-black/20"
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setJiraDialogUid(null)}>
              Cancel
            </Button>
            <Button type="button" className={ACCENT_BTN} onClick={handleSaveJiraDraft}>
              Save &amp; flag for Jira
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
