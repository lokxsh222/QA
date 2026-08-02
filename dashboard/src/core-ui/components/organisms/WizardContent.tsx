import React, { useEffect } from 'react';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { isScopeCreepWorkflowPath } from '@/core-ui/routes';

import Step1_ProjectSetup from '@/core-ui/pages/Step1ProjectSetupPageWrapper';
import Step2_IngestionParse from '@/core-ui/pages/Step2IngestionParsePageWrapper';
import Step3_PRDStructuring from '@/core-ui/pages/Step3PRDStructuringPageWrapper';
import Step3_5_PRDPreview from '@/core-ui/pages/Step3_5PRDPreviewPageWrapper';
import Step4_FeatureList from '@/core-ui/pages/Step4FeatureListPageWrapper';
import Step5_EpicStories from '@/core-ui/pages/Step5EpicStoriesPageWrapper';
import Step6_USGovernance from '@/core-ui/pages/Step6USGovernancePageWrapper';
import Step9_JiraExport from '@/core-ui/pages/Step9JiraExportPageWrapper';
import Step9_5_UIPrompt from '@/core-ui/pages/Step9_5UIPromptPageWrapper';

/**
 * Wizard content — 7 primary steps (+ 3.5 PRD preview, 7.5 UI prompt).
 */
export function WizardContent() {
  const currentStep = useWizardStore(state => state.currentStep);
  const resetWizard = useWizardStore(state => state.resetWizard);
  const resetRun = useOrchestrationStore(state => state.resetRun);

  useEffect(() => {
    const { skipInitialWizardReset, projectId } = useWizardStore.getState();

    if (skipInitialWizardReset) {
      useWizardStore.setState({ skipInitialWizardReset: false });
      return;
    }

    if (projectId) {
      return;
    }

    // Scope creep workflow URLs always carry a session id — never wipe the wizard during bootstrap.
    if (isScopeCreepWorkflowPath(window.location.pathname)) {
      return;
    }

    resetWizard();
    resetRun();
  }, [resetRun, resetWizard]);

  const renderStep = () => {
    if (currentStep === 3.5) return <Step3_5_PRDPreview />;
    if (currentStep === 7.5 || currentStep === 9.5) return <Step9_5_UIPrompt />;

    switch (currentStep) {
      case 1: return <Step1_ProjectSetup />;
      case 2: return <Step2_IngestionParse />;
      case 3: return <Step3_PRDStructuring />;
      case 4: return <Step4_FeatureList />;
      case 5: return <Step5_EpicStories />;
      case 6: return <Step6_USGovernance />;
      case 7:
      case 8:
      case 9:
        return <Step9_JiraExport />;
      default: return <Step1_ProjectSetup />;
    }
  };

  return <>{renderStep()}</>;
}
