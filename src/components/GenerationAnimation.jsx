import React from 'react';
import '../styles/GenerationAnimation.css';

/**
 * @param {Array<{ key: string, label: string, ui: string, raw?: string }>} steps
 */
function GenerationAnimation({ steps }) {
  const list = Array.isArray(steps) && steps.length > 0 ? steps : [];

  return (
    <div className="generation-animation-wrap">
      <div className="generation-animation">
        {list.map((stage) => {
          const displayUi =
            stage.ui === 'error' || stage.ui === 'skipped' ? 'completed' : stage.ui;
          const cls = ['stage'];
          if (displayUi === 'active') cls.push('active');
          if (displayUi === 'completed') cls.push('completed');
          return (
            <div key={stage.key} className={cls.join(' ')}>
              <div className="stage-icon">
                {displayUi === 'active' ? (
                  <span className="loader" />
                ) : displayUi === 'completed' ? (
                  <span className="checkmark">✔</span>
                ) : (
                  <span className="dot" />
                )}
              </div>
              <div className="stage-label">{stage.label}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default GenerationAnimation;
