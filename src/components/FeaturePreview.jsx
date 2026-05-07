import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ModalPortal from './ModalPortal';
import GherkinEditorPanel from './GherkinEditorPanel';
import extractEndpointsFromFeatures from '../utils/extractEndpointsFromFeatures';
import formatDocstringForDisplay from '../utils/formatDocstring';
import { getBehaveFeatureList, buildScenarioStatusMapFromReport, behaveScenarioReportKey } from '../utils/behaveReport';
import { parseGherkin } from '../utils/parseGherkin';
import { validateGherkinDraft } from '../utils/validateGherkinDraft';
import { validateGherkinForWorkspace } from '../utils/validateGherkinFramework';
import { saveFeatureToWorkspace } from '../services/saveFeatureToWorkspace';
import '../styles/ResultsSection.css';
import '../styles/FeaturesHierarchy.css';

function normalizeFeatureFileName(f) {
  let name = (f.fileName || f.file_name || '').trim();
  if (!name) name = 'feature.feature';
  if (!name.endsWith('.feature')) name = `${name}.feature`;
  return name;
}

function patchWorkingStoryFeature(prev, index, content) {
  const parsed = parseGherkin(content);
  const nextFeatures = (prev.features || []).map((f, i) =>
    i === index ? { ...f, content, parsedFeatures: parsed } : f
  );
  return { ...prev, features: nextFeatures };
}

export default function FeaturePreview({
  story,
  onClose,
  reportData = null,
  sessionId = null,
  onFeatureContentSaved,
}) {
  const [selectedTabIndex, setSelectedTabIndex] = useState(0);
  const [viewMode, setViewMode] = useState('scenarios');
  const [workingStory, setWorkingStory] = useState(null);
  const [sourceDraft, setSourceDraft] = useState('');
  const [saveBusy, setSaveBusy] = useState(false);
  const [feedback, setFeedback] = useState({ message: '', type: '' });

  useEffect(() => {
    if (!story) {
      setWorkingStory(null);
      return;
    }
    const feats = (story.features || []).map((f) => {
      const fileName = normalizeFeatureFileName(f);
      const content = f.content ?? '';
      const parsedFeatures =
        f.parsedFeatures && f.parsedFeatures.length > 0 ? f.parsedFeatures : parseGherkin(content);
      return { ...f, fileName, content, parsedFeatures };
    });
    setWorkingStory({ ...story, features: feats });
    setSelectedTabIndex(0);
    setViewMode('scenarios');
    setFeedback({ message: '', type: '' });
  }, [story?.storyId, story?.key, story]);

  useEffect(() => {
    const c = workingStory?.features?.[selectedTabIndex]?.content ?? '';
    setSourceDraft(c);
  }, [workingStory, selectedTabIndex, viewMode]);

  const selectFeatureTab = useCallback(
    (fi) => {
      if (viewMode === 'edit' && workingStory) {
        setWorkingStory((prev) => {
          if (!prev) return prev;
          return patchWorkingStoryFeature(prev, selectedTabIndex, sourceDraft);
        });
      }
      setSelectedTabIndex(fi);
    },
    [viewMode, workingStory, selectedTabIndex, sourceDraft]
  );

  const handleViewMode = useCallback(
    (mode) => {
      if (mode === 'scenarios' && viewMode === 'edit' && workingStory) {
        setWorkingStory((prev) => patchWorkingStoryFeature(prev, selectedTabIndex, sourceDraft));
      }
      setViewMode(mode);
      setFeedback({ message: '', type: '' });
    },
    [viewMode, workingStory, selectedTabIndex, sourceDraft]
  );

  const storyEndpoints = useMemo(() => {
    const feats = workingStory?.features || [];
    return extractEndpointsFromFeatures(feats);
  }, [workingStory?.features]);

  const featureList = useMemo(() => getBehaveFeatureList(reportData), [reportData]);
  const scenarioStatus = useMemo(() => buildScenarioStatusMapFromReport(featureList), [featureList]);

  const displayStatus = useMemo(() => {
    if (!featureList || featureList.length === 0) return 'pending';
    const feats = workingStory?.features || [];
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
  }, [featureList, workingStory?.features, scenarioStatus]);

  const features = workingStory?.features || [];
  const selectedFeature = features[selectedTabIndex];
  const scenarios = selectedFeature
    ? (selectedFeature.parsedFeatures || []).flatMap((pf) => pf.scenarios || [])
    : [];

  const storyKey = workingStory?.storyId || workingStory?.key || '';

  const handleResetSource = useCallback(() => {
    const baseline = workingStory?.features?.[selectedTabIndex]?.content ?? '';
    setSourceDraft(baseline);
    setFeedback({ message: 'Restored text from the current working copy.', type: 'success' });
  }, [workingStory, selectedTabIndex]);

  const handleSaveSource = useCallback(async () => {
    if (!workingStory || !selectedFeature) return;
    const basic = validateGherkinDraft(sourceDraft);
    if (!basic.ok) {
      setFeedback({ message: basic.message, type: 'error' });
      return;
    }
    const framework = validateGherkinForWorkspace(sourceDraft);
    if (!framework.ok) {
      setFeedback({ message: framework.userMessage, type: 'error' });
      return;
    }
    if (!sessionId) {
      setFeedback({ message: 'Session ID is required to save to workspace.', type: 'error' });
      return;
    }
    const basename = normalizeFeatureFileName(selectedFeature);
    setSaveBusy(true);
    setFeedback({ message: '', type: '' });
    try {
      const result = await saveFeatureToWorkspace({
        sessionId,
        storyId: storyKey,
        featureBasename: basename,
        content: sourceDraft,
      });
      const resolvedName = result.file_name || basename;
      setWorkingStory((prev) => {
        if (!prev) return prev;
        const idx = selectedTabIndex;
        const parsed = parseGherkin(sourceDraft);
        const nextFeatures = (prev.features || []).map((f, i) =>
          i === idx ? { ...f, fileName: resolvedName, content: sourceDraft, parsedFeatures: parsed } : f
        );
        return { ...prev, features: nextFeatures };
      });
      if (typeof onFeatureContentSaved === 'function') {
        onFeatureContentSaved(storyKey, resolvedName, sourceDraft);
      }
      setFeedback({ message: `Saved as ${resolvedName}.`, type: 'success' });
    } catch (e) {
      setFeedback({ message: e.message || 'Save failed.', type: 'error' });
    } finally {
      setSaveBusy(false);
    }
  }, [
    workingStory,
    selectedFeature,
    sourceDraft,
    sessionId,
    storyKey,
    selectedTabIndex,
    onFeatureContentSaved,
  ]);

  if (!workingStory) return null;

  return (
    <ModalPortal>
      <div className="modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
        <div
          className="modal feature-preview-modal"
          style={{ maxWidth: '1400px', width: '95vw' }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="feature-preview-header">
            <div className="feature-preview-title-row">
              <h3 className="feature-preview-title">{workingStory.storyId || workingStory.key || 'Story'}</h3>
              <div className="feature-preview-header-actions" role="tablist" aria-label="Feature content mode">
                <div
                  className={`status-badge feature-preview-status-inline ${displayStatus === 'completed' ? 'pass' : displayStatus === 'failed' ? 'fail' : 'other'}`}
                >
                  {displayStatus === 'completed'
                    ? 'COMPLETED'
                    : displayStatus === 'failed'
                      ? 'Certain test cases fail'
                      : 'PENDING'}
                </div>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'scenarios'}
                  className={`feature-preview-view-btn ${viewMode === 'scenarios' ? 'is-active' : ''}`}
                  onClick={() => handleViewMode('scenarios')}
                >
                  SCENARIOS
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'edit'}
                  className={`feature-preview-view-btn feature-preview-view-btn--edit ${viewMode === 'edit' ? 'is-active' : ''}`}
                  onClick={() => handleViewMode('edit')}
                >
                  EDIT GHERKIN
                </button>
                <button className="modal-btn cancel feature-preview-close-btn" onClick={onClose} title="Close" type="button">
                  Close
                </button>
              </div>
            </div>
            {(workingStory.summary || workingStory.message) && (
              <div className="feature-preview-summary">{workingStory.summary || workingStory.message}</div>
            )}
            {storyEndpoints.length > 0 && (
              <div className="story-endpoints-section feature-preview-endpoints">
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

            {features.length > 0 && (
              <div className="feature-tabs-bar">
                <div className="feature-tabs-scroll">
                  <div className="feature-tabs-inner">
                    {features.map((f, fi) => (
                      <button
                        key={fi}
                        type="button"
                        className={`feature-tab ${selectedTabIndex === fi ? 'active' : ''}`}
                        onClick={() => selectFeatureTab(fi)}
                      >
                        {f.fileName || `feature-${fi + 1}.feature`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {viewMode === 'scenarios' && (
            <div className="feature-tab-content" style={{ marginTop: 16 }}>
              {selectedFeature && (
                <div className="feature-preview-feature-title" style={{ marginBottom: 12, color: '#E8E8E8' }}>
                  Feature file: <strong>{selectedFeature.fileName || 'feature.feature'}</strong>
                </div>
              )}
              {scenarios.map((sc, sidx) => {
                const report = scenarioStatus[behaveScenarioReportKey(selectedFeature?.fileName, sc.name)];
                const statusClass =
                  report?.status === 'passed' ? 'passed' : report?.status === 'failed' ? 'failed' : '';
                const stepResults = report?.steps || [];
                return (
                  <div
                    key={`${sc.name}-${sidx}`}
                    className={`feature-preview scenario-card ${statusClass}`}
                    style={{ marginBottom: 12 }}
                  >
                    <div className="scenario-title" style={{ marginBottom: 8 }}>
                      {sc.name}
                    </div>
                    <div className="scenario-steps">Steps: {(sc.steps || []).length}</div>
                    <div className="steps-list">
                      {(sc.steps || []).map((step, stepIdx) => {
                        const stepResult = stepResults[stepIdx];
                        const stepStatus = (stepResult?.result?.status || 'unknown').toLowerCase();
                        const stepClass =
                          stepStatus === 'passed'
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
                                      <tr key={`step-table-row-${rowIdx}`}>
                                        {row
                                          .split('|')
                                          .filter((cell) => cell.trim() !== '')
                                          .map((cell, cellIdx) => (
                                            <td key={`step-table-cell-${cellIdx}`}>{cell.trim()}</td>
                                          ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                            {step.docstring &&
                              (() => {
                                const formatted = formatDocstringForDisplay(step.docstring);
                                return formatted ? (
                                  <div className="scenario-docstring" style={{ marginTop: 4, marginBottom: 8, marginLeft: 32 }}>
                                    <pre className="docstring-json">
                                      <code>{formatted}</code>
                                    </pre>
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
          )}

          {viewMode === 'edit' && (
            <div className="feature-tab-content" style={{ marginTop: 16 }}>
              <GherkinEditorPanel
                value={sourceDraft}
                onChange={setSourceDraft}
                onReset={handleResetSource}
                onSave={handleSaveSource}
                disabled={!selectedFeature}
                disableSave={!sessionId}
                saveBusy={saveBusy}
                feedbackMessage={feedback.message}
                feedbackType={feedback.type}
              />
            </div>
          )}
        </div>
      </div>
    </ModalPortal>
  );
}
