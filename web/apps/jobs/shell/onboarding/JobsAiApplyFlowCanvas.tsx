import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  getBezierPath,
  Handle,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  CheckCircle2Icon,
  FileCheck2Icon,
  FileTextIcon,
  RotateCcwIcon,
  ScanSearchIcon,
  ShieldCheckIcon,
} from 'lucide-react';

export type JobsHeroGateId = 'preflight' | 'approval' | 'receipts';

type JobsVaultNodeData = {
  readonly title: string;
  readonly detail: string;
  readonly badge: string;
  readonly active: boolean;
  readonly onSelect: () => void;
};

type JobsScannerNodeData = {
  readonly active: boolean;
  readonly onSelect: () => void;
};

type JobsGateNodeData = {
  readonly activeGate: JobsHeroGateId;
  readonly active: boolean;
  readonly onCycle: () => void;
};

type JobsReceiptNodeData = {
  readonly board: string;
  readonly detail: string;
  readonly hash: string;
  readonly active: boolean;
  readonly onSelect: () => void;
};

type JobsSignalEdgeData = {
  readonly tone: 'emerald' | 'violet' | 'sky';
  readonly active: boolean;
};

type JobsHeroNode =
  | Node<JobsVaultNodeData, 'jobsVault'>
  | Node<JobsScannerNodeData, 'jobsScanner'>
  | Node<JobsGateNodeData, 'jobsGate'>
  | Node<JobsReceiptNodeData, 'jobsReceipt'>;

type JobsHeroEdge = Edge<JobsSignalEdgeData, 'jobsSignal'>;

const GATE_ORDER: readonly JobsHeroGateId[] = ['preflight', 'approval', 'receipts'];

const GATE_STATUS: Record<JobsHeroGateId, string> = {
  preflight: 'Digest & freshness ✓',
  approval: 'Needs You · Review',
  receipts: 'Paced send verified',
};

const JobsVaultNode = memo(function JobsVaultNode({ data }: NodeProps<Node<JobsVaultNodeData>>) {
  return (
    <div
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          data.onSelect();
        }
      }}
      data-active={data.active ? 'true' : 'false'}
      className="jobs-flow-node jobs-flow-node--vault"
      aria-pressed={data.active}
    >
      <span className="jobs-flow-node__head">
        <span className="jobs-flow-node__icon" aria-hidden="true">
          <FileTextIcon className="size-3.5" />
        </span>
        <span className="jobs-flow-node__badge">{data.badge}</span>
      </span>
      <span className="jobs-flow-node__title">{data.title}</span>
      <span className="jobs-flow-node__metric">{data.detail}</span>
      <Handle
        type="source"
        position={Position.Bottom}
        className="jobs-flow-handle"
        isConnectable={false}
      />
    </div>
  );
});

const JobsScannerNode = memo(function JobsScannerNode({
  data,
}: NodeProps<Node<JobsScannerNodeData>>) {
  return (
    <div
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          data.onSelect();
        }
      }}
      data-tone="emerald"
      data-active={data.active ? 'true' : 'false'}
      className="jobs-flow-node jobs-flow-node--scanner"
      aria-pressed={data.active}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="jobs-flow-handle"
        isConnectable={false}
      />
      <span className="jobs-flow-node__head">
        <span className="jobs-flow-node__icon" aria-hidden="true">
          <ScanSearchIcon className="size-3.5" />
        </span>
        <span className="jobs-flow-node__badge">0 credits</span>
      </span>
      <span className="jobs-flow-node__title">Preflight Scan</span>
      <span className="jobs-flow-node__metric">Fresh &lt; 30d · Digest ✓</span>
      <Handle
        type="source"
        position={Position.Right}
        className="jobs-flow-handle"
        isConnectable={false}
      />
    </div>
  );
});

const JobsGateNode = memo(function JobsGateNode({ data }: NodeProps<Node<JobsGateNodeData>>) {
  return (
    <div
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          data.onCycle();
        }
      }}
      data-tone={
        data.activeGate === 'preflight'
          ? 'emerald'
          : data.activeGate === 'receipts'
            ? 'sky'
            : 'violet'
      }
      data-active={data.active ? 'true' : 'false'}
      className="jobs-flow-jewel"
      aria-label={`Human approval gate (${GATE_STATUS[data.activeGate]}). Activate to switch AI Apply stage.`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="jobs-flow-handle"
        isConnectable={false}
      />
      <span className="jobs-flow-jewel__halo" aria-hidden="true" />
      <span className="jobs-flow-jewel__core" aria-hidden="true">
        <ShieldCheckIcon className="size-5" />
      </span>
      <span className="jobs-flow-jewel__label">Approval Gate</span>
      <span className="jobs-flow-jewel__status">{GATE_STATUS[data.activeGate]}</span>
      <span className="jobs-flow-jewel__sub">You approve every draft</span>
      <Handle
        type="source"
        position={Position.Right}
        className="jobs-flow-handle"
        isConnectable={false}
      />
    </div>
  );
});

const JobsReceiptNode = memo(function JobsReceiptNode({
  data,
}: NodeProps<Node<JobsReceiptNodeData>>) {
  return (
    <div
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          data.onSelect();
        }
      }}
      data-tone="sky"
      data-active={data.active ? 'true' : 'false'}
      className="jobs-flow-node jobs-flow-node--receipt"
      aria-pressed={data.active}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="jobs-flow-handle"
        isConnectable={false}
      />
      <span className="jobs-flow-node__head">
        <span className="jobs-flow-node__icon" aria-hidden="true">
          {data.active ? (
            <CheckCircle2Icon className="size-3.5" />
          ) : (
            <FileCheck2Icon className="size-3.5" />
          )}
        </span>
        <span className="jobs-flow-node__badge">{data.hash}</span>
      </span>
      <span className="jobs-flow-node__title">{data.board}</span>
      <span className="jobs-flow-node__metric">{data.detail}</span>
    </div>
  );
});

function JobsSignalEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<JobsHeroEdge>) {
  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.34,
  });
  const active = Boolean(data?.active);
  const tone = data?.tone ?? 'violet';

  return (
    <g className="jobs-flow-edge-group" data-tone={tone} data-active={active ? 'true' : 'false'}>
      {active ? <path d={edgePath} className="jobs-flow-edge__glow" fill="none" /> : null}
      <BaseEdge id={id} path={edgePath} className="jobs-flow-edge__wire" />
      {active ? (
        <circle r="4" className="jobs-flow-edge__pulse">
          <animateMotion dur="2.1s" repeatCount="indefinite" path={edgePath} />
        </circle>
      ) : null}
    </g>
  );
}

const NODE_TYPES = {
  jobsVault: JobsVaultNode,
  jobsScanner: JobsScannerNode,
  jobsGate: JobsGateNode,
  jobsReceipt: JobsReceiptNode,
};

const EDGE_TYPES = {
  jobsSignal: JobsSignalEdge,
};

const BASE_POSITIONS: Record<string, { readonly x: number; readonly y: number }> = {
  vault: { x: 8, y: 36 },
  scanner: { x: 8, y: 174 },
  gate: { x: 232, y: 92 },
  'rcpt-greenhouse': { x: 458, y: 12 },
  'rcpt-lever': { x: 458, y: 118 },
  'rcpt-ashby': { x: 458, y: 224 },
};

function buildInitialNodes(
  activeGate: JobsHeroGateId,
  onSelectGate: (gate: JobsHeroGateId) => void,
  onCycleGate: () => void,
): JobsHeroNode[] {
  return [
    {
      id: 'vault',
      type: 'jobsVault',
      position: { ...BASE_POSITIONS.vault! },
      data: {
        title: 'Résumé Vault',
        detail: 'Senior SWE · 94% fit',
        badge: 'Pinned v4.2',
        active: activeGate === 'preflight',
        onSelect: () => onSelectGate('preflight'),
      },
    },
    {
      id: 'scanner',
      type: 'jobsScanner',
      position: { ...BASE_POSITIONS.scanner! },
      data: {
        active: activeGate === 'preflight',
        onSelect: () => onSelectGate('preflight'),
      },
    },
    {
      id: 'gate',
      type: 'jobsGate',
      position: { ...BASE_POSITIONS.gate! },
      data: {
        activeGate,
        active: activeGate === 'approval',
        onCycle: onCycleGate,
      },
    },
    {
      id: 'rcpt-greenhouse',
      type: 'jobsReceipt',
      position: { ...BASE_POSITIONS['rcpt-greenhouse']! },
      data: {
        board: 'Greenhouse',
        detail: 'Paced submit · Verified',
        hash: 'sha256:9f4c',
        active: activeGate === 'receipts',
        onSelect: () => onSelectGate('receipts'),
      },
    },
    {
      id: 'rcpt-lever',
      type: 'jobsReceipt',
      position: { ...BASE_POSITIONS['rcpt-lever']! },
      data: {
        board: 'Lever',
        detail: 'Paced submit · Verified',
        hash: 'sha256:3a8e',
        active: activeGate === 'receipts',
        onSelect: () => onSelectGate('receipts'),
      },
    },
    {
      id: 'rcpt-ashby',
      type: 'jobsReceipt',
      position: { ...BASE_POSITIONS['rcpt-ashby']! },
      data: {
        board: 'Ashby Runner',
        detail: 'CAPTCHA pause safe',
        hash: 'Chrome sync',
        active: activeGate === 'receipts',
        onSelect: () => onSelectGate('receipts'),
      },
    },
  ];
}

function JobsAiApplyFlowInner({
  activeGate,
  onSelectGate,
  stageRef,
}: {
  readonly activeGate: JobsHeroGateId;
  readonly onSelectGate: (gate: JobsHeroGateId) => void;
  readonly stageRef: RefObject<HTMLDivElement | null>;
}) {
  const { fitView } = useReactFlow();
  const [hasDragged, setHasDragged] = useState(false);

  // Keep the 3-column AI Apply pipeline crisply centered across desktop & mobile resizes
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      window.requestAnimationFrame(() => {
        void fitView({ padding: 0.08, duration: 0 });
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitView, stageRef]);

  const onCycleGate = useCallback(() => {
    const idx = GATE_ORDER.indexOf(activeGate);
    onSelectGate(GATE_ORDER[(idx + 1) % GATE_ORDER.length]!);
  }, [activeGate, onSelectGate]);

  const [nodes, setNodes, onNodesChange] = useNodesState<JobsHeroNode>(
    buildInitialNodes(activeGate, onSelectGate, onCycleGate),
  );

  useEffect(() => {
    setNodes((current) =>
      current.map((node): JobsHeroNode => {
        if (node.type === 'jobsVault') {
          return {
            ...node,
            data: {
              ...node.data,
              active: activeGate === 'preflight',
              onSelect: () => onSelectGate('preflight'),
            },
          };
        }
        if (node.type === 'jobsScanner') {
          return {
            ...node,
            data: {
              ...node.data,
              active: activeGate === 'preflight',
              onSelect: () => onSelectGate('preflight'),
            },
          };
        }
        if (node.type === 'jobsGate') {
          return {
            ...node,
            data: {
              ...node.data,
              activeGate,
              active: activeGate === 'approval',
              onCycle: onCycleGate,
            },
          };
        }
        return {
          ...node,
          data: {
            ...node.data,
            active: activeGate === 'receipts',
            onSelect: () => onSelectGate('receipts'),
          },
        };
      }),
    );
  }, [activeGate, onCycleGate, onSelectGate, setNodes]);

  const edges = useMemo<JobsHeroEdge[]>(
    () => [
      {
        id: 'j-vault-scan',
        source: 'vault',
        target: 'scanner',
        type: 'jobsSignal',
        data: { tone: 'emerald', active: activeGate === 'preflight' },
      },
      {
        id: 'j-scan-gate',
        source: 'scanner',
        target: 'gate',
        type: 'jobsSignal',
        data: {
          tone: activeGate === 'preflight' ? 'emerald' : 'violet',
          active: activeGate === 'preflight' || activeGate === 'approval',
        },
      },
      {
        id: 'j-gate-greenhouse',
        source: 'gate',
        target: 'rcpt-greenhouse',
        type: 'jobsSignal',
        data: { tone: 'sky', active: activeGate === 'receipts' },
      },
      {
        id: 'j-gate-lever',
        source: 'gate',
        target: 'rcpt-lever',
        type: 'jobsSignal',
        data: { tone: 'sky', active: activeGate === 'receipts' },
      },
      {
        id: 'j-gate-ashby',
        source: 'gate',
        target: 'rcpt-ashby',
        type: 'jobsSignal',
        data: { tone: 'sky', active: activeGate === 'receipts' },
      },
    ],
    [activeGate],
  );

  const resetLayout = useCallback(() => {
    setNodes((current) =>
      current.map((node) => ({
        ...node,
        position: { ...(BASE_POSITIONS[node.id] ?? node.position) },
      })),
    );
    setHasDragged(false);
    window.requestAnimationFrame(() => {
      void fitView({ padding: 0.08, duration: 260 });
    });
  }, [fitView, setNodes]);

  const handleNodeClick = useCallback(
    (_event: unknown, node: JobsHeroNode) => {
      if (node.type === 'jobsGate') {
        onCycleGate();
      } else if (node.type === 'jobsVault' || node.type === 'jobsScanner') {
        onSelectGate('preflight');
      } else {
        onSelectGate('receipts');
      }
    },
    [onCycleGate, onSelectGate],
  );

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      edgeTypes={EDGE_TYPES}
      onNodesChange={onNodesChange}
      onNodeClick={handleNodeClick}
      onNodeDragStart={() => setHasDragged(true)}
      fitView
      fitViewOptions={{ padding: 0.08 }}
      minZoom={0.4}
      maxZoom={1.25}
      nodesDraggable
      nodesConnectable={false}
      elementsSelectable={false}
      zoomOnScroll={false}
      zoomOnPinch={false}
      zoomOnDoubleClick={false}
      panOnScroll={false}
      panOnDrag={false}
      preventScrolling={false}
      proOptions={{ hideAttribution: true }}
      className="jobs-flow-canvas"
    >
      <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} className="jobs-flow-dots" />
      <Panel position="top-left" className="jobs-flow-lanes" aria-hidden="true">
        <span>01 · Preflight</span>
        <span>03 · ATS Receipts</span>
      </Panel>
      <Panel position="bottom-left" className="jobs-flow-hud">
        <span className="jobs-flow-hud__pill">Interactive canvas · Drag or click a stage</span>
        {hasDragged ? (
          <button
            type="button"
            tabIndex={0}
            onClick={resetLayout}
            className="jobs-flow-hud__reset"
            aria-label="Reset AI Apply canvas layout"
          >
            <RotateCcwIcon className="size-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        ) : null}
      </Panel>
    </ReactFlow>
  );
}

export function JobsAiApplyFlowCanvas({
  activeGate,
  onSelectGate,
}: {
  readonly activeGate: JobsHeroGateId;
  readonly onSelectGate: (gate: JobsHeroGateId) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={stageRef}
      className="jobs-flow-stage"
      data-active-gate={activeGate}
      data-testid="jobs-ai-apply-flow-canvas"
      role="region"
      aria-label="Interactive Linear Jobs AI Apply React Flow canvas"
    >
      <div className="jobs-flow-stage__aura" aria-hidden="true" />
      <ReactFlowProvider>
        <JobsAiApplyFlowInner
          activeGate={activeGate}
          onSelectGate={onSelectGate}
          stageRef={stageRef}
        />
      </ReactFlowProvider>
    </div>
  );
}
