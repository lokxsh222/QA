import { describe, expect, it } from 'vitest';

import {
  inferLogKind,
  appendRecordingRowAtEnd,
  applyScenarioRecordingRow,
  flushPendingRecordingOnBoundary,
  insertRecordingLogRow,
  openScenarioFromParserState,
  scenarioRecordingLogKind,
  type LiveLogRow,
} from './liveLogUtils';

describe('inferLogKind', () => {
  it('marks completed steps as pass even when line contains Given/When/Then', () => {
    const line =
      'Then the page should contain text "Please enter a valid email address" ... passed in 0.005s';
    expect(inferLogKind(line, 'stdout')).toBe('pass');
  });

  it('marks failed steps as fail', () => {
    const line = 'And the page should contain text "Password must be at least 8 characters" ... failed in 30.004s';
    expect(inferLogKind(line, 'stdout')).toBe('fail');
  });

  it('marks Behave summary with failures as fail, not pass', () => {
    expect(inferLogKind('0 features passed, 1 failed, 0 skipped', 'stdout')).toBe('fail');
    expect(inferLogKind('7 scenarios passed, 1 failed, 1 error, 0 skipped', 'stdout')).toBe('fail');
    expect(inferLogKind('54 steps passed, 1 failed, 1 error, 3 skipped', 'stdout')).toBe('fail');
  });

  it('marks all-pass summaries as pass', () => {
    expect(inferLogKind('1 feature passed, 0 failed, 0 skipped', 'stdout')).toBe('pass');
    expect(inferLogKind('6 scenarios passed, 0 failed, 0 skipped', 'stdout')).toBe('pass');
  });

  it('marks Playwright failure detail lines as fail', () => {
    expect(inferLogKind('ASSERT FAILED: Locator expected to be visible', 'stdout')).toBe('fail');
    expect(inferLogKind('  - alert: Please enter a valid email address.', 'stdout')).toBe('fail');
    expect(inferLogKind('File "features/steps/frontend_steps.py", line 317', 'stdout')).toBe('fail');
  });

  it('marks errored scenario headers as fail, not run', () => {
    expect(inferLogKind('Errored scenarios:', 'stdout')).toBe('fail');
    expect(inferLogKind('Failing scenarios:', 'stdout')).toBe('fail');
  });
});

describe('scenarioRecordingLogKind', () => {
  it('uses fail when scenario is in failed labels', () => {
    const kind = scenarioRecordingLogKind(
      'Empty email and password submission shows validation errors',
      ['Frontend scenarios for POC-LOGIN-001 — Empty email and password submission shows validation errors'],
      []
    );
    expect(kind).toBe('fail');
  });

  it('uses pass when scenario is in passed labels', () => {
    const kind = scenarioRecordingLogKind(
      'Sign-in screen layout and elements visible',
      [],
      ['Frontend scenarios for POC-LOGIN-001 — Sign-in screen layout and elements visible']
    );
    expect(kind).toBe('pass');
  });

  it('uses pass for still-open scenario that has not failed', () => {
    const open = openScenarioFromParserState({
      active: true,
      scenarioFailed: false,
      currentScenarioTitle: 'Forgot password navigation to recovery screen',
    });
    expect(
      scenarioRecordingLogKind('Forgot password navigation to recovery screen', [], [], open)
    ).toBe('pass');
  });

  it('uses fail for still-open scenario marked failed', () => {
    const open = openScenarioFromParserState({
      active: true,
      scenarioFailed: true,
      currentScenarioTitle: 'Empty email and password submission shows validation errors',
    });
    expect(
      scenarioRecordingLogKind('Empty email and password submission shows validation errors', [], [], open)
    ).toBe('fail');
  });
});

describe('insertRecordingLogRow', () => {
  const row = (msg: string): LiveLogRow => ({ t: '01:00:00.00', kind: 'pass', msg, videoUrl: 'v' });

  it('appends when scenario steps are not in the log yet', () => {
    const prev: LiveLogRow[] = [row('Running: Scenario: Last scenario')];
    const rec = row('Scenario recording · Last scenario');
    const out = insertRecordingLogRow(prev, rec, 'Last scenario');
    expect(out).toHaveLength(2);
  });

  it('inserts after the last step for the scenario', () => {
    const prev: LiveLogRow[] = [
      row('Running: Scenario: Forgot password navigation to recovery screen'),
      row('Then recovery ... passed in 1s'),
      row('1 feature passed, 0 failed, 0 skipped'),
    ];
    const rec = row('Scenario recording · Forgot password navigation to recovery screen');
    const out = insertRecordingLogRow(prev, rec, 'Forgot password navigation to recovery screen');
    expect(out).toHaveLength(4);
    expect(out[2].msg).toContain('Scenario recording');
    expect(out[3].msg).toContain('1 feature passed');
  });
});

describe('applyScenarioRecordingRow', () => {
  const row = (msg: string): LiveLogRow => ({ t: '01:00:00.00', kind: 'pass', msg, videoUrl: 'v' });

  it('defers recording until steps exist, then flushes on summary boundary', () => {
    const running = row('Running: Scenario: Forgot password navigation to recovery screen');
    const rec = row('Scenario recording · Forgot password navigation to recovery screen');
    const deferred = applyScenarioRecordingRow([running], rec, 'Forgot password navigation to recovery screen', null);
    expect(deferred.pending).not.toBeNull();
    expect(deferred.rows).toHaveLength(1);

    const withSteps = [
      ...deferred.rows,
      row('Then end ... passed in 1s'),
      row('1 feature passed, 0 failed, 0 skipped'),
    ];
    const flushed = flushPendingRecordingOnBoundary(withSteps, deferred.pending, '1 feature passed, 0 failed, 0 skipped');
    expect(flushed.pending).toBeNull();
    expect(flushed.rows[2].msg).toContain('Scenario recording');
    expect(flushed.rows[3].msg).toContain('1 feature passed');
  });
});

describe('appendRecordingRowAtEnd', () => {
  it('always appends at the end of the log', () => {
    const prev: LiveLogRow[] = [
      { t: '01:00:00.00', kind: 'run', msg: 'Running: Scenario: Forgot password' },
      { t: '01:00:01.00', kind: 'fail', msg: 'Then ... failed' },
      { t: '01:00:02.00', kind: 'pass', msg: 'Scenario recording · Forgot password' },
    ];
    const rec: LiveLogRow = {
      t: '01:05:00.00',
      kind: 'fail',
      msg: '[retry] Recording · Forgot password',
      videoUrl: 'v',
    };
    const out = appendRecordingRowAtEnd(prev, rec);
    expect(out).toHaveLength(4);
    expect(out[3].msg).toContain('[retry] Recording');
  });
});
