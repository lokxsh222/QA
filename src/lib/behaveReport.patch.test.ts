import { describe, expect, it } from 'vitest';

import { applyBehaveReportScenarioPatch, aggregateScenarioStats, buildBehaveReportFromWebAppRun } from './behaveReport';

describe('applyBehaveReportScenarioPatch', () => {
  it('patches scenario status without changing untouched scenarios', () => {
    const base = {
      features: [
        {
          name: 'One',
          location: 'behave/features/S/KEY/a.feature:0',
          elements: [
            {
              type: 'scenario',
              name: 'Alpha',
              status: 'failed',
              steps: [],
            },
            {
              type: 'scenario',
              name: 'Beta',
              status: 'passed',
              steps: [],
            },
          ],
        },
        {
          name: 'Two',
          location: 'behave/features/S/KEY/b.feature:0',
          elements: [
            {
              type: 'scenario',
              name: 'Gamma',
              status: 'passed',
              steps: [{ name: 'x' }],
            },
          ],
        },
      ],
    };

    const patch = {
      features: [
        {
          name: 'One',
          location: 'behave/features/S/KEY/a.feature:0',
          elements: [
            {
              type: 'scenario',
              name: 'Alpha',
              status: 'passed',
              steps: [{ name: 'new' }],
            },
          ],
        },
      ],
    };

    const merged = applyBehaveReportScenarioPatch(base, patch) as typeof base;

    expect(merged.features[0].elements.find((e) => e.name === 'Alpha')).toEqual(patch.features[0].elements[0]);
    expect(merged.features[0].elements.find((e) => e.name === 'Beta')).toEqual(base.features[0].elements[1]);
    expect(merged.features[1]).toEqual(base.features[1]);
    expect(merged.features[0].elements[0]?.status).toBe('passed');
  });

  it('handles top-level features array reports', () => {
    const base = [
      {
        location: 'x/y/z.feature:0',
        elements: [{ type: 'scenario', name: 'S', status: 'failed' }],
      },
    ];
    const patch = [
      {
        location: 'x/y/z.feature:0',
        elements: [{ type: 'scenario', name: 'S', status: 'passed' }],
      },
    ];

    const merged = applyBehaveReportScenarioPatch(base, patch) as typeof base;

    expect(merged).not.toBe(base);
    expect(merged[0].elements[0].status).toBe('passed');
  });
});

describe('buildBehaveReportFromWebAppRun retry patch', () => {
  const hierarchy = [
    {
      stories: [
        {
          storyId: 'STORY-1',
          features: [
            {
              fileName: 'generated.feature',
              parsedFeatures: [
                {
                  name: 'Frontend scenarios for POC-LOGIN-001',
                  scenarios: [
                    { name: 'Alpha' },
                    { name: 'Beta' },
                    { name: 'Gamma' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ];

  it('only patches scenarios present in passed/failed labels (partial retry)', () => {
    const base = {
      features: buildBehaveReportFromWebAppRun({
        sessionId: 'sess',
        storyId: 'STORY-1',
        bulkHierarchy: hierarchy,
        passedScenarioLabels: [
          'Frontend scenarios for POC-LOGIN-001 — Alpha',
          'Frontend scenarios for POC-LOGIN-001 — Beta',
        ],
        failedScenarioLabels: ['Frontend scenarios for POC-LOGIN-001 — Gamma'],
      }),
    };

    type ScenarioEl = { name: string; status: string };
    type FeatureBucket = { elements: ScenarioEl[] };

    const retryPatch = buildBehaveReportFromWebAppRun({
      sessionId: 'sess',
      storyId: 'STORY-1',
      bulkHierarchy: hierarchy,
      passedScenarioLabels: ['Frontend scenarios for POC-LOGIN-001 — Gamma'],
      failedScenarioLabels: [],
    }) as FeatureBucket[];

    expect(retryPatch[0].elements).toHaveLength(1);
    expect(retryPatch[0].elements[0].name).toBe('Gamma');
    expect(retryPatch[0].elements[0].status).toBe('passed');

    const merged = applyBehaveReportScenarioPatch(base, retryPatch) as {
      features: FeatureBucket[];
    };
    const agg = aggregateScenarioStats(merged.features);

    expect(agg.passed).toBe(3);
    expect(agg.failed).toBe(0);
    expect(merged.features[0].elements.find((e: ScenarioEl) => e.name === 'Alpha')?.status).toBe('passed');
    expect(merged.features[0].elements.find((e: ScenarioEl) => e.name === 'Beta')?.status).toBe('passed');
    expect(merged.features[0].elements.find((e: ScenarioEl) => e.name === 'Gamma')?.status).toBe('passed');
  });
});
