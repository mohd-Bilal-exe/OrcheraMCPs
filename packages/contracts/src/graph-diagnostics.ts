import {
  handleConnectionIssue,
  httpsRequestParameters,
  nodeHandles,
  isResendMailbox,
} from './graph.js';
import type { BindingSource, GraphDefinition, HandleType, NodeInstance } from './graph.js';
import { parseMathExpression } from './math-expression.js';
import { analyzeBranches } from './graph-branches.js';

export interface GraphIssue {
  code: string;
  message: string;
  nodeId?: string;
  handleId?: string;
  connectionId?: string;
}

export function matchesGraphValue(value: unknown, type: HandleType): boolean {
  if (type === 'object')
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeof value === type;
}

export function unusedGraphInputs(graph: GraphDefinition): string[] {
  const entry = graph.nodes.find(node => node.type === 'tool-input');
  if (!entry) return [];
  const outputs = nodeHandles(entry).outputs;
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const used = new Set<string>();
  function mark(outputId: string, targetId: string, inputId: string) {
    const targetNode = byId.get(targetId);
    const target =
      targetNode && nodeHandles(targetNode).inputs.find(handle => handle.id === inputId);
    const output = outputs.find(handle => handle.id === outputId);
    if (output && target && !handleConnectionIssue(output, target)) used.add(outputId);
  }
  for (const edge of graph.edges) {
    if (edge.sourceNodeId === entry.id)
      mark(edge.sourceHandleId, edge.targetNodeId, edge.targetHandleId);
  }
  for (const binding of graph.bindings ?? []) {
    const { source } = binding;
    if (source.kind === 'tool-argument')
      mark(`argument:${source.name}`, binding.targetNodeId, binding.targetHandleId);
    if (source.kind === 'upstream' && source.nodeId === entry.id)
      mark(source.handleId, binding.targetNodeId, binding.targetHandleId);
  }
  return used.has('arguments')
    ? []
    : Object.keys(entry.config.schema.properties).filter(name => !used.has(`argument:${name}`));
}

/** Report every actionable issue on a saved or still-incomplete authoring graph. */
export function diagnoseGraph(graph: GraphDefinition): GraphIssue[] {
  const issues: GraphIssue[] = [];
  const nodes = new Map<string, NodeInstance>();
  const outgoing = new Map<string, Set<string>>();
  const incoming = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    if (nodes.has(node.id))
      issues.push({
        code: 'duplicate-node',
        nodeId: node.id,
        message: `Duplicate node ID: ${node.id}`,
      });
    nodes.set(node.id, node);
    outgoing.set(node.id, new Set());
    incoming.set(node.id, new Set());
    if (
      node.type === 'https-request' &&
      (!node.config.url || httpsRequestParameters(node.config) === undefined)
    )
      issues.push({
        code: 'configuration',
        nodeId: node.id,
        message: 'Configure a valid HTTPS destination.',
      });
    if (node.type === 'external-mcp' && !node.config.pinId)
      issues.push({
        code: 'configuration',
        nodeId: node.id,
        message: 'Select a project tool pin.',
      });
    if (node.type === 'math-expression') {
      try {
        parseMathExpression(node.config.expression);
      } catch (error) {
        issues.push({
          code: 'configuration',
          nodeId: node.id,
          message: error instanceof Error ? error.message : 'Invalid mathematical expression',
        });
      }
    }
    if (
      node.type === 'db-query' &&
      (!node.config.connectionId ||
        (['update', 'delete'].includes(node.config.action) &&
          !Object.keys(node.config.filters).length))
    )
      issues.push({
        code: 'configuration',
        nodeId: node.id,
        message:
          'Select an approved database connection and provide a filter for updates or deletes.',
      });
    if (
      node.type === 'resend-email' &&
      (!isResendMailbox(node.config.sender) ||
        !node.config.credentialId ||
        !node.config.recipients.length ||
        !node.config.recipients.every(isResendMailbox))
    )
      issues.push({
        code: 'configuration',
        nodeId: node.id,
        message: 'Configure the sender, recipient allowlist and project credential.',
      });
  }
  const entries = graph.nodes.filter(node => node.type === 'tool-input');
  const terminals = graph.nodes.filter(node => node.type === 'tool-output');
  const entry = entries[0];
  const terminal = terminals[0];
  if (entries.length !== 1 || terminals.length !== 1)
    issues.push({
      code: 'interface',
      message: 'A graph needs exactly one Tool Input and one Tool Output.',
    });
  if (graph.nodes.filter(node => node.type === 'resend-email').length > 1)
    issues.push({ code: 'configuration', message: 'A graph supports one Resend Email node.' });
  const connected = new Map<string, Set<string>>();
  const ids = new Set<string>();
  function dependency(source: string, target: string) {
    outgoing.get(source)?.add(target);
    incoming.get(target)?.add(source);
  }
  function validate(id: string, targetId: string, handleId: string, source: BindingSource) {
    const targetNode = nodes.get(targetId);
    const target =
      targetNode && nodeHandles(targetNode).inputs.find(handle => handle.id === handleId);
    const info = { nodeId: targetId, handleId, connectionId: id };
    if (ids.has(id) || !target) {
      issues.push({
        ...info,
        code: 'invalid-connection',
        message: `Connection ${id} has a duplicate ID or references a missing input.`,
      });
      return;
    }
    ids.add(id);
    const ports = connected.get(targetId) ?? new Set<string>();
    if (ports.has(handleId)) {
      issues.push({
        ...info,
        code: 'multiple-sources',
        message: `Input ${handleId} has multiple sources.`,
      });
      return;
    }
    if (source.kind === 'literal') {
      if (!matchesGraphValue(source.value, target.type)) {
        issues.push({
          ...info,
          code: 'invalid-literal',
          message: `Input ${handleId} requires a ${target.type} value.`,
        });
        return;
      }
    } else {
      const upstream = source.kind === 'tool-argument' ? entry : nodes.get(source.nodeId);
      const outputId =
        source.kind === 'tool-argument' ? `argument:${source.name}` : source.handleId;
      const output =
        upstream && nodeHandles(upstream).outputs.find(handle => handle.id === outputId);
      if (!output || handleConnectionIssue(output, target)) {
        issues.push({
          ...info,
          code: 'incompatible-connection',
          message: `Connection ${id} needs a compatible output for ${handleId}.`,
        });
        return;
      }
      if (upstream) dependency(upstream.id, targetId);
    }
    ports.add(handleId);
    connected.set(targetId, ports);
  }
  for (const edge of graph.edges)
    validate(edge.id, edge.targetNodeId, edge.targetHandleId, {
      kind: 'upstream',
      nodeId: edge.sourceNodeId,
      handleId: edge.sourceHandleId,
    });
  for (const binding of graph.bindings ?? [])
    validate(binding.id, binding.targetNodeId, binding.targetHandleId, binding.source);
  for (const node of graph.nodes) {
    for (const input of nodeHandles(node).inputs) {
      if (input.required && !connected.get(node.id)?.has(input.id))
        issues.push({
          code: 'missing-input',
          nodeId: node.id,
          handleId: input.id,
          message: `Required input ${input.id} is unconnected.`,
        });
    }
    if (
      entry &&
      node.id !== entry.id &&
      !incoming.get(node.id)?.size &&
      (node.type === 'https-request' ||
        node.type === 'db-query' ||
        node.type === 'math-expression' ||
        node.type === 'message' ||
        connected.get(node.id)?.size)
    )
      dependency(entry.id, node.id);
  }
  if (entry) {
    for (const name of unusedGraphInputs(graph))
      issues.push({
        code: 'unused-input',
        nodeId: entry.id,
        handleId: `argument:${name}`,
        message: `Tool argument ${name} is unused.`,
      });
  }
  function reachable(start: string, adjacency: Map<string, Set<string>>) {
    const visited = new Set<string>(),
      pending = [start];
    while (pending.length) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      for (const next of adjacency.get(id) ?? []) pending.push(next);
    }
    return visited;
  }
  const fromEntry = entry ? reachable(entry.id, outgoing) : new Set<string>();
  const toTerminal = terminal ? reachable(terminal.id, incoming) : new Set<string>();
  for (const node of graph.nodes) {
    if (entry && terminal && (!fromEntry.has(node.id) || !toTerminal.has(node.id)))
      issues.push({
        code: 'orphan-node',
        nodeId: node.id,
        message: 'Node is outside the path from Tool Input to Tool Output.',
      });
  }
  const degrees = new Map([...incoming].map(([id, sources]) => [id, sources.size]));
  const ready = [...degrees].filter(([, count]) => count === 0).map(([id]) => id);
  for (let i = 0; i < ready.length; i++) {
    for (const target of outgoing.get(ready[i]!) ?? []) {
      const count = degrees.get(target)! - 1;
      degrees.set(target, count);
      if (!count) ready.push(target);
    }
  }
  if (ready.length !== nodes.size)
    issues.push({ code: 'cycle', message: 'Graph contains a dependency cycle.' });
  if (!issues.length) issues.push(...analyzeBranches(graph).issues);
  return issues;
}
