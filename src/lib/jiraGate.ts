/** Session-only: user chose “Skip” on the post-login Jira connect screen. Cleared on logout. */

const JIRA_GATE_SKIP_KEY = 'qa_agent_jira_gate_skipped';

export function isJiraGateSkipped(): boolean {
  try {
    return sessionStorage.getItem(JIRA_GATE_SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

export function setJiraGateSkipped(): void {
  try {
    sessionStorage.setItem(JIRA_GATE_SKIP_KEY, '1');
  } catch {
    /* ignore */
  }
}

export function clearJiraGateSkipped(): void {
  try {
    sessionStorage.removeItem(JIRA_GATE_SKIP_KEY);
  } catch {
    /* ignore */
  }
}
