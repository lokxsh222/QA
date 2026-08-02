import { useMemo } from 'react';
import { useLocation } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { isScopeCreepWorkflowPath } from '@/core-ui/routes';
import {
  buildBaselineSets,
  type ScopeCreepContextResponse,
} from '@/core-ui/utils/scopeCreepUtils';
import type { Project } from '@shared/schema';
import { apiFetchInit } from '@/core-api/api/axiosInstance';

export function useScopeCreepContext() {
  const [location] = useLocation();
  const projectId = useWizardStore((s) => s.projectId);
  const onScopeCreepRoute = isScopeCreepWorkflowPath(location);
  const queryClient = useQueryClient();

  const cachedProject = queryClient.getQueryData<Project>(['/api/projects', projectId]);

  const query = useQuery<ScopeCreepContextResponse>({
    queryKey: ['/api/projects', projectId, 'scope-creep-context'],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/scope-creep-context`, apiFetchInit());
      if (!res.ok) throw new Error('Failed to load scope creep context');
      return res.json();
    },
    enabled: !!projectId && onScopeCreepRoute,
    staleTime: 0,
    refetchOnMount: true,
  });

  const isScopeCreepMode =
    onScopeCreepRoute &&
    (query.data?.isScopeCreep === true || Boolean(cachedProject?.isScopeCreepSession));
  const baseline = query.data?.baseline;

  const baselineSets = useMemo(() => buildBaselineSets(baseline), [baseline]);

  return {
    isScopeCreepMode,
    isLoading: query.isLoading,
    sessionId: query.data?.sessionId,
    originalProjectId: query.data?.originalProjectId,
    originalProjectName: query.data?.originalProjectName,
    incrementalExtractedText: query.data?.incrementalExtractedText ?? '',
    baseline,
    baselineSets,
  };
}
