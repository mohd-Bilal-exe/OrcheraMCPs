import type { NodeInstance, ObjectSchema } from '@orchera/contracts';
import { matchesHandleType } from '../../shared/graph-values.ts';

export interface NodeExecutionContext {
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignal;
}

export type NodeValues = Readonly<Record<string, unknown>>;

export type NodeHandler<T extends NodeInstance['type']> = (
  node: Extract<NodeInstance, { type: T }>,
  inputs: NodeValues,
  context: NodeExecutionContext
) => NodeValues | Promise<NodeValues>;

export class GraphExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GraphExecutionError';
  }
}

export function validateArguments(value: unknown, schema: ObjectSchema): NodeValues {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new GraphExecutionError('Tool arguments must be an object');
  }
  const args = new Map(Object.entries(value));
  for (const name of schema.required) {
    if (!args.has(name)) throw new GraphExecutionError(`Missing required tool argument ${name}`);
  }
  for (const [name, field] of args) {
    if (!Object.hasOwn(schema.properties, name)) {
      throw new GraphExecutionError(`Unknown tool argument ${name}`);
    }
    const property = schema.properties[name]!;
    if (!matchesHandleType(field, property.type)) {
      throw new GraphExecutionError(`Tool argument ${name} must be ${property.type}`);
    }
  }
  return Object.fromEntries(args);
}

const toolInput: NodeHandler<'tool-input'> = (node, _inputs, context) => {
  const args = context.arguments;
  return Object.fromEntries([
    ['arguments', args],
    ...Object.keys(node.config.schema.properties)
      .filter(name => Object.hasOwn(args, name))
      .map(name => [`argument:${name}`, args[name]]),
  ]);
};

const toolOutput: NodeHandler<'tool-output'> = (node, inputs) => {
  return Object.fromEntries(
    Object.keys(node.config.schema.properties)
      .filter(name => Object.hasOwn(inputs, `result:${name}`))
      .map(name => [name, inputs[`result:${name}`]])
  );
};

const add: NodeHandler<'arithmetic'> = (node, inputs) => {
  const { left, right } = inputs;
  if (typeof left !== 'number' || typeof right !== 'number') {
    throw new GraphExecutionError(`Node ${node.id} requires two numeric inputs`);
  }
  const sum = left + right;
  if (!Number.isFinite(sum))
    throw new GraphExecutionError(`Node ${node.id} produced a non-finite sum`);
  return { sum };
};

export function executeNode(node: NodeInstance, inputs: NodeValues, context: NodeExecutionContext) {
  switch (node.type) {
    case 'tool-input':
      return toolInput(node, inputs, context);
    case 'arithmetic':
      return add(node, inputs, context);
    case 'tool-output':
      return toolOutput(node, inputs, context);
    case 'https-request':
      throw new GraphExecutionError('HTTPS requests are disabled for this invocation');
    case 'external-mcp':
      throw new GraphExecutionError('External MCP calls are disabled for this invocation');
    case 'resend-email':
      throw new GraphExecutionError('Resend Email is disabled for this invocation');
  }
}
