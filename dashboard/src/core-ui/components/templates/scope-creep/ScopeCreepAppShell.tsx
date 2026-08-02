import React, { ReactNode } from 'react';
import { ScopeCreepStepper } from '@/core-ui/components/molecules/scope-creep/ScopeCreepStepper';
import { OrchestrationPanel } from '@/core-ui/components/organisms/OrchestrationPanel';
import { ScopeCreepBanner } from '@/core-ui/components/molecules/scope-creep/ScopeCreepBanner';
import { useScopeCreepWizardSync } from '@/core-ui/hooks/useScopeCreepWizardSync';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';

interface ScopeCreepAppShellProps {
  children: ReactNode;
}

/** Same layout as Execute Workflow — stepper labels and banner tuned for scope creep. */
export function ScopeCreepAppShell({ children }: ScopeCreepAppShellProps) {
  useScopeCreepWizardSync();

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      <PanelGroup direction="horizontal" className="flex h-full min-h-0 min-w-0 w-full flex-1">
        <Panel defaultSize={60} minSize={20} className="min-w-0 min-h-0">
          <div className="flex flex-col h-full min-h-0 min-w-0 border-r border-border">
            <div className="flex-1 flex flex-col overflow-hidden">
              <ScopeCreepStepper />
              <main className="flex-1 overflow-y-auto p-8 relative">
                <div className="max-w-4xl mx-auto pb-20">
                  <ScopeCreepBanner />
                  {children}
                </div>
              </main>
            </div>
          </div>
        </Panel>
        <PanelResizeHandle className="w-2 bg-border hover:bg-primary/20 transition-colors cursor-col-resize" />
        <Panel defaultSize={40} minSize={18} className="min-w-0 min-h-0">
          <div className="h-full min-h-0 min-w-0 bg-muted/30 flex flex-col border-l border-border shadow-2xl z-20 overflow-hidden">
            <OrchestrationPanel />
          </div>
        </Panel>
      </PanelGroup>
    </div>
  );
}
