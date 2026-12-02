'use client';

import { nodeHandles } from '@orchera/contracts';
import { GearSix } from '@phosphor-icons/react';
import type { ExecutionNodeState, GraphDefinition, NodeInstance } from '@orchera/contracts';
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useNodesState,
  useUpdateNodeInternals,
} from '@xyflow/react';
import type { Connection, Edge, Node, NodeProps, XYPosition } from '@xyflow/react';
import { useEffect, useMemo } from 'react';
import {
  connectedPorts,
  graphEdges,
  isPrimaryPort,
  nodeLabels,
  portLabel,
  savedCanvasPorts,
  savedPosition,
} from './model';
import type { DraftEdge } from './model';
import '@xyflow/react/style.css';
import './editor.css';

type VisiblePort = { id: string; type: string; label: string };
type StudioNode = Node<
  {
    instance: NodeInstance;
    status: ExecutionNodeState['status'] | undefined;
    inputs: VisiblePort[];
    outputs: VisiblePort[];
    configure: (id: string, trigger: HTMLButtonElement) => void;
    busy: boolean;
  },
  'studio'
>;

function FlowNode({ id, data, selected }: NodeProps<StudioNode>) {
  const { instance, status, inputs, outputs } = data;
  const update = useUpdateNodeInternals();
  useEffect(() => {
    update(id);
  }, [inputs, outputs, id, update]);
  return (
    <div className={`draft-node bg-panel ${selected ? 'border-accent' : 'border-line'}`}>
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold" title={nodeLabels[instance.type]}>
            {nodeLabels[instance.type]}
          </div>
          {instance.type === 'https-request' && (
            <div className="font-mono text-[10px] text-muted">{instance.config.method}</div>
          )}
        </div>
        {status && (
          <span
            className={`font-mono text-[10px] ${status === 'failed' ? 'text-error' : 'text-accent'}`}
          >
            {status}
          </span>
        )}
        <button
          type="button"
          className="nodrag nopan shrink-0 p-1 text-muted hover:text-foreground"
          aria-label={`Configure ${nodeLabels[instance.type]}`}
          disabled={data.busy}
          onClick={event => {
            event.stopPropagation();
            data.configure(id, event.currentTarget);
          }}
        >
          <GearSix size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-1 p-2">
        {inputs.map(handle => (
          <div
            key={handle.id}
            className="relative flex justify-between gap-2 py-1 pl-3 font-mono text-xs text-muted"
          >
            <Handle
              type="target"
              id={handle.id}
              position={Position.Left}
              aria-label={`Input ${handle.label} (${handle.type})`}
            />
            <span className="truncate" title={handle.label}>
              {handle.label}
            </span>
            <span className="text-[10px]">{handle.type}</span>
          </div>
        ))}
        {outputs.map(handle => (
          <div
            key={handle.id}
            className="relative flex justify-between gap-2 py-1 pr-3 text-right font-mono text-xs text-muted"
          >
            <span className="text-[10px]">{handle.type}</span>
            <span className="truncate" title={handle.label}>
              {handle.label}
            </span>
            <Handle
              type="source"
              id={handle.id}
              position={Position.Right}
              aria-label={`Output ${handle.label} (${handle.type})`}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

const nodeTypes = { studio: FlowNode };
const fitOptions = { padding: '32px', maxZoom: 1.1 } as const;

function connectionEdge(connection: Connection | Edge): Omit<DraftEdge, 'id'> | undefined {
  if (!connection.sourceHandle || !connection.targetHandle) return;
  return {
    sourceNodeId: connection.source,
    sourceHandleId: connection.sourceHandle,
    targetNodeId: connection.target,
    targetHandleId: connection.targetHandle,
  };
}

export function DraftCanvas({
  graph,
  selected,
  states,
  busy,
  select,
  configure,
  connect,
  accepts,
  move,
}: {
  graph: GraphDefinition;
  selected: string | undefined;
  states: readonly ExecutionNodeState[];
  busy: boolean;
  select: (id: string) => void;
  configure: (id: string, trigger: HTMLButtonElement) => void;
  connect: (edge: Omit<DraftEdge, 'id'>) => void;
  accepts: (edge: Omit<DraftEdge, 'id'>) => boolean;
  move: (id: string, position: XYPosition) => void;
}) {
  const nodePorts = useMemo(() => {
    const connected = connectedPorts(graph);
    return new Map(
      graph.nodes.map(instance => {
        const saved = savedCanvasPorts(graph, instance.id);
        const handles = nodeHandles(instance);
        const visible = (direction: 'inputs' | 'outputs') =>
          handles[direction].flatMap(handle => {
            const settings = saved[direction].find(port => port.id === handle.id);
            return settings?.exposed ||
              isPrimaryPort(instance, direction, handle.id) ||
              connected.get(instance.id)?.[direction].has(handle.id)
              ? [
                  {
                    id: handle.id,
                    type: handle.type,
                    label: settings?.label ?? portLabel(handle.id),
                  },
                ]
              : [];
          });
        return [instance.id, { inputs: visible('inputs'), outputs: visible('outputs') }];
      })
    );
  }, [graph]);
  const renderedNodes = useMemo(
    () =>
      graph.nodes.map(
        (instance, index): StudioNode => ({
          id: instance.id,
          type: 'studio',
          selected: selected === instance.id,
          data: {
            instance,
            status: states.find(state => state.nodeId === instance.id)?.status,
            ...nodePorts.get(instance.id)!,
            configure,
            busy,
          },
          position: savedPosition(graph, instance.id) ?? {
            x: (index % 3) * 245,
            y: Math.floor(index / 3) * 200,
          },
          ariaLabel: `${nodeLabels[instance.type]} node`,
        })
      ),
    [graph, nodePorts, selected, states, configure, busy]
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<StudioNode>(renderedNodes);
  useEffect(() => {
    setNodes(renderedNodes);
  }, [renderedNodes, setNodes]);
  const edges: Edge[] = graphEdges(graph).map(edge => ({
    id: edge.id,
    source: edge.sourceNodeId,
    target: edge.targetNodeId,
    sourceHandle: edge.sourceHandleId,
    targetHandle: edge.targetHandleId,
    focusable: false,
  }));

  return (
    <div
      className="draft-canvas h-[min(65dvh,34rem)] min-h-88 border-t border-line"
      aria-label="Draft graph canvas"
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        fitView
        fitViewOptions={fitOptions}
        minZoom={0.25}
        maxZoom={2}
        nodesDraggable={!busy}
        nodesConnectable={!busy}
        edgesFocusable={false}
        deleteKeyCode={null}
        multiSelectionKeyCode={null}
        selectionKeyCode={null}
        nodeExtent={[
          [-100_000, -100_000],
          [100_000, 100_000],
        ]}
        onNodeClick={(_, node) => select(node.id)}
        onNodeDragStop={(_, node) => move(node.id, node.position)}
        isValidConnection={connection => {
          const edge = connectionEdge(connection);
          return Boolean(edge && accepts(edge));
        }}
        onConnect={connection => {
          const edge = connectionEdge(connection);
          if (edge) connect(edge);
        }}
      >
        <Background gap={18} size={1} color="#454545" />
        <Controls showInteractive={false} fitViewOptions={fitOptions} />
      </ReactFlow>
    </div>
  );
}
