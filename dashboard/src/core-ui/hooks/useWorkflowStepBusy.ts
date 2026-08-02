import { useEffect } from 'react';
import { useWizardStore } from '@/core-api/redux/wizardStore';

/** While true, the stepper blocks navigating to any step before the current one. */
export function useWorkflowStepBusy(busy: boolean) {
  const setWorkflowCurrentStepBusy = useWizardStore((s) => s.setWorkflowCurrentStepBusy);
  useEffect(() => {
    setWorkflowCurrentStepBusy(busy);
    return () => setWorkflowCurrentStepBusy(false);
  }, [busy, setWorkflowCurrentStepBusy]);
}
