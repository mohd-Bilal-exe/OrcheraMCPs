import { z } from 'zod';
import { nodeHandles, handleConnectionIssue } from '@orchera/contracts';
import type { BindingSource, GraphDefinition } from '@orchera/contracts';
import { graphSchema, GraphValidationError } from '../graph-compiler/index.ts';
import { matchesHandleType } from '../../shared/graph-values.ts';

const nodeId = z.string().trim().min(1);
export const nodeInstance = graphSchema.shape.nodes.element;
export const graphPatchOperation = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('upsert_node'), node: nodeInstance }),
  z.strictObject({ op: z.literal('remove_node'), nodeId }),
  z.strictObject({ op: z.literal('upsert_edge'), edge: graphSchema.shape.edges.element }),
  z.strictObject({ op: z.literal('remove_edge'), edgeId: nodeId }),
  z.strictObject({
    op: z.literal('upsert_binding'),
    binding: graphSchema.shape.bindings.unwrap().element,
  }),
  z.strictObject({ op: z.literal('remove_binding'), bindingId: nodeId }),
  z.strictObject({ op: z.literal('set_description'), description: z.string().trim().max(512) }),
  z.strictObject({
    op: z.literal('set_position'),
    nodeId,
    x: z.number().min(-100_000).max(100_000),
    y: z.number().min(-100_000).max(100_000),
  }),
]);

export function applyGraphPatch(
  graph: GraphDefinition,
  operations: readonly z.infer<typeof graphPatchOperation>[]
): GraphDefinition {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const edges = new Map(graph.edges.map(edge => [edge.id, edge]));
  const bindings = new Map((graph.bindings ?? []).map(binding => [binding.id, binding]));
  const positions = new Map(Object.entries(graph.positions ?? {}));
  const ports = new Map(Object.entries(graph.canvasPorts ?? {}));
  let description = graph.description;
  for (const operation of operations) {
    switch (operation.op) {
      case 'upsert_node':
        nodes.set(operation.node.id, operation.node);
        break;
      case 'remove_node': {
        const wasInput = nodes.get(operation.nodeId)?.type === 'tool-input';
        nodes.delete(operation.nodeId);
        positions.delete(operation.nodeId);
        ports.delete(operation.nodeId);
        for (const [id, edge] of edges) {
          if (edge.sourceNodeId === operation.nodeId || edge.targetNodeId === operation.nodeId)
            edges.delete(id);
        }
        for (const [id, binding] of bindings) {
          if (
            binding.targetNodeId === operation.nodeId ||
            (wasInput && binding.source.kind === 'tool-argument') ||
            (binding.source.kind === 'upstream' && binding.source.nodeId === operation.nodeId)
          )
            bindings.delete(id);
        }
        break;
      }
      case 'upsert_edge':
        edges.set(operation.edge.id, operation.edge);
        break;
      case 'remove_edge':
        edges.delete(operation.edgeId);
        break;
      case 'upsert_binding':
        bindings.set(operation.binding.id, operation.binding);
        break;
      case 'remove_binding':
        bindings.delete(operation.bindingId);
        break;
      case 'set_description':
        description = operation.description || undefined;
        break;
      case 'set_position':
        positions.set(operation.nodeId, { x: operation.x, y: operation.y });
        break;
    }
  }
  const occupied = new Set<string>();
  const connectionIds = new Set<string>();
  const entry = [...nodes.values()].find(node => node.type === 'tool-input');
  function validateConnection(
    id: string,
    targetId: string,
    handleId: string,
    source: BindingSource
  ) {
    const target = nodes.get(targetId);
    const input = target && nodeHandles(target).inputs.find(port => port.id === handleId);
    const key = JSON.stringify([targetId, handleId]);
    if (!input || occupied.has(key) || connectionIds.has(id)) {
      throw new GraphValidationError(
        `Connection ${id} needs a unique ID and a single existing target port.`
      );
    }
    occupied.add(key);
    connectionIds.add(id);
    if (source.kind === 'literal') {
      if (!matchesHandleType(source.value, input.type))
        throw new GraphValidationError(`Connection ${id} requires a ${input.type} literal.`);
      return;
    }
    const sourceNode = source.kind === 'tool-argument' ? entry : nodes.get(source.nodeId);
    const outputId = source.kind === 'tool-argument' ? `argument:${source.name}` : source.handleId;
    const output = sourceNode && nodeHandles(sourceNode).outputs.find(port => port.id === outputId);
    if (!output || handleConnectionIssue(output, input)) {
      throw new GraphValidationError(
        `Connection ${id} connects missing or incompatible ports. Correct it in the same patch.`
      );
    }
  }
  for (const edge of edges.values()) {
    validateConnection(edge.id, edge.targetNodeId, edge.targetHandleId, {
      kind: 'upstream',
      nodeId: edge.sourceNodeId,
      handleId: edge.sourceHandleId,
    });
  }
  for (const binding of bindings.values()) {
    validateConnection(binding.id, binding.targetNodeId, binding.targetHandleId, binding.source);
  }
  for (const id of positions.keys())
    if (!nodes.has(id)) throw new GraphValidationError(`Position references missing node ${id}.`);
  const { bindings: parsedBindings, ...parsed } = graphSchema.parse({
    ...graph,
    description,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    bindings: [...bindings.values()],
    positions: Object.fromEntries(positions),
    canvasPorts: Object.fromEntries(ports),
  });
  return { ...parsed, ...(parsedBindings ? { bindings: parsedBindings } : {}) };
}
