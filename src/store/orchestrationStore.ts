import { create } from 'zustand';
import type { JiraEpicRow, JiraStoryRow } from '@/api/jiraBrowse';
import type { PersistedExecuteStepSnapshot } from '@/lib/executeStepSnapshot';

const SESSION_KEY = 'qa_agent_session_id';
const JIRA_TOKEN_KEY = 'jira_access_token';

function loadOrCreateSessionId(): string {
  if (typeof window === 'undefined') {
    return `sess-${Date.now()}`;
  }
  const existing = window.localStorage.getItem(SESSION_KEY);
  if (existing) return existing;
  const generated = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  window.localStorage.setItem(SESSION_KEY, generated);
  return generated;
}

function readJiraTokenFromStorage(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const tokenFromUrl = params.get('token');
  if (tokenFromUrl) {
    window.localStorage.setItem(JIRA_TOKEN_KEY, tokenFromUrl);
    return tokenFromUrl;
  }
  return window.localStorage.getItem(JIRA_TOKEN_KEY);
}

export interface PipelineStepUi {
  key: string;
  label: string;
  ui: string;
  raw: string;
}

export interface GenerateStatusState {
  message: string;
  type: 'loading' | 'success' | 'error' | string;
  orchestrationSteps?: PipelineStepUi[] | null;
  loadFromDbOnly?: boolean;
}

interface OrchestrationState {
  sessionId: string;
  jiraAccessToken: string | null;
  /** SUT OpenAPI / HTTP sampling base URL */
  apiBaseUrl: string;
  bulkHierarchy: unknown[];
  stats: { features: string; scenarios: string; steps: string };
  jiraProjectKey: string;
  /** Jira Cloud site origin from `/api/jira/projects` or PAT (e.g. https://acme.atlassian.net). */
  jiraSiteUrl: string;
  jiraEpicKeys: string[];
  jiraEpicOptions: JiraEpicRow[];
  jiraStories: JiraStoryRow[];
  storyTestUrls: Record<string, string>;
  primaryJiraIssueKey: string;
  generateStatus: GenerateStatusState | null;
  reportData: unknown | null;
  uploadMessage: string | null;
  uploadMessageType: 'loading' | 'success' | 'error' | null;
  /** Last intent_plan per story key from orchestrate — required for AI Edit (Execute Workflow). */
  intentPlansByStory: Record<string, unknown[]>;
  /** Snapshot when leaving Retest configure so execution step keeps checkbox scope after remount. */
  retestSelection: { bugIds: string[]; sanityIds: string[] } | null;
  /** Step 5 Execute UI — progress, logs, pass/fail counts for resume across logout. */
  executeStepSnapshot: PersistedExecuteStepSnapshot | null;

  resetRun: () => void;
  setSessionId: (id: string) => void;
  ensureNewSession: () => void;
  setJiraAccessToken: (t: string | null) => void;
  clearJiraAccessToken: () => void;
  hydrateJiraTokenFromUrl: () => void;
  stripTokenFromUrl: () => void;
  setApiBaseUrl: (url: string) => void;
  setBulkHierarchy: (h: unknown[]) => void;
  setStats: (s: { features: string; scenarios: string; steps: string }) => void;
  setJiraProjectKey: (k: string) => void;
  setJiraSiteUrl: (url: string | null) => void;
  setJiraEpicKeys: (keys: string[]) => void;
  setJiraEpicOptions: (epics: JiraEpicRow[]) => void;
  setJiraStories: (rows: JiraStoryRow[]) => void;
  setStoryTestUrls: (m: Record<string, string>) => void;
  updateStoryTestUrl: (storyKey: string, url: string) => void;
  setPrimaryJiraIssueKey: (k: string) => void;
  setGenerateStatus: (g: GenerateStatusState | null) => void;
  setReportData: (r: unknown | null) => void;
  setUploadMessage: (msg: string | null, type: 'loading' | 'success' | 'error' | null) => void;
  setIntentPlanForStory: (storyId: string, plan: unknown[] | null | undefined) => void;
  setRetestSelection: (sel: { bugIds: string[]; sanityIds: string[] } | null) => void;
  setExecuteStepSnapshot: (snap: PersistedExecuteStepSnapshot | null) => void;
}

const defaultStats = { features: '-', scenarios: '-', steps: '-' };

export const useOrchestrationStore = create<OrchestrationState>((set, get) => ({
  sessionId: typeof window !== 'undefined' ? loadOrCreateSessionId() : `sess-${Date.now()}`,
  jiraAccessToken: typeof window !== 'undefined' ? readJiraTokenFromStorage() : null,
  apiBaseUrl: 'http://localhost:4000',
  bulkHierarchy: [],
  stats: { ...defaultStats },
  jiraProjectKey: '',
  jiraSiteUrl: '',
  jiraEpicKeys: [],
  jiraEpicOptions: [],
  jiraStories: [],
  storyTestUrls: {},
  primaryJiraIssueKey: '',
  generateStatus: null,
  reportData: null,
  uploadMessage: null,
  uploadMessageType: null,
  intentPlansByStory: {},
  retestSelection: null,
  executeStepSnapshot: null,

  resetRun: () =>
    set({
      bulkHierarchy: [],
      stats: { ...defaultStats },
      generateStatus: null,
      reportData: null,
      uploadMessage: null,
      uploadMessageType: null,
      intentPlansByStory: {},
      retestSelection: null,
      executeStepSnapshot: null,
    }),

  setSessionId: (id) => {
    const v = (id || '').trim();
    if (!v) return;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SESSION_KEY, v);
    }
    set({ sessionId: v });
  },

  ensureNewSession: () => {
    const generated = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SESSION_KEY, generated);
    }
    set({
      sessionId: generated,
      bulkHierarchy: [],
      stats: { ...defaultStats },
      generateStatus: null,
      reportData: null,
      intentPlansByStory: {},
      retestSelection: null,
      executeStepSnapshot: null,
    });
  },

  setJiraAccessToken: (t) => {
    if (typeof window !== 'undefined') {
      if (t) window.localStorage.setItem(JIRA_TOKEN_KEY, t);
      else window.localStorage.removeItem(JIRA_TOKEN_KEY);
    }
    set({ jiraAccessToken: t });
  },

  clearJiraAccessToken: () => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(JIRA_TOKEN_KEY);
    }
    set({ jiraAccessToken: null });
  },

  hydrateJiraTokenFromUrl: () => {
    const t = readJiraTokenFromStorage();
    if (t !== get().jiraAccessToken) set({ jiraAccessToken: t });
  },

  stripTokenFromUrl: () => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (!params.get('token')) return;
    const path = window.location.pathname || '/';
    window.history.replaceState({ qaGa: 'workspace' }, document.title, path);
  },

  setApiBaseUrl: (url) => set({ apiBaseUrl: (url || '').trim() || get().apiBaseUrl }),
  setBulkHierarchy: (h) => set({ bulkHierarchy: Array.isArray(h) ? h : [] }),
  setStats: (s) => set({ stats: s }),
  setJiraProjectKey: (k) => set({ jiraProjectKey: k }),
  setJiraSiteUrl: (url) => set({ jiraSiteUrl: (url || '').trim() }),
  setJiraEpicKeys: (keys) => set({ jiraEpicKeys: keys }),
  setJiraEpicOptions: (epics) => set({ jiraEpicOptions: epics }),
  setJiraStories: (rows) => set({ jiraStories: rows }),
  setStoryTestUrls: (m) => set({ storyTestUrls: m }),
  updateStoryTestUrl: (storyKey, url) =>
    set((state) => ({
      storyTestUrls: { ...state.storyTestUrls, [storyKey]: url },
    })),
  setPrimaryJiraIssueKey: (k) => set({ primaryJiraIssueKey: k }),
  setGenerateStatus: (g) => set({ generateStatus: g }),
  setReportData: (r) => set({ reportData: r }),
  setUploadMessage: (msg, type) => set({ uploadMessage: msg, uploadMessageType: type }),
  setIntentPlanForStory: (storyId, plan) =>
    set((state) => {
      const sid = String(storyId || '').trim();
      if (!sid) return state;
      const next = { ...state.intentPlansByStory };
      if (Array.isArray(plan) && plan.length > 0) next[sid] = plan;
      else delete next[sid];
      return { intentPlansByStory: next };
    }),
  setRetestSelection: (sel) =>
    set({
      retestSelection: sel && (sel.bugIds.length > 0 || sel.sanityIds.length > 0) ? sel : null,
    }),
  setExecuteStepSnapshot: (snap) => set({ executeStepSnapshot: snap }),
}));

export const QA_AGENT_SESSION_STORAGE_KEY = SESSION_KEY;
export const QA_AGENT_JIRA_TOKEN_KEY = JIRA_TOKEN_KEY;

// Re-export Jira types for workflow modules that already imported from the store
export type { JiraStoryRow } from '@/api/jiraBrowse';
