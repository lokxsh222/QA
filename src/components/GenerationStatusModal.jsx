import React from 'react';
import ModalPortal from './ModalPortal';
import GenerationAnimation from './GenerationAnimation';
import '../styles/ResultsSection.css';

/**
 * Full-screen generation progress modal — mounted at app root so it appears from any tab (e.g. Coverage Analysis refinement).
 */
export default function GenerationStatusModal({
  generateStatus,
  setGenerateStatus,
  handleCancelGenerate,
  onGenerationComplete,
}) {
  const visible =
    generateStatus && ['loading', 'error', 'success'].includes(generateStatus.type);
  if (!visible) {
    return null;
  }

  const handleModalOk = () => {
    const wasSuccess = generateStatus?.type === 'success';
    setGenerateStatus(null);
    if (wasSuccess && onGenerationComplete) {
      onGenerationComplete();
    }
  };

  const handleModalCancel = () => {
    handleCancelGenerate();
  };

  return (
    <ModalPortal>
      <div className="modal-overlay" role="dialog" aria-modal="true">
        <div className="modal">
          <h3>
            {generateStatus?.type === 'loading' ? (
              generateStatus?.loadFromDbOnly ? (
                <span className="gold-text">
                  {generateStatus?.message || 'Retrieving data from the DB…'}
                </span>
              ) : (
                <span className="gold-text">Generating Tests...</span>
              )
            ) : generateStatus?.type === 'success' ? (
              <span className="success-text">Generation complete</span>
            ) : (
              'Generation failed'
            )}
          </h3>
          {generateStatus?.type === 'loading' ? (
            <div className="modal-generate-loading">
              {!generateStatus?.loadFromDbOnly ? (
                <>
                  <p className="modal-message">
                    {generateStatus?.message || 'Generation in progress...'}
                  </p>
                  <GenerationAnimation steps={generateStatus?.orchestrationSteps} />
                </>
              ) : (
                <p className="modal-message">
                  {generateStatus?.message || 'Retrieving data from the DB…'}
                </p>
              )}
            </div>
          ) : (
            <p className="modal-message">
              {generateStatus?.message || 'Generation in progress...'}
            </p>
          )}
          <div className="modal-buttons">
            {generateStatus?.type === 'loading' && (
              <button type="button" className="modal-btn cancel" onClick={handleModalCancel}>
                Cancel
              </button>
            )}
            {generateStatus?.type !== 'loading' && (
              <button
                type="button"
                className={
                  generateStatus?.type === 'success' ? 'modal-btn ok gold-btn' : 'modal-btn ok'
                }
                onClick={handleModalOk}
              >
                {generateStatus?.type === 'success' ? 'Go to Test Cases' : 'OK'}
              </button>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
