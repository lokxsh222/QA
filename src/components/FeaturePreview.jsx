import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ModalPortal from './ModalPortal';
import extractEndpointsFromFeatures from '../utils/extractEndpointsFromFeatures';
import formatDocstringForDisplay from '../utils/formatDocstring';
import { getBehaveFeatureList, buildScenarioStatusMapFromReport, behaveScenarioReportKey } from '../utils/behaveReport';
import { parseGherkin, serializeGherkin } from '../utils/gherkin';
import { apiUrl, jsonRequest } from '../apiBase';
import '../styles/ResultsSection.css';
import '../styles/FeaturesHierarchy.css';

function deepCloneFeatures(features) {
  return JSON.parse(JSON.stringify(features || []));
}

export default function FeaturePreview({
  story,
  onClose,
  reportData = null,
  sessionId = null,
  onFeatureSaved = null,
}) {
  const [selectedTabIndex, setSelectedTabIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [rawMode, setRawMode] = useState(false);
  const [draftFiles, setDraftFiles] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  const workspaceStoryId = (story?.storyId || story?.key || '').trim();

  useEffect(() => {
    setSelectedTabIndex(0);
    setEditing(false);
    setRawMode(false);
    setDraftFiles(null);
    setSaveError('');
  }, [story?.storyId, story?.key]);

  const storyEndpoints = useMemo(() => {
    const features = story?.features || [];
    return extractEndpointsFromFeatures(features);
  }, [story?.features]);

  const featureList = useMemo(() => getBehaveFeatureList(reportData), [reportData]);
  const scenarioStatus = useMemo(() => buildScenarioStatusMapFromReport(featureList), [featureList]);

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
  const activeFileList = editing && draftFiles ? draftFiles : features;
  const maxTabIdx = Math.max(0, activeFileList.length - 1);
  const tabIx = Math.min(selectedTabIndex, maxTabIdx);
  const selectedFeature = activeFileList[tabIx];
  const scenarios = selectedFeature
    ? (selectedFeature.parsedFeatures || []).flatMap((pf) => pf.scenarios || [])
    : [];

  const originalContentForTab = features[tabIx]?.content ?? '';
  const currentSerialized =
    editing && draftFiles && draftFiles[tabIx]
      ? rawMode
        ? draftFiles[tabIx].content ?? ''
        : serializeGherkin(draftFiles[tabIx].parsedFeatures || [])
      : originalContentForTab;
  const isDirty = editing && draftFiles && currentSerialized !== (features[tabIx]?.content ?? '');

  const beginEdit = useCallback(() => {
    setSaveError('');
    setDraftFiles(deepCloneFeatures(story?.features));
    setEditing(true);
    setRawMode(false);
  }, [story?.features]);

  const cancelEdit = useCallback(() => {
    setEditing(false);
    setDraftFiles(null);
    setRawMode(false);
    setSaveError('');
  }, []);

  const updateDraftParsed = useCallback((mutator) => {
    setDraftFiles((prev) => {
      if (!prev) return prev;
      const next = deepCloneFeatures(prev);
      mutator(next);
      const file = next[tabIx];
      if (file && file.parsedFeatures) {
        file.content = serializeGherkin(file.parsedFeatures);
      }
      return next;
    });
  }, [tabIx]);

  const handleScenarioNameChange = useCallback(
    (pfIdx, scIdx, value) => {
      updateDraftParsed((next) => {
        next[tabIx].parsedFeatures[pfIdx].scenarios[scIdx].name = value;
      });
    },
    [tabIx, updateDraftParsed]
  );

  const handleStepTextChange = useCallback(
    (pfIdx, scIdx, stepIdx, value) => {
      updateDraftParsed((next) => {
        next[tabIx].parsedFeatures[pfIdx].scenarios[scIdx].steps[stepIdx].text = value;
      });
    },
    [tabIx, updateDraftParsed]
  );

  const handleDocstringChange = useCallback(
    (pfIdx, scIdx, stepIdx, value) => {
      updateDraftParsed((next) => {
        next[tabIx].parsedFeatures[pfIdx].scenarios[scIdx].steps[stepIdx].docstring = value;
      });
    },
    [tabIx, updateDraftParsed]
  );

  const handleRawContentChange = useCallback((value) => {
    setDraftFiles((prev) => {
      if (!prev) return prev;
      const next = deepCloneFeatures(prev);
      if (next[tabIx]) next[tabIx].content = value;
      return next;
    });
  }, [tabIx]);

  const exitRawMode = useCallback(() => {
    setDraftFiles((prev) => {
      if (!prev) return prev;
      const next = deepCloneFeatures(prev);
      const file = next[tabIx];
      if (file?.content != null) {
        try {
          file.parsedFeatures = parseGherkin(file.content);
        } catch (_) {
          /* keep previous parsed */
        }
      }
      return next;
    });
    setRawMode(false);
  }, [tabIx]);

  const handleSave = useCallback(async () => {
    if (!sessionId || !workspaceStoryId || !draftFiles?.[tabIx]) return;
    setSaveError('');
    setSaving(true);
    const file = draftFiles[tabIx];
    const fileName = file.fileName || 'feature.feature';
    let contentToSave = rawMode ? file.content ?? '' : serializeGherkin(file.parsedFeatures || []);
    if (!rawMode) {
      file.content = contentToSave;
    }
    try {
      const data = await jsonRequest(apiUrl('/api/features/file'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          story_id: workspaceStoryId,
          file_name: fileName,
          content: contentToSave,
          jira_key: workspaceStoryId || undefined,
        }),
      });
      const normalized = data.content ?? contentToSave;
      const parsedFeatures = parseGherkin(normalized);
      if (typeof onFeatureSaved === 'function') {
        onFeatureSaved(workspaceStoryId, fileName, {
          content: normalized,
          parsedFeatures,
        });
      }
      setEditing(false);
      setDraftFiles(null);
      setRawMode(false);
    } catch (e) {
      setSaveError(e?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }, [
    draftFiles,
    onFeatureSaved,
    rawMode,
    tabIx,
    sessionId,
    workspaceStoryId,
  ]);

  const canEdit = Boolean(sessionId && workspaceStoryId && features.length > 0);

  function renderStructuredScenarioCards() {
    const pfList = selectedFeature?.parsedFeatures;
    if (!pfList?.length) return null;
    const readOnlySteps = !editing || !draftFiles;
    return pfList.flatMap((pf, pfIdx) =>
      (pf.scenarios || []).map((sc, sidx) => {
        const globalKey = `pf${pfIdx}-sc${sidx}-${sc.name}`;
        const report = scenarioStatus[behaveScenarioReportKey(selectedFeature.fileName, sc.name)];
        const statusClass =
          report?.status === 'passed' ? 'passed' : report?.status === 'failed' ? 'failed' : '';
        const stepResults = report?.steps || [];
        return (
          <div key={globalKey} className={`feature-preview scenario-card ${statusClass}`} style={{ marginBottom: 12 }}>
            <div className="scenario-title" style={{ marginBottom: 8 }}>
              {editing && draftFiles ? (
                <input
                  type="text"
                  value={sc.name}
                  onChange={(e) => handleScenarioNameChange(pfIdx, sidx, e.target.value)}
                  style={{
                    width: '100%',
                    maxWidth: '100%',
                    padding: '6px 8px',
                    background: '#141414',
                    border: '1px solid #333',
                    borderRadius: 6,
                    color: '#eee',
                    fontSize: 15,
                  }}
                />
              ) : (
                sc.name
              )}
            </div>
            <div className="scenario-steps">Steps: {(sc.steps || []).length}</div>
            <div className="steps-list">
              {(sc.steps || []).map((step, stepIdx) => {
                const stepResult = stepResults[stepIdx];
                const stepStatus = (stepResult?.result?.status || 'unknown').toLowerCase();
                const stepClass =
                  stepStatus === 'passed' ? 'step-passed' : stepStatus === 'failed' ? 'step-failed' : 'step-unknown';
                return (
                  <React.Fragment key={`${step.text}-${stepIdx}`}>
                    <div className={`step-line ${stepClass}`}>
                      {readOnlySteps ? (
                        <>
                          <span className="step-text">{step.text}</span>
                          <span className="step-status">{stepStatus}</span>
                        </>
                      ) : (
                        <>
                          <textarea
                            className="step-text"
                            value={step.text}
                            onChange={(e) => handleStepTextChange(pfIdx, sidx, stepIdx, e.target.value)}
                            rows={2}
                            spellCheck={false}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              resize: 'vertical',
                              background: '#141414',
                              border: '1px solid #333',
                              borderRadius: 6,
                              color: '#eee',
                              padding: '6px 8px',
                              fontFamily: 'inherit',
                            }}
                          />
                          <span className="step-status">{stepStatus}</span>
                        </>
                      )}
                    </div>
                    {step.table && step.table.length > 0 && (
                      <div className="scenario-examples" style={{ marginTop: 4, marginBottom: 8, marginLeft: 32 }}>
                        <div style={{ color: '#888', fontSize: 12, marginBottom: 4 }}>
                          Table (edit in Raw Gherkin if needed)
                        </div>
                        <table className="gherkin-table">
                          <tbody>
                            {step.table.map((row, rowIdx) => (
                              <tr key={`step-table-row-${rowIdx}`}>
                                {row.split('|').filter((cell) => cell.trim() !== '').map((cell, cellIdx) => (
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
                            {readOnlySteps ? (
                              <pre className="docstring-json">
                                <code>{formatted}</code>
                              </pre>
                            ) : (
                              <textarea
                                value={step.docstring}
                                onChange={(e) => handleDocstringChange(pfIdx, sidx, stepIdx, e.target.value)}
                                spellCheck={false}
                                rows={Math.min(12, String(step.docstring).split('\n').length + 2)}
                                style={{
                                  width: '100%',
                                  background: '#141414',
                                  border: '1px solid #333',
                                  borderRadius: 6,
                                  color: '#eee',
                                  padding: 8,
                                  fontFamily: "'Courier New', monospace",
                                  fontSize: 12,
                                }}
                              />
                            )}
                          </div>
                        ) : null;
                      })()}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        );
      })
    );
  }

  if (!story) return null;

  return (
    <ModalPortal>
      <div className="modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
        <div
          className="modal feature-preview-modal"
          style={{ maxWidth: '1400px', width: '95vw' }}
          onClick={(e) => e.stopPropagation()}
        >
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
                <div
                  className={`status-badge ${displayStatus === 'completed' ? 'pass' : displayStatus === 'failed' ? 'fail' : 'other'}`}
                  style={{ fontSize: 14, padding: '8px 12px' }}
                >
                  {displayStatus === 'completed'
                    ? 'COMPLETED'
                    : displayStatus === 'failed'
                      ? 'Certain test cases fail'
                      : 'PENDING'}
                </div>
                <div className="exec-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  {canEdit && !editing && (
                    <button type="button" className="modal-btn ok" onClick={beginEdit}>
                      Edit
                    </button>
                  )}
                  {editing && (
                    <>
                      <label style={{ color: '#BFBFBF', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={rawMode}
                          onChange={(e) => {
                            if (!e.target.checked) exitRawMode();
                            else setRawMode(true);
                          }}
                        />
                        Raw Gherkin
                      </label>
                      <button type="button" className="modal-btn cancel" onClick={cancelEdit} disabled={saving}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="modal-btn ok"
                        onClick={handleSave}
                        disabled={saving || !isDirty}
                      >
                        {saving ? 'Saving…' : 'Save'}
                      </button>
                    </>
                  )}
                  <button className="modal-btn cancel" onClick={onClose} title="Close">
                    Close
                  </button>
                </div>
              </div>
            </div>

            {saveError && (
              <div
                style={{
                  marginTop: 12,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: '#2A0A0A',
                  color: '#F87171',
                  fontSize: 14,
                }}
              >
                {saveError}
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
                        className={`feature-tab ${tabIx === fi ? 'active' : ''}`}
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
            {rawMode && editing && draftFiles?.[tabIx] && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ color: '#BFBFBF', marginBottom: 8, fontSize: 13 }}>
                  Edit raw file text. Uncheck &quot;Raw Gherkin&quot; to parse back into structured fields (when valid).
                </div>
                <textarea
                  className="feature-raw-editor"
                  value={draftFiles[tabIx].content ?? ''}
                  onChange={(e) => handleRawContentChange(e.target.value)}
                  spellCheck={false}
                  style={{
                    width: '100%',
                    minHeight: 320,
                    fontFamily: "'Courier New', monospace",
                    fontSize: 13,
                    background: '#0F0F0F',
                    color: '#C7C7C7',
                    border: '1px solid #2A2A2A',
                    borderRadius: 8,
                    padding: 12,
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            )}

            {!rawMode && renderStructuredScenarioCards()}
            {scenarios.length === 0 && !rawMode && (
              <div style={{ color: '#BFBFBF' }}>No test cases in this feature.</div>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
