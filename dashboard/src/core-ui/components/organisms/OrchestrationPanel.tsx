import React, { useEffect } from 'react';
import { OrchestrationFlowGraph } from './OrchestrationFlowGraph';
import { AgentInspector } from './AgentInspector';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useProject } from '@/core-ui/hooks/useProject';

export function OrchestrationPanel() {
  const currentRunId = useOrchestrationStore((state) => state.currentRunId);
  const currentStep = useWizardStore((state) => state.currentStep);
  const { project } = useProject();

  useEffect(() => {
    if (!project) return;
    useOrchestrationStore.getState().syncToWizardStep(project, currentStep);
  }, [
    project,
    currentStep,
    project?.id,
    project?.pipelineStatus,
    project?.currentStep,
    project?.prdSections,
    project?.epics,
    project?.stories,
    project?.jiraPayload,
    project?.ingestionStats,
    project?.extractedText,
  ]);

  return (
    <div className="flex flex-col h-full min-h-0 w-full min-w-0 overflow-hidden">
      {/* TOP: GRAPH — flex + min-h-0 so the panel can shrink without overlapping; graph reflows via fitView */}
      <div className="flex-[2] min-h-0 min-w-0 flex flex-col relative border-b border-border overflow-hidden">
        <div className="absolute top-3 left-3 z-10 flex gap-2 max-w-[calc(100%-1.5rem)]">
          <div className="px-3 py-1 bg-background/90 backdrop-blur border border-border rounded-full text-xs font-mono shadow-sm truncate">
            RUN ID: {currentRunId || 'WAITING...'}
          </div>
        </div>
        <div className="flex-1 min-h-0 min-w-0 pt-11">
          <OrchestrationFlowGraph />
        </div>
      </div>

      {/* BOTTOM: INSPECTOR */}
      <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden border-border">
        <AgentInspector />
      </div>
    </div>
  );
}
