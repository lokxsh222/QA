import { apiUrl } from '@/apiBase';
import { buildPipelineStepsForUi, type PipelineStepRow } from '@/lib/orchestrationProgress';

let eventSource: EventSource | null = null;
let throttleTs = 0;

export type OrchestrationStatusHandler = (steps: PipelineStepRow[]) => void;

export function closeOrchestrationStream(): void {
  if (eventSource) {
    try {
      eventSource.close();
    } catch {
      /* ignore */
    }
    eventSource = null;
  }
}

export function openOrchestrationStatusStream(
  onSteps: OrchestrationStatusHandler,
  options: { holdLastStepForParallelBatch?: boolean } = {}
): void {
  closeOrchestrationStream();
  if (typeof EventSource === 'undefined') return;
  try {
    const es = new EventSource(apiUrl('/api/qa/orchestration-status/stream'));
    eventSource = es;
    es.addEventListener('orchestration_status', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data as string);
        const now = Date.now();
        if (now - throttleTs < 90) return;
        throttleTs = now;
        const steps = buildPipelineStepsForUi(payload, {
          holdLastStepForParallelBatch: Boolean(options.holdLastStepForParallelBatch),
        });
        onSteps(steps);
      } catch {
        /* ignore malformed SSE */
      }
    });
  } catch {
    /* EventSource constructor failure */
  }
}
