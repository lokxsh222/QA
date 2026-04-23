import React, { useState } from 'react';
import '../styles/ResultsSection.css';
import { DownloadIcon } from './Icons';

function EpicCard({epic, index, expanded, onToggle, onViewStory}){
  const stories = epic.stories || [];
  return (
    <div className="epic-card">
      <button className="epic-toggle" onClick={() => onToggle(index)}>
        <div className="epic-left">
          <div className="epic-key">{epic.epicId || epic.epic_id || 'UNASSIGNED'}</div>
          <div className="epic-name">{epic.name || epic.summary || ''}</div>
        <button className="epic-download-btn" title="Download Epic" onClick={(e) => {e.stopPropagation(); /* TODO: implement download logic */}} style={{marginLeft:8, background:'none', border:'none', cursor:'pointer'}}>
          <DownloadIcon />
        </button>
        </div>
        <div className="epic-meta">{stories.length} stories</div>
      </button>
      {expanded && (
        <div className="epic-stories">
          {stories.map((s, si) => (
            <div key={s.storyId || s.key || si} className="story-row-inline">
              <div className="story-main-inline">
                <div className="story-key-inline">{s.storyId || s.key || 'UNKNOWN'}</div>
                <div className={`story-status story-${(s.status||'pending')}`}>{s.status || 'pending'}</div>
                {s.testExecution && s.testExecution.total > 0 && (
                  <span
                    className={`story-exec-pill ${s.testExecution.failed > 0 ? 'fail' : 'ok'}`}
                    title="Last Behave run (matched by .feature file name)"
                  >
                    tests {s.testExecution.passed}/{s.testExecution.total} ok
                  </span>
                )}
                <div className="story-summary-inline">{s.summary || s.message || ''}</div>
              </div>
              <div className="story-actions-inline">
                <button className="modal-btn" onClick={() => onViewStory && onViewStory(s)}>View</button>
                  <button className="story-download-btn" title="Download Story" onClick={(e) => {e.stopPropagation(); /* TODO: implement download logic */}} style={{marginLeft:8, background:'none', border:'none', cursor:'pointer'}}>
                    <DownloadIcon />
                  </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ResultSummary({stats, bulkHierarchy = [], onViewStory}){
  const [expandedMap, setExpandedMap] = useState({});

  const toggleEpic = (idx) => setExpandedMap((p) => ({ ...p, [idx]: !p[idx] }));

  const epicCount = bulkHierarchy.length;
  const storyCount = bulkHierarchy.reduce((s, e) => s + ((e.stories || []).length || 0), 0);

  return (
    <div className="result-summary-accordion">
      <div className="summary-cards-row">
        <div className="stat-card"><div className="stat-value">{epicCount}</div><div className="stat-label">Epics</div></div>
        <div className="stat-card"><div className="stat-value">{storyCount}</div><div className="stat-label">Stories</div></div>
        <div className="stat-card"><div className="stat-value">{stats?.features ?? '-'}</div><div className="stat-label">Features</div></div>
        <div className="stat-card"><div className="stat-value">{stats?.scenarios ?? '-'}</div><div className="stat-label">Scenarios</div></div>
        <div className="stat-card"><div className="stat-value">{stats?.steps ?? '-'}</div><div className="stat-label">Steps</div></div>
      </div>

      <div className="epics-list">
        {(bulkHierarchy || []).map((epic, idx) => (
          <EpicCard
            key={`${epic.epicId || epic.epic_id || 'epic'}-${idx}`}
            epic={epic}
            index={idx}
            expanded={!!expandedMap[idx]}
            onToggle={toggleEpic}
            onViewStory={onViewStory}
          />
        ))}
      </div>
    </div>
  );
}
