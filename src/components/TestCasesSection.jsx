import React, { useEffect, useState } from 'react';
import ModalPortal from './ModalPortal';
import FeaturesHierarchy from './FeaturesHierarchy';
import ResultSummary from './ResultSummary';
import AdvancedResultsView from './AdvancedResultsView';
// StoriesTable removed — using nested epics in ResultSummary
import FeaturePreview from './FeaturePreview';
import '../styles/ResultsSection.css';

// savePhase drives the Save Details → optional Xray upload flow:
// null | 'saving-db' | 'prompt-xray' | 'uploading-xray' | 'xray-success' | 'xray-error' | 'db-error'

function TestCasesSection({
  features,
  bulkHierarchy,
  reportData,
  stats,
  testOutput,
  runStatus,
  setRunStatus,
  handleRunTests,
  handleUploadDb,
  handleUploadXray,
  uploadStatus,
  setUploadStatus,
  jiraIssueKey,
  jiraSummary,
  jiraDescription,
  jiraBaseUrl,
  canDownloadReport,
  sessionId,
  storyId,
  onFeatureContentSaved
  , showActions = true
  , onEpicScopeChange
}) {
  // Run Tests modal
  const [showRunModal, setShowRunModal] = useState(false);
  const [testOutputOpen, setTestOutputOpen] = useState(false);

  useEffect(() => {
    if (runStatus && ['loading', 'error', 'success'].includes(runStatus.type)) {
      setShowRunModal(true);
    } else {
      setShowRunModal(false);
    }
  }, [runStatus]);

  const handleRunModalOk = () => {
    setRunStatus(null);
    setShowRunModal(false);
  };

  const handleRunModalCancel = () => {
    setRunStatus(null);
    setShowRunModal(false);
  };

  // Save Details → Xray flow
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

  // Show/hide the detailed features hierarchy to avoid duplicate epic/story lists
  const [showFeaturesHierarchy, setShowFeaturesHierarchy] = useState(false);

  const hasFlatFeatures = features && features.length > 0;
  const hasHierarchy = Array.isArray(bulkHierarchy) && bulkHierarchy.some((epic) => (epic.stories || []).length > 0);
  const hasResults = hasFlatFeatures || hasHierarchy;
  const canExecuteTests = hasResults;
  const canSaveDetails = reportData !== null || (testOutput && (testOutput.stdout !== '' || testOutput.stderr !== ''));

  // Feature preview state
  const [selectedStory, setSelectedStory] = useState(null);
  const handleViewStory = (story) => {
    setSelectedStory(story || null);
  };
  const handleClosePreview = () => setSelectedStory(null);

  return (
    <div className="results-section">
      {showActions && (
        <div className="action-buttons">
          <div className="button-group">
            <button
              className="action-btn run-btn"
              onClick={handleRunTests}
              disabled={!canExecuteTests}
              title={!canExecuteTests ? 'Generate test cases first before executing tests' : ''}
            >
              Execute Tests
            </button>
          </div>
          <div className="button-group">
            <button
              className="action-btn upload-db-btn"
              onClick={handleSaveDetails}
              disabled={!canSaveDetails}
              title={!canSaveDetails ? 'Execute tests first before saving details' : ''}
            >
              Save Details
            </button>
          </div>
          <div className="button-group">
            <button
              className="action-btn"
              onClick={() => setShowFeaturesHierarchy((s) => !s)}
              title="Toggle feature hierarchy view"
            >
              {showFeaturesHierarchy ? 'Hide Feature Hierarchy' : 'Show Feature Hierarchy'}
            </button>
          </div>
        </div>
      )}

      {/* Execute Tests modal */}
      {showRunModal && (
        <ModalPortal>
          <div className="modal-overlay" role="dialog" aria-modal="true">
            <div className="modal">
              <h3>
                {runStatus?.type === 'loading'
                  ? 'Running tests...'
                  : runStatus?.type === 'success'
                    ? <span className="success-text">Tests finished</span>
                    : runStatus?.type === 'error'
                      ? <span className="error-text">Tests finished with failures</span>
                      : 'Test run result'}
              </h3>
              <p className="modal-message">{runStatus?.message || 'Test run completed.'}</p>
              <div className="modal-buttons">
                {runStatus?.type === 'loading' && (
                  <button className="modal-btn cancel" onClick={handleRunModalCancel}>Cancel</button>
                )}
                {runStatus?.type !== 'loading' && (
                  <button
                    className={runStatus?.type === 'success' ? 'modal-btn ok gold-btn' : 'modal-btn ok'}
                    onClick={handleRunModalOk}
                  >OK</button>
                )}
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Save Details → Xray flow modal */}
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

      {!hasResults ? (
        <div className="test-cases-empty-state">
          <div className="empty-state-icon">🧪</div>
          <h3>No test cases yet</h3>
          <p>Generate tests from the <strong>Jira Details</strong> page to see your test cases here.</p>
        </div>
      ) : (
        <>
          {/* Advanced hierarchical results view */}
<<<<<<< HEAD
          <AdvancedResultsView stats={stats} bulkHierarchy={bulkHierarchy} reportData={reportData} sessionId={sessionId} onFeatureContentSaved={onFeatureContentSaved} onRunStory={(s)=>{ /* optional run handler */ setSelectedStory(s); }} />
=======
          <AdvancedResultsView
            stats={stats}
            bulkHierarchy={bulkHierarchy}
            reportData={reportData}
            onRunStory={(s) => {
              /* optional run handler */ setSelectedStory(s);
            }}
            onEpicScopeChange={onEpicScopeChange}
          />
>>>>>>> 859b4c159eef85d231ec355ac1a0e95e10e97a4a

          {selectedStory && (
            <FeaturePreview story={selectedStory} onClose={handleClosePreview} reportData={reportData} sessionId={sessionId} onFeatureContentSaved={onFeatureContentSaved} />
          )}

          {showFeaturesHierarchy && (
            <FeaturesHierarchy
              features={features}
              bulkHierarchy={bulkHierarchy}
              reportData={reportData}
              canDownloadReport={canDownloadReport}
              jiraIssueKey={jiraIssueKey}
              jiraSummary={jiraSummary}
              jiraDescription={jiraDescription}
              jiraBaseUrl={jiraBaseUrl}
              uploadStatus={uploadStatus}
              sessionId={sessionId}
              storyId={storyId}
            />
          )}

          <div id="testResultsSection" style={{ marginTop: '32px' }}>
            <div
              className="collapsible-header"
              role="button"
              tabIndex={0}
              aria-expanded={testOutputOpen}
              onClick={() => setTestOutputOpen((s) => !s)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setTestOutputOpen((s) => !s); }}
            >
              <span className={`collapse-icon ${testOutputOpen ? 'open' : 'closed'}`} aria-hidden="true" />
              <h2 style={{ margin: 0 }}>Test Output</h2>
            </div>
            {testOutputOpen && (
              <div className="collapsible-body">
                <pre id="testStdout">{testOutput.stdout || '(No output)'}</pre>
                <pre id="testStderr">{testOutput.stderr || '(No errors)'}</pre>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default TestCasesSection;
