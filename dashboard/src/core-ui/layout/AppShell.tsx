
import React, { ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { Stepper } from '@/core-ui/components/molecules/Stepper';
import { OrchestrationPanel } from '@/core-ui/components/organisms/OrchestrationPanel';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { useWizardStore } from '@/core-api/redux/wizardStore';

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const executionReadOnly = useWizardStore((s) => s.executionReadOnly);
  const executionReadOnlyLabel = useWizardStore((s) => s.executionReadOnlyLabel);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      <PanelGroup direction="horizontal" className="flex h-full min-h-0 min-w-0 w-full flex-1">
        <Panel defaultSize={60} minSize={20} className="min-w-0 min-h-0">
        {/* LEFT COLUMN - WIZARD */}
        <div className="flex flex-col h-full min-h-0 min-w-0 border-r border-border">
          <div className="flex-1 flex flex-col overflow-hidden">
            <Stepper />
            <main className="flex-1 overflow-y-auto p-8 relative">
              <div className="max-w-4xl mx-auto">
                {executionReadOnly && (
                  <div
                    className="mb-4 flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-200"
                    role="status"
                  >
                    <AlertCircle size={16} className="shrink-0" />
                    <span>
                      Viewing {executionReadOnlyLabel ?? "another user"}&apos;s execution (read-only)
                    </span>
                  </div>
                )}
                {children}
              </div>
            </main>
          </div>
        </div>
        </Panel>
        <PanelResizeHandle className="w-2 bg-border hover:bg-primary/20 transition-colors cursor-col-resize" />
        <Panel defaultSize={40} minSize={18} className="min-w-0 min-h-0">
        {/* RIGHT COLUMN - ORCHESTRATION */}
        <div className="h-full min-h-0 min-w-0 bg-muted/30 flex flex-col border-l border-border shadow-2xl z-20 overflow-hidden">
          <OrchestrationPanel />
        </div>
        </Panel>
      </PanelGroup>
    </div>
  );
}
