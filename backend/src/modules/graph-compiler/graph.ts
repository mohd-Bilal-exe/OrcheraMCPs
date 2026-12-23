import {
  builtInNodeSpecs,
  handleConnectionIssue,
  handleTypes,
  httpsMethods,
  httpsBodyMethods,
  httpsRequestParameters,
  isResendMailbox,
  nodeHandles,
  unusedGraphInputs,
  parseMathExpression,
  analyzeBranches,
} from '@orchera/contracts';
import type {
  BindingSource,
  CompiledTransfer,
  GraphArtifact,
  NodeHandle,
  NodeInstance,
  NodeSpec,
} from '@orchera/contracts';
import { z } from 'zod';
import { matchesHandleType } from '../../shared/graph-values.ts';
import { compileTopology } from './topology.ts';
import { databaseQuerySchema } from '../database-query/schema.ts';

const id = z.string().trim().min(1);
const fieldName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
  .refine(name => !['__proto__', 'constructor', 'prototype'].includes(name));
const objectSchema = z
  .strictObject({
    type: z.literal('object'),
    properties: z.record(fieldName, z.strictObject({ type: z.enum(handleTypes) })),
    required: z.array(fieldName),
    additionalProperties: z.literal(false),
  })
  .refine(
    schema =>
      new Set(schema.required).size === schema.required.length &&
      schema.required.every(name => Object.hasOwn(schema.properties, name)),
    'Required fields must be unique declared properties'
  );

function nodeSchema<T extends string, O extends string, C extends z.ZodType>(
  spec: NodeSpec & { type: T; operation: O },
  config: C
) {
  return {
    id,
    type: z.literal(spec.type),
    specVersion: z.literal(spec.version),
    operation: z.literal(spec.operation),
    config,
  };
}

const toolConfig = z.strictObject({ schema: objectSchema });
const httpsConfig = z
  .strictObject({
    method: z.enum(httpsMethods),
    url: z.string().max(2048),
    retry: z.literal('never'),
    credentialId: z.uuid().optional(),
    connectionId: z.uuid().optional(),
    responseType: z.enum(['object', 'array']).optional(),
    bodyType: z.enum(['object', 'array']).optional(),
    parameterTypes: z
      .record(
        z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
        z.enum(['string', 'number', 'integer', 'boolean'])
      )
      .optional(),
  })
  .refine(config => !config.url || httpsRequestParameters(config) !== undefined, {
    path: ['url'],
    message:
      'Use a canonical HTTPS URL or template with parameters in whole path segments or query values',
  })
  .refine(config => (!config.credentialId && config.method !== 'HEAD') || !config.responseType, {
    path: ['responseType'],
    message: 'Credentialed HTTPS and HEAD requests expose status only',
  })
  .refine(config => !config.bodyType || httpsBodyMethods.includes(config.method), {
    path: ['bodyType'],
    message: 'JSON body requires POST, PUT or PATCH',
  });
const mailbox = z.string().refine(isResendMailbox, 'Use a valid email address');
const resendConfig = z.strictObject({
  sender: z.union([z.literal(''), mailbox]),
  recipients: z
    .array(mailbox)
    .max(32)
    .refine(addresses => new Set(addresses).size === addresses.length),
  credentialId: z.union([z.literal(''), z.uuid()]),
  format: z.enum(['text', 'html']),
});
const canvasPortList = z
  .array(
    z.strictObject({
      id: id.max(1024),
      label: z.string().trim().min(1).max(80).optional(),
      exposed: z.boolean().optional(),
    })
  )
  .max(256)
  .refine(
    ports => new Set(ports.map(port => port.id)).size === ports.length,
    'Canvas ports must be unique'
  );

export const graphSchema = z.strictObject({
  schemaVersion: z.literal(1),
  description: z.string().trim().min(1).max(512).optional(),
  id,
  revision: z.number().int().positive(),
  canvasPorts: z
    .record(id, z.strictObject({ inputs: canvasPortList, outputs: canvasPortList }))
    .optional(),
  positions: z
    .record(
      id,
      z.strictObject({
        x: z.number().min(-100_000).max(100_000),
        y: z.number().min(-100_000).max(100_000),
      })
    )
    .optional(),
  nodes: z.array(
    z.discriminatedUnion('type', [
      z.strictObject(nodeSchema(builtInNodeSpecs['tool-input'], toolConfig)),
      z.strictObject(nodeSchema(builtInNodeSpecs['tool-output'], toolConfig)),
      z.strictObject(nodeSchema(builtInNodeSpecs.arithmetic, z.strictObject({}))),
      z.strictObject(
        nodeSchema(
          builtInNodeSpecs.message,
          z.strictObject({
            text: z.string().max(4096),
            variableTypes: z
              .record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), z.enum(handleTypes))
              .optional(),
          })
        )
      ),
      z.strictObject(
        nodeSchema(
          builtInNodeSpecs['math-expression'],
          z.strictObject({
            expression: z.string().max(2048),
            variableTypes: z
              .record(
                z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
                z.enum(['number', 'integer'])
              )
              .optional(),
          })
        )
      ),
      z.strictObject(
        nodeSchema(
          builtInNodeSpecs['if-else'],
          z
            .strictObject({
              operator: z.enum([
                'equal',
                'not-equal',
                'greater-than',
                'greater-or-equal',
                'less-than',
                'less-or-equal',
              ]),
              comparisonType: z.enum(['number', 'integer', 'string', 'boolean']),
              valueType: z.enum(handleTypes),
            })
            .refine(
              config =>
                config.comparisonType !== 'boolean' ||
                config.operator === 'equal' ||
                config.operator === 'not-equal',
              'Boolean comparisons support equality only'
            )
        )
      ),
      z.strictObject(
        nodeSchema(builtInNodeSpecs.merge, z.strictObject({ valueType: z.enum(handleTypes) }))
      ),
      z.strictObject(nodeSchema(builtInNodeSpecs['db-query'], databaseQuerySchema)),
      z.strictObject(nodeSchema(builtInNodeSpecs['https-request'], httpsConfig)),
      z.strictObject(nodeSchema(builtInNodeSpecs['resend-email'], resendConfig)),
      z.strictObject(
        nodeSchema(
          builtInNodeSpecs['json-parse'],
          z.strictObject({ resultType: z.enum(['object', 'array']) })
        )
      ),
      z.strictObject(
        nodeSchema(
          builtInNodeSpecs['json-select'],
          z.strictObject({
            sourceType: z.enum(['object', 'array']),
            path: z
              .string()
              .max(1024)
              .regex(/^(?:\/(?:[^~/]|~[01])*)*$/),
            resultType: z.enum(handleTypes),
          })
        )
      ),
      z.strictObject(nodeSchema(builtInNodeSpecs['json-map'], toolConfig)),
      z.strictObject(
        nodeSchema(
          builtInNodeSpecs['external-mcp'],
          z.strictObject({
            pinId: z.union([z.literal(''), z.uuid().transform(value => value.toLowerCase())]),
          })
        )
      ),
    ])
  ),
  bindings: z
    .array(
      z.strictObject({
        id,
        targetNodeId: id,
        targetHandleId: id,
        source: z.discriminatedUnion('kind', [
          z.strictObject({
            kind: z.literal('literal'),
            value: z.union([
              z.string(),
              z.number(),
              z.boolean(),
              z.array(z.json()),
              z.record(z.string(), z.json()),
            ]),
          }),
          z.strictObject({ kind: z.literal('tool-argument'), name: fieldName }),
          z.strictObject({ kind: z.literal('upstream'), nodeId: id, handleId: id }),
        ]),
      })
    )
    .optional(),
  edges: z.array(
    z.strictObject({
      id,
      sourceNodeId: id,
      sourceHandleId: id,
      targetNodeId: id,
      targetHandleId: id,
    })
  ),
});

export class GraphValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GraphValidationError';
  }
}

interface HandleSlot {
  readonly handle: NodeHandle;
  readonly slot: number;
}

function indexHandles(handles: readonly NodeHandle[]): Map<string, HandleSlot> {
  return new Map(handles.map((handle, slot) => [handle.id, { handle, slot }]));
}

type UnindexedTransfer = {
  readonly targetSlot: number;
} & (
  | Extract<CompiledTransfer, { kind: 'literal' }>
  | { readonly kind: 'output'; readonly nodeId: string; readonly sourceSlot: number }
);

export function compileGraph(value: unknown): GraphArtifact {
  const parsed = graphSchema.safeParse(value);
  if (!parsed.success) {
    throw new GraphValidationError(
      parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')
    );
  }
  const graph = parsed.data;
  const nodes = new Map<string, NodeInstance>();
  const inputHandles = new Map<string, Map<string, HandleSlot>>();
  const outputHandles = new Map<string, Map<string, HandleSlot>>();
  const entries: string[] = [];
  const terminals: string[] = [];
  for (const node of graph.nodes) {
    if (nodes.has(node.id)) throw new GraphValidationError(`Duplicate node ID: ${node.id}`);
    nodes.set(node.id, node);
    const { inputs, outputs } = nodeHandles(node);
    if (node.type === 'tool-input') entries.push(node.id);
    if (node.type === 'tool-output') terminals.push(node.id);
    inputHandles.set(node.id, indexHandles(inputs));
    outputHandles.set(node.id, indexHandles(outputs));
  }
  if (entries.length !== 1 || terminals.length !== 1) {
    throw new GraphValidationError('Expected exactly one Tool Input and one Tool Output');
  }

  const entryNodeId = entries[0]!;
  const dependencies: { sourceNodeId: string; targetNodeId: string }[] = [];
  const dependentNodes = new Set<string>();
  const ids = new Set<string>();
  const transfers = new Map<string, Map<number, UnindexedTransfer>>();

  function connect(
    connectionId: string,
    targetNodeId: string,
    targetHandleId: string,
    source: BindingSource
  ) {
    if (ids.has(connectionId))
      throw new GraphValidationError(`Duplicate connection ID: ${connectionId}`);
    ids.add(connectionId);
    const target = inputHandles.get(targetNodeId)?.get(targetHandleId);
    if (!target)
      throw new GraphValidationError(
        `Connection ${connectionId} references unknown input handle ${targetNodeId}.${targetHandleId}`
      );

    let incoming = transfers.get(targetNodeId);
    if (!incoming) {
      incoming = new Map();
      transfers.set(targetNodeId, incoming);
    }
    if (incoming.has(target.slot)) {
      throw new GraphValidationError(
        `Connection ${connectionId} gives ${targetNodeId}.${targetHandleId} multiple sources. This input accepts one source.`
      );
    }
    if (source.kind === 'literal') {
      if (!matchesHandleType(source.value, target.handle.type)) {
        throw new GraphValidationError(
          `Connection ${connectionId} requires a ${target.handle.type} literal`
        );
      }
      incoming.set(target.slot, { kind: 'literal', value: source.value, targetSlot: target.slot });
      return;
    }

    const sourceNodeId = source.kind === 'tool-argument' ? entryNodeId : source.nodeId;
    const sourceHandleId =
      source.kind === 'tool-argument' ? `argument:${source.name}` : source.handleId;
    const output = outputHandles.get(sourceNodeId)?.get(sourceHandleId);
    if (!output)
      throw new GraphValidationError(
        `Connection ${connectionId} references unknown output handle ${sourceNodeId}.${sourceHandleId}`
      );
    const issue = handleConnectionIssue(output.handle, target.handle);
    if (issue === 'incompatible-type') {
      throw new GraphValidationError(
        `Connection ${connectionId} cannot connect ${output.handle.type} to ${target.handle.type}`
      );
    }
    if (issue === 'optional-output') {
      throw new GraphValidationError(
        `Connection ${connectionId} connects an optional output to a required input`
      );
    }
    incoming.set(target.slot, {
      kind: 'output',
      nodeId: sourceNodeId,
      sourceSlot: output.slot,
      targetSlot: target.slot,
    });
    dependencies.push({ sourceNodeId, targetNodeId });
    dependentNodes.add(targetNodeId);
  }

  for (const edge of graph.edges) {
    connect(edge.id, edge.targetNodeId, edge.targetHandleId, {
      kind: 'upstream',
      nodeId: edge.sourceNodeId,
      handleId: edge.sourceHandleId,
    });
  }
  for (const binding of graph.bindings ?? []) {
    connect(binding.id, binding.targetNodeId, binding.targetHandleId, binding.source);
  }
  if (graph.nodes.filter(node => node.type === 'resend-email').length > 1) {
    throw new GraphValidationError('A graph supports one Resend Email node');
  }
  for (const [nodeId, handles] of inputHandles) {
    const incoming = transfers.get(nodeId);
    const node = nodes.get(nodeId)!;
    const isHttps = node.type === 'https-request';
    if (isHttps && !node.config.url) {
      throw new GraphValidationError(`Node ${nodeId} needs an HTTPS destination`);
    }
    if (node.type === 'external-mcp' && !node.config.pinId) {
      throw new GraphValidationError(`Node ${nodeId} needs an external MCP tool pin`);
    }
    if (node.type === 'db-query' && !node.config.connectionId)
      throw new GraphValidationError(`Node ${nodeId} needs an approved database connection`);
    if (
      node.type === 'db-query' &&
      ['update', 'delete'].includes(node.config.action) &&
      !Object.keys(node.config.filters).length
    )
      throw new GraphValidationError(`Node ${nodeId} requires a bounded write filter`);
    if (
      node.type === 'resend-email' &&
      (!node.config.sender || !node.config.credentialId || !node.config.recipients.length)
    ) {
      throw new GraphValidationError(
        `Node ${nodeId} needs a sender, recipient allowlist and project credential`
      );
    }
    for (const { handle, slot } of handles.values()) {
      if (handle.required && !incoming?.has(slot)) {
        throw new GraphValidationError(`Node ${nodeId} is missing required input ${handle.id}`);
      }
    }
    // Literal-only and unbound HTTPS nodes start after the invocation's entry node.
    if (
      (incoming?.size ||
        isHttps ||
        node.type === 'db-query' ||
        node.type === 'math-expression' ||
        node.type === 'message') &&
      !dependentNodes.has(nodeId)
    ) {
      dependencies.push({ sourceNodeId: entryNodeId, targetNodeId: nodeId });
    }
  }

  const topology = compileTopology({
    schemaVersion: 1,
    nodeIds: [...nodes.keys()],
    edges: dependencies,
    entryNodeId,
    terminalNodeIds: terminals,
  });
  const unused = unusedGraphInputs(graph);
  if (unused.length) throw new GraphValidationError(`Unused tool arguments: ${unused.join(', ')}`);
  const { issues: branchIssues, scopes } = analyzeBranches(graph);
  if (branchIssues.length)
    throw new GraphValidationError(branchIssues.map(issue => issue.message).join(' '));
  const mathPrograms = Object.fromEntries(
    graph.nodes.flatMap(node => {
      if (node.type !== 'math-expression') return [];
      try {
        return [[node.id, parseMathExpression(node.config.expression)]];
      } catch (error) {
        throw new GraphValidationError(
          error instanceof Error ? error.message : 'Invalid expression'
        );
      }
    })
  );
  const indices = new Map(topology.nodeIds.map((nodeId, index) => [nodeId, index]));
  return {
    schemaVersion: 1,
    graphId: graph.id,
    ...(graph.description ? { description: graph.description } : {}),
    revision: graph.revision,
    topology,
    ...(Object.keys(mathPrograms).length ? { mathPrograms } : {}),
    ...(Object.keys(scopes).length ? { branchScopes: scopes } : {}),
    nodes: topology.nodeIds.map(nodeId => nodes.get(nodeId)!),
    inputHandles: topology.nodeIds.map(nodeId =>
      [...inputHandles.get(nodeId)!.values()].map(({ handle }) => handle)
    ),
    outputHandles: topology.nodeIds.map(nodeId =>
      [...outputHandles.get(nodeId)!.values()].map(({ handle }) => handle)
    ),
    transfers: topology.nodeIds.map(nodeId =>
      [...(transfers.get(nodeId)?.values() ?? [])].map((transfer): CompiledTransfer => {
        if (transfer.kind === 'literal') return transfer;
        return {
          kind: 'output',
          nodeIndex: indices.get(transfer.nodeId)!,
          sourceSlot: transfer.sourceSlot,
          targetSlot: transfer.targetSlot,
        };
      })
    ),
  };
}
