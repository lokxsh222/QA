import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import ReactFlow, {
  Background,
  Controls,
  useNodesState,
  useEdgesState,
  Edge,
  Node,
  type ReactFlowInstance,
  type Rect,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { AgentNode } from '@/core-ui/components/molecules/AgentNode';
import { useOrchestrationStore, getDisplayAgentStatuses } from '@/core-api/redux/orchestrationStore';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { AgentId, AgentStatus } from '@/core-ui/interface/types';

const nodeTypes = {
  agent: AgentNode,
};

const LEVEL_HEIGHT = 128;
const PARALLEL_SPREAD = 148;

const AGENT_LABELS: Record<AgentId, string> = {
  super: 'Super Agent',
  codereader: 'Code Reader',
  docreader: 'Document Reader',
  struct: 'Structuring Agent',
  quality: 'PRD Quality Agent',
  export: 'PRD Export Agent',
  decomp: 'Decomposition Agent',
  stories: 'Story Generator',
  jira: 'Jira Sync Agent',
};

const SEQUENTIAL_AFTER_PARALLEL: AgentId[] = ['quality', 'export', 'decomp', 'stories', 'jira'];

function getExecutionLevels(codeAware: boolean): AgentId[][] {
  if (codeAware) {
    return [
      ['super'],
      ['codereader'],
      ['docreader', 'struct'],
      ['quality'],
      ['export'],
      ['decomp'],
      ['stories'],
      ['jira'],
    ];
  }
  return [
    ['super'],
    ['docreader', 'struct'],
    ['quality'],
    ['export'],
    ['decomp'],
    ['stories'],
    ['jira'],
  ];
}

function nodePositionForAgent(agentId: AgentId, codeAware: boolean): { x: number; y: number } {
  if (agentId === 'super') return { x: 0, y: 0 };
  if (codeAware && agentId === 'codereader') return { x: 0, y: LEVEL_HEIGHT };
  const parallelY = codeAware ? LEVEL_HEIGHT * 2 : LEVEL_HEIGHT;
  if (agentId === 'docreader') return { x: -PARALLEL_SPREAD, y: parallelY };
  if (agentId === 'struct') return { x: PARALLEL_SPREAD, y: parallelY };

  const seqIndex = SEQUENTIAL_AFTER_PARALLEL.indexOf(agentId);
  const seqStartY = codeAware ? LEVEL_HEIGHT * 3 : LEVEL_HEIGHT * 2;
  return { x: 0, y: seqStartY + seqIndex * LEVEL_HEIGHT };
}

function getEdgeStyle(sourceStatus: AgentStatus, targetStatus: AgentStatus, isPartOfActiveFlow: boolean) {
  let color = '#334155';
  let animated = false;
  let strokeWidth = 1;
  let opacity = 0.3;
  let strokeDasharray: string | undefined = undefined;

  if (targetStatus === 'failed') {
    color = '#ef4444';
    strokeWidth = 2;
    opacity = 1;
  } else if (targetStatus === 'running') {
    color = '#3b82f6';
    strokeWidth = 3;
    opacity = 1;
    animated = true;
  } else if (targetStatus === 'success') {
    color = '#22c55e';
    strokeWidth = 2;
    opacity = 1;
  } else if (isPartOfActiveFlow && targetStatus === 'queued') {
    if (sourceStatus === 'running' || sourceStatus === 'success') {
      color = '#64748b';
      strokeWidth = 1.5;
      opacity = 0.7;
      strokeDasharray = '5,5';
    }
  }

  return { stroke: color, strokeWidth, strokeDasharray, opacity, animated };
}

const NODE_MEASURED_WIDTH = 232;
const NODE_MEASURED_HEIGHT = 92;

function centerNodesOnOrigin(nodes: Node[]): Node[] {
  if (nodes.length === 0) return nodes;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    const w = n.width ?? NODE_MEASURED_WIDTH;
    const h = n.height ?? NODE_MEASURED_HEIGHT;
    minX = Math.min(minX, n.position.x);
    minY = Math.min(minY, n.position.y);
    maxX = Math.max(maxX, n.position.x + w);
    maxY = Math.max(maxY, n.position.y + h);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return nodes.map((n) => ({
    ...n,
    position: { x: n.position.x - cx, y: n.position.y - cy },
  }));
}

function createGraphNodes(codeAware: boolean): Node[] {
  const levels = getExecutionLevels(codeAware);
  const allAgents = levels.flat();
  const nodes = allAgents.map((agentId) => ({
    id: agentId,
    type: 'agent' as const,
    position: nodePositionForAgent(agentId, codeAware),
    width: NODE_MEASURED_WIDTH,
    height: NODE_MEASURED_HEIGHT,
    data: { id: agentId, label: AGENT_LABELS[agentId], status: 'queued' as const },
  }));
  return centerNodesOnOrigin(nodes);
}

function createExecutionEdges(
  statusByAgentId: Record<AgentId, AgentStatus>,
  codeAware: boolean,
): Edge[] {
  const edges: Edge[] = [];
  const executionLevels = getExecutionLevels(codeAware);

  let maxActiveLevel = -1;
  for (let level = 0; level < executionLevels.length; level++) {
    const levelAgents = executionLevels[level];
    const hasActiveOrCompleted = levelAgents.some(
      (id) => statusByAgentId[id] === 'running' || statusByAgentId[id] === 'success' || statusByAgentId[id] === 'failed',
    );
    if (hasActiveOrCompleted) {
      maxActiveLevel = level;
    }
  }

  for (let level = 0; level < executionLevels.length - 1; level++) {
    const currentLevelAgents = executionLevels[level];
    const nextLevelAgents = executionLevels[level + 1];
    const isActiveLevel = level <= maxActiveLevel;

    currentLevelAgents.forEach((sourceId) => {
      nextLevelAgents.forEach((targetId) => {
        const sourceStatus = statusByAgentId[sourceId] || 'queued';
        const targetStatus = statusByAgentId[targetId] || 'queued';
        const isPartOfActiveFlow =
          isActiveLevel &&
          (sourceStatus === 'running' ||
            sourceStatus === 'success' ||
            (sourceStatus === 'failed' && targetStatus !== 'queued'));

        const edgeStyle = getEdgeStyle(sourceStatus, targetStatus, isPartOfActiveFlow);

        edges.push({
          id: `e-${sourceId}-${targetId}`,
          source: sourceId,
          target: targetId,
          type: 'smoothstep',
          pathOptions: { borderRadius: 28, offset: 12 },
          style: {
            stroke: edgeStyle.stroke,
            strokeWidth: edgeStyle.strokeWidth,
            strokeDasharray: edgeStyle.strokeDasharray,
            opacity: edgeStyle.opacity,
          },
          animated: edgeStyle.animated,
        });
      });
    });
  }

  return edges;
}

function getLayoutBounds(nodesList: Node[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodesList) {
    const w = n.width ?? NODE_MEASURED_WIDTH;
    const h = n.height ?? NODE_MEASURED_HEIGHT;
    minX = Math.min(minX, n.position.x);
    minY = Math.min(minY, n.position.y);
    maxX = Math.max(maxX, n.position.x + w);
    maxY = Math.max(maxY, n.position.y + h);
  }
  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: 400, height: 400 };
  }
  const pad = 36;
  return {
    x: minX - pad,
    y: minY - pad,
    width: maxX - minX + pad * 2,
    height: maxY - minY + pad * 2,
  };
}

export function OrchestrationFlowGraph() {
  const toggles = useWizardStore((state) => state.toggles);
  const { project } = useProject();
  const codeAware = Boolean(project?.config?.codeAwareWorkflow ?? toggles.codeAwareWorkflow);

  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesState] = useEdgesState([]);
  const rawStatusByAgentId = useOrchestrationStore((state) => state.statusByAgentId);
  const currentRunId = useOrchestrationStore((state) => state.currentRunId);
  const wizardStep = useWizardStore((state) => state.currentStep);
  const statusByAgentId = useMemo(
    () => getDisplayAgentStatuses(rawStatusByAgentId, wizardStep, currentRunId, codeAware),
    [rawStatusByAgentId, wizardStep, currentRunId, codeAware],
  );
  const setSelectedAgent = useOrchestrationStore((state) => state.setSelectedAgent);
  const containerRef = useRef<HTMLDivElement>(null);
  const rfInstanceRef = useRef<ReactFlowInstance | null>(null);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  useEffect(() => {
    setNodes(createGraphNodes(codeAware));
  }, [codeAware, setNodes]);

  const tryFitGraph = useCallback((instance: ReactFlowInstance, nodeList: Node[], duration: number) => {
    const el = containerRef.current;
    if (!el || el.clientWidth < 8 || el.clientHeight < 8) return false;
    const bounds = getLayoutBounds(nodeList);
    if (bounds.width < 2 || bounds.height < 2) return false;
    instance.fitBounds(bounds, {
      padding: 0.22,
      duration: duration > 0 ? duration : undefined,
    });
    return true;
  }, []);

  const onInit = useCallback(
    (instance: ReactFlowInstance) => {
      rfInstanceRef.current = instance;
      const run = (nodeList: Node[]) => {
        tryFitGraph(instance, nodeList, 0);
      };
      const schedule = () => {
        if (tryFitGraph(instance, nodesRef.current, 0)) return;
        requestAnimationFrame(() => {
          if (tryFitGraph(instance, nodesRef.current, 0)) return;
          setTimeout(() => run(nodesRef.current), 80);
          setTimeout(() => run(nodesRef.current), 280);
        });
      };
      requestAnimationFrame(() => requestAnimationFrame(schedule));
    },
    [tryFitGraph],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const runFit = () => {
      const inst = rfInstanceRef.current;
      if (inst) tryFitGraph(inst, nodesRef.current, 100);
    };
    const ro = new ResizeObserver(() => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        requestAnimationFrame(runFit);
      }, 32);
    });
    ro.observe(el);
    return () => {
      if (debounce) clearTimeout(debounce);
      ro.disconnect();
    };
  }, [tryFitGraph]);

  useEffect(() => {
    setNodes((nds) =>
      nds.map((node) => ({
        ...node,
        data: {
          ...node.data,
          status: statusByAgentId[node.id as AgentId] || 'queued',
        },
      })),
    );

    const newEdges = createExecutionEdges(statusByAgentId, codeAware);
    setEdges(newEdges);
  }, [statusByAgentId, codeAware, setNodes, setEdges]);

  useEffect(() => {
    if (edges.length === 0) return;
    const id = requestAnimationFrame(() => {
      const inst = rfInstanceRef.current;
      if (inst) tryFitGraph(inst, nodesRef.current, 0);
    });
    return () => cancelAnimationFrame(id);
  }, [edges.length, codeAware, tryFitGraph]);

  const onNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      setSelectedAgent(node.id as AgentId);
    },
    [setSelectedAgent],
  );

  return (
    <div ref={containerRef} className="relative h-full w-full min-h-0 min-w-0 bg-background/50">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={() => {}}
        onNodeClick={onNodeClick}
        onInit={onInit}
        nodeTypes={nodeTypes}
        minZoom={0.05}
        maxZoom={1.5}
        proOptions={{ hideAttribution: true }}
        attributionPosition="bottom-right"
        className="bg-grid-slate-800/20 !h-full !w-full"
      >
        <Background gap={16} size={1} />
        <Controls className="bg-card text-foreground border-border" />
      </ReactFlow>
    </div>
  );
}
