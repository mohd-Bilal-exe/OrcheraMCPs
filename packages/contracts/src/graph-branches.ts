import type { GraphDefinition } from './graph.js';
import type { GraphIssue } from './graph-diagnostics.js';

export type BranchScope = Readonly<Record<string, 'true' | 'false'>>;

/** Derive conditional control dependencies using explicit branch result edges. */
export function analyzeBranches(graph: GraphDefinition): {
  issues: GraphIssue[];
  scopes: Readonly<Record<string, BranchScope>>;
} {
  if (!graph.nodes.some(node => node.type === 'if-else' || node.type === 'merge'))
    return { issues: [], scopes: {} };
  const issues: GraphIssue[] = [];
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const scopes = new Map<string, Map<string, 'true' | 'false'>>();
  const entry = graph.nodes.find(node => node.type === 'tool-input');
  const edges = [
    ...graph.edges,
    ...(graph.bindings ?? []).flatMap(binding =>
      binding.source.kind === 'literal'
        ? []
        : binding.source.kind === 'upstream'
          ? [
              {
                sourceNodeId: binding.source.nodeId,
                sourceHandleId: binding.source.handleId,
                targetNodeId: binding.targetNodeId,
                targetHandleId: binding.targetHandleId,
              },
            ]
          : entry
            ? [
                {
                  sourceNodeId: entry.id,
                  sourceHandleId: `argument:${binding.source.name}`,
                  targetNodeId: binding.targetNodeId,
                  targetHandleId: binding.targetHandleId,
                },
              ]
            : []
    ),
  ];
  const pending = new Set(nodes.keys());
  const issue = (nodeId: string, message: string) =>
    issues.push({ code: 'branch', nodeId, message });
  while (pending.size) {
    const ready = [...pending].filter(id =>
      edges.filter(edge => edge.targetNodeId === id).every(edge => scopes.has(edge.sourceNodeId))
    );
    if (!ready.length) break;
    for (const id of ready) {
      pending.delete(id);
      const node = nodes.get(id)!;
      const incoming = edges
        .filter(edge => edge.targetNodeId === id)
        .map(edge => {
          const scope = new Map(scopes.get(edge.sourceNodeId)!);
          if (
            nodes.get(edge.sourceNodeId)?.type === 'if-else' &&
            (edge.sourceHandleId === 'true' || edge.sourceHandleId === 'false')
          )
            scope.set(edge.sourceNodeId, edge.sourceHandleId);
          return { target: edge.targetHandleId, scope };
        });
      const combined = new Map<string, 'true' | 'false'>();
      if (node.type === 'merge') {
        const yes = incoming.find(edge => edge.target === 'true')?.scope;
        const no = incoming.find(edge => edge.target === 'false')?.scope;
        const different =
          yes && no
            ? [...new Set([...yes.keys(), ...no.keys()])].filter(
                key => yes.get(key) !== no.get(key)
              )
            : [];
        if (
          !yes ||
          !no ||
          different.length !== 1 ||
          yes.get(different[0]!) !== 'true' ||
          no.get(different[0]!) !== 'false'
        )
          issue(
            id,
            'Merge requires the true and false paths of one If / Else with matching outer branches.'
          );
        else for (const [key, side] of yes) if (key !== different[0]) combined.set(key, side);
      } else {
        for (const { scope } of incoming)
          for (const [key, side] of scope) {
            if (combined.has(key) && combined.get(key) !== side)
              issue(id, 'Opposite conditional branches must reconnect through a Merge node.');
            combined.set(key, side);
          }
        if (node.type === 'tool-output' && combined.size)
          issue(id, 'Merge conditional paths before Tool Output.');
      }
      scopes.set(id, combined);
    }
  }
  return {
    issues,
    scopes: Object.fromEntries([...scopes].map(([id, scope]) => [id, Object.fromEntries(scope)])),
  };
}
