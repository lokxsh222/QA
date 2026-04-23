import React, { useState } from 'react';
import { apiUrl } from '../apiBase';
import '../styles/FeaturesHierarchy.css';
import buildReportPdf from '../utils/buildReportPdf';
import { getBehaveFeatureList, buildScenarioStatusMapFromReport, behaveScenarioReportKey } from '../utils/behaveReport';
import extractEndpointsFromFeatures from '../utils/extractEndpointsFromFeatures';
import formatDocstringForDisplay from '../utils/formatDocstring';

function FeaturesHierarchy({
  features,
  bulkHierarchy,
  reportData,
  canDownloadReport,
  jiraIssueKey,
  jiraSummary,
  jiraDescription,
  jiraBaseUrl,
  uploadStatus,
  sessionId,
  storyId
}) {
  const [expandedEpics, setExpandedEpics] = useState({});
  const [expandedStories, setExpandedStories] = useState({});
  const [expandedFeatures, setExpandedFeatures] = useState({});

  const toggleEpic = (epicKey) => {
    setExpandedEpics((prev) => ({
      ...prev,
      [epicKey]: !prev[epicKey]
    }));
  };

  const toggleStory = (storyKey) => {
    setExpandedStories((prev) => ({
      ...prev,
      [storyKey]: !prev[storyKey]
    }));
  };

  const toggleFeature = (featureKey) => {
    setExpandedFeatures((prev) => ({
      ...prev,
      [featureKey]: !prev[featureKey]
    }));
  };

  const hierarchy = Array.isArray(bulkHierarchy) ? bulkHierarchy : [];
  const hasHierarchy = hierarchy.some((epic) => (epic.stories || []).length > 0);

  if (!hasHierarchy && (!features || features.length === 0)) {
    return null;
  }

  const featureList = getBehaveFeatureList(reportData);
  const scenarioStatus = buildScenarioStatusMapFromReport(featureList);

  const normalizeLegacyHierarchy = () => ([
    {
      epicId: 'Generated Epic',
      stories: [
        {
          storyId: 'Generated Story',
          status: 'completed',
          message: 'Completed',
          features: (features || []).map((feature, idx) => ({
            fileName: feature.fileName || `feature-${idx + 1}.feature`,
            parsedFeatures: [feature],
            content: ''
          }))
        }
      ]
    }
  ]);

  const displayHierarchy = hasHierarchy ? hierarchy : normalizeLegacyHierarchy();

  return (
    <div id="featuresHierarchy">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <button
          className="feature-download-btn"
          title="Download all .feature files"
          style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
          onClick={async () => {
            if (!sessionId) {
              alert('Session not initialized. Please refresh and try again.');
              return;
            }
            const url = apiUrl(
              `/api/features/download/all?session_id=${encodeURIComponent(sessionId)}&story_id=${encodeURIComponent(storyId || 'story')}`
            );
            try {
              const response = await fetch(url);
              if (!response.ok) throw new Error('Failed to download features.zip');
              const blob = await response.blob();
              const downloadUrl = window.URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = downloadUrl;
              link.download = 'features.zip';
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              window.URL.revokeObjectURL(downloadUrl);
            } catch (e) {
              alert('Download failed: ' + e.message);
            }
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 8 }}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          Download All Features
        </button>
        {canDownloadReport && (
          <button
            className="feature-download-btn"
            title="Download test report as PDF"
            style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
            onClick={() => {
              if (!reportData) {
                alert('Report data is not available yet.');
                return;
              }
              buildReportPdf({
                jiraIssueKey,
                jiraSummary,
                jiraDescription,
                jiraBaseUrl,
                reportData,
                features,
                uploadStatus
              });
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 8 }}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            Download Report
          </button>
        )}
      </div>
      {displayHierarchy.map((epic, epicIdx) => {
        const epicKey = `${epic.epicId || epic.epic_id || 'UNASSIGNED'}-${epicIdx}`;
        const stories = epic.stories || [];
        return (
          <div key={epicKey} className="feature-panel accordion-epic">
            <button className="feature-toggle" onClick={() => toggleEpic(epicKey)}>
              <span>{epic.epicId || epic.epic_id || 'UNASSIGNED'}</span>
              <span className="feature-meta">{stories.length} stories</span>
            </button>
            {expandedEpics[epicKey] && (
              <div className="feature-content">
                {stories.map((story, storyIdx) => {
                  const storyKey = `${epicKey}-${story.storyId || story.story_id || storyIdx}`;
                  const storyFeatures = story.features || [];
                  return (
                    <div key={storyKey} className="feature-panel accordion-story">
                      <button className="feature-toggle sub-toggle" onClick={() => toggleStory(storyKey)}>
                        <span>{story.storyId || story.story_id || 'UNKNOWN-STORY'}</span>
                        <span className={`story-status story-${story.status || 'pending'}`}>{story.status || 'pending'}</span>
                        {story.testExecution && story.testExecution.total > 0 && (
                          <span
                            className={`story-exec-pill ${story.testExecution.failed > 0 ? 'fail' : 'ok'}`}
                            title="Last Behave run (by .feature file name)"
                          >
                            tests {story.testExecution.passed}/{story.testExecution.total} ok
                          </span>
                        )}
                      </button>
                      {expandedStories[storyKey] && (
                        <div className="feature-content sub-content">
                          {storyFeatures.length > 0 && (() => {
                            const storyEndpoints = extractEndpointsFromFeatures(storyFeatures);
                            return storyEndpoints.length > 0 ? (
                              <div className="story-endpoints-section">
                                <div className="story-endpoints-title">Endpoints tested</div>
                                <ul className="story-endpoints-list">
                                  {storyEndpoints.map((ep, i) => (
                                    <li key={`${ep.method}-${ep.path}-${i}`}>
                                      <span className="story-endpoint-method">{ep.method}</span>
                                      <span className="story-endpoint-path">{ep.path}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : null;
                          })()}
                          {storyFeatures.length === 0 && (
                            <div className="scenario-card failed">
                              <div className="scenario-title">No feature files generated</div>
                              <div className="scenario-steps">{story.message || 'This story did not produce feature files.'}</div>
                            </div>
                          )}
                          {storyFeatures.map((featureFile, featureIdx) => {
                            const featureKey = `${storyKey}-${featureFile.fileName || featureIdx}`;
                            const parsedFeatures = featureFile.parsedFeatures || [];
                            const scenarioTotal = parsedFeatures.reduce((total, feature) => total + (feature.scenarios?.length || 0), 0);
                            return (
                              <div key={featureKey} className="feature-panel accordion-feature">
                                <button className="feature-toggle sub-toggle" onClick={() => toggleFeature(featureKey)}>
                                  <span>{featureFile.fileName || `feature-${featureIdx + 1}.feature`}</span>
                                  <span className="feature-meta">{scenarioTotal} scenarios</span>
                                </button>
                                {expandedFeatures[featureKey] && (
                                  <div className="feature-content sub-content">
                                    {parsedFeatures.map((feature, idx) => (
                                      <div key={`${feature.name}-${idx}`}>
                                        <div className="scenario-title" style={{ marginBottom: 12 }}>{feature.name}</div>
                                        {feature.scenarios.map((scenario, sidx) => {
                                          const report = scenarioStatus[behaveScenarioReportKey(featureFile.fileName, scenario.name)];
                                          const statusClass = report?.status === 'passed'
                                            ? 'passed'
                                            : report?.status === 'failed'
                                              ? 'failed'
                                              : '';
                                          const stepResults = report?.steps || [];
                                          return (
                                            <div key={`${scenario.name}-${sidx}`} className={`scenario-card ${statusClass}`}>
                                              <div className="scenario-title" style={{ marginBottom: 8 }}><span style={{ fontWeight: 'bold', fontSize: '1.25em' }}>{scenario.name}</span></div>
                                              <div className="scenario-steps">Steps: {scenario.steps.length}</div>
                                              <div className="steps-list">
                                                {scenario.steps.map((step, stepIdx) => {
                                                  const stepResult = stepResults[stepIdx];
                                                  const stepStatus = stepResult?.result?.status || 'unknown';
                                                  const stepClass = stepStatus === 'passed'
                                                    ? 'step-passed'
                                                    : stepStatus === 'failed'
                                                      ? 'step-failed'
                                                      : 'step-unknown';
                                                  return (
                                                    <React.Fragment key={`${step.text}-${stepIdx}`}>
                                                      <div className={`step-line ${stepClass}`}>
                                                        <span className="step-text">{step.text}</span>
                                                        <span className="step-status">{stepStatus}</span>
                                                      </div>
                                                      {step.table && step.table.length > 0 && (
                                                        <div className="scenario-examples" style={{ marginTop: 4, marginBottom: 8, marginLeft: 32 }}>
                                                          <table className="gherkin-table">
                                                            <tbody>
                                                              {step.table.map((row, rowIdx) => (
                                                                <tr key={`step-table-row-${rowIdx}`}>{row.split('|').filter(cell => cell.trim() !== '').map((cell, cellIdx) => (
                                                                  <td key={`step-table-cell-${cellIdx}`}>{cell.trim()}</td>
                                                                ))}</tr>
                                                              ))}
                                                            </tbody>
                                                          </table>
                                                        </div>
                                                      )}
                                                      {step.docstring && (() => {
                                                        const formatted = formatDocstringForDisplay(step.docstring);
                                                        return formatted ? (
                                                          <div className="scenario-docstring" style={{ marginTop: 4, marginBottom: 8, marginLeft: 32 }}>
                                                            <pre className="docstring-json"><code>{formatted}</code></pre>
                                                          </div>
                                                        ) : null;
                                                      })()}
                                                    </React.Fragment>
                                                  );
                                                })}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default FeaturesHierarchy;
