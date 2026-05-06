import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ZapIcon } from './Icons';
import '../styles/EntryGate.css';

/**
 * (1) Jira / Atlassian OAuth — must complete before the app unlocks.
 * (2) Choose Backend vs Frontend (under test). Frontend is disabled until shipped.
 */
function EntryGate({ step, onPickTarget, onJiraOAuth }) {
  return (
    <div className="entry-gate">
      <motion.div
        className="entry-gate-card"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45 }}
      >
        <div className="entry-gate-brand">
          <span className="entry-gate-logo">
            <ZapIcon />
          </span>
          <div>
            <h1 className="entry-gate-title">QA Agent</h1>
            <p className="entry-gate-sub">AI-assisted test design &amp; execution</p>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {step === 'login' && (
            <motion.div
              key="login"
              className="entry-gate-form"
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 12 }}
              transition={{ duration: 0.25 }}
            >
              <h2 className="entry-gate-step-title">Connect to Jira</h2>
              <p className="entry-gate-hint">
                Sign in with your Atlassian account (same consent screen as <strong>QA Dashboard</strong> on your Jira
                site). After you approve access, you will choose how you are testing your system.
              </p>
              <button type="button" className="entry-gate-primary" onClick={onJiraOAuth}>
                Continue with Atlassian / Jira
              </button>
              <p className="entry-gate-footnote">
                Uses your configured OAuth app. The browser may leave this host briefly, then return here.
              </p>
            </motion.div>
          )}

          {step === 'target' && (
            <motion.div
              key="target"
              className="entry-gate-target"
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: 0.25 }}
            >
              <h2 className="entry-gate-step-title">What are you testing?</h2>
              <p className="entry-gate-hint">
                We set a default <strong>API base URL</strong> for OpenAPI discovery and Behave. You can change it later
                under Jira Details.
              </p>
              <div className="entry-gate-target-grid">
                <div
                  className="entry-gate-target-card entry-gate-target-card--disabled"
                  role="group"
                  aria-disabled="true"
                  aria-label="Frontend testing — coming soon"
                >
                  <span className="entry-gate-coming-soon">Coming soon</span>
                  <span className="entry-gate-target-icon" aria-hidden>
                    ◈
                  </span>
                  <span className="entry-gate-target-name">Frontend (browser app)</span>
                  <span className="entry-gate-target-desc">
                    UI-driven flows and component tests — <strong>in development</strong>. Not available yet.
                  </span>
                </div>
                <button
                  type="button"
                  className="entry-gate-target-card entry-gate-target-card--active"
                  onClick={() => onPickTarget('backend')}
                >
                  <span className="entry-gate-target-icon" aria-hidden>
                    ⬡
                  </span>
                  <span className="entry-gate-target-name">Backend (HTTP API)</span>
                  <span className="entry-gate-target-desc">
                    Default base URL <code>http://localhost:4000</code> — REST / BFF / services under test.
                  </span>
                </button>
              </div>
              <p className="entry-gate-hint entry-gate-hint--tight">
                Tip: after you open the workspace, use the browser <strong>Back</strong> button to return to this
                screen (same tab history). If Back still shows Atlassian, use <strong>Sign out</strong> in the header and
                sign in again — we replace the first hop to Jira where possible.
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

export default EntryGate;
