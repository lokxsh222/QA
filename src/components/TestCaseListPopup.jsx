import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

function TestCaseListPopup({ testCases = [], onClose, onClear }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const content = (
    <div className="tc-modal-overlay" onClick={onClose}>
      <div className="tc-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tc-modal-header">
          <div style={{ textAlign: 'center' }}>
            <h3>This Ticket already has test cases associated with it</h3>
            <div className="tc-subheading">Do you still want to continue?</div>
          </div>
          <button className="tc-close-btn" onClick={onClose}>✕</button>
        </div>
        <div className="tc-action-row">
          <button className="tc-btn continue" onClick={onClose}>Continue</button>
          <button className="tc-btn clear" onClick={() => { if (onClear) onClear(); if (onClose) onClose(); }}>Clear</button>
        </div>
        <div className="tc-modal-body">
          {testCases.length === 0 && <div className="tc-empty">No test cases found for this story.</div>}
          {testCases.map((tc) => (
            <TestCaseRow key={tc.oid} tc={tc} />
          ))}
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body);
  }
  return content;
}

export default TestCaseListPopup;


function TestCaseRow({ tc }) {
  const [open, setOpen] = useState(false);

  const extractSteps = (tc) => {
    // Prioritize assertions as the authoritative steps
    if (Array.isArray(tc.assertions) && tc.assertions.length) {
      const fmt = tc.assertions.map((a) => {
        if (a === null || a === undefined) return String(a);
        if (typeof a === 'string' || typeof a === 'number' || typeof a === 'boolean') return String(a);
        if (typeof a === 'object') {
          return a.name || a.title || a.description || a.text || a.step || JSON.stringify(a);
        }
        return String(a);
      });
      return { steps: fmt, fromAssertions: true };
    }

    // Try response_json for behave-like structure
    const resp = tc.response_json || {};
    const req = tc.request_json || {};
    const steps = [];

    try {
      // If response_json is a full behave report (list of features)
      if (Array.isArray(resp)) {
        resp.forEach((feature) => {
          (feature.elements || []).forEach((scenario) => {
            (scenario.steps || []).forEach((s) => {
              if (s.name) steps.push(s.name);
            });
          });
        });
      } else if (resp && resp.elements) {
        (resp.elements || []).forEach((scenario) => {
          (scenario.steps || []).forEach((s) => {
            if (s.name) steps.push(s.name);
          });
        });
      }
    } catch (e) {
      // ignore
    }

    // Fallback: request_json may contain steps or gherkin
    // If response_json contains an assertions array, use that
    if (steps.length === 0) {
      try {
        if (resp && Array.isArray(resp.assertions) && resp.assertions.length) {
          resp.assertions.forEach((a) => {
            if (typeof a === 'string') steps.push(a);
            else if (a && a.name) steps.push(a.name);
            else steps.push(JSON.stringify(a));
          });
        }
      } catch (e) {}
    }

    if (steps.length === 0) {
      try {
        if (req && Array.isArray(req.steps)) {
          req.steps.forEach((s) => { if (s.name) steps.push(s.name); });
        } else if (req && req.gherkin) {
          steps.push(req.gherkin);
        }
      } catch (e) {}
    }

    return { steps, fromAssertions: false };
  };

  const { steps, fromAssertions } = extractSteps(tc);

  return (
    <div className="tc-row">
      <div className="tc-row-header" onClick={() => setOpen(!open)} style={{display:'flex',justifyContent:'space-between',alignItems:'center',cursor:'pointer'}}>
        <div>
          <div className="tc-title">{tc.name || tc.oid}</div>
          {tc.last_status && <div className="tc-status">{tc.last_status}</div>}
        </div>
        <div style={{marginLeft:12}}>{open ? '▾' : '▸'}</div>
      </div>
      {open && (
        <div className="tc-row-body">
          {steps.length > 0 ? (
            <div className="tc-steps">
              <h4>Steps</h4>
              <ol>
                {steps.map((s, i) => (
                  <li key={i}><pre style={{whiteSpace:'pre-wrap',margin:0}}>{s}</pre></li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="tc-no-steps">
              <div>No explicit steps found; showing payloads and assertions.</div>
            </div>
          )}

          {tc.payloads && (
            <div style={{marginTop:8}}>
              <h4>Payloads</h4>
              <pre className="tc-payload">{JSON.stringify(tc.payloads, null, 2)}</pre>
            </div>
          )}

          {!fromAssertions && tc.assertions && tc.assertions.length > 0 && (
            <div style={{marginTop:8}}>
              <h4>Assertions</h4>
              <pre className="tc-payload">{JSON.stringify(tc.assertions, null, 2)}</pre>
            </div>
          )}

          {(tc.request_json && Object.keys(tc.request_json).length > 0) && (
            <div style={{marginTop:8}}>
              <h4>Execution Request JSON</h4>
              <pre className="tc-payload">{JSON.stringify(tc.request_json, null, 2)}</pre>
            </div>
          )}

          {/* Execution response JSON hidden by request */}
        </div>
      )}
    </div>
  );
}
