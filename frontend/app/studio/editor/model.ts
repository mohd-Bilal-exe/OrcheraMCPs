import {
  builtInNodeSpecs,
  handleConnectionIssue,
  nodeHandles,
  createGraphNode,
  matchesGraphValue,
} from '@orchera/contracts';
import type {
  GraphBinding,
  GraphDefinition,
  NodeHandle,
  NodeCanvasPorts,
  NodeInstance,
  ObjectSchema,
} from '@orchera/contracts';

export const nodeLabels = Object.fromEntries(
  Object.values(builtInNodeSpecs).map(spec => [spec.type, spec.name])
) as Record<NodeInstance['type'], string>;
export type DraftEdge = GraphDefinition['edges'][number];
export type NodeCopy = {
  node: NodeInstance;
  edges: DraftEdge[];
  bindings: GraphBinding[];
  canvasPorts: NodeCanvasPorts | undefined;
};

const emptyPorts = { inputs: [], outputs: [] } satisfies NodeCanvasPorts;

export function savedCanvasPorts(graph: GraphDefinition, nodeId: string): NodeCanvasPorts {
  return graph.canvasPorts && Object.hasOwn(graph.canvasPorts, nodeId)
    ? (graph.canvasPorts[nodeId] ?? emptyPorts)
    : emptyPorts;
}

export function setCanvasPorts(graph: GraphDefinition, nodeId: string, ports: NodeCanvasPorts) {
  const { [nodeId]: previous, ...remaining } = graph.canvasPorts ?? {};
  if (!ports.inputs.length && !ports.outputs.length && !previous) return graph;
  const next =
    ports.inputs.length || ports.outputs.length ? { ...remaining, [nodeId]: ports } : remaining;
  return { ...graph, canvasPorts: Object.keys(next).length ? next : undefined };
}

export function isPrimaryPort(node: NodeInstance, direction: keyof NodeCanvasPorts, id: string) {
  return (
    (direction === 'inputs' &&
      nodeHandles(node).inputs.some(handle => handle.id === id && handle.required)) ||
    node.type === 'tool-output' ||
    (node.type === 'tool-input' && id !== 'arguments') ||
    node.type === 'arithmetic' ||
    node.type === 'math-expression' ||
    node.type === 'message' ||
    node.type === 'if-else' ||
    node.type === 'merge' ||
    node.type === 'db-query' ||
    node.type === 'external-mcp' ||
    (node.type === 'resend-email' && (direction === 'outputs' || id === 'recipient')) ||
    (node.type === 'https-request' &&
      (direction === 'inputs' || id === 'status' || id === 'body' || id === 'json')) ||
    node.type === 'json-parse' ||
    node.type === 'json-select' ||
    (node.type === 'json-map' && direction === 'outputs')
  );
}

export function portLabel(id: string) {
  return id.replace(/^(argument|result|parameter|field|variable):/, '');
}

export function compatibleNodeTypes(graph: GraphDefinition, source: NodeHandle) {
  return Object.values(builtInNodeSpecs)
    .map(spec => spec.type)
    .filter(type => {
      if (!canAddNode(graph, type) || type === 'tool-input') return false;
      const handles = nodeHandles(createGraphNode(type, 'candidate')).inputs;
      if (handles.some(input => !handleConnectionIssue(source, input))) return true;
      if (type === 'tool-output' || type === 'json-map' || type === 'db-query') return true;
      if (type === 'https-request') return source.type === 'string' && source.required;
      return (
        type === 'json-select' &&
        source.required &&
        (source.type === 'object' || source.type === 'array')
      );
    });
}

export function connectedPorts(graph: GraphDefinition) {
  const byNode = new Map<string, { inputs: Set<string>; outputs: Set<string> }>();
  function mark(nodeId: string, direction: keyof NodeCanvasPorts, handleId: string) {
    let ports = byNode.get(nodeId);
    if (!ports) {
      ports = { inputs: new Set(), outputs: new Set() };
      byNode.set(nodeId, ports);
    }
    ports[direction].add(handleId);
  }
  for (const edge of graphEdges(graph)) {
    mark(edge.sourceNodeId, 'outputs', edge.sourceHandleId);
    mark(edge.targetNodeId, 'inputs', edge.targetHandleId);
  }
  for (const binding of graph.bindings ?? []) {
    if (binding.source.kind === 'literal') {
      mark(binding.targetNodeId, 'inputs', binding.targetHandleId);
    }
  }
  return byNode;
}

export function canAddNode(graph: GraphDefinition, type: NodeInstance['type']) {
  return (
    graph.nodes.length < 256 &&
    (type === 'arithmetic' ||
      type === 'math-expression' ||
      type === 'message' ||
      type === 'if-else' ||
      type === 'merge' ||
      type === 'db-query' ||
      type === 'https-request' ||
      type === 'external-mcp' ||
      type === 'json-parse' ||
      type === 'json-select' ||
      type === 'json-map' ||
      !graph.nodes.some(node => node.type === type))
  );
}

export function copyNode(graph: GraphDefinition, node: NodeCopy['node']): NodeCopy {
  return {
    node,
    edges: graph.edges.filter(edge => edge.targetNodeId === node.id),
    bindings: (graph.bindings ?? []).filter(binding => binding.targetNodeId === node.id),
    canvasPorts: graph.canvasPorts?.[node.id] && savedCanvasPorts(graph, node.id),
  };
}

export function pasteNode(graph: GraphDefinition, copy: NodeCopy, id: string): GraphDefinition {
  if (!canAddNode(graph, copy.node.type)) return graph;
  const nodes = [...graph.nodes, { ...copy.node, id }];
  const edges = copy.edges
    .map((edge, index) => ({ ...edge, id: `${id}-edge-${index}`, targetNodeId: id }))
    .filter(edge => portsMatch(nodes, edge));
  const bindings = copy.bindings
    .map((binding, index) => ({ ...binding, id: `${id}-binding-${index}`, targetNodeId: id }))
    .filter(binding => {
      if (binding.source.kind === 'literal') return true;
      const edge = bindingEdge(binding, nodes);
      return edge !== undefined && portsMatch(nodes, edge);
    });
  const pasted = {
    ...graph,
    nodes,
    edges: [...graph.edges, ...edges],
    bindings: [...(graph.bindings ?? []), ...bindings],
  };
  return copy.canvasPorts ? setCanvasPorts(pasted, id, copy.canvasPorts) : pasted;
}

export function savedPosition(graph: GraphDefinition, nodeId: string) {
  return graph.positions && Object.hasOwn(graph.positions, nodeId)
    ? graph.positions[nodeId]
    : undefined;
}

export function nextNodePosition(graph: GraphDefinition) {
  const occupied = graph.nodes.map(
    (node, index) =>
      savedPosition(graph, node.id) ?? { x: (index % 3) * 245, y: Math.floor(index / 3) * 200 }
  );
  for (let index = 0; index <= graph.nodes.length * 4; index++) {
    const position = { x: (index % 3) * 245, y: Math.floor(index / 3) * 200 };
    if (
      occupied.every(
        other => Math.abs(other.x - position.x) >= 200 || Math.abs(other.y - position.y) >= 200
      )
    )
      return position;
  }
  return { x: 0, y: (graph.nodes.length + 1) * 200 };
}

export function toolSchema(names: string[]): ObjectSchema {
  return {
    type: 'object',
    properties: Object.fromEntries(names.map(name => [name, { type: 'number' }])),
    required: names,
    additionalProperties: false,
  };
}

export function starterGraph(id: string, legacy = false): GraphDefinition {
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
      legacy
        ? { id: 'add', type: 'arithmetic', operation: 'add', specVersion: 1, config: {} }
        : {
            id: 'add',
            type: 'math-expression',
            operation: 'calculate',
            specVersion: 1,
            config: { expression: '{{left}} + {{right}}' },
          },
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
        targetHandleId: legacy ? 'left' : 'variable:left',
      },
      {
        id: 'right',
        sourceNodeId: 'input',
        sourceHandleId: 'argument:right',
        targetNodeId: 'add',
        targetHandleId: legacy ? 'right' : 'variable:right',
      },
      {
        id: 'sum',
        sourceNodeId: 'add',
        sourceHandleId: legacy ? 'sum' : 'result',
        targetNodeId: 'output',
        targetHandleId: 'result:sum',
      },
    ],
  };
}

export function emptyStarterGraph(id: string): GraphDefinition {
  return {
    schemaVersion: 1,
    id,
    revision: 1,
    nodes: [createGraphNode('tool-input', 'input'), createGraphNode('tool-output', 'output')],
    edges: [],
    positions: { input: { x: 0, y: 0 }, output: { x: 490, y: 0 } },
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
  const nextById = new Map(nodes.map(node => [node.id, node]));
  const affected = new Set(
    graph.nodes.filter(node => nextById.get(node.id) !== node).map(node => node.id)
  );
  const previousEntry = graph.nodes.find(node => node.type === 'tool-input');
  const nextEntry = nodes.find(node => node.type === 'tool-input');
  const entryChanged = previousEntry !== nextEntry;
  const canvasPorts =
    graph.canvasPorts &&
    Object.fromEntries(
      nodes.flatMap(node => {
        const saved = savedCanvasPorts(graph, node.id);
        const handles = nodeHandles(node);
        const inputs = saved.inputs.filter(port =>
          handles.inputs.some(handle => handle.id === port.id)
        );
        const outputs = saved.outputs.filter(port =>
          handles.outputs.some(handle => handle.id === port.id)
        );
        return inputs.length || outputs.length ? [[node.id, { inputs, outputs }]] : [];
      })
    );
  return {
    ...graph,
    nodes,
    ...(canvasPorts && { canvasPorts: Object.keys(canvasPorts).length ? canvasPorts : undefined }),
    edges: graph.edges.filter(
      edge =>
        (!affected.has(edge.sourceNodeId) && !affected.has(edge.targetNodeId)) ||
        portsMatch(nodes, edge)
    ),
    bindings: (graph.bindings ?? []).filter(binding => {
      const sourceChanged =
        binding.source.kind === 'tool-argument'
          ? entryChanged
          : binding.source.kind === 'upstream' && affected.has(binding.source.nodeId);
      if (!sourceChanged && !affected.has(binding.targetNodeId)) return true;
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
  return matchesGraphValue(value, type);
}
