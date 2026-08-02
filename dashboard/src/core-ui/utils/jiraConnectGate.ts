export const JIRA_GATE_KEY = 'ba_jira_gate_passed';
export const JIRA_SKIPPED_KEY = 'ba_jira_skipped';

export function readJiraGatePassed(): boolean {
  try {
    return localStorage.getItem(JIRA_GATE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setJiraGatePassed(passed: boolean): void {
  try {
    if (passed) {
      localStorage.setItem(JIRA_GATE_KEY, '1');
    } else {
      localStorage.removeItem(JIRA_GATE_KEY);
    }
  } catch {
    /* ignore */
  }
}

export function readJiraSkipped(): boolean {
  try {
    return localStorage.getItem(JIRA_SKIPPED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setJiraSkipped(skipped: boolean): void {
  try {
    if (skipped) {
      localStorage.setItem(JIRA_SKIPPED_KEY, '1');
    } else {
      localStorage.removeItem(JIRA_SKIPPED_KEY);
    }
  } catch {
    /* ignore */
  }
}
