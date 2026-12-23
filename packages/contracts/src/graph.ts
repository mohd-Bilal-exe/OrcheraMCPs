import type { CompiledTopology } from './graph-topology.js';
import { variableNames } from './math-expression.js';
import type { MathExpression } from './math-expression.js';
import type { BranchScope } from './graph-branches.js';
import { databaseParameters } from './database.js';
import type { DatabaseQueryConfig } from './database.js';

export const handleTypes = ['string', 'number', 'integer', 'boolean', 'object', 'array'] as const;
export type HandleType = (typeof handleTypes)[number];
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | { readonly [key: string]: JsonValue }
  | readonly JsonValue[];

export interface ObjectSchema {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, { readonly type: HandleType }>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

export interface NodeHandle {
  readonly id: string;
  readonly type: HandleType;
  readonly required: boolean;
}

export interface NodeSpec<T extends NodeInstance = NodeInstance> {
  readonly version: 1;
  readonly type: T['type'];
  readonly operation: T['operation'];
  readonly name: string;
  readonly inputs: readonly NodeHandle[];
  readonly outputs: readonly NodeHandle[];
  readonly dynamicHandles?: 'input-schema-outputs' | 'output-schema-inputs';
  readonly configuration: string;
  readonly effect: 'deterministic' | 'https' | 'external-mcp' | 'write';
  readonly category: string;
  readonly defaultConfig: T['config'];
}

export const httpsMethods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export const httpsBodyMethods: readonly HttpsRequestConfig['method'][] = ['POST', 'PUT', 'PATCH'];
export interface HttpsRequestConfig {
  readonly method: (typeof httpsMethods)[number];
  readonly url: string;
  readonly retry: 'never';
  readonly credentialId?: string | undefined;
  readonly connectionId?: string | undefined;
  readonly responseType?: 'object' | 'array' | undefined;
  readonly bodyType?: 'object' | 'array' | undefined;
  readonly parameterTypes?:
    | Readonly<Record<string, 'string' | 'number' | 'integer' | 'boolean'>>
    | undefined;
}

export const resendApiOrigin = 'https://api.resend.com';

export interface ResendEmailConfig {
  readonly sender: string;
  readonly recipients: readonly string[];
  readonly credentialId: string;
  readonly format: 'text' | 'html';
}

export function isResendMailbox(value: string) {
  return (
    value.length <= 254 &&
    /^(?!\.)(?!.*\.\.)[a-z0-9_'+.-]*[a-z0-9_+-]@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(
      value
    )
  );
}

export function parseHttpsTarget(value: string) {
  if (value.length > 2048) return;
  const url = URL.parse(value);
  if (
    url?.protocol === 'https:' &&
    !url.port &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/.test(url.hostname) &&
    value === url.origin + url.pathname
  ) {
    return url;
  }
}

const httpsParameter =
  /^(?:\{\{([A-Za-z][A-Za-z0-9_-]{0,63})\}\}|\{([A-Za-z][A-Za-z0-9_-]{0,63})\})$/;
const httpsPlaceholder = /\{\{([A-Za-z][A-Za-z0-9_-]{0,63})\}\}|\{([A-Za-z][A-Za-z0-9_-]{0,63})\}/g;

/** Only entire path segments and query values may be supplied by a graph. */
export function parseHttpsTemplate(value: string) {
  if (value.length > 2048) return;
  const parts = /^(https:\/\/[^/?#{}]+)(\/[^?#]*)(?:\?([^?#]+))?$/.exec(value);
  if (!parts) return;
  const [, origin, path, query] = parts;
  const parameters = new Map<string, { path: boolean }>();
  function check(component: string, isPath: boolean) {
    const match = httpsParameter.exec(component);
    if (match) {
      const name = (match[1] ?? match[2])!;
      parameters.set(name, { path: isPath || parameters.get(name)?.path === true });
      return true;
    }
    return !/[{}]/.test(component);
  }
  if (!path!.split('/').every(part => check(part, true))) return;
  if (
    query !== undefined &&
    !query.split('&').every(part => {
      const separator = part.indexOf('=');
      return (
        separator > 0 &&
        !/[{}]/.test(part.slice(0, separator)) &&
        check(part.slice(separator + 1), false)
      );
    })
  )
    return;
  const sample = value.replaceAll(httpsPlaceholder, 'orchera-parameter');
  const url = URL.parse(sample);
  if (
    !url ||
    url.href !== sample ||
    url.origin !== origin ||
    !parseHttpsTarget(url.origin + url.pathname)
  )
    return;
  return {
    origin: url.origin,
    parameters: [...parameters].map(([name, options]) => ({ name, ...options })),
  };
}

export function httpsRequestParameters(config: HttpsRequestConfig) {
  if (parseHttpsTarget(config.url)) return [];
  return parseHttpsTemplate(config.url)?.parameters;
}

/** An unfinished request has a wireable path parameter before its origin is entered. */
export function httpsInputParameters(config: HttpsRequestConfig) {
  return httpsRequestParameters(config) ?? (!config.url ? [{ name: 'value', path: true }] : []);
}

export function httpsParameterType(config: HttpsRequestConfig, name: string) {
  return (
    (config.parameterTypes && Object.hasOwn(config.parameterTypes, name)
      ? config.parameterTypes[name]
      : undefined) ?? (config.url ? 'string' : 'number')
  );
}

export function isPublicHttpsRead(config: HttpsRequestConfig) {
  return (
    (config.method === 'GET' || config.method === 'HEAD') &&
    !config.credentialId &&
    config.retry === 'never' &&
    httpsRequestParameters(config) !== undefined
  );
}

export function resolveHttpsRequestUrl(
  config: HttpsRequestConfig,
  inputs: Readonly<Record<string, unknown>>
) {
  const staticUrl = parseHttpsTarget(config.url);
  if (staticUrl) return staticUrl;
  const template = parseHttpsTemplate(config.url);
  if (!template) return;
  const encoded = new Map<string, string>();
  for (const { name, path } of template.parameters) {
    const raw = inputs[`parameter:${name}`];
    const type = httpsParameterType(config, name);
    if (
      type === 'string'
        ? typeof raw !== 'string'
        : type === 'boolean'
          ? typeof raw !== 'boolean'
          : typeof raw !== 'number' ||
            !Number.isFinite(raw) ||
            (type === 'integer' && !Number.isInteger(raw))
    )
      return;
    const value = String(raw);
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.length > 512 ||
      Array.from(value).some(
        character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
      )
    )
      return;
    // Prevent path separators, dot segments and double-encoded traversal, including after an upstream decode.
    if (path && (!/^[\p{L}\p{M}\p{N} .,'_-]+$/u.test(value) || ['.', '..'].includes(value.trim())))
      return;
    try {
      encoded.set(
        name,
        encodeURIComponent(value).replace(
          /[!'()*]/g,
          character => '%' + character.charCodeAt(0).toString(16).toUpperCase()
        )
      );
    } catch {
      return;
    }
  }
  const resolved = config.url.replaceAll(
    httpsPlaceholder,
    (_, double: string | undefined, single: string | undefined) => encoded.get((double ?? single)!)!
  );
  const url = URL.parse(resolved);
  if (url && url.href === resolved && url.origin === template.origin && resolved.length <= 2048)
    return url;
}

export const builtInNodeSpecs = {
  'tool-input': {
    version: 1,
    type: 'tool-input',
    operation: 'arguments',
    name: 'Tool Input',
    category: 'Tool interface',
    defaultConfig: {
      schema: {
        type: 'object',
        properties: { value: { type: 'number' } },
        required: ['value'],
        additionalProperties: false,
      },
    },
    inputs: [],
    outputs: [{ id: 'arguments', type: 'object', required: true }],
    dynamicHandles: 'input-schema-outputs',
    configuration:
      'Declare config.schema as the public argument object schema. The arguments object and argument:<field> ports expose declared properties.',
    effect: 'deterministic',
  },
  'tool-output': {
    version: 1,
    type: 'tool-output',
    operation: 'result',
    name: 'Tool Output',
    category: 'Tool interface',
    defaultConfig: {
      schema: {
        type: 'object',
        properties: { result: { type: 'number' } },
        required: ['result'],
        additionalProperties: false,
      },
    },
    inputs: [],
    outputs: [],
    dynamicHandles: 'output-schema-inputs',
    configuration:
      'Declare config.schema as the public result object schema. Bind every required result:<field> port.',
    effect: 'deterministic',
  },
  arithmetic: {
    version: 1,
    type: 'arithmetic',
    operation: 'add',
    name: 'Add numbers',
    category: 'Computation',
    defaultConfig: {},
    configuration:
      'Legacy addition node. Add two numeric inputs left and right with config: {}. The result is sum. Use math-expression for new arithmetic graphs.',
    effect: 'deterministic',
    inputs: [
      { id: 'left', type: 'number', required: true },
      { id: 'right', type: 'number', required: true },
    ],
    outputs: [{ id: 'sum', type: 'number', required: true }],
  },
  'math-expression': {
    version: 1,
    type: 'math-expression',
    operation: 'calculate',
    name: 'Mathematical Expression',
    category: 'Computation',
    defaultConfig: { expression: '{{a}} + {{b}}' },
    effect: 'deterministic',
    inputs: [],
    outputs: [{ id: 'result', type: 'number', required: true }],
    configuration:
      'Configure a BODMAS expression with {{variable}} inputs. Supports arithmetic, powers (^), modulo, sqrt, round, abs, min and max. Bind variable:<name> numeric inputs and connect result.',
  },
  message: {
    version: 1,
    type: 'message',
    operation: 'format',
    name: 'Message',
    category: 'Data',
    effect: 'deterministic',
    defaultConfig: { text: '{{message}}' },
    configuration:
      'Return configured text through the message output. Use {{name}} placeholders for dynamic variable:<name> inputs, with optional variableTypes overrides. Use plain text for a fixed message. Connect message to the Tool Output string field.',
    inputs: [],
    outputs: [{ id: 'message', type: 'string', required: true }],
  },
  'if-else': {
    version: 1,
    type: 'if-else',
    operation: 'branch',
    name: 'If / Else',
    category: 'Control flow',
    defaultConfig: { operator: 'greater-than', comparisonType: 'number', valueType: 'number' },
    effect: 'deterministic',
    inputs: [],
    outputs: [],
    configuration:
      'Compare left and right using operator (equal, not-equal, greater-than, greater-or-equal, less-than, less-or-equal). Wire the value to pass through the selected true or false output. Rejoin opposite branches using Merge.',
  },
  merge: {
    version: 1,
    type: 'merge',
    operation: 'merge',
    name: 'Merge',
    category: 'Control flow',
    defaultConfig: { valueType: 'number' },
    effect: 'deterministic',
    inputs: [],
    outputs: [],
    configuration:
      'Connect the true and false mutually exclusive branch results of the same If / Else. The output value is the active result.',
  },
  'db-query': {
    version: 1,
    type: 'db-query',
    operation: 'query',
    name: 'DB Query',
    category: 'Connectivity',
    effect: 'write',
    defaultConfig: { connectionId: '', action: 'select', filters: {}, values: {}, limit: 20 },
    inputs: [],
    outputs: [
      { id: 'rows', type: 'array', required: true },
      { id: 'affected', type: 'integer', required: true },
    ],
    configuration:
      'Choose an approved database connection and permitted select/insert/update/delete action. Use filters as equality constraints, values for insert/update, columns for projection, and a bounded limit. Dynamic {{name}} values produce typed variable:<name> inputs. Credentials are resolved server-side. Outputs are rows and affected.',
  },
  'https-request': {
    version: 1,
    type: 'https-request',
    operation: 'request',
    name: 'HTTPS Request',
    category: 'Connectivity',
    defaultConfig: { method: 'GET', url: '', retry: 'never', parameterTypes: { value: 'number' } },
    configuration:
      'Set method, canonical URL or template, and retry: never. An unfinished URL exposes a numeric parameter:value draft handle. Configure a fixed HTTPS origin and a path or query {{name}} placeholder before testing. Named placeholders create parameter:<name> inputs (string by default, configurable via parameterTypes). Existing {name} templates remain valid. POST/PUT/PATCH accept a text body, or a typed JSON body with bodyType: object or array. For an unauthenticated response, responseType: object or array exposes a typed json output alongside body and status. HEAD and credentialed requests expose status only. Use connectionId and the approved credentialId for privileged requests.',
    effect: 'https',
    inputs: [{ id: 'body', type: 'string', required: true }],
    outputs: [
      { id: 'status', type: 'integer', required: true },
      { id: 'body', type: 'string', required: true },
    ],
  },
  'external-mcp': {
    version: 1,
    type: 'external-mcp',
    operation: 'call',
    name: 'External MCP Tool',
    category: 'Connectivity',
    defaultConfig: { pinId: '' },
    configuration:
      'Use the pinId of an approved project tool. The arguments object must match its pinned schema; result is JSON text. Discover and pin upstream tools through the project connection.',
    effect: 'external-mcp',
    inputs: [{ id: 'arguments', type: 'object', required: true }],
    outputs: [{ id: 'result', type: 'string', required: true }],
  },
  'resend-email': {
    version: 1,
    type: 'resend-email',
    operation: 'send',
    name: 'Resend Email',
    category: 'Connectivity',
    defaultConfig: { sender: '', recipients: [], credentialId: '', format: 'text' },
    configuration:
      'Set sender, recipients, credentialId and format. Select an encrypted project credential scoped to https://api.resend.com using list_credentials. Bind recipient, subject and content strings; connect emailId to a string result. Requires an owner-confirmed test, exact owner-reviewed send policy and invocation grant.',
    effect: 'write',
    inputs: [
      { id: 'recipient', type: 'string', required: true },
      { id: 'subject', type: 'string', required: true },
      { id: 'content', type: 'string', required: true },
    ],
    outputs: [{ id: 'emailId', type: 'string', required: true }],
  },
  'json-parse': {
    version: 1,
    type: 'json-parse',
    operation: 'parse',
    name: 'Parse JSON',
    category: 'Data',
    effect: 'deterministic',
    defaultConfig: { resultType: 'object' },
    configuration:
      'Parse the text input as a JSON object or array. Set resultType to object or array. Returns the typed value.',
    inputs: [{ id: 'text', type: 'string', required: true }],
    outputs: [],
  },
  'json-select': {
    version: 1,
    type: 'json-select',
    operation: 'select',
    name: 'Select JSON field',
    category: 'Data',
    effect: 'deterministic',
    defaultConfig: { sourceType: 'object', path: '', resultType: 'string' },
    configuration:
      'Set sourceType to object or array, path to a JSON Pointer such as /items/0/name, and resultType to the expected type. Connect data to the source port, then wire value.',
    inputs: [],
    outputs: [],
  },
  'json-map': {
    version: 1,
    type: 'json-map',
    operation: 'map',
    name: 'Map JSON object',
    category: 'Data',
    effect: 'deterministic',
    defaultConfig: {
      schema: {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
        additionalProperties: false,
      },
    },
    configuration:
      'Declare the object schema; bind field:<name> inputs to literals or compatible upstream outputs. The object output contains the mapped fields.',
    inputs: [],
    outputs: [{ id: 'object', type: 'object', required: true }],
  },
} as const satisfies { [K in NodeInstance['type']]: NodeSpec<Extract<NodeInstance, { type: K }>> };

export function createGraphNode(type: NodeInstance['type'], id: string): NodeInstance {
  const spec = builtInNodeSpecs[type];
  // Each registry entry is checked against its corresponding discriminated NodeInstance above.
  return {
    id,
    type: spec.type,
    operation: spec.operation,
    specVersion: spec.version,
    config: structuredClone(spec.defaultConfig),
  } as NodeInstance;
}

export type NodeInstance = { readonly id: string; readonly specVersion: 1 } & (
  | { readonly type: 'db-query'; readonly operation: 'query'; readonly config: DatabaseQueryConfig }
  | {
      readonly type: 'math-expression';
      readonly operation: 'calculate';
      readonly config: {
        readonly expression: string;
        readonly variableTypes?: Readonly<Record<string, 'number' | 'integer'>> | undefined;
      };
    }
  | {
      readonly type: 'message';
      readonly operation: 'format';
      readonly config: {
        readonly text: string;
        readonly variableTypes?: Readonly<Record<string, HandleType>> | undefined;
      };
    }
  | {
      readonly type: 'if-else';
      readonly operation: 'branch';
      readonly config: {
        readonly operator:
          | 'equal'
          | 'not-equal'
          | 'greater-than'
          | 'greater-or-equal'
          | 'less-than'
          | 'less-or-equal';
        readonly comparisonType: 'number' | 'integer' | 'string' | 'boolean';
        readonly valueType: HandleType;
      };
    }
  | {
      readonly type: 'merge';
      readonly operation: 'merge';
      readonly config: { readonly valueType: HandleType };
    }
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
  | {
      readonly type: 'https-request';
      readonly operation: 'request';
      readonly config: HttpsRequestConfig;
    }
  | {
      readonly type: 'external-mcp';
      readonly operation: 'call';
      readonly config: { readonly pinId: string };
    }
  | {
      readonly type: 'resend-email';
      readonly operation: 'send';
      readonly config: ResendEmailConfig;
    }
  | {
      readonly type: 'json-parse';
      readonly operation: 'parse';
      readonly config: { readonly resultType: 'object' | 'array' };
    }
  | {
      readonly type: 'json-select';
      readonly operation: 'select';
      readonly config: {
        readonly sourceType: 'object' | 'array';
        readonly path: string;
        readonly resultType: HandleType;
      };
    }
  | {
      readonly type: 'json-map';
      readonly operation: 'map';
      readonly config: { readonly schema: ObjectSchema };
    }
);

export function nodeHandles(node: NodeInstance): {
  inputs: readonly NodeHandle[];
  outputs: readonly NodeHandle[];
} {
  const spec = builtInNodeSpecs[node.type];
  if (node.type === 'arithmetic' || node.type === 'external-mcp' || node.type === 'resend-email')
    return spec;
  if (node.type === 'message')
    return {
      inputs: variableNames(node.config.text).map(name => ({
        id: `variable:${name}`,
        type:
          (node.config.variableTypes && Object.hasOwn(node.config.variableTypes, name)
            ? node.config.variableTypes[name]
            : undefined) ?? 'string',
        required: true,
      })),
      outputs: spec.outputs,
    };
  if (node.type === 'math-expression')
    return {
      inputs: variableNames(node.config.expression).map(name => ({
        id: `variable:${name}`,
        type: node.config.variableTypes?.[name] ?? 'number',
        required: true,
      })),
      outputs: spec.outputs,
    };
  if (node.type === 'if-else')
    return {
      inputs: [
        { id: 'left', type: node.config.comparisonType, required: true },
        { id: 'right', type: node.config.comparisonType, required: true },
        { id: 'value', type: node.config.valueType, required: true },
      ],
      outputs: ['true', 'false'].map(id => ({ id, type: node.config.valueType, required: true })),
    };
  if (node.type === 'merge')
    return {
      inputs: ['true', 'false'].map(id => ({ id, type: node.config.valueType, required: true })),
      outputs: [{ id: 'value', type: node.config.valueType, required: true }],
    };
  if (node.type === 'db-query')
    return { inputs: databaseParameters(node.config), outputs: spec.outputs };
  if (node.type === 'https-request') {
    const request = builtInNodeSpecs['https-request'];
    return {
      inputs: [
        ...(httpsBodyMethods.includes(node.config.method)
          ? request.inputs.map(handle => ({ ...handle, type: node.config.bodyType ?? handle.type }))
          : []),
        ...httpsInputParameters(node.config).map(({ name }) => ({
          id: `parameter:${name}`,
          type: httpsParameterType(node.config, name),
          required: true,
        })),
      ],
      outputs:
        node.config.credentialId || node.config.method === 'HEAD'
          ? request.outputs.filter(handle => handle.id === 'status')
          : [
              ...request.outputs,
              ...(node.config.responseType
                ? [{ id: 'json', type: node.config.responseType, required: true } as const]
                : []),
            ],
    };
  }
  if (node.type === 'json-parse') {
    return {
      inputs: spec.inputs,
      outputs: [{ id: 'value', type: node.config.resultType, required: true }],
    };
  }
  if (node.type === 'json-select') {
    return {
      inputs: [{ id: 'source', type: node.config.sourceType, required: true }],
      outputs: [{ id: 'value', type: node.config.resultType, required: true }],
    };
  }
  if (node.type === 'json-map') {
    const { schema } = node.config;
    return {
      inputs: Object.entries(schema.properties).map(([name, property]) => ({
        id: `field:${name}`,
        type: property.type,
        required: schema.required.includes(name),
      })),
      outputs: spec.outputs,
    };
  }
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

export type LiteralValue = Exclude<JsonValue, null>;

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

export interface CanvasPort {
  readonly id: string;
  readonly label?: string | undefined;
  readonly exposed?: boolean | undefined;
}

export interface NodeCanvasPorts {
  readonly inputs: readonly CanvasPort[];
  readonly outputs: readonly CanvasPort[];
}

export interface GraphDefinition {
  readonly description?: string | undefined;
  readonly bindings?: readonly GraphBinding[] | undefined;
  readonly positions?: Readonly<Record<string, Readonly<{ x: number; y: number }>>> | undefined;
  readonly canvasPorts?: Readonly<Record<string, NodeCanvasPorts>> | undefined;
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

export type CapabilityRevisionSource =
  | { readonly graph: GraphDefinition; readonly externalMcpPinId: null }
  | { readonly graph: null; readonly externalMcpPinId: string };

export interface GraphArtifact {
  readonly schemaVersion: 1;
  readonly description?: string | undefined;
  readonly graphId: string;
  readonly revision: number;
  readonly topology: CompiledTopology;
  /** Indexed in the same order as the compiled topology. */
  readonly nodes: readonly NodeInstance[];
  readonly mathPrograms?: Readonly<Record<string, MathExpression>>;
  readonly branchScopes?: Readonly<Record<string, BranchScope>>;
  readonly inputHandles: readonly (readonly NodeHandle[])[];
  readonly outputHandles: readonly (readonly NodeHandle[])[];
  readonly transfers: readonly (readonly CompiledTransfer[])[];
}
