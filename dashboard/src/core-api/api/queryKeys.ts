/** React Query keys scoped to the logged-in user. */
export const projectListKey = (userId: string | null | undefined) =>
  ['/api/projects', userId] as const;

export const projectDetailKey = (userId: string | null | undefined, projectId: string) =>
  ['/api/projects', userId, projectId] as const;

export const dashboardMetricsKey = (userId: string | null | undefined) =>
  ['dashboard-metrics', userId] as const;
