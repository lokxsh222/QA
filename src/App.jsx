import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import './styles/App.css';
import './styles/Charts.css';
import InputSection from './components/InputSection';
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
import { apiUrl, newId } from './apiBase';
import {
  getBehaveFeatureList,
  aggregateScenarioStats,
  mergeTestExecutionIntoHierarchy,
} from './utils/behaveReport';
import { buildPipelineStepsForUi } from './utils/orchestrationProgress';

// Helper to call the /api/xray/upload endpoint
async function uploadXrayReport({ issueId, issueIds, sessionId }) {
  const resp = await fetch(apiUrl('/api/xray/upload'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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

async function uploadQaDataToDatabase(jiraIssueKey, sessionId) {
  const resp = await fetch(apiUrl('/api/qa/upload'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ issue_key: jiraIssueKey, session_id: sessionId })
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

function App() {
  const generateAbortControllerRef = useRef(null);
  const generateCancelledRef = useRef(false);
  const bulkPollIntervalRef = useRef(null);
  const orchestrationEventSourceRef = useRef(null);
  const orchestrationUiThrottleRef = useRef(0);
  /** True after Promise.all until finally; used so the last pipeline step keeps spinning when global SSE shows all agents done while other stories still orchestrate. */
  const parallelBatchAwaitingAllRef = useRef(false);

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
      setUploadStatus({ message: 'Pushing test data to database...', type: 'loading' });
      try {
        await uploadQaDataToDatabase(jiraIssueKey || null, sessionId);
        setUploadStatus({ message: 'Test data pushed to database successfully!', type: 'success' });
      } catch (e) {
        setUploadStatus({ message: e.message || 'Database upload failed.', type: 'error' });
      }
    };
    // Upload to Xray handler
    const handleUploadXray = async () => {
      const completedStoryIds = (bulkHierarchy || []).flatMap((epic) =>
        (epic.stories || [])
          .filter((story) => story.status === 'completed' && story.storyId)
          .map((story) => story.storyId)
      );
      const issueIds = Array.from(new Set(completedStoryIds));
      const fallbackIssueId = (jiraIssueKey || '').trim() || issueIds[0];

      if (!fallbackIssueId && issueIds.length === 0) {
        setUploadStatus({ message: 'No completed Jira stories available for upload.', type: 'error' });
        return;
      }
      setUploadStatus({ message: 'Uploading to Jira Xray...', type: 'loading' });
      try {
        const result = await uploadXrayReport({
          issueId: fallbackIssueId,
          issueIds: issueIds.length > 0 ? issueIds : undefined,
          sessionId,
        });
        setUploadStatus({ message: 'Upload successful!', type: 'success', details: result });
      } catch (e) {
        setUploadStatus({ message: e.message || 'Upload failed.', type: 'error' });
      }
    };
  const [fileContent, setFileContent] = useState('');
  const [testUrl, setTestUrl] = useState('http://localhost:4000');
  const [features, setFeatures] = useState([]);
  const [bulkHierarchy, setBulkHierarchy] = useState([]);
  const [stats, setStats] = useState({ features: '-', scenarios: '-', steps: '-' });
  const [testOutput, setTestOutput] = useState({ stdout: '', stderr: '' });
  const [reportData, setReportData] = useState(null);
  const [uploadStatus, setUploadStatus] = useState(null);
  const [generateStatus, setGenerateStatus] = useState(null);
  const [runStatus, setRunStatus] = useState(null);
  const [taskId] = useState(null);
  const [jiraIssueKey, setJiraIssueKey] = useState("");
  const [jiraDescription, setJiraDescription] = useState("");
  const [jiraSummary, setJiraSummary] = useState("");
  const [jiraBaseUrl, setJiraBaseUrl] = useState("");
  const [jiraTextFileContent, setJiraTextFileContent] = useState('');
  const [jiraTextFileName, setJiraTextFileName] = useState('');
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

    try {
      const signal = generateAbortControllerRef.current.signal;
      if (generateCancelledRef.current) return;

      const runOne = async (item) => {
        const userText = buildUserTextFromItem(item);
        try {
          const orch = await jsonRequest(apiUrl('/api/qa/orchestrate'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              request_id: newId(),
              task_id: newId(),
              thread_id: sessionId,
              session_id: sessionId,
              story_id: String(item.jira_story_id),
              api_base_url: item.testing_url,
              user_text: userText,
            }),
            signal,
          });
          const files = Array.isArray(orch?.output?.files) ? orch.output.files : [];
          const mappedFeatureFiles = [];
          let scCount = 0;
          let stCount = 0;
          const flatStory = [];
          for (const fileEntry of files) {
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
          };
        } catch (e) {
          if (e?.name === 'AbortError') throw e;
          return {
            item,
            ok: false,
            mappedStory: {
              storyId: item.jira_story_id,
              status: 'failed',
              message: e.message || 'Failed',
              features: [],
              test_count: 0,
            },
            flat: [],
            scCount: 0,
            stCount: 0,
          };
        }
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
        setGenerateStatus({
          message: `Finished: ${failed} of ${results.length} failed.`,
          type: 'error',
        });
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
  };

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
      const st = aggregateScenarioStats(reportList);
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
                jiraTextFileContent={jiraTextFileContent}
                setJiraTextFileContent={setJiraTextFileContent}
                jiraTextFileName={jiraTextFileName}
                setJiraTextFileName={setJiraTextFileName}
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
              />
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
                        if (execution.jira_test_execution_key) {
                          labelParts.push(execution.jira_test_execution_key);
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
                showActions={false}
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
