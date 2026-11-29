import type { CompiledTopology, GraphTopology } from '@orchera/contracts';

export class GraphTopologyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GraphTopologyError';
  }
}

export function compileTopology(graph: GraphTopology): CompiledTopology {
  if (graph.schemaVersion !== 1) throw new GraphTopologyError('Unsupported graph topology version');

  const outgoing = new Map<string, Set<string>>();
  const dependencyCounts = new Map<string, number>();
  for (const id of graph.nodeIds) {
    if (!id.trim() || outgoing.has(id))
      throw new GraphTopologyError(`Invalid or duplicate node ID: ${id}`);
    outgoing.set(id, new Set());
    dependencyCounts.set(id, 0);
  }

  if (!outgoing.has(graph.entryNodeId)) throw new GraphTopologyError('Missing entry node');
  const terminalIds = new Set(graph.terminalNodeIds);
  if (!terminalIds.size || terminalIds.size !== graph.terminalNodeIds.length) {
    throw new GraphTopologyError('Expected at least one unique terminal node');
  }
  for (const id of terminalIds) {
    if (!outgoing.has(id)) throw new GraphTopologyError(`Unknown terminal node: ${id}`);
  }

  for (const { sourceNodeId, targetNodeId } of graph.edges) {
    const targets = outgoing.get(sourceNodeId);
    const count = dependencyCounts.get(targetNodeId);
    if (!targets || count === undefined)
      throw new GraphTopologyError('Edge references an unknown node');
    if (!targets.has(targetNodeId)) {
      targets.add(targetNodeId);
      dependencyCounts.set(targetNodeId, count + 1);
    }
  }

  for (const [id, targets] of outgoing) {
    if (terminalIds.has(id) && targets.size)
      throw new GraphTopologyError(`Terminal node has dependents: ${id}`);
  }

  const remaining = new Map(dependencyCounts);
  const ordered = graph.nodeIds.filter(id => remaining.get(id) === 0);
  for (let cursor = 0; cursor < ordered.length; cursor++) {
    const id = ordered[cursor]!;
    for (const target of outgoing.get(id)!) {
      const count = remaining.get(target)! - 1;
      remaining.set(target, count);
      if (count === 0) ordered.push(target);
    }
  }
  if (ordered.length !== graph.nodeIds.length)
    throw new GraphTopologyError('Graph contains a dependency cycle');
  if (
    ordered[0] !== graph.entryNodeId ||
    ordered.some(id => id !== graph.entryNodeId && dependencyCounts.get(id) === 0)
  ) {
    throw new GraphTopologyError('All nodes must be reachable from the entry');
  }

  const reachesTerminal = new Set(terminalIds);
  for (let cursor = ordered.length - 1; cursor >= 0; cursor--) {
    const id = ordered[cursor]!;
    for (const target of outgoing.get(id)!) {
      if (reachesTerminal.has(target)) {
        reachesTerminal.add(id);
        break;
      }
    }
    if (!reachesTerminal.has(id))
      throw new GraphTopologyError(`Node cannot reach a terminal: ${id}`);
  }

  const indices = new Map(ordered.map((id, index) => [id, index]));
  return {
    schemaVersion: 1,
    nodeIds: ordered,
    dependents: ordered.map(id => [...outgoing.get(id)!].map(target => indices.get(target)!)),
    dependencyCounts: ordered.map(id => dependencyCounts.get(id)!),
    entryIndex: 0,
    terminalIndices: graph.terminalNodeIds.map(id => indices.get(id)!),
  };
}
