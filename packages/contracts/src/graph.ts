import type { CompiledTopology } from './graph-topology.js';

export type HandleType = 'string' | 'number' | 'integer' | 'boolean' | 'object';

export interface ObjectSchema {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, { readonly type: Exclude<HandleType, 'object'> }>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

export interface NodeHandle {
  readonly id: string;
  readonly type: HandleType;
  readonly required: boolean;
}

export interface NodeSpec {
  readonly version: 1;
  readonly type: string;
  readonly operation: string;
  readonly name: string;
  readonly inputs: readonly NodeHandle[];
  readonly outputs: readonly NodeHandle[];
  readonly dynamicHandles?: 'input-schema-outputs' | 'output-schema-inputs';
}

export const builtInNodeSpecs = {
  'tool-input': {
    version: 1,
    type: 'tool-input',
    operation: 'arguments',
    name: 'Tool Input',
    inputs: [],
    outputs: [{ id: 'arguments', type: 'object', required: true }],
    dynamicHandles: 'input-schema-outputs',
  },
  'tool-output': {
    version: 1,
    type: 'tool-output',
    operation: 'result',
    name: 'Tool Output',
    inputs: [],
    outputs: [],
    dynamicHandles: 'output-schema-inputs',
  },
  arithmetic: {
    version: 1,
    type: 'arithmetic',
    operation: 'add',
    name: 'Arithmetic',
    inputs: [
      { id: 'left', type: 'number', required: true },
      { id: 'right', type: 'number', required: true },
    ],
    outputs: [{ id: 'sum', type: 'number', required: true }],
  },
} as const satisfies Record<string, NodeSpec>;

export type NodeInstance = { readonly id: string; readonly specVersion: 1 } & (
  | {
      readonly type: 'tool-input';
      readonly operation: 'arguments';
      readonly config: { readonly schema: ObjectSchema };
    }
  | {
      readonly type: 'tool-output';
      readonly operation: 'result';
      readonly config: { readonly schema: ObjectSchema };
    }
  | {
      readonly type: 'arithmetic';
      readonly operation: 'add';
      readonly config: Readonly<Record<string, never>>;
    }
);

export function nodeHandles(node: NodeInstance): {
  inputs: readonly NodeHandle[];
  outputs: readonly NodeHandle[];
} {
  const spec = builtInNodeSpecs[node.type];
  if (node.type === 'arithmetic') return spec;
  const isInput = node.type === 'tool-input';
  const schema = node.config.schema;
  const required = new Set(schema.required);
  const handles = Object.entries(schema.properties).map(([name, property]) => ({
    id: `${isInput ? 'argument' : 'result'}:${name}`,
    type: property.type,
    required: required.has(name),
  }));
  return isInput
    ? { inputs: spec.inputs, outputs: [...spec.outputs, ...handles] }
    : { inputs: handles, outputs: spec.outputs };
}

export function handleConnectionIssue(source: NodeHandle, target: NodeHandle) {
  if (source.type !== target.type && !(source.type === 'integer' && target.type === 'number')) {
    return 'incompatible-type' as const;
  }
  if (target.required && !source.required) return 'optional-output' as const;
}

export type LiteralValue = string | number | boolean;

export type BindingSource =
  | { readonly kind: 'literal'; readonly value: LiteralValue }
  | { readonly kind: 'tool-argument'; readonly name: string }
  | { readonly kind: 'upstream'; readonly nodeId: string; readonly handleId: string };

export interface GraphBinding {
  readonly id: string;
  readonly targetNodeId: string;
  readonly targetHandleId: string;
  readonly source: BindingSource;
}

export type CompiledTransfer = {
  readonly targetSlot: number;
} & (
  | { readonly kind: 'literal'; readonly value: LiteralValue }
  | { readonly kind: 'output'; readonly nodeIndex: number; readonly sourceSlot: number }
);

export interface GraphDefinition {
  readonly bindings?: readonly GraphBinding[];
  readonly positions?: Readonly<Record<string, Readonly<{ x: number; y: number }>>> | undefined;
  readonly schemaVersion: 1;
  readonly id: string;
  readonly revision: number;
  readonly nodes: readonly NodeInstance[];
  readonly edges: readonly {
    readonly id: string;
    readonly sourceNodeId: string;
    readonly sourceHandleId: string;
    readonly targetNodeId: string;
    readonly targetHandleId: string;
  }[];
}

export interface GraphArtifact {
  readonly schemaVersion: 1;
  readonly graphId: string;
  readonly revision: number;
  readonly topology: CompiledTopology;
  /** Indexed in the same order as the compiled topology. */
  readonly nodes: readonly NodeInstance[];
  readonly inputHandles: readonly (readonly NodeHandle[])[];
  readonly outputHandles: readonly (readonly NodeHandle[])[];
  readonly transfers: readonly (readonly CompiledTransfer[])[];
}
