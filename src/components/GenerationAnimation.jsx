import React from 'react';
import '../styles/GenerationAnimation.css';

/**
 * @param {Array<{ key: string, label: string, ui: string, raw?: string }>} steps
 * @param {string} [progressNote] small print under the stepper
 */
function GenerationAnimation({ steps, progressNote }) {
  const list = Array.isArray(steps) && steps.length > 0 ? steps : [];

  return (
    <div className="generation-animation-wrap">
      <div className="generation-animation">
        {list.map((stage) => {
          const cls = ['stage'];
          if (stage.ui === 'active') cls.push('active');
          if (stage.ui === 'completed') cls.push('completed');
          if (stage.ui === 'error') cls.push('error');
          if (stage.ui === 'skipped') cls.push('skipped');
          return (
            <div key={stage.key} className={cls.join(' ')}>
              <div className="stage-icon">
                {stage.ui === 'active' ? (
                  <span className="loader" />
                ) : stage.ui === 'completed' ? (
                  <span className="checkmark">✔</span>
                ) : stage.ui === 'error' ? (
                  <span className="stage-error-icon">✕</span>
                ) : stage.ui === 'skipped' ? (
                  <span className="stage-skip-icon">—</span>
                ) : (
                  <span className="dot" />
                )}
              </div>
              <div className="stage-label">{stage.label}</div>
            </div>
          );
        })}
      </div>
      {progressNote ? <p className="generation-progress-note">{progressNote}</p> : null}
    </div>
  );
}

export default GenerationAnimation;
