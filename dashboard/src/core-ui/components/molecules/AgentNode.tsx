import React, { memo } from 'react';
import { Handle, Position, NodeProps } from 'reactflow';
import { cn } from '@/core-ui/utils/utils';
import { 
  Bot, 
  BrainCircuit, 
  CheckCircle2, 
  AlertTriangle, 
  XCircle, 
  UserCheck, 
  FileText,
  BookOpen,
  ListTree,
  ScrollText,
  ArrowRightLeft
} from 'lucide-react';
import { type AgentStatus } from '@/core-ui/interface/types';

/** Uniform card; status is visible from label + a thin left accent (no per-agent or filled backgrounds). */
const statusClass: Record<AgentStatus, string> = {
  queued: 'border-border bg-card text-foreground',
  running:
    'border-primary bg-card text-primary animate-pulse ring-2 ring-primary ring-offset-2 ring-offset-background',
  success: 'border-emerald-600 bg-card text-foreground',
  warning: 'border-amber-500 bg-card text-foreground',
  human: 'border-purple-500 bg-card text-foreground animate-bounce',
  failed: 'border-red-500 bg-card text-foreground',
};

const iconMap: Record<string, React.ComponentType<any>> = {
  super: BrainCircuit,
  docreader: BookOpen,
  struct: FileText,
  quality: CheckCircle2,
  export: ArrowRightLeft,
  decomp: ListTree,
  stories: ScrollText,
  jira: Bot,
};

export const AgentNode = memo(({ data, selected }: NodeProps) => {
  const status = data.status as AgentStatus;
  const Icon = iconMap[data.id] || Bot;

  return (
    <div className={cn(
      "px-3 py-2 shadow-md rounded-md border-2 w-56 transition-all duration-300",
      statusClass[status],
      selected && "ring-2 ring-primary ring-offset-2 ring-offset-background shadow-lg scale-105"
    )}>
      <Handle type="target" position={Position.Top} className="w-3 h-3 bg-muted-foreground" />
      
      <div className="flex items-center gap-2 min-w-0">
        <div className={cn(
          "rounded-full p-1 shrink-0",
          status === 'running' && "animate-spin"
        )}>
          <Icon className="w-5 h-5" />
        </div>
        <div className="flex flex-col min-w-0 flex-1 overflow-hidden">
          <div className="text-xs font-bold leading-snug break-words hyphens-auto">{data.label}</div>
          <div className="text-[10px] uppercase tracking-wider opacity-70 truncate">{status}</div>
        </div>
      </div>

      <Handle type="source" position={Position.Bottom} className="w-3 h-3 bg-muted-foreground" />
    </div>
  );
});
