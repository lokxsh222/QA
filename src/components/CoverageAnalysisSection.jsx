import React, { useMemo } from 'react';
import CoverageAnalysisDashboard, { aggregateCoverageFromBulkHierarchy } from './CoverageAnalysisDashboard';
import CoverageRefinementPanel from './CoverageRefinementPanel';
import '../styles/ResultsSection.css';

function buildStoryOptionsForCoverage(epics, jiraStory, jiraStories) {
  const fromBulk = [];
  const seen = new Set();
  if (Array.isArray(epics)) {
    for (const epic of epics) {
      for (const s of epic.stories || []) {
        const id = s.storyId || s.key || s.id;
        if (!id || seen.has(String(id))) continue;
        seen.add(String(id));
        const summary = s.summary || s.message || s.title || '';
        fromBulk.push({
          key: String(id),
          label: summary ? `${id} — ${summary}` : String(id),
        });
      }
    }
  }
  if (fromBulk.length) return fromBulk;
  const keys = Array.isArray(jiraStory) ? jiraStory : [];
  return keys.map((k) => {
    const sd = (jiraStories || []).find((x) => x.key === k) || {};
    const summary = sd.summary || '';
    return {
      key: String(k),
      label: summary ? `${k} — ${summary}` : String(k),
    };
  });
}

/**
 * Full-page coverage tab: aggregates per-story `coverage_analysis` from the last orchestration.
 */
export default function CoverageAnalysisSection({
  bulkHierarchy = [],
  jiraStory = [],
  jiraStories = [],
  onSubmitRefinement,
  refinementBusy = false,
}) {
  const epics = useMemo(() => {
    return (Array.isArray(bulkHierarchy) ? bulkHierarchy : []).map((e, idx) => {
      const epicId = e.epicId || e.epic_id || e.epic_key || e.key || `epic-${idx}`;
      const epicName = e.name || e.summary || e.epic_name || e.epic_summary || '';
      const stories = Array.isArray(e.stories) ? e.stories : [];
      const normStories = stories.map((s, si) => {
        const storyId = s.storyId || s.key || s.id || `story-${si}`;
        const summary = s.summary || s.message || s.title || '';
        const features = s.features || s.feature_files || s.files || [];
        const tests = s.tests || s.test_cases || s.test_list || [];
        return { ...s, storyId, summary, features, tests };
      });
      return { ...e, epicId, epicName, stories: normStories };
    });
  }, [bulkHierarchy]);

  const aggregated = useMemo(() => aggregateCoverageFromBulkHierarchy(epics), [epics]);

  const storyOptions = useMemo(
    () => buildStoryOptionsForCoverage(epics, jiraStory, jiraStories),
    [epics, jiraStory, jiraStories]
  );

  const fullyEmpty =
    !epics.some((e) => (e.stories || []).length > 0) && storyOptions.length === 0;

  const showRefinement = typeof onSubmitRefinement === 'function' && storyOptions.length > 0;

  if (fullyEmpty) {
    return (
      <div className="coverage-analysis-section">
        <div className="test-cases-empty-state">
          <div className="empty-state-icon" aria-hidden="true">
            📊
          </div>
          <h3>No coverage data yet</h3>
          <p>
            Generate tests from <strong>Jira Details</strong>. After the pipeline finishes, coverage scores from the
            coverage analysis agent appear here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="coverage-analysis-section">
      <div className="coverage-analysis-layout">
        <div className="coverage-analysis-main">
          {!aggregated ? (
            <div className="test-cases-empty-state">
              <div className="empty-state-icon" aria-hidden="true">
                📊
              </div>
              <h3>Coverage analysis not available</h3>
              <p>
                The last run did not return <code className="coverage-inline-code">coverage_analysis</code>{' '}
                (subagent may be offline or the orchestration skipped that step). Re-generate tests with the full stack
                running, including the coverage subagent on port 8004. You can still refine and re-run below if a story
                is selected under Jira Details.
              </p>
            </div>
          ) : (
            <CoverageAnalysisDashboard analysis={aggregated} />
          )}
        </div>
        {showRefinement && (
          <CoverageRefinementPanel
            storyOptions={storyOptions}
            dimensionScores={aggregated?.dimensions || null}
            onSubmitRefinement={onSubmitRefinement}
            busy={refinementBusy}
          />
        )}
      </div>
    </div>
  );
}
