import { z } from 'zod';
import { nodeHandles, diagnoseGraph } from '@orchera/contracts';
import type { GraphDefinition } from '@orchera/contracts';
import { graphSchema, GraphValidationError } from '../graph-compiler/index.ts';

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
  z.strictObject({
    op: z.literal('set_canvas_ports'),
    nodeId,
    ports: graphSchema.shape.canvasPorts.unwrap().valueType,
  }),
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
      case 'set_canvas_ports':
        ports.set(operation.nodeId, operation.ports);
        break;
      case 'set_description':
        description = operation.description || undefined;
        break;
      case 'set_position':
        positions.set(operation.nodeId, { x: operation.x, y: operation.y });
        break;
    }
  }
  for (const [id, meta] of ports) {
    const node = nodes.get(id);
    if (!node) throw new GraphValidationError(`Canvas ports reference missing node ${id}.`);
    const handles = nodeHandles(node);
    ports.set(id, {
      inputs: meta.inputs.filter(port => handles.inputs.some(handle => handle.id === port.id)),
      outputs: meta.outputs.filter(port => handles.outputs.some(handle => handle.id === port.id)),
    });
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
  const result = { ...parsed, ...(parsedBindings ? { bindings: parsedBindings } : {}) };
  const invalid = diagnoseGraph(result).find(issue => issue.connectionId || issue.code === 'cycle');
  if (invalid) throw new GraphValidationError(invalid.message);
  return result;
}
