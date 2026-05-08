import React, { useState } from 'react';
import ModalPortal from './ModalPortal';
import extractEndpointsFromOpenApi from '../utils/extractEndpointsFromOpenApi';
import '../styles/ResultsSection.css';
import '../styles/InputSection.css';

function GeneratePanel({
  testUrl,
  setTestUrl,
  generateStatus,
  setGenerateStatus,
  handleGenerate,
  handleCancelGenerate,
  onGenerationComplete,
  handleReuseTestCasesFromDb = () => {},
  hasStoriesSelected = false,
}) {
  // Endpoint discovery state
  const [openApiJson, setOpenApiJson] = useState(null);
  const [endpoints, setEndpoints] = useState([]);
  const [showEndpointsModal, setShowEndpointsModal] = useState(false);
  const [showApiErrorModal, setShowApiErrorModal] = useState(false);
  const [apiErrorMessage, setApiErrorMessage] = useState('');

  const fetchOpenApiJson = async () => {
    if (!testUrl) return null;
    try {
      const res = await fetch(`${testUrl}/openapi.json`);
      if (!res.ok) throw new Error('Failed to fetch OpenAPI JSON');
      const json = await res.json();
      setOpenApiJson(json);
      return json;
    } catch (err) {
      setApiErrorMessage(err.message || 'Error fetching OpenAPI JSON.');
      setShowApiErrorModal(true);
      return null;
    }
  };


  // Check OpenAPI before generating tests
  const handleGenerateWithOpenApiCheck = async () => {
    const json = openApiJson || await fetchOpenApiJson();
    if (!json) {
      setApiErrorMessage('Cannot reach OpenAPI endpoint. Please check the testing URL.');
      setShowApiErrorModal(true);
      return;
    }
    handleGenerate();
  } 

  const handleShowEndpoints = async () => {
    const json = openApiJson || await fetchOpenApiJson();
    if (json) {
      setEndpoints(extractEndpointsFromOpenApi(json));
      setShowEndpointsModal(true);
    }
  }

  return (
    <div className="results-section generate-panel">
      {/* Testing URL */}
      <div className="generate-panel-body">
        <section className="url-section generate-url-section">
          <label htmlFor="genTestUrl">Testing URL</label>
          <input
            type="text"
            id="genTestUrl"
            value={testUrl}
            onChange={(e) => setTestUrl(e.target.value)}
            placeholder="http://localhost:4000"
            className="endpoint-input"
          />
        </section>

        {/* Buttons row - Show Endpoints left, Generate Tests right */}
        <section className="buttons-row">
          <button className="action-btn gold-btn" onClick={handleShowEndpoints}>
            Show Endpoints
          </button>
          <button className="action-btn generate-btn" onClick={handleGenerate}>
            Generate Tests
          </button>
        </section>

        <section className="buttons-row buttons-row-secondary">
          <button
            type="button"
            className="action-btn gold-btn reuse-tests-btn"
            onClick={handleReuseTestCasesFromDb}
            disabled={!hasStoriesSelected}
            title={
              !hasStoriesSelected
                ? 'Select at least one story in the sidebar, then load saved tests from the database'
                : 'Load .feature files from the database for the selected story (or stories) and open Test Cases'
            }
          >
            Reuse test case
          </button>
        </section>
      </div>

      {/* OpenAPI error modal */}
      {showApiErrorModal && (
        <ModalPortal>
          <div className="modal-overlay" role="dialog" aria-modal="true">
            <div className="modal">
              <h3>OpenAPI Error</h3>
              <p className="modal-message">{apiErrorMessage}</p>
              <div className="modal-buttons">
                <button className="modal-btn ok" onClick={() => setShowApiErrorModal(false)}>OK</button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Endpoints modal */}
      {showEndpointsModal && endpoints.length > 0 && (
        <ModalPortal>
          <div className="modal-overlay" role="dialog" aria-modal="true">
            <div className="modal endpoints-modal">
              <h3>Available Endpoints</h3>
              <div className="endpoints-modal-content">
                {endpoints.map(({ path, methods }) => (
                  <div key={path} className="endpoint-item">
                    <div className="endpoint-path">{path}</div>
                    <div className="endpoint-methods">
                      {methods.map((method) => (
                        <span key={`${path}-${method}`} className={`method-badge method-${method.toLowerCase()}`}>
                          {method.toUpperCase()}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="modal-buttons">
                <button className="modal-btn ok" onClick={() => setShowEndpointsModal(false)}>Close</button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}

export default GeneratePanel;
