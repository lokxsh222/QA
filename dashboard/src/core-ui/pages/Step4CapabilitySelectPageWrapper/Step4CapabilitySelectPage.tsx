import React, { useState } from 'react';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/core-ui/components/atoms/ui/table';
import { Checkbox } from '@/core-ui/components/atoms/ui/checkbox';
import { ArrowRight } from 'lucide-react';

export default function Step4_CapabilitySelect() {
  const { setStep } = useWizardStore();
  const { project, runPipeline } = useProject();
  const [selectedCapabilityIds, setSelectedCapabilityIds] = useState<string[]>([]);

  const capabilities = project?.capabilities || [];

  // Check if all capabilities are selected
  const allSelected = capabilities.length > 0 && selectedCapabilityIds.length === capabilities.length;
  const someSelected = selectedCapabilityIds.length > 0 && selectedCapabilityIds.length < capabilities.length;

  // Handle select all checkbox
  const handleSelectAll = (checked: boolean | 'indeterminate') => {
    if (checked === true) {
      // Select all
      setSelectedCapabilityIds(capabilities.map(cap => cap.id));
    } else {
      // Deselect all (checked is false or 'indeterminate')
      setSelectedCapabilityIds([]);
    }
  };

  // Handle individual capability selection
  const handleSelectCapability = (capId: string, checked: boolean | 'indeterminate') => {
    if (checked === true) {
      // Select this capability
      setSelectedCapabilityIds(prev => [...prev, capId]);
    } else {
      // Deselect this capability
      setSelectedCapabilityIds(prev => prev.filter(id => id !== capId));
    }
  };

  const handleContinue = async () => {
    const store = useOrchestrationStore.getState();
    const runId = store.ensureRun();
    
    store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'decomp', timestamp: new Date().toISOString(), message: 'Decomposing into epics...' });
    await runPipeline.mutateAsync({ step: 'decompose' });
    store.addEvent({ runId, type: 'AGENT_COMPLETED', agentId: 'decomp', timestamp: new Date().toISOString(), message: 'Decomposition complete.' });
    setStep(5);
  };

  // Get color class for risk level text
  const getRiskColorClass = (risk: string) => {
    switch (risk) {
      case 'Critical':
        return 'text-red-500 font-semibold';
      case 'High':
        return 'text-orange-500 font-medium';
      case 'Medium':
        return 'text-yellow-500';
      case 'Low':
        return 'text-green-500';
      default:
        return 'text-muted-foreground';
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground" data-testid="text-step-title">Select capabilities to include in epic decomposition.</p>
      </div>

      <div className="rounded-md border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[120px]">
                <div className="flex items-center gap-2">
                  <Checkbox 
                    checked={allSelected}
                    onCheckedChange={(checked) => handleSelectAll(checked)}
                    aria-label="Select all capabilities"
                  />
                  <span className="text-xs font-medium">Select All</span>
                </div>
              </TableHead>
              <TableHead>Capability Name</TableHead>
              <TableHead>Risk Level</TableHead>
              <TableHead className="text-right">Req. Count</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {capabilities.map((cap) => (
              <TableRow 
                key={cap.id} 
                className="cursor-pointer hover:bg-muted/50" 
                onClick={() => handleSelectCapability(cap.id, !selectedCapabilityIds.includes(cap.id))} 
                data-testid={`row-capability-${cap.id}`}
              >
                <TableCell onClick={(e) => e.stopPropagation()}>
                  <Checkbox 
                    checked={selectedCapabilityIds.includes(cap.id)}
                    onCheckedChange={(checked) => handleSelectCapability(cap.id, checked)}
                  />
                </TableCell>
                <TableCell className="font-medium">{cap.name}</TableCell>
                <TableCell>
                  {cap.risk ? (
                    <span className={getRiskColorClass(cap.risk)}>
                      {cap.risk}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-right">{cap.reqCount != null ? cap.reqCount : '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex justify-end pt-4">
        <Button 
          size="lg" 
          onClick={handleContinue} 
          disabled={selectedCapabilityIds.length === 0} 
          className="gap-2" 
          data-testid="button-continue"
        >
          Generate Epics & Features <ArrowRight className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}
