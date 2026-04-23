import React, { useState } from 'react';
import '../styles/ResultsSection.css';

function StoryRow({story, onView}){
  const [open, setOpen] = useState(false);
  const features = story.features || [];
  const scenariosCount = features.reduce((sum, f) => sum + ((f.parsedFeatures || []).reduce((s, pf) => s + (pf.scenarios?.length || 0), 0)), 0);
  return (
    <div className="story-row">
      <div className="story-main">
        <div className="story-key">{story.storyId || story.key || 'UNKNOWN'}</div>
        <div className={`story-status story-${(story.status||'pending')}`}>{story.status || 'pending'}</div>
        <div className="story-summary">{story.message || story.summary || ''}</div>
        <div className="story-meta">{scenariosCount} scenarios</div>
        <div className="story-actions">
          <button onClick={() => { setOpen(!open); onView && onView(story); }}>{open ? 'Hide' : 'View'}</button>
        </div>
      </div>
      {open && (
        <div className="story-detail">
          {features.length === 0 && <div className="no-features">No feature files generated for this story.</div>}
          {features.map((f, idx) => (
            <div key={idx} className="feature-preview">
              <div className="feature-file">{f.fileName || `feature-${idx+1}.feature`}</div>
              <pre className="feature-content">{f.content || (f.parsedFeatures && f.parsedFeatures.map(p=>p.name).join('\n') )}</pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function StoriesTable({bulkHierarchy, onViewStory}){
  const rows = [];
  (bulkHierarchy || []).forEach((epic) => {
    (epic.stories || []).forEach((s) => rows.push(s));
  });

  if (rows.length === 0) return null;

  return (
    <div className="stories-table">
      {rows.map((story, idx) => (
        <StoryRow key={story.storyId || story.key || idx} story={story} onView={(s)=>{ onViewStory && onViewStory(s); }} />
      ))}
    </div>
  );
}
