import React, { useEffect, useMemo, useState } from 'react';
import ModalPortal from './ModalPortal';
import extractEndpointsFromFeatures from '../utils/extractEndpointsFromFeatures';
import formatDocstringForDisplay from '../utils/formatDocstring';
import { getBehaveFeatureList, buildScenarioStatusMapFromReport, behaveScenarioReportKey } from '../utils/behaveReport';
import '../styles/ResultsSection.css';
import '../styles/FeaturesHierarchy.css';

export default function FeaturePreview({ story, onClose, reportData = null }) {
  const [selectedTabIndex, setSelectedTabIndex] = useState(0);

  useEffect(() => {
    setSelectedTabIndex(0);
  }, [story?.storyId, story?.key]);

  // Extract endpoints tested for this story from feature files
  const storyEndpoints = useMemo(() => {
    const features = story?.features || [];
    return extractEndpointsFromFeatures(features);
  }, [story?.features]);

  const featureList = useMemo(() => getBehaveFeatureList(reportData), [reportData]);
  const scenarioStatus = useMemo(() => buildScenarioStatusMapFromReport(featureList), [featureList]);

  // Derive display status: COMPLETED only when tests run and none failed
  const displayStatus = useMemo(() => {
    if (!featureList || featureList.length === 0) return 'pending';
    const feats = story?.features || [];
    const scenarioKeys = feats.flatMap((f) => {
      const fn = f.fileName || '';
      return (f.parsedFeatures || []).flatMap((pf) =>
        (pf.scenarios || []).map((sc) => behaveScenarioReportKey(fn, sc.name))
      );
    });
    if (scenarioKeys.length === 0) return 'pending';
    const hasFailed = scenarioKeys.some((key) => scenarioStatus[key]?.status === 'failed');
    const allPassed = scenarioKeys.every((key) => scenarioStatus[key]?.status === 'passed');
    if (hasFailed) return 'failed';
    if (allPassed) return 'completed';
    return 'pending';
  }, [featureList, story?.features, scenarioStatus]);

  const features = story?.features || [];
  const selectedFeature = features[selectedTabIndex];
  const scenarios = selectedFeature
    ? (selectedFeature.parsedFeatures || []).flatMap((pf) => pf.scenarios || [])
    : [];

  return !story ? null : (
    <ModalPortal>
      <div className="modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
        <div className="modal feature-preview-modal" style={{ maxWidth: '1400px', width: '95vw' }} onClick={(e) => e.stopPropagation()}>
          <div className="feature-preview-header">
            <div className="exec-header">
            <div className="exec-left">
              <h3 style={{ margin: 0 }}>{story.storyId || story.key || 'Story'}</h3>
              <div style={{ color: '#C7C7C7', marginTop: 6 }}>{story.summary || story.message || ''}</div>
              {storyEndpoints.length > 0 && (
                <div className="story-endpoints-section" style={{ marginTop: 12 }}>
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
              )}
            </div>
            <div className="exec-right">
              <div className={`status-badge ${displayStatus === 'completed' ? 'pass' : displayStatus === 'failed' ? 'fail' : 'other'}`} style={{ fontSize: 14, padding: '8px 12px' }}>
                {displayStatus === 'completed' ? 'COMPLETED' : displayStatus === 'failed' ? 'Certain test cases fail' : 'PENDING'}
              </div>
              <div className="exec-actions">
                <button className="modal-btn cancel" onClick={onClose} title="Close">Close</button>
              </div>
            </div>
          </div>

          {features.length > 0 && (
            <div className="feature-tabs-bar">
              <div className="feature-tabs-scroll">
                <div className="feature-tabs-inner">
                {features.map((f, fi) => (
                  <button
                    key={fi}
                    type="button"
                    className={`feature-tab ${selectedTabIndex === fi ? 'active' : ''}`}
                    onClick={() => setSelectedTabIndex(fi)}
                  >
                    {f.fileName || `feature-${fi + 1}.feature`}
                  </button>
                ))}
              </div>
              </div>
            </div>
          )}
          </div>

          <div className="feature-tab-content" style={{ marginTop: 16 }}>
            {scenarios.map((sc, sidx) => {
              const report = scenarioStatus[behaveScenarioReportKey(selectedFeature.fileName, sc.name)];
              const statusClass = report?.status === 'passed' ? 'passed' : report?.status === 'failed' ? 'failed' : '';
              const stepResults = report?.steps || [];
              return (
                <div key={`${sc.name}-${sidx}`} className={`feature-preview scenario-card ${statusClass}`} style={{ marginBottom: 12 }}>
                  <div className="scenario-title" style={{ marginBottom: 8 }}>{sc.name}</div>
                  <div className="scenario-steps">Steps: {(sc.steps || []).length}</div>
                  <div className="steps-list">
                    {(sc.steps || []).map((step, stepIdx) => {
                      const stepResult = stepResults[stepIdx];
                      const stepStatus = (stepResult?.result?.status || 'unknown').toLowerCase();
                      const stepClass = stepStatus === 'passed' ? 'step-passed' : stepStatus === 'failed' ? 'step-failed' : 'step-unknown';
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
                                    <tr key={`step-table-row-${rowIdx}`}>
                                      {row.split('|').filter(cell => cell.trim() !== '').map((cell, cellIdx) => (
                                        <td key={`step-table-cell-${cellIdx}`}>{cell.trim()}</td>
                                      ))}
                                    </tr>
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
            {scenarios.length === 0 && <div style={{ color: '#BFBFBF' }}>No test cases in this feature.</div>}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
