export type AgentId = 
  | 'super'
  | 'codereader'
  | 'docreader'
  | 'struct' 
  | 'quality' 
  | 'export' 
  | 'decomp' 
  | 'stories' 
  | 'jira';

export type AgentStatus = 'queued' | 'running' | 'success' | 'warning' | 'human' | 'failed';

export interface AgentNode {
  id: AgentId;
  label: string;
  status: AgentStatus;
}

export interface OrchestrationEvent {
  runId: string;
  type: 
    | "RUN_STARTED" 
    | "AGENT_STARTED" 
    | "AGENT_PROGRESS" 
    | "AGENT_MESSAGE" 
    | "AGENT_COMPLETED" 
    | "ARTIFACT_CREATED" 
    | "WARNING_RAISED" 
    | "HUMAN_INPUT_REQUIRED" 
    | "RUN_FAILED" 
    | "RUN_COMPLETED" 
    | "RETRY_TRIGGERED";
  timestamp: string;
  agentName?: string;
  agentId?: AgentId;
  stepId?: number;
  message: string;
  fromAgentId?: AgentId;
  toAgentId?: AgentId;
  payload?: {
    inputsUsed?: string[];
    outputsCreated?: string[];
    warnings?: string[];
    score?: number;
    risk?: number;
    tokens?: number;
    latencyMs?: number;
  };
}

export interface RunHistory {
  id: string;
  timestamp: string;
  status: 'running' | 'completed' | 'failed';
  events: OrchestrationEvent[];
}
