import { useEffect } from 'react';
import { useProject } from '@/core-ui/hooks/useProject';
import { useScopeCreepContext } from '@/core-ui/hooks/useScopeCreepContext';
import { applyScopeCreepWizardSetup } from '@/core-ui/utils/scopeCreepWizardSync';
import { deriveScopeCreepHighestCompletedStep } from '@/core-ui/utils/wizardStepUtils';
import { useWizardStore } from '@/core-api/redux/wizardStore';

/**
 * Keeps wizard core fields aligned with the scope creep session's server project
 * and published baseline name — prevents stale localStorage from a prior workflow.
 */
export function useScopeCreepWizardSync() {
  const { project } = useProject();
  const { isScopeCreepMode, originalProjectName, isLoading } = useScopeCreepContext();

  useEffect(() => {
    if (!isScopeCreepMode || isLoading || !project?.id || !project.isScopeCreepSession) return;
    if (useWizardStore.getState().workflowCurrentStepBusy) return;
    applyScopeCreepWizardSetup(project, originalProjectName);

    const browseReach = deriveScopeCreepHighestCompletedStep(project);
    const currentHc = useWizardStore.getState().highestCompletedStep;
    if (browseReach > currentHc) {
      useWizardStore.setState({ highestCompletedStep: browseReach });
    }
  }, [
    isScopeCreepMode,
    isLoading,
    project?.id,
    project?.isScopeCreepSession,
    project?.name,
    project?.domain,
    project?.platform,
    project?.description,
    project?.config,
    project?.prdSections,
    project?.epics,
    project?.stories,
    originalProjectName,
  ]);
}
