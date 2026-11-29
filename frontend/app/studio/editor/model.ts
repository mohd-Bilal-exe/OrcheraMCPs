import { handleConnectionIssue, nodeHandles } from '@orchera/contracts';
import type {
  GraphBinding,
  GraphDefinition,
  NodeHandle,
  NodeInstance,
  ObjectSchema,
} from '@orchera/contracts';

export const nodeLabels = {
  'tool-input': 'Tool Input',
  arithmetic: 'Add numbers',
  'tool-output': 'Tool Output',
};
export type DraftEdge = GraphDefinition['edges'][number];

export function savedPosition(graph: GraphDefinition, nodeId: string) {
  return graph.positions && Object.hasOwn(graph.positions, nodeId)
    ? graph.positions[nodeId]
    : undefined;
}

export function toolSchema(names: string[]): ObjectSchema {
  return {
    type: 'object',
    properties: Object.fromEntries(names.map(name => [name, { type: 'number' }])),
    required: names,
    additionalProperties: false,
  };
}

export function starterGraph(id: string): GraphDefinition {
  return {
    schemaVersion: 1,
    id,
    revision: 1,
    nodes: [
      {
        id: 'input',
        type: 'tool-input',
        operation: 'arguments',
        specVersion: 1,
        config: { schema: toolSchema(['left', 'right']) },
      },
      { id: 'add', type: 'arithmetic', operation: 'add', specVersion: 1, config: {} },
      {
        id: 'output',
        type: 'tool-output',
        operation: 'result',
        specVersion: 1,
        config: { schema: toolSchema(['sum']) },
      },
    ],
    edges: [
      {
        id: 'left',
        sourceNodeId: 'input',
        sourceHandleId: 'argument:left',
        targetNodeId: 'add',
        targetHandleId: 'left',
      },
      {
        id: 'right',
        sourceNodeId: 'input',
        sourceHandleId: 'argument:right',
        targetNodeId: 'add',
        targetHandleId: 'right',
      },
      {
        id: 'sum',
        sourceNodeId: 'add',
        sourceHandleId: 'sum',
        targetNodeId: 'output',
        targetHandleId: 'result:sum',
      },
    ],
  };
}

export function bindingEdge(
  binding: GraphBinding,
  nodes: readonly NodeInstance[]
): DraftEdge | undefined {
  const { source } = binding;
  if (source.kind === 'literal') return;
  const sourceNodeId =
    source.kind === 'upstream' ? source.nodeId : nodes.find(node => node.type === 'tool-input')?.id;
  if (!sourceNodeId) return;
  return {
    id: binding.id,
    sourceNodeId,
    sourceHandleId: source.kind === 'upstream' ? source.handleId : `argument:${source.name}`,
    targetNodeId: binding.targetNodeId,
    targetHandleId: binding.targetHandleId,
  };
}

export function graphEdges(graph: GraphDefinition) {
  return [
    ...graph.edges,
    ...(graph.bindings ?? []).flatMap(binding => {
      const edge = bindingEdge(binding, graph.nodes);
      return edge ? [edge] : [];
    }),
  ];
}

function portsMatch(nodes: readonly NodeInstance[], edge: Omit<DraftEdge, 'id'>) {
  const source = nodes.find(node => node.id === edge.sourceNodeId);
  const target = nodes.find(node => node.id === edge.targetNodeId);
  const output =
    source && nodeHandles(source).outputs.find(handle => handle.id === edge.sourceHandleId);
  const input =
    target && nodeHandles(target).inputs.find(handle => handle.id === edge.targetHandleId);
  return Boolean(output && input && !handleConnectionIssue(output, input));
}

export function canConnect(graph: GraphDefinition, connection: Omit<DraftEdge, 'id'>) {
  if (!portsMatch(graph.nodes, connection)) return false;
  const { sourceNodeId, targetNodeId } = connection;
  const edges = graphEdges(graph);
  const pending = [targetNodeId];
  const visited = new Set<string>();
  while (pending.length) {
    const node = pending.pop()!;
    if (node === sourceNodeId) return false;
    if (visited.has(node)) continue;
    visited.add(node);
    for (const edge of edges) {
      if (edge.sourceNodeId === node) pending.push(edge.targetNodeId);
    }
  }
  return true;
}

export function disconnect(
  graph: GraphDefinition,
  nodeId: string,
  handleId: string
): GraphDefinition {
  const matches = (item: { targetNodeId: string; targetHandleId: string }) =>
    item.targetNodeId === nodeId && item.targetHandleId === handleId;
  return {
    ...graph,
    edges: graph.edges.filter(item => !matches(item)),
    bindings: (graph.bindings ?? []).filter(item => !matches(item)),
  };
}

export function replaceNodes(
  graph: GraphDefinition,
  nodes: readonly NodeInstance[]
): GraphDefinition {
  return {
    ...graph,
    nodes,
    edges: graph.edges.filter(edge => portsMatch(nodes, edge)),
    bindings: (graph.bindings ?? []).filter(binding => {
      const node = nodes.find(item => item.id === binding.targetNodeId);
      const handle =
        node && nodeHandles(node).inputs.find(input => input.id === binding.targetHandleId);
      if (!handle) return false;
      const edge = bindingEdge(binding, nodes);
      return edge
        ? portsMatch(nodes, edge)
        : binding.source.kind === 'literal' && validLiteral(binding.source.value, handle.type);
    }),
    positions: Object.fromEntries(
      nodes.flatMap(node => {
        const position = savedPosition(graph, node.id);
        return position ? [[node.id, position]] : [];
      })
    ),
  };
}

export function validLiteral(value: unknown, type: NodeHandle['type']) {
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return type !== 'object' && typeof value === type;
}
