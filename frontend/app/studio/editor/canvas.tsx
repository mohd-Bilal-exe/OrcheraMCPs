'use client';

import { nodeHandles } from '@orchera/contracts';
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
import { graphEdges, nodeLabels, savedPosition } from './model';
import type { DraftEdge } from './model';
import '@xyflow/react/style.css';
import './editor.css';

type StudioNode = Node<
  { instance: NodeInstance; status: ExecutionNodeState['status'] | undefined },
  'studio'
>;

function FlowNode({ id, data, selected }: NodeProps<StudioNode>) {
  const { instance, status } = data;
  const { inputs, outputs } = nodeHandles(instance);
  const update = useUpdateNodeInternals();
  useEffect(() => {
    update(id);
  }, [instance, id, update]);
  return (
    <div className={`draft-node bg-panel ${selected ? 'border-accent' : 'border-line'}`}>
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-3">
        <span className="truncate text-sm font-semibold">{nodeLabels[instance.type]}</span>
        {status && (
          <span
            className={`font-mono text-[10px] ${status === 'failed' ? 'text-error' : 'text-accent'}`}
          >
            {status}
          </span>
        )}
      </div>
      <div className="space-y-1 p-2">
        {inputs.map(handle => (
          <div key={handle.id} className="relative py-1 pl-3 font-mono text-xs text-muted">
            <Handle
              type="target"
              id={handle.id}
              position={Position.Left}
              aria-label={`Input ${handle.id}`}
            />
            {handle.id.replace('result:', '')}
          </div>
        ))}
        {outputs.map(handle => (
          <div
            key={handle.id}
            className="relative py-1 pr-3 text-right font-mono text-xs text-muted"
          >
            {handle.id.replace('argument:', '')}
            <Handle
              type="source"
              id={handle.id}
              position={Position.Right}
              aria-label={`Output ${handle.id}`}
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
  connect,
  accepts,
  move,
}: {
  graph: GraphDefinition;
  selected: string | undefined;
  states: readonly ExecutionNodeState[];
  busy: boolean;
  select: (id: string) => void;
  connect: (edge: Omit<DraftEdge, 'id'>) => void;
  accepts: (edge: Omit<DraftEdge, 'id'>) => boolean;
  move: (id: string, position: XYPosition) => void;
}) {
  const renderedNodes = useMemo(
    () =>
      graph.nodes.map(
        (instance, index): StudioNode => ({
          id: instance.id,
          type: 'studio',
          selected: selected === instance.id,
          data: { instance, status: states.find(state => state.nodeId === instance.id)?.status },
          position: savedPosition(graph, instance.id) ?? {
            x: (index % 3) * 245,
            y: Math.floor(index / 3) * 200,
          },
          ariaLabel: `${nodeLabels[instance.type]} node`,
        })
      ),
    [graph.nodes, graph.positions, selected, states]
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
