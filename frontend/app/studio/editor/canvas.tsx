'use client';

import { handleConnectionIssue, nodeHandles } from '@orchera/contracts';
import { GearSix, Trash } from '@phosphor-icons/react';
import type {
  ExecutionNodeState,
  GraphDefinition,
  GraphIssue,
  NodeInstance,
  NodeHandle,
} from '@orchera/contracts';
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
import { useEffect, useMemo, useState } from 'react';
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

type VisiblePort = { id: string; type: string; label: string; issue: boolean };
type StudioNode = Node<
  {
    instance: NodeInstance;
    status: ExecutionNodeState['status'] | undefined;
    inputs: VisiblePort[];
    outputs: VisiblePort[];
    issues: readonly GraphIssue[];
    expanded: boolean;
    hiddenCount: number;
    togglePorts: (id: string) => void;
    configure: (id: string, trigger: HTMLButtonElement) => void;
    remove: (id: string) => void;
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
    <div
      className={`draft-node bg-panel ${data.issues.length ? 'border-error' : selected ? 'border-accent' : 'border-line'}`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold" title={nodeLabels[instance.type]}>
            {nodeLabels[instance.type]}
          </div>
          {instance.type === 'https-request' && (
            <div className="font-mono text-[10px] text-muted">
              {instance.config.method}
              {!instance.config.url && ' · Configure destination'}
              {instance.config.url && !inputs.length && ' · Fixed URL, configure inputs'}
            </div>
          )}
          {instance.type === 'message' && (
            <p className="max-w-24 truncate text-xs text-muted" title={instance.config.text}>
              {instance.config.text || 'Empty message'}
            </p>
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
          className="nodrag nopan pointer-events-auto shrink-0 p-1 text-muted hover:text-foreground"
          aria-label={`Configure ${nodeLabels[instance.type]}`}
          disabled={data.busy}
          onPointerDown={event => event.stopPropagation()}
          onClick={event => {
            event.stopPropagation();
            data.configure(id, event.currentTarget);
          }}
        >
          <GearSix size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="nodrag nopan pointer-events-auto shrink-0 p-1 text-muted hover:text-error"
          aria-label={`Remove ${nodeLabels[instance.type]}`}
          disabled={data.busy}
          onPointerDown={event => event.stopPropagation()}
          onClick={event => {
            event.stopPropagation();
            data.remove(id);
          }}
        >
          <Trash size={15} aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-1 p-2">
        {inputs.map(handle => (
          <div
            key={handle.id}
            className={`relative flex justify-between gap-2 py-1 pl-3 font-mono text-xs ${handle.issue ? 'text-error' : 'text-muted'}`}
          >
            <Handle
              type="target"
              id={handle.id}
              position={Position.Left}
              isConnectable={!data.busy}
              title={`Connect to ${handle.label} (${handle.type})`}
              aria-label={`Input ${handle.label} (${handle.type})`}
              className={handle.issue ? 'port-invalid' : ''}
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
            className={`relative flex justify-between gap-2 py-1 pr-3 text-right font-mono text-xs ${handle.issue ? 'text-error' : 'text-muted'}`}
          >
            <span className="text-[10px]">{handle.type}</span>
            <span className="truncate" title={handle.label}>
              {handle.label}
            </span>
            <Handle
              type="source"
              id={handle.id}
              position={Position.Right}
              isConnectable={!data.busy}
              title={`Connect from ${handle.label} (${handle.type})`}
              aria-label={`Output ${handle.label} (${handle.type})`}
              className={handle.issue ? 'port-invalid' : ''}
            />
          </div>
        ))}
      </div>
      {(data.hiddenCount > 0 || data.expanded) && (
        <button
          type="button"
          className="nodrag nopan w-full border-t border-line px-2 py-1 text-xs text-muted hover:text-accent"
          aria-expanded={data.expanded}
          onClick={event => {
            event.stopPropagation();
            data.togglePorts(id);
          }}
        >
          {data.expanded ? 'Hide optional handles' : `Show ${data.hiddenCount} optional handles`}
        </button>
      )}
      {data.issues.length > 0 && (
        <p
          className="border-t border-error/40 px-2 py-1 text-[10px] text-error"
          title={data.issues.map(issue => issue.message).join('\n')}
        >
          {data.issues.length} {data.issues.length === 1 ? 'issue' : 'issues'}
        </p>
      )}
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
  issues,
  suggest,
  removeConnection,
  removeNode,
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
  issues: readonly GraphIssue[];
  suggest: (source: NodeHandle, position: XYPosition) => void;
  removeConnection: (id: string) => void;
  removeNode: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [connectionNotice, setConnectionNotice] = useState('');
  const nodePorts = useMemo(() => {
    const connected = connectedPorts(graph);
    return new Map(
      graph.nodes.map(instance => {
        const saved = savedCanvasPorts(graph, instance.id);
        const handles = nodeHandles(instance);
        const nodeIssues = issues.filter(issue => issue.nodeId === instance.id);
        let hiddenCount = 0;
        const visible = (direction: 'inputs' | 'outputs') =>
          handles[direction].flatMap(handle => {
            const settings = saved[direction].find(port => port.id === handle.id);
            const visible =
              settings?.exposed ||
              isPrimaryPort(instance, direction, handle.id) ||
              connected.get(instance.id)?.[direction].has(handle.id) ||
              nodeIssues.some(issue => issue.handleId === handle.id);
            if (!visible) hiddenCount++;
            return visible || expanded.has(instance.id)
              ? [
                  {
                    id: handle.id,
                    type: handle.type,
                    label: settings?.label ?? portLabel(handle.id),
                    issue: nodeIssues.some(issue => issue.handleId === handle.id),
                  },
                ]
              : [];
          });
        const inputs = visible('inputs'),
          outputs = visible('outputs');
        return [
          instance.id,
          { inputs, outputs, hiddenCount, issues: nodeIssues, expanded: expanded.has(instance.id) },
        ];
      })
    );
  }, [graph, issues, expanded]);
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
            togglePorts: id =>
              setExpanded(previous => {
                const next = new Set(previous);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              }),
            configure,
            remove: removeNode,
            busy,
          },
          position: savedPosition(graph, instance.id) ?? {
            x: (index % 3) * 245,
            y: Math.floor(index / 3) * 200,
          },
          ariaLabel: `${nodeLabels[instance.type]} node`,
        })
      ),
    [graph, nodePorts, selected, states, configure, busy, removeNode]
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
        connectOnClick
        connectionRadius={24}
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
          if (edge) {
            setConnectionNotice('');
            connect(edge);
          }
        }}
        onConnectStart={() => setConnectionNotice('')}
        onClickConnectStart={() => setConnectionNotice('Select a compatible input handle.')}
        onEdgeDoubleClick={(_, edge) => {
          if (!busy) removeConnection(edge.id);
        }}
        onConnectEnd={(event, state) => {
          if (
            !busy &&
            !state.isValid &&
            state.fromHandle &&
            state.toHandle &&
            state.fromNode &&
            state.toNode
          ) {
            const from = graph.nodes.find(node => node.id === state.fromNode?.id);
            const to = graph.nodes.find(node => node.id === state.toNode?.id);
            if (from && to) {
              const source = state.fromHandle.type === 'source' ? from : to;
              const target = state.fromHandle.type === 'source' ? to : from;
              const output = nodeHandles(source).outputs.find(
                handle =>
                  handle.id ===
                  (state.fromHandle?.type === 'source' ? state.fromHandle.id : state.toHandle?.id)
              );
              const input = nodeHandles(target).inputs.find(
                handle =>
                  handle.id ===
                  (state.fromHandle?.type === 'source' ? state.toHandle?.id : state.fromHandle?.id)
              );
              if (output && input) {
                const issue = handleConnectionIssue(output, input);
                setConnectionNotice(
                  issue === 'incompatible-type'
                    ? `Cannot connect ${output.type} to ${input.type}. Configure compatible handle types.`
                    : issue === 'optional-output'
                      ? 'A required input needs a required output.'
                      : 'This connection would create an invalid dependency.'
                );
              } else setConnectionNotice('Connect an output handle to an input handle.');
            }
            return;
          }
          if (
            !busy &&
            !state.isValid &&
            state.fromHandle &&
            state.fromHandle.type === 'source' &&
            (state.toNode ||
              (event.target instanceof Element && event.target.closest('.react-flow__node')))
          ) {
            setConnectionNotice(
              'Drop onto an input handle. Open the target node settings to configure its inputs.'
            );
            return;
          }
          if (
            busy ||
            state.isValid ||
            state.toNode ||
            state.fromHandle?.type !== 'source' ||
            !(event.target instanceof Element) ||
            !event.target.closest('.react-flow')
          )
            return;
          const node = graph.nodes.find(item => item.id === state.fromNode?.id);
          const source =
            node && nodeHandles(node).outputs.find(handle => handle.id === state.fromHandle?.id);
          if (source && state.to) suggest(source, state.to);
        }}
      >
        <Background gap={18} size={1} color="#454545" />
        <Controls showInteractive={false} fitViewOptions={fitOptions} />
        {connectionNotice && (
          <div
            role="status"
            className="pointer-events-none absolute bottom-8 left-12 right-4 z-10 border border-line bg-panel p-2 text-xs text-foreground"
          >
            {connectionNotice}
          </div>
        )}
      </ReactFlow>
    </div>
  );
}
