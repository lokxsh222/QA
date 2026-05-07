import React, { useEffect, useMemo, useState } from 'react';
import FeaturePreview from './FeaturePreview';
import '../styles/ResultsSection.css';
import { DownloadIcon } from './Icons';
import {
  getBehaveFeatureList,
  aggregateScenarioStats,
  filterBehaveFeaturesForEpic,
} from '../utils/behaveReport';

<<<<<<< HEAD
export default function AdvancedResultsView({ bulkHierarchy = [], stats = {}, reportData = null, onRunStory, sessionId = null, onFeatureContentSaved }){
=======
export default function AdvancedResultsView({
  bulkHierarchy = [],
  stats = {},
  reportData = null,
  onRunStory,
  onEpicScopeChange,
}) {
>>>>>>> 859b4c159eef85d231ec355ac1a0e95e10e97a4a
  const [selectedEpicIdx, setSelectedEpicIdx] = useState(0);
  const [selectedStory, setSelectedStory] = useState(null);
  const [query, setQuery] = useState('');

  const epics = useMemo(() => {
    // normalize input shapes to a predictable format
    return (Array.isArray(bulkHierarchy) ? bulkHierarchy : []).map((e, idx) => {
      const epicId = e.epicId || e.epic_id || e.epic_key || e.key || `epic-${idx}`;
      const epicName = e.name || e.summary || e.epic_name || e.epic_summary || '';
      const stories = Array.isArray(e.stories) ? e.stories : [];
      const normStories = stories.map((s, si) => {
        const storyId = s.storyId || s.key || s.id || `story-${si}`;
        const summary = s.summary || s.message || s.title || '';
        const features = s.features || s.feature_files || s.files || [];
        const tests = s.tests || s.test_cases || s.test_list || [];
        return { ...s, storyId, summary, features, tests };
      });
      return { ...e, epicId, epicName, stories: normStories };
    });
  }, [bulkHierarchy]);

  const filteredEpics = useMemo(() => {
    if (!query) return epics;
    const q = query.toLowerCase();
    return epics
      .map(e => ({
        ...e,
        stories: (e.stories || []).filter(s => `${s.storyId || ''} ${s.summary || ''}`.toLowerCase().includes(q)),
      }))
      .filter(e => (e.stories || []).length > 0 || (e.epicId || '').toLowerCase().includes(q) || (e.epicName || '').toLowerCase().includes(q));
  }, [epics, query]);

  // Clamp selected index if filtered list shrinks
  const safeSelectedIdx = Math.min(selectedEpicIdx, Math.max(0, filteredEpics.length - 1));
  if (safeSelectedIdx !== selectedEpicIdx) {
    // defer state update to avoid re-render mid-render
    setTimeout(() => setSelectedEpicIdx(safeSelectedIdx), 0);
  }
  const currentEpic = filteredEpics[safeSelectedIdx] || null;

  const featureList = useMemo(() => getBehaveFeatureList(reportData), [reportData]);

  const scopedFeatureList = useMemo(
    () => filterBehaveFeaturesForEpic(featureList, currentEpic),
    [featureList, currentEpic]
  );

  useEffect(() => {
    if (typeof onEpicScopeChange === 'function') {
      onEpicScopeChange(currentEpic?.epicId ?? null);
    }
  }, [currentEpic?.epicId, onEpicScopeChange]);

  const runStats = useMemo(() => aggregateScenarioStats(scopedFeatureList), [scopedFeatureList]);
  const sessionRunStats = useMemo(() => aggregateScenarioStats(featureList), [featureList]);
  const statsAreEpicScoped =
    featureList.length > 0 && currentEpic && sessionRunStats.total !== runStats.total;

  const statsCards = [
    { k: 'total_tests', l: 'Tests', v: runStats.total },
    { k: 'passed', l: 'Passed', v: runStats.passed },
    { k: 'failed', l: 'Failed', v: runStats.failed },
    { k: 'success_rate', l: 'Success %', v: `${runStats.success_rate}%` },
  ];

  return (
    <div className="advanced-dashboard">
      <div className="test-cases-stats-cards">
        {statsCards.map(sc => (
          <div key={sc.k} className={`test-cases-stat-card ${sc.k === 'success_rate' ? 'success-card' : ''}`}>
            <h3>{sc.l}</h3>
            <div className="stat-value">{sc.v}</div>
          </div>
        ))}
        {featureList.length === 0 && (
          <div className="test-cases-stats-hint">Execute tests to see results</div>
        )}
        {statsAreEpicScoped && (
          <div className="test-cases-stats-hint test-cases-stats-hint-scoped">
            Totals above include only scenarios from the selected epic ({runStats.total} of {sessionRunStats.total}{' '}
            in this session run).
          </div>
        )}
      </div>

      <div className="advanced-header">
        <div className="advanced-title">Execution Results</div>
      </div>

      <div className="advanced-grid">
        <aside className="epics-sidebar">
          <div className="sidebar-search">
            <input placeholder="Search epics or stories..." value={query} onChange={(e)=>setQuery(e.target.value)} />
          </div>
          <div className="epics-list-compact">
            {filteredEpics.map((epic, idx) => (
              <button key={epic.epicId || epic.epic_id || idx} className={`epic-item ${idx===safeSelectedIdx?'active':''}`} onClick={()=>{setSelectedEpicIdx(idx); setSelectedStory(null);}}>
                <div className="epic-meta-line">
                  <div className="epic-key-small">{epic.epicId}</div>
                  <div className="epic-count">{(epic.stories||[]).length} stories</div>
                    <button className="epic-download-btn" title="Download Epic" onClick={(e) => {e.stopPropagation(); /* TODO: implement download logic */}} style={{marginLeft:8, background:'none', border:'none', cursor:'pointer'}}>
                      <DownloadIcon />
                    </button>
                </div>
                <div className="epic-name-small">{epic.epicName}</div>
              </button>
            ))}
            {filteredEpics.length===0 && <div className="empty-side">No epics match</div>}
          </div>
        </aside>

        <main className="epic-main">
          <div className="epic-main-header">
            <h4 className="epic-main-title">{currentEpic ? (currentEpic.epic_name || currentEpic.epic_key) : 'No epic selected'}</h4>
          </div>

          <div className="stories-list">
            {(currentEpic && (currentEpic.stories||[]).length>0) ? currentEpic.stories.map((story)=> (
              <div key={story.storyId || story.key || Math.random()} className="story-card">
                <div className="story-row">
                  <div className="story-left">
                    <div className="story-key-small">{story.storyId || story.key}</div>
                    <div className="story-summary-small">{story.summary || story.message || ''}</div>
                  </div>
                  <div className="story-right">
                    <div className="story-meta-small">
                      {(story.features || []).length} features and{' '}
                      {story.test_count || (story.tests || []).length || 0} test cases
                      {story.testExecution && story.testExecution.total > 0 && (
                        <span className="story-exec-inline">
                          {' '}
                          · run:{' '}
                          <span className={story.testExecution.failed > 0 ? 'exec-bad' : 'exec-ok'}>
                            {story.testExecution.passed}/{story.testExecution.total} passed
                          </span>
                        </span>
                      )}
                    </div>
                    <div className="story-actions-inline">
                      <button className="modal-btn ok" onClick={()=>setSelectedStory(story)}>Open</button>
                    </div>
                    <button className="story-download-btn" title="Download Story" onClick={(e) => {e.stopPropagation(); /* TODO: implement download logic */}} style={{background:'none', border:'none', cursor:'pointer'}}>
                      <DownloadIcon />
                    </button>
                  </div>
                </div>
              </div>
            )) : (
              <div className="empty-main">No stories in this epic</div>
            )}
          </div>
        </main>
      </div>

      {selectedStory && (
        <FeaturePreview
          story={selectedStory}
          onClose={() => setSelectedStory(null)}
          reportData={reportData}
          sessionId={sessionId}
          onFeatureContentSaved={onFeatureContentSaved}
        />
      )}
    </div>
  );
}
