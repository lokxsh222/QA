import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import './styles/App.css';
import './styles/Charts.css';
import './styles/EntryGate.css';
import InputSection from './components/InputSection';
import EntryGate from './components/EntryGate';
import GeneratePanel from './components/GeneratePanel';
import TestCasesSection from './components/TestCasesSection';
import ModalPortal from './components/ModalPortal';
import TestDistributionChart from './components/TestDistributionChart';
import TestExecutionChart from './components/TestExecutionChart';
import TestCaseStatusChart from './components/TestCaseStatusChart';
import TestCaseMethodChart from './components/TestCaseMethodChart';
import GlowOrbs from './components/GlowOrbs';
import { JiraIcon, TestCasesIcon, DashboardIcon, ZapIcon } from './components/Icons';
import { StaggerContainer, StaggerItem } from './components/AnimatedCard';
import { apiUrl, newId, bffAbsoluteUrl } from './apiBase';
import {
  getBehaveFeatureList,
  aggregateScenarioStats,
  mergeTestExecutionIntoHierarchy,
  filterBehaveFeaturesForEpic,
} from './utils/behaveReport';
import { parseGherkin } from './utils/parseGherkin';
import { applyFeatureSaveToHierarchy, flattenFeaturesFromHierarchy } from './utils/hierarchyFeatureSave';
import { buildPipelineStepsForUi } from './utils/orchestrationProgress';

// Helper to call the /api/xray/upload endpoint (Bearer uses same Jira OAuth as browse / save)
async function uploadXrayReport({ issueId, issueIds, sessionId, accessToken }) {
  const headers = { 'Content-Type': 'application/json' };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  const resp = await fetch(apiUrl('/api/xray/upload'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      issue_id: issueId,
      issue_ids: issueIds,
      session_id: sessionId,
    })
  });
  const data = await resp.json();
  if (!resp.ok || data.error) {
    throw new Error(data?.error || data?.details || 'Upload failed');
  }
  return data;
}

/** Stories that finished generation and have Behave results linked (see mergeTestExecutionIntoHierarchy). */
function storyKeysEligibleForDbSave(bulkHierarchy) {
  const keys = (bulkHierarchy || []).flatMap((epic) =>
    (epic.stories || [])
      .filter(
        (s) =>
          s &&
          s.status === 'completed' &&
          s.storyId &&
          s.testExecution &&
          Number(s.testExecution.total) > 0
      )
      .map((s) => String(s.storyId).trim())
      .filter(Boolean)
  );
  return Array.from(new Set(keys));
}

async function uploadQaDataToDatabase(jiraIssueKey, sessionId, accessToken, issueKeys = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  const body = { session_id: sessionId };
  if (issueKeys && issueKeys.length > 0) {
    body.issue_keys = issueKeys;
  } else if (jiraIssueKey) {
    body.issue_key = jiraIssueKey;
  }
  const resp = await fetch(apiUrl('/api/qa/upload'), {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.detail || 'Database upload failed');
  }
  return data;
}

function jsonRequest(url, options = {}) {
  return fetch(url, options).then(async (resp) => {
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const d = data?.detail;
      let message = 'Request failed';
      if (typeof d === 'string') message = d;
      else if (d && typeof d === 'object' && d.message) message = d.message;
      else if (data?.error?.message) message = data.error.message;
      throw new Error(message);
    }
    return data;
  });
}

function buildUserTextFromItem(item) {
  const parts = [];
  if (item.summary) parts.push(`Summary: ${item.summary}`);
  if (item.description) parts.push(`Description:\n${item.description}`);
  if (item.acceptance_criteria) parts.push(`Acceptance criteria:\n${item.acceptance_criteria}`);
  if (parts.length === 0) return `Story: ${item.jira_story_id || item.key || 'unnamed'}`;
  return parts.join('\n\n');
}

<<<<<<< HEAD
=======
function parseGherkin(content) {
  const lines = content.split('\n');
  const features = [];
  let currentFeature = null;
  let currentScenario = null;
  let lastStep = null;
  let insideTable = false;
  let currentTable = [];
  let insideDocstring = false;
  let docstringDelimiter = null;
  let docstringLines = [];

  lines.forEach((line) => {
    const trimmed = line.trim();
    // If we're inside a docstring, collect lines until closing delimiter
    if (insideDocstring) {
      if (trimmed === docstringDelimiter) {
        if (lastStep) {
          lastStep.docstring = docstringLines.join('\n').trim();
        }
        insideDocstring = false;
        docstringDelimiter = null;
        docstringLines = [];
      } else {
        docstringLines.push(line);
      }
      return;
    }
    // Check for opening docstring (""" or ''') - must follow a step
    if (lastStep && (trimmed === '"""' || trimmed === "'''")) {
      insideDocstring = true;
      docstringDelimiter = trimmed;
      docstringLines = [];
      return;
    }
    if (trimmed.startsWith('Feature:')) {
      currentFeature = {
        name: trimmed.replace('Feature:', '').trim(),
        scenarios: []
      };
      features.push(currentFeature);
      currentScenario = null;
      lastStep = null;
      insideTable = false;
      currentTable = [];
      return;
    }
    if (trimmed.startsWith('Scenario:') || trimmed.startsWith('Scenario Outline:')) {
      if (!currentFeature) return;
      currentScenario = {
        name: trimmed.replace('Scenario:', '').replace('Scenario Outline:', '').trim(),
        steps: []
      };
      currentFeature.scenarios.push(currentScenario);
      lastStep = null;
      insideTable = false;
      currentTable = [];
      return;
    }
    if (/^(Given|When|Then|And|But)\b/.test(trimmed)) {
      if (currentScenario) {
        const stepObj = { text: trimmed };
        currentScenario.steps.push(stepObj);
        lastStep = stepObj;
      }
      insideTable = false;
      currentTable = [];
    }
    // Attach table to previous step if present
    if (/^\|.*\|$/.test(trimmed)) {
      insideTable = true;
      currentTable.push(trimmed);
      if (lastStep) {
        lastStep.table = currentTable.slice();
      }
      return;
    }
    // End table block if we hit a blank line or a new scenario
    if (insideTable && trimmed === '') {
      insideTable = false;
      currentTable = [];
    }
  });

  return features;
}

function isDbTestCaseMaterializable(tc) {
  const m = tc?.method != null && String(tc.method).trim();
  const ep = tc?.endpoint != null && String(tc.endpoint).trim();
  return Boolean(m && ep);
}

function countMaterializableDbTestCases(list) {
  if (!Array.isArray(list)) return 0;
  return list.filter(isDbTestCaseMaterializable).length;
}

/** Browser fetch network failures surface as this exact message. */
function humanizeFetchError(message) {
  const m = message || '';
  if (m === 'Failed to fetch' || m === 'NetworkError when attempting to fetch resource.') {
    return 'Could not reach the API server. Check that the QA backend is running and VITE_API_BASE / the dev proxy points at it.';
  }
  return m || 'Failed';
}

function mapOutputFilesToRunResult(item, files, extras = {}) {
  const { qaReuseSummary = null } = extras;
  const mappedFeatureFiles = [];
  let scCount = 0;
  let stCount = 0;
  const flatStory = [];
  const list = Array.isArray(files) ? files : [];
  for (const fileEntry of list) {
    const content = fileEntry?.content || '';
    const fileName =
      (fileEntry?.path && fileEntry.path.split('/').pop()) || 'feature.feature';
    const parsed = parseGherkin(content);
    parsed.forEach((fe) => {
      const featureWithFile = { ...fe, fileName };
      flatStory.push(featureWithFile);
      scCount += fe.scenarios.length;
      fe.scenarios.forEach((scenario) => {
        stCount += scenario.steps.length;
      });
    });
    mappedFeatureFiles.push({ fileName, content, parsedFeatures: parsed });
  }
  return {
    item,
    ok: true,
    mappedStory: {
      storyId: item.jira_story_id,
      status: 'completed',
      message: '',
      features: mappedFeatureFiles,
      test_count: scCount,
    },
    flat: flatStory,
    scCount,
    stCount,
    qaReuseSummary,
  };
}

>>>>>>> 859b4c159eef85d231ec355ac1a0e95e10e97a4a
function App() {
  const generateAbortControllerRef = useRef(null);
  const generateCancelledRef = useRef(false);
  const bulkPollIntervalRef = useRef(null);
  const orchestrationEventSourceRef = useRef(null);
  const orchestrationUiThrottleRef = useRef(0);
  /** True after Promise.all until finally; used so the last pipeline step keeps spinning when global SSE shows all agents done while other stories still orchestrate. */
  const parallelBatchAwaitingAllRef = useRef(false);

  const [accessToken, setAccessToken] = useState(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const tokenFromUrl = params.get('token');
    if (tokenFromUrl) {
      window.localStorage.setItem('jira_access_token', tokenFromUrl);
      return tokenFromUrl;
    }
    return window.localStorage.getItem('jira_access_token') || null;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const path = window.location.pathname || '/';
    if (params.get('token')) {
      window.history.replaceState({ qaGa: 'target' }, document.title, path);
    }
  }, []);

  const closeOrchestrationStream = () => {
    const es = orchestrationEventSourceRef.current;
    if (es) {
      try {
        es.close();
      } catch (_) {
        /* ignore */
      }
      orchestrationEventSourceRef.current = null;
    }
  };

    const handleUploadDb = async () => {
      const testedStoryKeys = storyKeysEligibleForDbSave(bulkHierarchy);
      if (testedStoryKeys.length === 0) {
        setUploadStatus({
          message:
            'No stories with test run results to save. After generation, run tests; only stories with a Behave report are saved to the database.',
          type: 'error',
        });
        return;
      }
      setUploadStatus({ message: 'Pushing test data to database...', type: 'loading' });
      try {
        await uploadQaDataToDatabase(null, sessionId, accessToken, testedStoryKeys);
        setUploadStatus({ message: 'Test data pushed to database successfully!', type: 'success' });
      } catch (e) {
        setUploadStatus({ message: e.message || 'Database upload failed.', type: 'error' });
      }
    };
    // Upload to Xray — same story set as DB save: only stories with Behave results in the UI
    const handleUploadXray = async () => {
      const issueIds = storyKeysEligibleForDbSave(bulkHierarchy);
      if (issueIds.length === 0) {
        setUploadStatus({
          message:
            'No stories with test run results to upload. Run tests after generation, then upload to Xray.',
          type: 'error',
        });
        return;
      }
      const fallbackIssueId = (jiraIssueKey || '').trim() || issueIds[0];
      setUploadStatus({ message: 'Uploading to Jira Xray...', type: 'loading' });
      try {
        const result = await uploadXrayReport({
          issueId: fallbackIssueId,
          issueIds,
          sessionId,
          accessToken,
        });
        setUploadStatus({ message: 'Upload successful!', type: 'success', details: result });
      } catch (e) {
        setUploadStatus({ message: e.message || 'Upload failed.', type: 'error' });
      }
    };
  const [fileContent, setFileContent] = useState('');
  const [testUrl, setTestUrl] = useState(() => {
    if (typeof window === 'undefined') return 'http://localhost:4000';
    try {
      const t = sessionStorage.getItem('qa_agent_test_target');
      if (t === 'backend') return 'http://localhost:4000';
      if (t === 'frontend') return 'http://localhost:3000';
    } catch (_) {
      /* ignore */
    }
    return 'http://localhost:4000';
  });
  const [entryStep, setEntryStep] = useState(() => {
    if (typeof window === 'undefined') return 'login';
    try {
      const tok = window.localStorage.getItem('jira_access_token');
      if (!tok) return 'login';
      if (!sessionStorage.getItem('qa_agent_test_target')) return 'target';
      return 'done';
    } catch {
      return 'login';
    }
  });
  const prevEntryStepRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (entryStep !== 'login') return;
    if (window.history.state && window.history.state.qaGa != null) return;
    const path = window.location.pathname || '/';
    window.history.replaceState({ qaGa: 'login' }, document.title, path);
  }, [entryStep]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const path = window.location.pathname || '/';
    if (prevEntryStepRef.current === null) {
      prevEntryStepRef.current = entryStep;
      return;
    }
    const prev = prevEntryStepRef.current;
    prevEntryStepRef.current = entryStep;
    if (entryStep === 'done' && prev === 'target') {
      window.history.pushState({ qaGa: 'workspace' }, document.title, path);
    } else if (entryStep === 'target' && prev === 'login') {
      window.history.replaceState({ qaGa: 'target' }, document.title, path);
    } else if (entryStep === 'login') {
      window.history.replaceState({ qaGa: 'login' }, document.title, path);
    }
  }, [entryStep]);

  useEffect(() => {
    const onPop = () => {
      const qa = window.history.state && window.history.state.qaGa;
      if (qa === 'target') setEntryStep('target');
      else if (qa === 'workspace') setEntryStep('done');
      else if (qa === 'login') setEntryStep('login');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const [features, setFeatures] = useState([]);
  const [bulkHierarchy, setBulkHierarchy] = useState([]);
  const [stats, setStats] = useState({ features: '-', scenarios: '-', steps: '-' });
  const [testOutput, setTestOutput] = useState({ stdout: '', stderr: '' });
  const [reportData, setReportData] = useState(null);
  const [uploadStatus, setUploadStatus] = useState(null);
  const [generateStatus, setGenerateStatus] = useState(null);
  const [dbReuseModal, setDbReuseModal] = useState(null);
  /** After smart DB merge orchestration: scenarios reused from DB vs newly generated (from Gherkin counts when API provides them). */
  const [reuseSummaryBanner, setReuseSummaryBanner] = useState(null);
  const [runStatus, setRunStatus] = useState(null);
  /** Epic selected in Test Cases sidebar — used to scope Behave summary modal to same totals as dashboard cards. */
  const [testCasesEpicScopeId, setTestCasesEpicScopeId] = useState(null);
  const [taskId] = useState(null);
  const [jiraIssueKey, setJiraIssueKey] = useState("");
  const [jiraDescription, setJiraDescription] = useState("");
  const [jiraSummary, setJiraSummary] = useState("");
  const [jiraBaseUrl, setJiraBaseUrl] = useState("");
  const [jiraProject, setJiraProject] = useState('');
  const [jiraEpic, setJiraEpic] = useState([]);
  const [jiraStory, setJiraStory] = useState([]);
  const [jiraStories, setJiraStories] = useState([]);
  const [storyTestUrls, setStoryTestUrls] = useState({});
  const [canDownloadReport, setCanDownloadReport] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeSection, setActiveSection] = useState('apis');
  const [dashboardExecutions, setDashboardExecutions] = useState([]);
  const [selectedExecutionUid, setSelectedExecutionUid] = useState('');
  const [dashboardData, setDashboardData] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [sessionId] = useState(() => {
    if (typeof window === 'undefined') {
      return `sess-${Date.now()}`;
    }
    const key = 'qa_agent_session_id';
    const existing = window.localStorage.getItem(key);
    if (existing) {
      return existing;
    }
    const generated = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(key, generated);
    return generated;
  });
  const storyId = useMemo(() => {
    const key = (jiraIssueKey || '').trim();
    return key || 'default_story';
  }, [jiraIssueKey]);

  const handleFeatureContentSaved = useCallback((storyKey, resolvedFileName, content) => {
    setBulkHierarchy((prev) => {
      const next = applyFeatureSaveToHierarchy(prev, storyKey, resolvedFileName, content, parseGherkin);
      setFeatures(flattenFeaturesFromHierarchy(next));
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (bulkPollIntervalRef.current) {
        window.clearInterval(bulkPollIntervalRef.current);
        bulkPollIntervalRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (activeSection !== 'dashboard') {
      return;
    }

    let isCancelled = false;
    const fetchExecutions = async () => {
      setDashboardLoading(true);
      setDashboardError('');
      setDashboardData(null);
      try {
        const resp = await fetch(apiUrl('/api/qa/dashboard/executions'));
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.detail || 'Failed to load test executions');
        }
        if (isCancelled) {
          return;
        }
        const executions = Array.isArray(data) ? data : [];
        setDashboardExecutions(executions);
        if (executions.length === 0) {
          setSelectedExecutionUid('');
          setDashboardData(null);
          setDashboardLoading(false);
          return;
        }
        setSelectedExecutionUid((current) => {
          const hasCurrentSelection = executions.some((item) => item.execution_uid === current);
          return hasCurrentSelection ? current : executions[0].execution_uid;
        });
      } catch (e) {
        if (!isCancelled) {
          setDashboardExecutions([]);
          setSelectedExecutionUid('');
          setDashboardData(null);
          setDashboardError(e.message || 'Failed to load test executions');
        }
      } finally {
        if (!isCancelled) {
          setDashboardLoading(false);
        }
      }
    };

    fetchExecutions();

    return () => {
      isCancelled = true;
    };
  }, [activeSection]);

  useEffect(() => {
    if (activeSection !== 'dashboard' || !selectedExecutionUid) {
      return;
    }
    let isCancelled = false;

    const fetchSummary = async () => {
      setDashboardLoading(true);
      setDashboardError('');
      try {
        const resp = await fetch(
          apiUrl(`/api/qa/dashboard/summary?execution_uid=${encodeURIComponent(selectedExecutionUid)}`)
        );
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.detail || 'Failed to load dashboard summary');
        }
        if (!isCancelled) {
          setDashboardData(data);
        }
      } catch (e) {
        if (!isCancelled) {
          setDashboardData(null);
          setDashboardError(e.message || 'Failed to load dashboard summary');
        }
      } finally {
        if (!isCancelled) {
          setDashboardLoading(false);
        }
      }
    };

    fetchSummary();

    return () => {
      isCancelled = true;
    };
  }, [activeSection, selectedExecutionUid]);

  useEffect(() => {
    return () => {
      const es = orchestrationEventSourceRef.current;
      if (es) {
        try {
          es.close();
        } catch (_) {
          /* ignore */
        }
        orchestrationEventSourceRef.current = null;
      }
    };
  }, []);

  const chartData = useMemo(() => dashboardData?.chart_data || [], [dashboardData]);
  const testCaseStatusData = useMemo(() => dashboardData?.test_case_status_data || [], [dashboardData]);
  const testCaseMethodData = useMemo(() => dashboardData?.test_case_method_data || [], [dashboardData]);
  const cards = useMemo(
    () =>
      dashboardData?.cards || {
        total_tests: 0,
        test_scenarios: 0,
        test_steps: 0,
        success_rate: 0,
        passed: 0,
        failed: 0,
        pending: 0
      },
    [dashboardData]
  );

  const totalTests = cards.total_tests || 0;
  const passRate = cards.success_rate || 0;

  const openOrchestrationStatusStream = () => {
    closeOrchestrationStream();
    if (typeof EventSource === 'undefined') return;
    try {
      const es = new EventSource(apiUrl('/api/qa/orchestration-status/stream'));
      orchestrationEventSourceRef.current = es;
      es.addEventListener('orchestration_status', (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          const now = Date.now();
          if (now - orchestrationUiThrottleRef.current < 90) return;
          orchestrationUiThrottleRef.current = now;
          const holdLast =
            parallelBatchAwaitingAllRef.current;
          const steps = buildPipelineStepsForUi(payload, {
            holdLastStepForParallelBatch: holdLast,
          });
          setGenerateStatus((prev) => {
            if (!prev || prev.type !== 'loading') return prev;
            return { ...prev, orchestrationSteps: steps };
          });
        } catch (_) {
          /* ignore malformed SSE payloads */
        }
      });
    } catch (_) {
      /* EventSource constructor failure */
    }
  };

  const runGenerateCore = async (items, fromDbKeys, genOptions = {}) => {
    const loadSavedOnly = genOptions.loadSavedOnly === true;
    /** True when user chose "Use saved tests" in the DB reuse modal — retrieve-only UI unless smart merge runs the agent. */
    const useSavedTestsUi = genOptions.useSavedTestsUi === true;
    const smartDbMerge = genOptions.smartDbMerge === true;
    const dbPreflight = Array.isArray(genOptions.dbPreflight) ? genOptions.dbPreflight : [];
    const showRetrieveUi = (loadSavedOnly || useSavedTestsUi) && !smartDbMerge;
    generateAbortControllerRef.current = new AbortController();
    generateCancelledRef.current = false;

    if (bulkPollIntervalRef.current) {
      window.clearInterval(bulkPollIntervalRef.current);
      bulkPollIntervalRef.current = null;
    }

    setCanDownloadReport(false);
    setReportData(null);
    setFeatures([]);
    setBulkHierarchy([]);
    setStats({ features: '-', scenarios: '-', steps: '-' });
    parallelBatchAwaitingAllRef.current = items.length > 1;
    setReuseSummaryBanner(null);

    if (showRetrieveUi) {
      const nFromDb = fromDbKeys instanceof Set ? fromDbKeys.size : 0;
      const nDbStories = useSavedTestsUi && !loadSavedOnly ? nFromDb : items.length;
      const message = `Retrieving data from the DB for ${nDbStories} ${nDbStories === 1 ? 'story' : 'stories'}…`;
      setGenerateStatus({
        message,
        type: 'loading',
        loadFromDbOnly: true,
        orchestrationSteps: null,
      });
    } else {
      const initialSteps = buildPipelineStepsForUi(
        { agent_statuses: {}, orchestration_active: false },
        { holdLastStepForParallelBatch: parallelBatchAwaitingAllRef.current }
      );
      setGenerateStatus({
        message: `Generating ${items.length} stor${items.length === 1 ? 'y' : 'ies'} in parallel…`,
        type: 'loading',
        orchestrationSteps: initialSteps,
      });
      openOrchestrationStatusStream();
    }

    try {
      const signal = generateAbortControllerRef.current.signal;
      if (generateCancelledRef.current) return;

      const runOrchestrateOnly = async (item, mergeOpts = null) => {
        const userText = buildUserTextFromItem(item);
        const body = {
          request_id: newId(),
          task_id: newId(),
          thread_id: sessionId,
          session_id: sessionId,
          story_id: String(item.jira_story_id),
          api_base_url: item.testing_url,
          user_text: userText,
        };
        if (mergeOpts && typeof mergeOpts === 'object') {
          if (mergeOpts.issue_key) body.issue_key = mergeOpts.issue_key;
          if (mergeOpts.qa_merge_saved_tests) body.qa_merge_saved_tests = true;
          if (Array.isArray(mergeOpts.db_test_case_rows) && mergeOpts.db_test_case_rows.length) {
            body.db_test_case_rows = mergeOpts.db_test_case_rows;
          }
        }
        try {
          const orch = await jsonRequest(apiUrl('/api/qa/orchestrate'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal,
          });
          const files = Array.isArray(orch?.output?.files) ? orch.output.files : [];
          const qaReuseSummary =
            orch?.output?.qa_reuse_summary ?? orch?.context?.qa_reuse_summary ?? null;
          return mapOutputFilesToRunResult(item, files, { qaReuseSummary });
        } catch (e) {
          if (e?.name === 'AbortError') throw e;
          return {
            item,
            ok: false,
            mappedStory: {
              storyId: item.jira_story_id,
              status: 'failed',
              message: humanizeFetchError(e.message),
              features: [],
              test_count: 0,
            },
            flat: [],
            scCount: 0,
            stCount: 0,
            qaReuseSummary: null,
          };
        }
      };

      const runOne = async (item) => {
        const key = String(item.jira_story_id);
        if (smartDbMerge && fromDbKeys && fromDbKeys.has(key)) {
          const p = dbPreflight.find((x) => x.key === key);
          const rows = Array.isArray(p?.test_cases) ? p.test_cases : [];
          return runOrchestrateOnly(item, {
            issue_key: key,
            qa_merge_saved_tests: true,
            db_test_case_rows: rows.length ? rows : undefined,
          });
        }
        if (fromDbKeys && fromDbKeys.has(key)) {
          try {
            const orch = await jsonRequest(apiUrl('/api/qa/materialize-tests-from-db'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                session_id: sessionId,
                story_id: key,
                issue_key: key,
              }),
              signal,
            });
            const files = Array.isArray(orch?.output?.files) ? orch.output.files : [];
            if (files.length) {
              return mapOutputFilesToRunResult(item, files, { qaReuseSummary: null });
            }
          } catch (e) {
            if (e?.name === 'AbortError') throw e;
          }
          return runOrchestrateOnly(item, null);
        }

        return runOrchestrateOnly(item, null);
      };

      let results;
      try {
        results = await Promise.all(items.map((item) => runOne(item)));
      } catch (e) {
        if (e?.name === 'AbortError' || (e && e.name === 'AbortError')) {
          if (!generateCancelledRef.current) {
            setGenerateStatus({ message: 'Generation cancelled.', type: 'error' });
          }
          return;
        }
        throw e;
      }
      parallelBatchAwaitingAllRef.current = false;
      if (generateCancelledRef.current) return;
      const epicMap = new Map();
      const flatAll = [];
      let scenarioCount = 0;
      let stepCount = 0;
      for (const r of results) {
        const eid = r.item.epic_id || 'UNASSIGNED';
        if (!epicMap.has(eid)) epicMap.set(eid, []);
        epicMap.get(eid).push(r.mappedStory);
        r.flat.forEach((f) => flatAll.push(f));
        scenarioCount += r.scCount;
        stepCount += r.stCount;
      }
      setBulkHierarchy(
        Array.from(epicMap.entries()).map(([epicId, stories]) => ({ epicId, stories }))
      );
      setFeatures(flatAll);
      setStats({
        features: flatAll.length,
        scenarios: scenarioCount,
        steps: stepCount,
      });
      const failed = results.filter((x) => !x.ok).length;
      if (failed > 0) {
        const hints = results
          .filter((x) => !x.ok)
          .map((r) => `${r.item.jira_story_id}: ${r.mappedStory?.message || 'unknown error'}`);
        const hintStr = hints.length ? ` ${hints.slice(0, 4).join(' · ')}` : '';
        setGenerateStatus({
          message: `Finished: ${failed} of ${results.length} failed.${hintStr}`,
          type: 'error',
        });
      } else if (loadSavedOnly || useSavedTestsUi) {
        closeOrchestrationStream();
        const reuseAgg = results.reduce(
          (a, r) => {
            const s = r.qaReuseSummary;
            const ru =
              s && typeof s.reused_scenarios === 'number' ? s.reused_scenarios : s?.reused;
            const ne = s && typeof s.new_scenarios === 'number' ? s.new_scenarios : s?.new;
            if (typeof ru === 'number') a.reused += ru;
            if (typeof ne === 'number') a.new += ne;
            return a;
          },
          { reused: 0, new: 0 }
        );
        if (smartDbMerge && reuseAgg.reused + reuseAgg.new > 0) {
          setReuseSummaryBanner(reuseAgg);
        } else {
          setReuseSummaryBanner(null);
        }
        setGenerateStatus(null);
        setActiveSection('test-cases');
      } else {
        setGenerateStatus({ message: 'Generation complete!', type: 'success' });
      }
    } catch (error) {
      if (error?.name !== 'AbortError' && !generateCancelledRef.current) {
        setGenerateStatus({ message: error.message || 'Generation failed.', type: 'error' });
      }
    } finally {
      parallelBatchAwaitingAllRef.current = false;
      closeOrchestrationStream();
    }
  };

  const handleGenerate = async () => {
    if (!jiraStory || jiraStory.length === 0) {
      setGenerateStatus({ message: 'Select at least one story before generating tests.', type: 'error' });
      return;
    }

    const items = jiraStory.map((storyKey) => {
      const storyData = (jiraStories || []).find((item) => item.key === storyKey) || {};
      const resolvedTestingUrl = (storyTestUrls?.[storyKey] || testUrl || '').trim();
      return {
        jira_story_id: storyData.key || storyKey,
        jira_internal_id: storyData.id || null,
        key: storyData.key || storyKey,
        id: storyData.id || null,
        summary: storyData.summary || null,
        description: storyData.description || null,
        epic_id: storyData.epic_key || null,
        status: storyData.status || null,
        priority: storyData.priority || null,
        labels: storyData.labels || [],
        assignee: storyData.assignee || null,
        reporter: storyData.reporter || null,
        created: storyData.created || null,
        updated: storyData.updated || null,
        issue_type: storyData.issue_type || null,
        acceptance_criteria: storyData.acceptance_criteria || null,
        testing_url: resolvedTestingUrl,
      };
    });

    const missingUrl = items.find((item) => !item.testing_url);
    if (missingUrl) {
      setGenerateStatus({ message: `Testing URL is required for story ${missingUrl.jira_story_id}.`, type: 'error' });
      return;
    }

    const issueKeys = items.map((it) => String(it.jira_story_id));
    const preflight = await Promise.all(
      issueKeys.map(async (issueKey) => {
        try {
          const data = await jsonRequest(
            apiUrl(`/api/jira/issue/${encodeURIComponent(issueKey)}/test_cases`)
          );
          const list = Array.isArray(data?.test_cases) ? data.test_cases : [];
          const materializableCount = countMaterializableDbTestCases(list);
          return {
            key: issueKey,
            test_cases: list,
            count: list.length,
            materializableCount,
            fetchError: null,
          };
        } catch (e) {
          return {
            key: issueKey,
            test_cases: [],
            count: 0,
            materializableCount: 0,
            fetchError: e.message || 'Request failed',
          };
        }
      })
    );

    const hasCached = preflight.some((p) => (p.materializableCount || 0) > 0);
    if (hasCached) {
      setDbReuseModal({ items, preflight });
      return;
    }

    await runGenerateCore(items, null);
  };

  const handleDbReuseModalRegenerate = () => {
    if (!dbReuseModal) return;
    const { items } = dbReuseModal;
    setDbReuseModal(null);
    runGenerateCore(items, null);
  };

  const handleDbReuseModalUseSaved = () => {
    if (!dbReuseModal) return;
    const { items, preflight } = dbReuseModal;
    setDbReuseModal(null);
    const fromDbKeys = new Set(
      preflight
        .filter((p) => (p.materializableCount || 0) > 0 && !p.fetchError)
        .map((p) => p.key)
    );
    const everyStoryUsesDb =
      items.length > 0 && items.every((it) => fromDbKeys.has(String(it.jira_story_id)));
    runGenerateCore(items, fromDbKeys, {
      loadSavedOnly: everyStoryUsesDb,
      useSavedTestsUi: true,
      smartDbMerge: true,
      dbPreflight: preflight,
    });
  };

  const handleDbReuseModalClose = () => {
    setDbReuseModal(null);
  };

  /** Materialize .feature files from Postgres for selected stories, hydrate UI, go to Test Cases (no file download). */
  const handleReuseTestCasesFromDb = async () => {
    if (!jiraStory || jiraStory.length === 0) {
      setGenerateStatus({
        message: 'Select at least one story before reusing tests from the database.',
        type: 'error',
      });
      return;
    }

    const items = jiraStory.map((storyKey) => {
      const storyData = (jiraStories || []).find((item) => item.key === storyKey) || {};
      const resolvedTestingUrl = (storyTestUrls?.[storyKey] || testUrl || '').trim();
      return {
        jira_story_id: storyData.key || storyKey,
        jira_internal_id: storyData.id || null,
        key: storyData.key || storyKey,
        id: storyData.id || null,
        summary: storyData.summary || null,
        description: storyData.description || null,
        epic_id: storyData.epic_key || null,
        status: storyData.status || null,
        priority: storyData.priority || null,
        labels: storyData.labels || [],
        assignee: storyData.assignee || null,
        reporter: storyData.reporter || null,
        created: storyData.created || null,
        updated: storyData.updated || null,
        issue_type: storyData.issue_type || null,
        acceptance_criteria: storyData.acceptance_criteria || null,
        testing_url: resolvedTestingUrl,
      };
    });

    const missingUrl = items.find((item) => !item.testing_url);
    if (missingUrl) {
      setGenerateStatus({
        message: `Testing URL is required for story ${missingUrl.jira_story_id}.`,
        type: 'error',
      });
      return;
    }

    setReuseSummaryBanner(null);
    setCanDownloadReport(false);
    setReportData(null);
    setTestOutput({ stdout: '', stderr: '' });
    setGenerateStatus({
      message: 'Loading tests from database…',
      type: 'loading',
      loadFromDbOnly: true,
      orchestrationSteps: null,
    });

    try {
      const results = [];
      for (const item of items) {
        const key = String(item.jira_story_id);
        const orch = await jsonRequest(apiUrl('/api/qa/materialize-tests-from-db'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: sessionId,
            story_id: key,
            issue_key: key,
          }),
        });
        const files = Array.isArray(orch?.output?.files) ? orch.output.files : [];
        if (files.length === 0) {
          throw new Error(`No feature files returned for ${key}.`);
        }
        results.push(mapOutputFilesToRunResult(item, files, { qaReuseSummary: null }));
      }

      const epicMap = new Map();
      const flatAll = [];
      let scenarioCount = 0;
      let stepCount = 0;
      for (const r of results) {
        const eid = r.item.epic_id || 'UNASSIGNED';
        if (!epicMap.has(eid)) epicMap.set(eid, []);
        epicMap.get(eid).push(r.mappedStory);
        r.flat.forEach((f) => flatAll.push(f));
        scenarioCount += r.scCount;
        stepCount += r.stCount;
      }
      setBulkHierarchy(
        Array.from(epicMap.entries()).map(([epicId, stories]) => ({ epicId, stories }))
      );
      setFeatures(flatAll);
      setStats({
        features: flatAll.length,
        scenarios: scenarioCount,
        steps: stepCount,
      });

      setGenerateStatus(null);
      setActiveSection('test-cases');
    } catch (e) {
      setGenerateStatus({
        message: humanizeFetchError(e.message || 'Failed to load tests from database.'),
        type: 'error',
      });
    }
  };

  // Save Details → Xray flow (header button triggers this modal)
  const [savePhase, setSavePhase] = useState(null);
  const [saveErrorMsg, setSaveErrorMsg] = useState('');

  // Advance phase when uploadStatus changes (only while a save flow is active)
  useEffect(() => {
    if (!savePhase) return;

    if (savePhase === 'saving-db') {
      if (uploadStatus?.type === 'success') {
        setUploadStatus(null);
        setSavePhase('prompt-xray');
      } else if (uploadStatus?.type === 'error') {
        setSaveErrorMsg(uploadStatus.message || 'Save failed.');
        setSavePhase('db-error');
      }
    } else if (savePhase === 'uploading-xray') {
      if (uploadStatus?.type === 'success') {
        setUploadStatus(null);
        setSavePhase('xray-success');
      } else if (uploadStatus?.type === 'error') {
        setSaveErrorMsg(uploadStatus.message || 'Xray upload failed.');
        setSavePhase('xray-error');
      }
    }
  }, [uploadStatus, savePhase, setUploadStatus]);

  const handleSaveDetails = () => {
    setSaveErrorMsg('');
    setSavePhase('saving-db');
    handleUploadDb();
  };

  const handleXrayFromModal = () => {
    setSaveErrorMsg('');
    setSavePhase('uploading-xray');
    handleUploadXray();
  };

  const handleCloseSaveModal = () => {
    setSavePhase(null);
    setSaveErrorMsg('');
    setUploadStatus(null);
  };

  const isSaveModalOpen = savePhase !== null;

  const handleCancelGenerate = () => {
    generateCancelledRef.current = true;
    closeOrchestrationStream();
    if (generateAbortControllerRef.current) {
      generateAbortControllerRef.current.abort();
    }
    if (bulkPollIntervalRef.current) {
      window.clearInterval(bulkPollIntervalRef.current);
      bulkPollIntervalRef.current = null;
    }
    setGenerateStatus(null);
    setDbReuseModal(null);
  };

  const handleEpicScopeChange = useCallback((epicId) => {
    setTestCasesEpicScopeId(epicId != null && epicId !== '' ? String(epicId) : null);
  }, []);
  const handleRunTests = async () => {
    const storyIdsFromBulk = bulkHierarchy.flatMap((epic) =>
      (epic.stories || [])
        .filter((story) => story.status === 'completed')
        .map((story) => story.storyId)
    );
    const uniqueStoryIds = Array.from(new Set(storyIdsFromBulk.length > 0 ? storyIdsFromBulk : [storyId].filter(Boolean)));

    if (uniqueStoryIds.length === 0) {
      setRunStatus({ message: 'No generated stories found to execute.', type: 'error' });
      return;
    }

    setRunStatus({ message: 'Running tests...', type: 'loading' });
    setTestOutput({ stdout: '', stderr: '' });
    setReportData(null);
    setCanDownloadReport(false);

    try {
      const run = await jsonRequest(apiUrl('/api/qa/run-tests'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task_id: taskId || undefined,
          api_base_url: testUrl,
          session_id: sessionId,
          story_id: uniqueStoryIds[0] || undefined,
        }),
      });
      setTestOutput({
        stdout: run.stdout || '',
        stderr: run.stderr || '',
      });
      const returncode = typeof run.returncode === 'number' ? run.returncode : -1;
      let reportList = [];
      let reportLoadError = '';
      try {
        const reportResp = await fetch(
          apiUrl(`/api/qa/reports/latest?session_id=${encodeURIComponent(sessionId)}`)
        );
        if (reportResp.ok) {
          const reportJson = await reportResp.json();
          reportList = getBehaveFeatureList(reportJson);
          setReportData(reportList);
          setCanDownloadReport(true);
        } else {
          const errText = (await reportResp.text().catch(() => '')) || reportResp.statusText;
          reportLoadError = errText ? `Report: ${errText}` : 'Report: not found';
          setReportData(null);
        }
      } catch (e) {
        setReportData(null);
        reportLoadError = e?.message || 'Report fetch failed';
      }
      if (reportList.length > 0) {
        setBulkHierarchy((prev) => mergeTestExecutionIntoHierarchy(prev, reportList));
      } else if (reportLoadError) {
        setBulkHierarchy((prev) => mergeTestExecutionIntoHierarchy(prev, []));
      }
      let epicForSummary =
        (testCasesEpicScopeId &&
          bulkHierarchy.find(
            (e) => String(e.epicId ?? e.epic_id ?? e.epic_key ?? e.key ?? '') === String(testCasesEpicScopeId)
          )) ||
        null;
      if (!epicForSummary && Array.isArray(bulkHierarchy) && bulkHierarchy.length > 0) {
        epicForSummary = bulkHierarchy[0];
      }
      const summaryReportList = filterBehaveFeaturesForEpic(reportList, epicForSummary);
      const st = aggregateScenarioStats(
        summaryReportList.length > 0 ? summaryReportList : reportList
      );
      const runOk = returncode === 0;
      const summaryParts = [
        st.total > 0
          ? `${st.passed} passed, ${st.failed} failed`
          : 'No scenario results in report (check features / Behave output)',
        reportLoadError,
      ].filter(Boolean);
      const runSuccess =
        runOk && st.failed === 0 && !reportLoadError;
      setRunStatus({
        type: runSuccess ? 'success' : 'error',
        message: [runOk ? 'Behave finished' : `Behave exited with code ${returncode}`, ...summaryParts].join('. '),
        returncode,
        passed: st.passed,
        failed: st.failed,
        total: st.total,
      });
    } catch (e) {
      setRunStatus({ message: e.message || 'Error running tests.', type: 'error' });
    }
  };

  const completeEntryTarget = (mode) => {
    if (mode !== 'backend') return;
    try {
      sessionStorage.setItem('qa_agent_test_target', 'backend');
    } catch (_) {
      /* ignore */
    }
    setTestUrl('http://localhost:4000');
    setEntryStep('done');
  };

  if (entryStep !== 'done') {
    return (
      <>
        <GlowOrbs />
        <EntryGate
          step={entryStep}
          onPickTarget={completeEntryTarget}
          onJiraOAuth={() => {
            window.location.replace(bffAbsoluteUrl('/api/qa/jira/login'));
          }}
        />
      </>
    );
  }

  return (
    <>
      <GlowOrbs />
      <motion.header 
        className="app-header"
        initial={{ y: -100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.6, ease: [0.25, 0.46, 0.45, 0.94] }}
      >
        <div className="header-left">
          <motion.img 
            src="https://phtnai-code-convertor-ui-dev.wonderfulmeadow-636ac82e.centralus.azurecontainerapps.io/logo.png" 
            alt="Logo" 
            className="app-header-logo"
            whileHover={{ scale: 1.05 }}
            transition={{ duration: 0.2 }}
          />
        </div>
        <div className="app-header-content">
          <motion.div 
            className="app-logo"
            animate={{ 
              textShadow: [
                '0 0 20px rgba(210, 166, 87, 0.5)',
                '0 0 40px rgba(210, 166, 87, 0.8)',
                '0 0 20px rgba(210, 166, 87, 0.5)'
              ]
            }}
            transition={{ duration: 2, repeat: Infinity }}
          >
            <ZapIcon />
          </motion.div>
          <div className="app-title">
            <motion.h1
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.3, duration: 0.5 }}
            >
              QA Agent
            </motion.h1>
            <motion.p 
              className="app-subtitle"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.5, duration: 0.5 }}
            >
              AI-Powered Test Automation
            </motion.p>
          </div>
        </div>
        <div className="header-right">
          <motion.button
            type="button"
            className="entry-sign-out"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.55 }}
            onClick={() => {
              try {
                sessionStorage.removeItem('qa_agent_user');
                sessionStorage.removeItem('qa_agent_test_target');
                window.localStorage.removeItem('jira_access_token');
              } catch (_) {
                /* ignore */
              }
              setAccessToken(null);
              prevEntryStepRef.current = null;
              setEntryStep('login');
              setTestUrl('http://localhost:4000');
              try {
                const p = window.location.pathname || '/';
                window.history.replaceState({ qaGa: 'login' }, document.title, p);
              } catch (_) {
                /* ignore */
              }
            }}
          >
            Sign out
          </motion.button>
          <motion.div 
            className="header-badge"
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ delay: 0.7, type: "spring" }}
          >
            <span className="badge-dot"></span>
            <span>Online</span>
          </motion.div>
        </div>
      </motion.header>
      <div className="app-wrapper">
        <motion.button
          className="sidebar-toggle-edge"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          aria-label="Toggle sidebar"
          title="Toggle sidebar"
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.95 }}
        >
          <motion.span 
            className="chevron-icon"
            animate={{ rotate: sidebarOpen ? 180 : 0 }}
            transition={{ duration: 0.3 }}
          >
            ›
          </motion.span>
        </motion.button>
        <motion.aside 
          className={`sidebar ${sidebarOpen ? 'open' : 'closed'}`}
          initial={{ x: -100, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.2 }}
        >
          <div className="sidebar-section">
            <nav className="sidebar-menu">
              <StaggerContainer className="sidebar-menu-list">
                <StaggerItem>
                  <motion.button 
                    className={`sidebar-menu-item ${activeSection === 'apis' ? 'active' : ''}`}
                    onClick={() => setActiveSection('apis')}
                    whileHover={{ x: 4 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <span className="menu-icon"><JiraIcon /></span>
                    <span className="menu-label">Jira Details</span>
                    {activeSection === 'apis' && (
                      <motion.div 
                        className="active-indicator"
                        layoutId="activeIndicator"
                        transition={{ type: "spring", stiffness: 500, damping: 30 }}
                      />
                    )}
                  </motion.button>
                </StaggerItem>

                <StaggerItem>
                  <motion.button 
                    className={`sidebar-menu-item ${activeSection === 'test-cases' ? 'active' : ''}`}
                    onClick={() => setActiveSection('test-cases')}
                    whileHover={{ x: 4 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <span className="menu-icon"><TestCasesIcon /></span>
                    <span className="menu-label">Test Cases</span>
                    {activeSection === 'test-cases' && (
                      <motion.div 
                        className="active-indicator"
                        layoutId="activeIndicator"
                        transition={{ type: "spring", stiffness: 500, damping: 30 }}
                      />
                    )}
                  </motion.button>
                </StaggerItem>

                <StaggerItem>
                  <motion.button 
                    className={`sidebar-menu-item ${activeSection === 'dashboard' ? 'active' : ''}`}
                    onClick={() => setActiveSection('dashboard')}
                    whileHover={{ x: 4 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <span className="menu-icon"><DashboardIcon /></span>
                    <span className="menu-label">Dashboard</span>
                    {activeSection === 'dashboard' && (
                      <motion.div 
                        className="active-indicator"
                        layoutId="activeIndicator"
                        transition={{ type: "spring", stiffness: 500, damping: 30 }}
                      />
                    )}
                  </motion.button>
                </StaggerItem>
              </StaggerContainer>
            </nav>
          </div>
        </motion.aside>
        <div className="main-content">
          <AnimatePresence mode="wait">
          {activeSection === 'apis' && (
            <motion.div
              key="apis"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.3 }}
              className="section-animate-wrapper"
            >
              <InputSection
                accessToken={accessToken}
                setAccessToken={setAccessToken}
                fileContent={fileContent}
                setFileContent={setFileContent}
                uploadStatus={uploadStatus}
                setUploadStatus={setUploadStatus}
                jiraIssueKey={jiraIssueKey}
                setJiraIssueKey={setJiraIssueKey}
                jiraDescription={jiraDescription}
                setJiraDescription={setJiraDescription}
                jiraSummary={jiraSummary}
                setJiraSummary={setJiraSummary}
                setJiraBaseUrl={setJiraBaseUrl}
                jiraProject={jiraProject}
                setJiraProject={setJiraProject}
                jiraEpic={jiraEpic}
                setJiraEpic={setJiraEpic}
                jiraStory={jiraStory}
                setJiraStory={setJiraStory}
                jiraStories={jiraStories}
                setJiraStories={setJiraStories}
                storyTestUrls={storyTestUrls}
                setStoryTestUrls={setStoryTestUrls}
                handleGenerate={handleGenerate}
                generateStatus={generateStatus}
              />
              <GeneratePanel
                testUrl={testUrl}
                setTestUrl={setTestUrl}
                generateStatus={generateStatus}
                setGenerateStatus={setGenerateStatus}
                handleGenerate={handleGenerate}
                handleCancelGenerate={handleCancelGenerate}
                onGenerationComplete={() => setActiveSection('test-cases')}
                handleReuseTestCasesFromDb={handleReuseTestCasesFromDb}
                hasStoriesSelected={Array.isArray(jiraStory) && jiraStory.length > 0}
              />
              {dbReuseModal && (
                <ModalPortal>
                  <div className="modal-overlay" role="dialog" aria-modal="true">
                    <div className="modal db-reuse-modal">
                      <h3>Saved tests in database</h3>
                      <p className="modal-message">
                        Saved tests can be reused from the database. &quot;Use saved tests&quot; checks coverage with
                        the LLM, reuses matching intents, and generates only what is missing. Stories without
                        restorable rows still run the full agent.
                      </p>
                      <ul className="db-reuse-story-list">
                        {dbReuseModal.items.map((it) => {
                          const p = dbReuseModal.preflight.find(
                            (x) => x.key === String(it.jira_story_id)
                          );
                          return (
                            <li key={it.jira_story_id}>
                              <div className="db-reuse-story-line">
                                <strong>{it.jira_story_id}</strong>
                                {p?.fetchError ? (
                                  <span className="db-reuse-meta"> — could not check DB ({p.fetchError})</span>
                                ) : (
                                  <span className="db-reuse-meta">
                                    {' '}
                                    — {p?.materializableCount || 0} restorable from DB
                                    {(p?.count || 0) > (p?.materializableCount || 0)
                                      ? ` (${p.count} total in DB; some lack method/endpoint and will regenerate if needed)`
                                      : p?.count
                                        ? ` (${p.count} saved)`
                                        : ''}
                                  </span>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                      <div className="modal-buttons db-reuse-modal-actions">
                        <button type="button" className="modal-btn cancel" onClick={handleDbReuseModalClose}>
                          Cancel
                        </button>
                        <button type="button" className="modal-btn cancel" onClick={handleDbReuseModalUseSaved}>
                          Use saved tests
                        </button>
                        <button type="button" className="modal-btn ok gold-btn" onClick={handleDbReuseModalRegenerate}>
                          Regenerate
                        </button>
                      </div>
                    </div>
                  </div>
                </ModalPortal>
              )}
            </motion.div>
          )}

          {activeSection === 'dashboard' && (
            <motion.div
              key="dashboard"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.3 }}
              className="section-container dashboard-section"
            >
              <div className="dashboard-header-row">
                <h2>Dashboard</h2>
                <div className="dashboard-time-range-wrap">
                  <label htmlFor="dashboard-execution" className="dashboard-time-range-label">Test execution</label>
                  <select
                    id="dashboard-execution"
                    className="dashboard-time-range-select"
                    value={selectedExecutionUid}
                    onChange={(e) => setSelectedExecutionUid(e.target.value)}
                    disabled={dashboardExecutions.length === 0 || dashboardLoading}
                  >
                    {dashboardExecutions.length === 0 ? (
                      <option value="">No executions</option>
                    ) : (
                      dashboardExecutions.map((execution) => {
                        const labelParts = [execution.execution_uid];
                        if (execution.jira_issue_key) {
                          labelParts.push(execution.jira_issue_key);
                        }
                        return (
                          <option key={execution.execution_uid} value={execution.execution_uid}>
                            {labelParts.join(' • ')}
                          </option>
                        );
                      })
                    )}
                  </select>
                </div>
              </div>
              {dashboardError && <p className="chart-empty-state">{dashboardError}</p>}
              {!dashboardError && dashboardExecutions.length === 0 && (
                <p className="chart-empty-state">No test executions found.</p>
              )}
              {!dashboardError && dashboardExecutions.length > 0 && !selectedExecutionUid && (
                <p className="chart-empty-state">Select a test execution to view dashboard results.</p>
              )}
              <StaggerContainer className="dashboard-stats-grid">
                <StaggerItem>
                  <motion.div className="dashboard-card" whileHover={{ scale: 1.03, y: -5 }}>
                    <h3>Total Tests</h3>
                    <motion.p 
                      className="dashboard-value"
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: 0.2, type: "spring" }}
                    >{cards.total_tests || '0'}</motion.p>
                  </motion.div>
                </StaggerItem>
                <StaggerItem>
                  <motion.div className="dashboard-card" whileHover={{ scale: 1.03, y: -5 }}>
                    <h3>Test Scenarios</h3>
                    <motion.p 
                      className="dashboard-value"
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: 0.3, type: "spring" }}
                    >{cards.test_scenarios || '0'}</motion.p>
                  </motion.div>
                </StaggerItem>
                <StaggerItem>
                  <motion.div className="dashboard-card" whileHover={{ scale: 1.03, y: -5 }}>
                    <h3>Test Steps</h3>
                    <motion.p 
                      className="dashboard-value"
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: 0.4, type: "spring" }}
                    >{cards.test_steps || '0'}</motion.p>
                  </motion.div>
                </StaggerItem>
                <StaggerItem>
                  <motion.div className="dashboard-card success-card" whileHover={{ scale: 1.03, y: -5 }}>
                    <h3>Success Rate</h3>
                    <motion.p 
                      className="dashboard-value"
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: 0.5, type: "spring" }}
                    >{passRate}%</motion.p>
                  </motion.div>
                </StaggerItem>
              </StaggerContainer>

              <StaggerContainer className="charts-wrapper" staggerDelay={0.15}>
                <StaggerItem>
                  <motion.div className="chart-card" whileHover={{ borderColor: 'rgba(210, 166, 87, 0.5)' }}>
                    <div className="chart-header">
                      <h3>Test Status Distribution</h3>
                      <span className="chart-meta">{totalTests} tests</span>
                    </div>
                    <div className="chart-body">
                      <TestDistributionChart data={chartData} />
                    </div>
                  </motion.div>
                </StaggerItem>
                <StaggerItem>
                  <motion.div className="chart-card" whileHover={{ borderColor: 'rgba(210, 166, 87, 0.5)' }}>
                    <div className="chart-header">
                      <h3>Results by Feature</h3>
                      <span className="chart-meta">{chartData.length} features</span>
                    </div>
                    <div className="chart-body">
                      <TestExecutionChart data={chartData} />
                    </div>
                  </motion.div>
                </StaggerItem>
                <StaggerItem>
                  <motion.div className="chart-card" whileHover={{ borderColor: 'rgba(210, 166, 87, 0.5)' }}>
                    <div className="chart-header">
                      <h3>Test cases by status</h3>
                      <span className="chart-meta">{totalTests} test cases</span>
                    </div>
                    <div className="chart-body">
                      <TestCaseStatusChart data={testCaseStatusData} />
                    </div>
                  </motion.div>
                </StaggerItem>
                <StaggerItem>
                  <motion.div className="chart-card" whileHover={{ borderColor: 'rgba(210, 166, 87, 0.5)' }}>
                    <div className="chart-header">
                      <h3>Test cases by HTTP method</h3>
                      <span className="chart-meta">{totalTests} test cases</span>
                    </div>
                    <div className="chart-body">
                      <TestCaseMethodChart data={testCaseMethodData} />
                    </div>
                  </motion.div>
                </StaggerItem>
              </StaggerContainer>
            </motion.div>
          )}

          {activeSection === 'test-cases' && (
            <motion.div
              key="test-cases"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.3 }}
              className="section-container test-cases-section"
            >
              <div className="section-header-row">
                <h2>Test Cases</h2>
                <div className="action-buttons">
                  <div className="button-group">
                    <motion.button
                      className="action-btn run-btn"
                      onClick={handleRunTests}
                      disabled={! (features && features.length > 0)}
                      title={!(features && features.length > 0) ? 'Generate test cases first before executing tests' : ''}
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                    >
                      Execute Tests
                    </motion.button>
                  </div>
                  <div className="button-group">
                    <motion.button
                      className="action-btn upload-db-btn"
                      onClick={handleSaveDetails}
                      disabled={! (reportData !== null || (testOutput && (testOutput.stdout !== '' || testOutput.stderr !== '')))}
                      title={!(reportData !== null || (testOutput && (testOutput.stdout !== '' || testOutput.stderr !== ''))) ? 'Execute tests first before saving details' : ''}
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                    >
                      Save Details
                    </motion.button>
                  </div>
                </div>
              </div>

              {reuseSummaryBanner && reuseSummaryBanner.reused + reuseSummaryBanner.new > 0 && (
                <div className="reuse-summary-banner" role="status">
                  <span>
                    Scenarios reused from DB: <strong>{reuseSummaryBanner.reused.toLocaleString()}</strong>
                    {' · '}
                    Newly generated scenarios: <strong>{reuseSummaryBanner.new.toLocaleString()}</strong>
                  </span>
                  <button
                    type="button"
                    className="reuse-summary-banner-dismiss"
                    onClick={() => setReuseSummaryBanner(null)}
                    aria-label="Dismiss reuse summary"
                  >
                    ×
                  </button>
                </div>
              )}

              {isSaveModalOpen && (
                <ModalPortal>
                  <div className="modal-overlay" role="dialog" aria-modal="true">
                    <div className="modal">
                      {savePhase === 'saving-db' && (
                        <>
                          <h3><span className="gold-text">Saving details...</span></h3>
                          <p className="modal-message">Pushing test data to database.</p>
                          <div className="modal-buttons">
                            <button className="modal-btn cancel" onClick={handleCloseSaveModal}>Cancel</button>
                          </div>
                        </>
                      )}

                      {savePhase === 'db-error' && (
                        <>
                          <h3>Save failed</h3>
                          <p className="modal-message">{saveErrorMsg}</p>
                          <div className="modal-buttons">
                            <button className="modal-btn ok" onClick={handleCloseSaveModal}>OK</button>
                          </div>
                        </>
                      )}

                      {savePhase === 'prompt-xray' && (
                        <>
                          <h3><span className="success-text">Details saved!</span></h3>
                          <p className="modal-message">Would you also like to upload the results to Jira Xray?</p>
                          <div className="modal-buttons">
                            <button className="modal-btn cancel" onClick={handleCloseSaveModal}>Not now</button>
                            <button className="modal-btn ok gold-btn" onClick={handleXrayFromModal}>Upload to Xray</button>
                          </div>
                        </>
                      )}

                      {savePhase === 'uploading-xray' && (
                        <>
                          <h3><span className="gold-text">Uploading to Jira Xray...</span></h3>
                          <p className="modal-message">Uploading test results to Jira Xray.</p>
                          <div className="modal-buttons">
                            <button className="modal-btn cancel" onClick={handleCloseSaveModal}>Cancel</button>
                          </div>
                        </>
                      )}

                      {savePhase === 'xray-success' && (
                        <>
                          <h3><span className="success-text">Upload successful</span></h3>
                          <p className="modal-message">Test results have been uploaded to Jira Xray.</p>
                          <div className="modal-buttons">
                            <button className="modal-btn ok gold-btn" onClick={handleCloseSaveModal}>Done</button>
                          </div>
                        </>
                      )}

                      {savePhase === 'xray-error' && (
                        <>
                          <h3>Xray upload failed</h3>
                          <p className="modal-message">{saveErrorMsg}</p>
                          <div className="modal-buttons">
                            <button className="modal-btn ok" onClick={handleCloseSaveModal}>OK</button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </ModalPortal>
              )}

              <TestCasesSection
                features={features}
                bulkHierarchy={bulkHierarchy}
                reportData={reportData}
                stats={stats}
                testOutput={testOutput}
                runStatus={runStatus}
                setRunStatus={setRunStatus}
                handleRunTests={handleRunTests}
                handleUploadDb={handleUploadDb}
                handleUploadXray={handleUploadXray}
                uploadStatus={uploadStatus}
                setUploadStatus={setUploadStatus}
                jiraIssueKey={jiraIssueKey}
                jiraSummary={jiraSummary}
                jiraDescription={jiraDescription}
                jiraBaseUrl={jiraBaseUrl}
                canDownloadReport={canDownloadReport}
                sessionId={sessionId}
                storyId={storyId}
                onFeatureContentSaved={handleFeatureContentSaved}
                showActions={false}
                onEpicScopeChange={handleEpicScopeChange}
              />
            </motion.div>
          )}

          {activeSection === 'settings' && (
            <motion.div
              key="settings"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.3 }}
              className="section-container settings-section"
            >
              <h2>Settings</h2>
              <div className="settings-content">
                <p>Application settings and preferences coming soon...</p>
              </div>
            </motion.div>
          )}
          </AnimatePresence>
        </div>
      </div>
    </>
  );
}

export default App;
