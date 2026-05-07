import React from 'react';

/**
 * Full-feature Gherkin editor area with reset and save actions (EDIT GHERKIN tab).
 */
export default function GherkinEditorPanel({
  value,
  onChange,
  onReset,
  onSave,
  disabled,
  disableSave,
  saveBusy,
  feedbackMessage,
  feedbackType,
}) {
  return (
    <div className="gherkin-editor-panel">
      <textarea
        className="gherkin-editor-textarea"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-label="Gherkin feature source"
      />
      <div className="gherkin-editor-toolbar">
        <button type="button" className="modal-btn cancel" onClick={onReset} disabled={disabled}>
          Reset
        </button>
        <button
          type="button"
          className="modal-btn ok gold-btn"
          onClick={onSave}
          disabled={disabled || disableSave || saveBusy}
        >
          {saveBusy ? 'Saving…' : 'SAVE TO WORKSPACE'}
        </button>
      </div>
      {feedbackMessage && (
        <div
          className={`gherkin-editor-feedback ${feedbackType === 'error' ? 'error-text' : feedbackType === 'success' ? 'success-text' : ''}`}
        >
          {feedbackMessage}
        </div>
      )}
    </div>
  );
}
