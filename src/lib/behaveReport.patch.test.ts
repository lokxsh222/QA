import { describe, expect, it } from 'vitest';

import { applyBehaveReportScenarioPatch } from './behaveReport';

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
