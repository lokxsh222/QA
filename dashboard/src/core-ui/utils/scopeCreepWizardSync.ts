import type { QueryClient } from '@tanstack/react-query';
import type { Project } from '@shared/schema';
import { projectDetailKey } from '@/core-api/api/queryKeys';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { stripAttachmentMetadataFromDescription } from '@/core-ui/utils/projectDescriptionUtils';
import { isScopeCreepIngestionComplete } from '@/core-ui/utils/scopeCreepUtils';
import type { ScopeCreepBaseline, ScopeCreepContextResponse } from '@/core-ui/utils/scopeCreepUtils';

export type ScopeCreepWizardSetup = {
  name: string;
  domain: string;
  platform: string;
  description: string;
};

/** Core fields shown in scope creep session setup — inherited from the published baseline. */
export function buildScopeCreepWizardSetup(
  project: Pick<Project, 'name' | 'domain' | 'platform' | 'description'>,
  originalProjectName?: string | null,
): ScopeCreepWizardSetup {
  return {
    name: (originalProjectName ?? project.name ?? '').trim(),
    domain: project.domain || '',
    platform: project.platform || '',
    description: stripAttachmentMetadataFromDescription(project.description),
  };
}

/** Push baseline project metadata into the wizard store (overrides stale localStorage). */
export function applyScopeCreepWizardSetup(
  project: Pick<Project, 'name' | 'domain' | 'platform' | 'description' | 'config'>,
  originalProjectName?: string | null,
): ScopeCreepWizardSetup {
  const setup = buildScopeCreepWizardSetup(project, originalProjectName);
  useWizardStore.getState().updateProjectSetup(setup);

  const cfg = project.config;
  if (cfg && typeof cfg === 'object') {
    useWizardStore.setState((state) => ({
      toggles: {
        ...state.toggles,
        grounded: cfg.grounded ?? state.toggles.grounded,
        feStoriesOnly: cfg.feStoriesOnly ?? state.toggles.feStoriesOnly,
        autoGenerateAssets: cfg.autoGenerateAssets ?? state.toggles.autoGenerateAssets,
        generateUiPrompt: cfg.generateUiPrompt ?? state.toggles.generateUiPrompt,
        codeAwareWorkflow: cfg.codeAwareWorkflow ?? state.toggles.codeAwareWorkflow,
      },
    }));
  }

  return setup;
}

/** Minimal child session row when GET /api/projects/:id is not yet readable after POST /sessions. */
export function buildMinimalScopeCreepSessionProject(
  childProjectId: string,
  parent: Pick<Project, 'name' | 'domain' | 'platform' | 'description'>,
  parentProjectId: string,
  sessionName?: string,
): Project {
  return {
    id: childProjectId,
    name: sessionName ?? `${parent.name}-ScopeCreep`,
    domain: parent.domain || '',
    platform: parent.platform || '',
    description: stripAttachmentMetadataFromDescription(parent.description),
    attachments: [],
    currentStep: 1,
    prdSections: null,
    hldSections: null,
    capabilities: null,
    epics: null,
    stories: null,
    usGovernance: null,
    jiraPayload: null,
    extractedText: null,
    uiPrompt: null,
    pipelineStatus: 'idle',
    config: { grounded: true, feStoriesOnly: false, autoGenerateAssets: true },
    createdAt: null,
    isScopeCreepSession: true,
    parentProjectId,
  };
}

export function seedScopeCreepProjectCache(
  queryClient: QueryClient,
  userId: string | null | undefined,
  project: Project,
  ctx?: ScopeCreepContextResponse | null,
): void {
  queryClient.setQueryData(['/api/projects', project.id], project);
  if (userId) {
    queryClient.setQueryData(projectDetailKey(userId, project.id), project);
  }
  if (ctx?.isScopeCreep) {
    queryClient.setQueryData(['/api/projects', project.id, 'scope-creep-context'], ctx);
  }
}

/**
 * After resuming a scope creep session, align processedDocNames with server progress.
 * Completed sessions must not re-trigger Step 2 analysis for docs already ingested.
 */
export function syncScopeCreepProcessedDocsOnResume(
  project: Pick<Project, 'attachments' | 'pipelineStatus' | 'currentStep'>,
  baseline?: Pick<ScopeCreepBaseline, 'attachmentNames'>,
): void {
  const docNames = (project.attachments ?? [])
    .filter((a) => a.type === 'doc')
    .map((a) => a.name);

  if (isScopeCreepIngestionComplete(project)) {
    if (docNames.length) {
      useWizardStore.getState().markAsProcessed(docNames);
    }
    return;
  }

  if (baseline?.attachmentNames?.length) {
    const baselineDocNames = baseline.attachmentNames.filter((name) =>
      docNames.includes(name),
    );
    if (baselineDocNames.length) {
      useWizardStore.getState().markAsProcessed(baselineDocNames);
    }
  }
}
