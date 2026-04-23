import React, { useEffect, useState } from 'react';
import { apiUrl } from '../apiBase';
import TestCaseListPopup from './TestCaseListPopup';

function JiraIssueDetail({ issue, loading, error, testCases: incomingTestCases, onClear }) {
  const [showTC, setShowTC] = useState(false);
  const [tcLoading, setTcLoading] = useState(false);
  const [tcError, setTcError] = useState(null);
  const [testCases, setTestCases] = useState([]);

  // If the parent provided prefetched test cases, use them and auto-open when non-empty
  useEffect(() => {
    if (incomingTestCases !== undefined) {
      setTestCases(incomingTestCases || []);
      if (Array.isArray(incomingTestCases) && incomingTestCases.length > 0) {
        setShowTC(true);
      }
    }
  }, [incomingTestCases]);

  const fetchTestCases = async () => {
    if (!issue || !issue.key) return;
    setTcLoading(true);
    setTcError(null);
    try {
      const resp = await fetch(apiUrl(`/api/jira/issue/${issue.key}/test_cases`));
      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(text || resp.statusText);
      }
      const data = await resp.json();
      setTestCases(data.test_cases || []);
      setShowTC(true);
    } catch (err) {
      setTcError(String(err));
    } finally {
      setTcLoading(false);
    }
  };
  if (!issue && !loading && !error) return null;

  return (
    <div className="jira-issue-detail">
      {loading && !issue && (
        <div className="jira-loading">
          <span className="jira-loading-dot" />
          <span className="jira-loading-dot" />
          <span className="jira-loading-dot" />
          <span style={{ marginLeft: 10, color: '#aaa', fontSize: '0.9em' }}>Fetching Jira issue...</span>
        </div>
      )}
      {error && (
        <div className="jira-error">
          <span className="jira-error-icon">⚠</span> {error}
        </div>
      )}
      {issue && (
        <div className="jira-issue-content">
          <div className="jira-issue-header">
            <span className="jira-key-badge">{issue.key}</span>
            {issue.source === 'text-file' && (
              <span className="jira-source-badge">📄 Text File</span>
            )}
          </div>
          <div className="jira-field-row">
            <span className="jira-field-label">Summary</span>
            <span className="jira-field-value">{issue.summary || '—'}</span>
          </div>
          <div className="jira-field-row jira-description-row">
            <span className="jira-field-label">Description</span>
            <pre className="jira-description-text">{issue.description || '(No description)'}</pre>
          </div>
          <div className="jira-field-row">
            <button className="jira-show-tc-btn" onClick={fetchTestCases} disabled={tcLoading}>
              {tcLoading ? '⏳ Loading test cases…' : '🧪 Show Test Cases'}
            </button>
            {tcError && <div className="jira-tc-error">{tcError}</div>}
          </div>
        </div>
      )}
      {showTC && (
        <TestCaseListPopup
          testCases={testCases}
          onClose={() => setShowTC(false)}
          onClear={onClear}
        />
      )}
    </div>
  );
}

export default JiraIssueDetail;
