import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/core-api/api/queryClient';
import { useAuthStore } from '@/core-api/redux/authStore';
import { apiFetchInit } from '@/core-api/api/axiosInstance';
import type { Project } from '@shared/schema';

export type UseProjectsListOptions = {
  /** When set, only executions for this Jira project key are returned. */
  jiraProjectKey?: string | null;
  /** When set, only executions for this Jira Cloud site are returned. */
  jiraSiteUrl?: string | null;
  /** When false, the query does not run (default true). */
  enabled?: boolean;
};

export function useProjectsList(options?: UseProjectsListOptions) {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.userId);
  const jiraProjectKey = options?.jiraProjectKey?.trim().toUpperCase() || null;
  const jiraSiteUrl = options?.jiraSiteUrl?.trim().replace(/\/$/, "") || null;
  const enabled = (options?.enabled ?? true) && !!userId;

  const listQuery = useQuery<Project[]>({
    queryKey: ['/api/projects', userId, jiraProjectKey ?? 'all', jiraSiteUrl ?? 'any-site'],
    queryFn: async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20_000);
      try {
        const params = new URLSearchParams();
        if (jiraProjectKey) params.set('jiraProjectKey', jiraProjectKey);
        if (jiraSiteUrl) params.set('jiraSiteUrl', jiraSiteUrl);
        const qs = params.toString();
        const url = qs ? `/api/projects?${qs}` : '/api/projects';
        const res = await fetch(url, apiFetchInit({ signal: controller.signal }));
        if (!res.ok) throw new Error(`Failed to fetch projects (${res.status})`);
        return res.json() as Promise<Project[]>;
      } finally {
        clearTimeout(timeoutId);
      }
    },
    enabled,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: 1,
    retryDelay: 2000,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['/api/projects', userId] });
  };

  const deleteProject = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/projects/${id}`, apiFetchInit({ method: 'DELETE' }));
      if (!res.ok && res.status !== 404) throw new Error('Failed to delete project');
    },
    onSuccess: invalidateAll,
  });

  const updateProject = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<Project> }) => {
      const res = await apiRequest('PATCH', `/api/projects/${id}`, data);
      if (!res.ok) throw new Error('Failed to update project');
      return res.json() as Promise<Project>;
    },
    onSuccess: invalidateAll,
  });

  return {
    projects: listQuery.data ?? [],
    isLoading: listQuery.isLoading,
    isError: listQuery.isError,
    error: listQuery.error,
    refetch: listQuery.refetch,
    deleteProject: deleteProject.mutateAsync,
    deleteProjectStatus: deleteProject.status,
    updateProject: updateProject.mutateAsync,
    updateProjectStatus: updateProject.status,
  };
}
