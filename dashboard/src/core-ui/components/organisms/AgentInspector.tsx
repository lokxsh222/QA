import React, { useRef, useEffect } from 'react';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { AgentId } from '@/core-ui/interface/types';
import { cn } from '@/core-ui/utils/utils';
import { ScrollArea } from '@/core-ui/components/atoms/ui/scroll-area';
import { Badge } from '@/core-ui/components/atoms/ui/badge';
import { Terminal, Clock, Zap, AlertTriangle, CheckCircle2 } from 'lucide-react';

export function AgentInspector() {
  const selectedAgentId = useOrchestrationStore((state) => state.selectedAgentId);
  const agentMetaById = useOrchestrationStore((state) => state.agentMetaById);
  const events = useOrchestrationStore((state) => state.events);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll the log
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [events]);

  if (!selectedAgentId) {
    return (
      <div className="h-full min-h-0 min-w-0 flex flex-col items-center justify-center text-muted-foreground p-4 sm:p-6 text-center overflow-auto">
        <Terminal className="w-12 h-12 mb-4 opacity-20 shrink-0" />
        <p className="text-sm max-w-full break-words px-1">Select an agent node to view details.</p>
      </div>
    );
  }

  const meta = agentMetaById[selectedAgentId];
  const agentEvents = events.filter(e => e.agentId === selectedAgentId || e.fromAgentId === selectedAgentId || e.toAgentId === selectedAgentId);

  return (
    <div className="h-full min-h-0 min-w-0 flex flex-col bg-card border-t border-border overflow-hidden">
      {/* HEADER */}
      <div className="h-12 shrink-0 border-b border-border px-3 sm:px-4 flex items-center justify-between gap-2 bg-muted/30 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <Badge variant="outline" className="uppercase text-xs font-mono shrink-0">{selectedAgentId}</Badge>
          <span className="font-semibold text-sm truncate">Agent Inspector</span>
        </div>
        <div className="flex items-center gap-2 sm:gap-4 text-xs text-muted-foreground font-mono shrink-0">
          <div className="flex items-center gap-1 whitespace-nowrap"><Clock className="w-3 h-3 shrink-0" /> {meta?.latency || 0}ms</div>
          <div className="flex items-center gap-1 whitespace-nowrap"><Zap className="w-3 h-3 shrink-0" /> {meta?.tokens || 0} toks</div>
        </div>
      </div>

      {/* TABS (Simplified for demo) */}
      <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
        <div className="bg-black/20 p-2 font-mono text-xs overflow-y-auto min-h-0 flex-1" ref={scrollRef}>
          {agentEvents.length === 0 ? (
            <div className="text-muted-foreground italic p-2">No events yet.</div>
          ) : (
            agentEvents.map((event, i) => (
              <div key={i} className="mb-2 border-l-2 border-border pl-2 py-1 hover:bg-white/5 transition-colors">
                <div className="flex items-center justify-between opacity-50 mb-1">
                  <span className="text-[10px]">{new Date(event.timestamp).toLocaleTimeString()}</span>
                  <span className={cn(
                    "text-[10px] uppercase font-bold",
                    event.type === 'WARNING_RAISED' ? "text-yellow-500" : 
                    event.type === 'RUN_FAILED' ? "text-red-500" : "text-[#E8B867]"
                  )}>{event.type}</span>
                </div>
                <div className="text-sm whitespace-pre-wrap break-words">
                  {event.message}
                </div>
                {event.payload && (
                  <div className="mt-1 text-[10px] text-muted-foreground bg-black/40 p-1 rounded font-mono">
                    {JSON.stringify(event.payload, null, 2)}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
