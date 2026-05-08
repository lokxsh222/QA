import React, { useCallback, useEffect, useMemo, useState } from 'react';

const DIMENSION_CHIPS = [
  {
    key: 'negative_testing',
    short: 'Negative tests',
    template: 'Add more negative test cases: invalid payloads, auth failures, 4xx/5xx where the SPEC allows.',
  },
  {
    key: 'edge_boundary_coverage',
    short: 'Edge / boundary',
    template: 'Strengthen edge and boundary coverage: min/max values, empty bodies, and limit cases per OpenAPI/SPEC.',
  },
  {
    key: 'integration_coverage',
    short: 'Integration',
    template: 'Add integration-style scenarios that chain calls or depend on prior responses where the SPEC requires it.',
  },
  {
    key: 'security_scenario_coverage',
    short: 'Security',
    template: 'Add security-focused scenarios (authorization, tampering, injection-safe assertions) per SPEC.',
  },
];

/**
 * Chat-style refinement panel: sends instructions as qa_generation_refinement and re-runs full orchestration for one story.
 */
export default function CoverageRefinementPanel({
  storyOptions = [],
  dimensionScores = null,
  onSubmitRefinement,
  busy = false,
}) {
  const [selectedKey, setSelectedKey] = useState('');
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState([]);

  useEffect(() => {
    if (!storyOptions.length) {
      setSelectedKey('');
      return;
    }
    setSelectedKey((prev) => {
      if (prev && storyOptions.some((o) => o.key === prev)) return prev;
      return storyOptions[0].key;
    });
  }, [storyOptions]);

  const lowDimensions = useMemo(() => {
    const dims = dimensionScores && typeof dimensionScores === 'object' ? dimensionScores : {};
    return DIMENSION_CHIPS.filter((c) => {
      const v = Number(dims[c.key]);
      return !Number.isNaN(v) && v < 60;
    });
  }, [dimensionScores]);

  const chipSource = useMemo(() => {
    return lowDimensions.length ? lowDimensions : DIMENSION_CHIPS.slice(0, 2);
  }, [lowDimensions]);

  const handleChip = useCallback((template) => {
    setDraft((d) => (d.trim() ? `${d.trim()}\n\n${template}` : template));
  }, []);

  const runSubmit = async (mergeSaved) => {
    const msg = draft.trim();
    if (!msg || !selectedKey) return;
    setMessages((m) => [...m, { role: 'user', text: msg }]);
    setDraft('');
    try {
      await onSubmitRefinement({ storyKey: selectedKey, message: msg, mergeSaved });
      setMessages((m) => [
        ...m,
        {
          role: 'assistant',
          text:
            'Pipeline finished. Test cases and coverage for this story were updated where the orchestration succeeded.',
        },
      ]);
    } catch (e) {
      const err = e && e.message ? e.message : 'Request failed';
      setMessages((m) => [...m, { role: 'assistant', text: `Error: ${err}` }]);
    }
  };

  if (!storyOptions.length) {
    return null;
  }

  return (
    <div className="coverage-refinement-panel">
      <h3 className="coverage-refinement-title">Refine and re-run</h3>
      <p className="coverage-refinement-lead">
        Describe how to improve tests (for example, more negative cases). The full QA pipeline runs again for the
        selected story, using your text as <code className="coverage-inline-code">GENERATION_REFINEMENT</code> in test
        case generation.
      </p>

      <label className="coverage-refinement-field">
        <span className="coverage-refinement-label">Story</span>
        <select
          className="coverage-refinement-select"
          value={selectedKey}
          onChange={(ev) => setSelectedKey(ev.target.value)}
          disabled={busy}
        >
          {storyOptions.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
      </label>

      {chipSource.length > 0 && (
        <div className="coverage-refinement-chips" aria-label="Quick prompts">
          {chipSource.map((c) => (
            <button
              key={c.key}
              type="button"
              className="coverage-refinement-chip"
              disabled={busy}
              onClick={() => handleChip(c.template)}
            >
              {c.short}
            </button>
          ))}
        </div>
      )}

      <div className="coverage-refinement-messages" aria-live="polite">
        {messages.map((m, i) => (
          <div
            key={`${i}-${m.role}`}
            className={`coverage-refinement-msg coverage-refinement-msg--${m.role}`}
          >
            {m.text}
          </div>
        ))}
      </div>

      <textarea
        className="coverage-refinement-textarea"
        rows={4}
        placeholder="e.g. Add more negative tests for POST /api/units including invalid unit codes…"
        value={draft}
        onChange={(ev) => setDraft(ev.target.value)}
        disabled={busy}
      />

      <div className="coverage-refinement-actions">
        <button
          type="button"
          className="coverage-refinement-btn coverage-refinement-btn--primary"
          disabled={busy || !draft.trim()}
          onClick={() => runSubmit(false)}
        >
          Regenerate from scratch
        </button>
        <button
          type="button"
          className="coverage-refinement-btn coverage-refinement-btn--secondary"
          disabled={busy || !draft.trim()}
          onClick={() => runSubmit(true)}
        >
          Merge with saved DB tests
        </button>
      </div>

      <p className="coverage-refinement-footnote">
        <strong>Merge with saved DB tests</strong> uses the same flow as Jira saved tests: rows must exist in the
        database for that issue. <strong>Regenerate from scratch</strong> runs the pipeline without merging stored DB
        tests; when this session already has a prior <code className="coverage-inline-code">intent_plan</code> for the
        story, new intents are <strong>added</strong> to that plan from your refinement (you should see more scenarios
        than the previous run).
      </p>
    </div>
  );
}
