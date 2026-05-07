
import React, { useEffect, useState } from 'react';
import ModalPortal from './ModalPortal';
import GenerationAnimation from './GenerationAnimation';
import FeaturesHierarchy from './FeaturesHierarchy';
import '../styles/ResultsSection.css';
import { useMemo } from 'react';


function ResultsSection({
  features,
  reportData,
  stats,
  testOutput,
  generateStatus,
  setGenerateStatus,
  handleGenerate,
  handleCancelGenerate,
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
  canDownloadReport
}) {
  const [showModal, setShowModal] = useState(false);
  const [modalSource, setModalSource] = useState(null);

  const runSummary = useMemo(() => {
    if (!reportData || !Array.isArray(reportData)) return null;
    let featuresTotal = reportData.length;
    let featuresPassed = 0;
    let featuresFailed = 0;
    let featuresOther = 0;

    let scenariosPassed = 0;
    let scenariosFailed = 0;
    let scenariosOther = 0;

    let stepsPassed = 0;
    let stepsFailed = 0;
    let stepsOther = 0;

    reportData.forEach((feature) => {
      const scenarios = feature.elements || [];
      let featureHasFailed = false;
      let featureHasOther = false;
      scenarios.forEach((scenario) => {
        const sStatus = scenario.status || 'unknown';
        if (sStatus === 'passed') scenariosPassed++;
        else if (sStatus === 'failed') {
          scenariosFailed++;
          featureHasFailed = true;
        } else {
          scenariosOther++;
          featureHasOther = true;
        }

        const steps = scenario.steps || [];
        steps.forEach((step) => {
          const st = (step.result && step.result.status) || 'unknown';
          if (st === 'passed') stepsPassed++;
          else if (st === 'failed') stepsFailed++;
          else stepsOther++;
        });
      });

      if (featureHasFailed) featuresFailed++;
      else if (!featureHasOther) featuresPassed++;
      else featuresOther++;
    });

    return {
      features: { total: featuresTotal, passed: featuresPassed, failed: featuresFailed, other: featuresOther },
      scenarios: { total: scenariosPassed + scenariosFailed + scenariosOther, passed: scenariosPassed, failed: scenariosFailed, other: scenariosOther },
      steps: { total: stepsPassed + stepsFailed + stepsOther, passed: stepsPassed, failed: stepsFailed, other: stepsOther }
    };
  }, [reportData]);

  useEffect(() => {
    if (generateStatus && ['loading', 'error', 'success'].includes(generateStatus.type)) {
      setModalSource('generate');
      setShowModal(true);
      return;
    }
    if (runStatus && ['loading', 'error', 'success'].includes(runStatus.type)) {
      setModalSource('run');
      setShowModal(true);
      return;
    }
    if (uploadStatus && ['loading', 'error', 'success'].includes(uploadStatus.type)) {
      setModalSource('upload');
      setShowModal(true);
      return;
    }
    setModalSource(null);
    setShowModal(false);
  }, [generateStatus, runStatus, uploadStatus]);

  const handleModalOk = () => {
    if (modalSource === 'generate') setGenerateStatus(null);
    if (modalSource === 'run') setRunStatus(null);
    if (modalSource === 'upload') setUploadStatus(null);
    setShowModal(false);
    setModalSource(null);
  };

  const handleModalCancel = () => {
    if (modalSource === 'generate') {
      handleCancelGenerate();
    } else if (modalSource === 'run') {
      setRunStatus(null);
    } else if (modalSource === 'upload') {
      setUploadStatus(null);
    }
    setShowModal(false);
    setModalSource(null);
  };

  return (
    <div className="results-section">
      <div className="action-buttons">
        <div className="button-group">
          <button className="action-btn generate-btn" onClick={handleGenerate}>
            Generate Tests
          </button>
        </div>

        <div className="button-group">
          <button className="action-btn run-btn" onClick={handleRunTests}>
            Run Tests
          </button>
        </div>

        <div className="button-group">
          <button className="action-btn upload-db-btn" onClick={handleUploadDb}>
            Push Test Data to DB
          </button>
        </div>

        <div className="button-group">
          <button className="action-btn upload-xray-btn" onClick={handleUploadXray}>
            Upload to Jira Xray
          </button>
        </div>
      </div>

      {showModal && (
        <ModalPortal>
          <div className="modal-overlay" role="dialog" aria-modal="true">
            <div className="modal">
              <h3>
                {modalSource === 'generate'
                  ? generateStatus?.type === 'loading'
                    ? generateStatus?.loadFromDbOnly
                      ? (
                        <span className="gold-text">
                          {generateStatus?.message || 'Retrieving data from the DB…'}
                        </span>
                      )
                      : <span className="gold-text">Generating Tests...</span>
                    : generateStatus?.type === 'success'
                      ? <span className="success-text">Generation complete</span>
                      : 'Generation failed'
                  : modalSource === 'upload'
                    ? uploadStatus?.type === 'loading'
                      ? 'Uploading..'
                      : uploadStatus?.type === 'success'
                        ? <span className="success-text">Upload successful</span>
                        : 'Upload failed'
                    : runStatus?.type === 'loading'
                      ? 'Running tests...'
                      : runStatus?.type === 'success'
                        ? <span className="success-text">Tests finished</span>
                        : 'Test run result'}
              </h3>
              {modalSource === 'generate' && generateStatus?.type === 'loading' ? (
                <div className="modal-generate-loading">
                  {!generateStatus?.loadFromDbOnly ? (
                    <>
                      <p className="modal-message">
                        {generateStatus?.message || 'Generation in progress...'}
                      </p>
                      <GenerationAnimation steps={generateStatus?.orchestrationSteps} />
                    </>
                  ) : null}
                </div>
              ) : (
                <p className="modal-message">
                  {modalSource === 'generate'
                    ? generateStatus?.message || 'Generation in progress...'
                    : modalSource === 'upload'
                      ? uploadStatus?.message || 'Upload in progress...'
                      : runStatus?.message || 'Test run completed.'}
                </p>
              )}
              <div className="modal-buttons">
                {(modalSource === 'generate'
                  ? generateStatus?.type === 'loading'
                  : modalSource === 'upload'
                    ? uploadStatus?.type === 'loading'
                    : runStatus?.type === 'loading') && (
                  <button className="modal-btn cancel" onClick={handleModalCancel}>Cancel</button>
                )}
                {(modalSource === 'generate'
                  ? generateStatus?.type !== 'loading'
                  : modalSource === 'upload'
                    ? uploadStatus?.type !== 'loading'
                    : runStatus?.type !== 'loading') && (
                  <button
                    className={
                      (modalSource === 'generate' && generateStatus?.type === 'success') ||
                      (modalSource === 'upload' && uploadStatus?.type === 'success') ||
                      (modalSource === 'run' && runStatus?.type === 'success')
                        ? 'modal-btn ok gold-btn'
                        : 'modal-btn ok'
                    }
                    onClick={handleModalOk}
                  >OK</button>
                )}
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      <h2>Results Summary</h2>
      <div id="resultsSummary">
        <div>Features: <span id="featuresCount">{stats.features}</span></div>
        <div>Scenarios: <span id="scenariosCount">{stats.scenarios}</span></div>
        <div>Steps: <span id="stepsCount">{stats.steps}</span></div>
      </div>

      {runSummary && (
        <div id="resultsRunSummary">
          <div className="summary-column">
            <div className="summary-title">Features</div>
            <div className="summary-row"><span className="summary-label">Total</span><span className="summary-value">{runSummary.features.total}</span></div>
            <div className="summary-row"><span className="summary-label">Passed</span><span className="summary-value status-badge pass">{runSummary.features.passed}</span></div>
            <div className="summary-row"><span className="summary-label">Failed</span><span className="summary-value status-badge fail">{runSummary.features.failed}</span></div>
          </div>

          <div className="summary-column">
            <div className="summary-title">Scenarios</div>
            <div className="summary-row"><span className="summary-label">Total</span><span className="summary-value">{runSummary.scenarios.total}</span></div>
            <div className="summary-row"><span className="summary-label">Passed</span><span className="summary-value status-badge pass">{runSummary.scenarios.passed}</span></div>
            <div className="summary-row"><span className="summary-label">Failed</span><span className="summary-value status-badge fail">{runSummary.scenarios.failed}</span></div>
            <div className="summary-row"><span className="summary-label">Other</span><span className="summary-value status-badge other">{runSummary.scenarios.other}</span></div>
          </div>

          <div className="summary-column">
            <div className="summary-title">Steps</div>
            <div className="summary-row"><span className="summary-label">Total</span><span className="summary-value">{runSummary.steps.total}</span></div>
            <div className="summary-row"><span className="summary-label">Passed</span><span className="summary-value status-badge pass">{runSummary.steps.passed}</span></div>
            <div className="summary-row"><span className="summary-label">Failed</span><span className="summary-value status-badge fail">{runSummary.steps.failed}</span></div>
            <div className="summary-row"><span className="summary-label">Other</span><span className="summary-value status-badge other">{runSummary.steps.other}</span></div>
          </div>
        </div>
      )}

      <FeaturesHierarchy
        features={features}
        reportData={reportData}
        canDownloadReport={canDownloadReport}
        jiraIssueKey={jiraIssueKey}
        jiraSummary={jiraSummary}
        jiraDescription={jiraDescription}
        jiraBaseUrl={jiraBaseUrl}
        uploadStatus={uploadStatus}
      />

      <div id="testResultsSection" style={{ marginTop: '32px' }}>
        <h2>Test Output</h2>
        <pre id="testStdout">{testOutput.stdout || '(No output)'}</pre>
        <pre id="testStderr">{testOutput.stderr || '(No errors)'}</pre>
      </div>
    </div>
  );
}

export default ResultsSection;
