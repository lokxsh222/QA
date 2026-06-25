import { useCallback, useState } from 'react';
import { Save } from 'lucide-react';
import { WelcomeHeaderBar } from '@/components/WelcomeHeaderBar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

const STORAGE = {
  jira: 'qa_agent:settings:jira',
  playwright: 'qa_agent:settings:playwright',
  ai: 'qa_agent:settings:ai',
} as const;

type SettingsTab = 'integrations' | 'execution' | 'ai' | 'notifications';

const TAB_ITEMS: { id: SettingsTab; label: string }[] = [
  { id: 'integrations', label: 'Integrations' },
  { id: 'execution', label: 'Execution & Playwright' },
  { id: 'ai', label: 'AI Models' },
  { id: 'notifications', label: 'Notifications' },
];

const DEFAULT_JIRA = {
  hostUrl: 'https://company.atlassian.net',
  projectKeyPrefix: 'PROJ',
  apiEmail: 'qa-bot@company.com',
  apiToken: '',
};

const DEFAULT_PLAYWRIGHT = {
  workers: '4',
  globalTimeoutMs: '30000',
  recordVideo: true,
  retainTraces: 'failure',
};

const DEFAULT_AI = {
  analysisModel: 'gpt-4o',
  generationModel: 'claude-3.5-sonnet',
};

function loadStored<T extends Record<string, unknown>>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<T>;
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

function inputClassName(extra?: string) {
  return cn(
    'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background',
    'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
    'disabled:cursor-not-allowed disabled:opacity-50',
    extra
  );
}

function ToggleSwitch({
  checked,
  onCheckedChange,
  id,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative inline-flex h-7 w-12 shrink-0 rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        checked ? 'bg-[#d4a574]' : 'bg-muted'
      )}
    >
      <span
        className={cn(
          'pointer-events-none block h-6 w-6 translate-y-0.5 rounded-full bg-white shadow-sm ring-0 transition-transform',
          checked ? 'translate-x-[1.35rem]' : 'translate-x-0.5'
        )}
      />
    </button>
  );
}

export interface SettingsPageProps {
  onQuickNew?: () => void;
}

export default function SettingsPage({ onQuickNew }: SettingsPageProps) {
  const [tab, setTab] = useState<SettingsTab>('integrations');

  const [jira, setJira] = useState(() => loadStored(STORAGE.jira, DEFAULT_JIRA));
  const [playwright, setPlaywright] = useState(() =>
    loadStored(STORAGE.playwright, DEFAULT_PLAYWRIGHT)
  );
  const [ai, setAi] = useState(() => loadStored(STORAGE.ai, DEFAULT_AI));

  const [savedFlash, setSavedFlash] = useState<Partial<Record<SettingsTab, string>>>({});

  const showSaved = useCallback((key: SettingsTab, message: string) => {
    setSavedFlash((s) => ({ ...s, [key]: message }));
    window.setTimeout(() => {
      setSavedFlash((s) => {
        const next = { ...s };
        delete next[key];
        return next;
      });
    }, 2800);
  }, []);

  const saveJira = () => {
    localStorage.setItem(STORAGE.jira, JSON.stringify(jira));
    showSaved('integrations', 'Integration saved.');
  };

  const savePlaywright = () => {
    localStorage.setItem(STORAGE.playwright, JSON.stringify(playwright));
    showSaved('execution', 'Playwright settings saved.');
  };

  const saveAi = () => {
    localStorage.setItem(STORAGE.ai, JSON.stringify(ai));
    showSaved('ai', 'AI settings saved.');
  };

  return (
    <div className="min-h-full bg-background text-foreground">
      <WelcomeHeaderBar onQuickNew={onQuickNew} />

      <div className="px-4 sm:px-6 lg:px-8 py-6 w-full max-w-4xl mx-auto animate-in fade-in duration-300 space-y-6">
          <div className="space-y-1 text-left">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Settings</h1>
            <p className="text-muted-foreground text-sm leading-relaxed">
              Manage your QA Agent configuration, integrations, and preferences.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Settings sections"
            className="flex flex-wrap justify-start gap-1 sm:gap-2 border-b border-border/60 pb-px"
          >
            {TAB_ITEMS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  'px-3 sm:px-4 py-2 text-sm font-medium transition-colors rounded-md border',
                  tab === t.id
                    ? 'text-foreground border-border bg-muted/40'
                    : 'text-muted-foreground border-transparent hover:text-foreground hover:border-border/40'
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {savedFlash[tab] && (
            <p className="text-sm text-emerald-600 dark:text-emerald-400 text-left" role="status">
              {savedFlash[tab]}
            </p>
          )}

        {tab === 'integrations' && (
          <Card className="border-border/80 shadow-none">
            <CardHeader className="pb-4">
              <CardTitle className="text-lg font-semibold">Jira Integration</CardTitle>
              <p className="text-sm text-muted-foreground font-normal leading-relaxed pt-1">
                Connect to your Jira instance to fetch stories and sync test results.
              </p>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <label htmlFor="jira-host" className="text-sm font-medium">
                    Jira Host URL
                  </label>
                  <input
                    id="jira-host"
                    className={inputClassName()}
                    value={jira.hostUrl}
                    onChange={(e) => setJira((s) => ({ ...s, hostUrl: e.target.value }))}
                    autoComplete="url"
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="jira-prefix" className="text-sm font-medium">
                    Project Key Prefix
                  </label>
                  <input
                    id="jira-prefix"
                    className={inputClassName()}
                    value={jira.projectKeyPrefix}
                    onChange={(e) => setJira((s) => ({ ...s, projectKeyPrefix: e.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="jira-email" className="text-sm font-medium">
                    API Email
                  </label>
                  <input
                    id="jira-email"
                    type="email"
                    className={inputClassName()}
                    value={jira.apiEmail}
                    onChange={(e) => setJira((s) => ({ ...s, apiEmail: e.target.value }))}
                    autoComplete="username"
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="jira-token" className="text-sm font-medium">
                    API Token
                  </label>
                  <input
                    id="jira-token"
                    type="password"
                    className={inputClassName()}
                    value={jira.apiToken}
                    onChange={(e) => setJira((s) => ({ ...s, apiToken: e.target.value }))}
                    placeholder="••••••••••••••••"
                    autoComplete="current-password"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <Button type="button" className={cn('gap-2', ACCENT_BTN)} onClick={saveJira}>
                  <Save className="h-4 w-4" aria-hidden />
                  Save Integration
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {tab === 'execution' && (
          <Card className="border-border/80 shadow-none">
            <CardHeader className="pb-2">
              <CardTitle className="text-lg font-semibold">Playwright Settings</CardTitle>
              <p className="text-sm text-muted-foreground font-normal leading-relaxed pt-1">
                Configure how your automated tests execute in the cloud.
              </p>
            </CardHeader>
            <CardContent className="space-y-8">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <span className="text-sm font-medium">Default Workers (Parallelism)</span>
                  <Select
                    value={playwright.workers}
                    onValueChange={(workers) => setPlaywright((s) => ({ ...s, workers }))}
                  >
                    <SelectTrigger className={inputClassName('w-full')}>
                      <SelectValue placeholder="Workers" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1">1 Worker</SelectItem>
                      <SelectItem value="2">2 Workers</SelectItem>
                      <SelectItem value="4">4 Workers</SelectItem>
                      <SelectItem value="8">8 Workers</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <label htmlFor="pw-timeout" className="text-sm font-medium">
                    Global Timeout (ms)
                  </label>
                  <input
                    id="pw-timeout"
                    inputMode="numeric"
                    className={inputClassName()}
                    value={playwright.globalTimeoutMs}
                    onChange={(e) =>
                      setPlaywright((s) => ({ ...s, globalTimeoutMs: e.target.value }))
                    }
                  />
                </div>
              </div>

              <div className="space-y-4 border-t border-border/60 pt-6">
                <div>
                  <h3 className="text-base font-semibold text-foreground">Test Artifacts</h3>
                </div>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 rounded-md border border-border/50 bg-muted/20 px-4 py-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-medium">Record Video</p>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Capture video of execution for failed tests.
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={playwright.recordVideo}
                    onCheckedChange={(recordVideo) =>
                      setPlaywright((s) => ({ ...s, recordVideo }))
                    }
                  />
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
                  <div className="space-y-2 flex-1 max-w-md">
                    <span className="text-sm font-medium">Retain Traces</span>
                    <Select
                      value={playwright.retainTraces}
                      onValueChange={(retainTraces) =>
                        setPlaywright((s) => ({ ...s, retainTraces }))
                      }
                    >
                      <SelectTrigger className={inputClassName('w-full')}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="always">Always</SelectItem>
                        <SelectItem value="failure">On Failure Only</SelectItem>
                        <SelectItem value="never">Never</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Keep Playwright traces for debugging.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button type="button" className={cn('gap-2', ACCENT_BTN)} onClick={savePlaywright}>
                  <Save className="h-4 w-4" aria-hidden />
                  Save Settings
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {tab === 'ai' && (
          <Card className="border-border/80 shadow-none">
            <CardHeader className="pb-4">
              <CardTitle className="text-lg font-semibold">AI Configuration</CardTitle>
              <p className="text-sm text-muted-foreground font-normal leading-relaxed pt-1">
                Select the models used for requirement analysis and test generation.
              </p>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <span className="text-sm font-medium">Analysis Model</span>
                <Select
                  value={ai.analysisModel}
                  onValueChange={(analysisModel) => setAi((s) => ({ ...s, analysisModel }))}
                >
                  <SelectTrigger className={inputClassName('w-full')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="gpt-4o">GPT-4o (Recommended)</SelectItem>
                    <SelectItem value="gpt-4-turbo">GPT-4 Turbo</SelectItem>
                    <SelectItem value="gpt-4">GPT-4</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Used for analyzing requirements and scoring readiness.
                </p>
              </div>
              <div className="space-y-2">
                <span className="text-sm font-medium">Generation Model</span>
                <Select
                  value={ai.generationModel}
                  onValueChange={(generationModel) => setAi((s) => ({ ...s, generationModel }))}
                >
                  <SelectTrigger
                    className={cn(
                      inputClassName('w-full'),
                      'focus-visible:ring-[#d4a574]/45 dark:focus-visible:ring-[#d4a574]/40'
                    )}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="claude-3.5-sonnet">
                      Claude 3.5 Sonnet (Recommended for Code/Gherkin)
                    </SelectItem>
                    <SelectItem value="gpt-4o">GPT-4o</SelectItem>
                    <SelectItem value="gpt-4-turbo">GPT-4 Turbo</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Used for generating Gherkin test cases and Playwright scripts.
                </p>
              </div>
              <div className="flex justify-end pt-2">
                <Button type="button" className={cn('gap-2', ACCENT_BTN)} onClick={saveAi}>
                  <Save className="h-4 w-4" aria-hidden />
                  Save AI Settings
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

          {tab === 'notifications' && (
            <div
              className="min-h-[280px] rounded-lg border border-border/40 bg-card/20"
              aria-label="Notifications"
            />
          )}
      </div>
    </div>
  );
}
