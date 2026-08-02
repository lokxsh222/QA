/** Jira push target selected at project setup (site + project key). */
export type JiraTargetSelection = {
  jiraProjectKey: string;
  jiraSiteUrl: string;
  jiraProjectName?: string;
  jiraCloudId?: string;
};

export function normalizeJiraSiteUrl(url: string | null | undefined): string {
  return (url ?? '').trim().replace(/\/$/, '');
}

export function isJiraTargetComplete(target: {
  jiraProjectKey?: string;
  jiraSiteUrl?: string;
}): boolean {
  return Boolean(target.jiraProjectKey?.trim() && normalizeJiraSiteUrl(target.jiraSiteUrl));
}
