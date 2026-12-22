import { builtInNodeSpecs, nodeHandles } from '@orchera/contracts';
import type { GraphDefinition } from '@orchera/contracts';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuthoringRepository } from '../authoring/index.ts';
import { compilePublishedGraph } from '../deployments/index.ts';
import type { DirectToolDeployments } from '../deployments/index.ts';
import {
  compileGraph,
  graphSchema,
  GraphTopologyError,
  GraphValidationError,
} from '../graph-compiler/index.ts';
import { inspectGraphDraft } from '../graph-draft/index.ts';

const uuid = z.uuid();
const name = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const revision = z.int().min(1).max(2_147_483_647);
const savedRevision = z.strictObject({ capabilityId: uuid, revision });
const toolInputs = {
  create_tool: z.strictObject({ name, title: z.string().trim().min(1).max(120) }),
  list_capabilities: z.strictObject({}),
  get_node_catalog: z.strictObject({}),
  get_draft: savedRevision,
  save_draft: z.strictObject({
    capabilityId: uuid,
    expectedRevision: z.int().min(0).max(2_147_483_646),
    graph: graphSchema,
  }),
  validate_tool: savedRevision,
  test_tool: savedRevision.extend({
    arguments: z.record(z.string(), z.unknown()),
    expectedOutput: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  }),
  get_execution_trace: z.strictObject({ traceId: uuid }),
  request_approval: savedRevision.extend({ name, testTraceId: uuid.optional() }),
};
const descriptions = {
  create_tool: 'Create an empty capability in this project.',
  list_capabilities: 'List capabilities in this project with their saved head revisions.',
  get_node_catalog:
    'Discover supported node operations, configuration and ports, and approved public HTTPS GET destinations.',
  get_draft:
    'Read an exact saved graph revision, including node configuration, edges, bindings and canvas positions.',
  save_draft: 'Save a graph to a new revision using the expected current revision.',
  validate_tool:
    'Compile an exact saved revision, report unused input arguments, publication readiness and owner-test requirements.',
  test_tool:
    'Test a saved deterministic graph. Optional expectedOutput compares the exact output object, reporting an assertion mismatch without exposing values in the trace.',
  get_execution_trace: 'Inspect the node states and outcome of your recent draft test.',
  request_approval:
    'Request human review of an exact saved revision. For deterministic graphs, provide the trace ID from a successful expected-output assertion as testTraceId.',
};
type ToolName = keyof typeof toolInputs;

const advertisedObjectSchema = z.looseObject({
  type: z.literal('object'),
  properties: z.record(z.string(), z.json()).optional(),
  required: z.array(z.string()).optional(),
});

const nodeNotes = {
  'tool-input':
    'Set config.schema to the public argument object schema. Outputs include arguments (object) and argument:<field> for each property.',
  'tool-output':
    'Set config.schema to the public result object schema. Connect each required result:<field> input.',
  arithmetic: 'Only add is supported. Use config: {}, numeric left/right inputs and sum output.',
  'https-request':
    'Set config to {method,url,retry:"never",credentialId?}. POST has a required string body input. Public credential-free GET may have a fixed query and {name} as a whole path segment or query value; each placeholder adds a required string parameter:<name> input. Outputs are integer status and string body (credential-backed requests expose status only). Use the exact approved GET template in get_node_catalog. Owner tests outbound calls in Studio.',
  'external-mcp':
    'Set config.pinId to an existing project tool pin. Requires an arguments object; output result is JSON text. External MCP graph nodes require owner testing and are not publishable; direct re-exports use Studio.',
  'resend-email':
    'Set config.sender, recipients, credentialId and format. The recipient, subject and content inputs are strings. Owner-confirmed test and exact send policy approval are necessary.',
} satisfies Record<keyof typeof builtInNodeSpecs, string>;

const nodeCatalog = Object.values(builtInNodeSpecs).map(spec => ({
  ...spec,
  configuration: nodeNotes[spec.type],
}));

const additionExample = {
  schemaVersion: 1,
  id: 'capability-id',
  revision: 1,
  nodes: [
    {
      id: 'input',
      type: 'tool-input',
      specVersion: 1,
      operation: 'arguments',
      config: {
        schema: {
          type: 'object',
          properties: { left: { type: 'number' }, right: { type: 'number' } },
          required: ['left', 'right'],
          additionalProperties: false,
        },
      },
    },
    { id: 'add', type: 'arithmetic', specVersion: 1, operation: 'add', config: {} },
    {
      id: 'output',
      type: 'tool-output',
      specVersion: 1,
      operation: 'result',
      config: {
        schema: {
          type: 'object',
          properties: { sum: { type: 'number' } },
          required: ['sum'],
          additionalProperties: false,
        },
      },
    },
  ],
  edges: [
    {
      id: 'left',
      sourceNodeId: 'input',
      sourceHandleId: 'argument:left',
      targetNodeId: 'add',
      targetHandleId: 'left',
    },
    {
      id: 'right',
      sourceNodeId: 'input',
      sourceHandleId: 'argument:right',
      targetNodeId: 'add',
      targetHandleId: 'right',
    },
    {
      id: 'sum',
      sourceNodeId: 'add',
      sourceHandleId: 'sum',
      targetNodeId: 'output',
      targetHandleId: 'result:sum',
    },
  ],
  positions: { input: { x: 0, y: 0 }, add: { x: 280, y: 0 }, output: { x: 560, y: 0 } },
} satisfies GraphDefinition;

export const managementInstructions = [
  'Start with get_node_catalog and list_capabilities. Design the requested behavior using supported operations, valid configuration and compatible typed ports before creating a capability. For an existing capability, use get_draft with its head revision.',
  ...nodeCatalog.map(
    spec => `${spec.type}/${spec.operation} v${spec.version}: ${spec.configuration}`
  ),
  'Use exactly one tool-input and one tool-output. Put all required settings in node config. Use unique node/edge IDs and explicit edges or bindings; an input must have a single compatible source. Use required argument:<field> and result:<field> handle IDs. Arrange nodes left to right using optional positions. The full graph uses the save_draft schema.',
  'Complete addition graph (replace id with capability UUID and use the current revision for expectedRevision): ' +
    JSON.stringify(additionExample),
  'Weather example: when get_node_catalog shows GET https://wttr.in/{city}?format=3, configure an HTTPS request with that exact URL, method GET and retry never. Use edges input.argument:city -> request.parameter:city and request.body -> output.result:weather. Declare required city and weather string properties in the respective schemas. Never hardcode a city when the public argument should drive the request.',
  'If the requested behavior cannot be implemented with available operations and approved dependencies, report the limitation before creating a misleading draft. Arithmetic is addition only; never describe addition as multiplication.',
  'Save with the expected head revision, read the saved graph with get_draft, validate_tool and fix diagnostics. Address unused public inputs and publication blockers. For deterministic graphs, call test_tool with expectedOutput and distinguishing arguments (addition 3+4=7, multiplication 3*4=12). A successful execution alone is not a passed assertion. Fix failures and pass the matched trace ID as testTraceId when requesting approval. Outbound calls require a real owner-confirmed Studio test; report that status honestly. Only owners publish revisions.',
].join('\n');

function unusedInputs(graph: GraphDefinition) {
  const entry = graph.nodes.find(node => node.type === 'tool-input');
  if (!entry) return [];
  const used = new Set(
    graph.edges.filter(edge => edge.sourceNodeId === entry.id).map(edge => edge.sourceHandleId)
  );
  for (const { source } of graph.bindings ?? []) {
    if (source.kind === 'tool-argument') used.add(`argument:${source.name}`);
    if (source.kind === 'upstream' && source.nodeId === entry.id) used.add(source.handleId);
  }
  return used.has('arguments')
    ? []
    : Object.keys(entry.config.schema.properties).filter(name => !used.has(`argument:${name}`));
}

export const managementTools = (Object.keys(toolInputs) as ToolName[]).map(name => ({
  name,
  description: descriptions[name],
  inputSchema: advertisedObjectSchema.parse(z.toJSONSchema(toolInputs[name], { io: 'input' })),
}));

type ManagementActor = { projectId: string; userId: string };
type Trace = {
  actor: ManagementActor;
  expiresAt: number;
  revision: number;
  capabilityId: string;
  success: boolean;
  states: readonly { index: number; status: string }[];
  errorCode?: string;
  assertion?: 'matched' | 'mismatch' | 'not-run';
};

class ManagementError extends Error {}

type ManagementRepository = Pick<
  AuthoringRepository,
  'createCapability' | 'saveRevision' | 'getRevision' | 'listCapabilities'
>;
type ManagementDeployments = Pick<DirectToolDeployments, 'requestReview'>;

export class ManagementTools {
  private readonly traces = new Map<string, Trace>();
  private running = 0;
  private readonly repository: ManagementRepository;
  private readonly deployments: ManagementDeployments;
  private readonly httpsTargets: ReadonlySet<string>;

  constructor(
    repository: ManagementRepository,
    deployments: ManagementDeployments,
    httpsTargets: ReadonlySet<string> = new Set()
  ) {
    this.repository = repository;
    this.deployments = deployments;
    this.httpsTargets = httpsTargets;
  }

  async invoke(method: string, raw: unknown, actor: ManagementActor, signal: AbortSignal) {
    const result = await this.dispatch(method, raw, actor, signal).catch(error => {
      if (
        error instanceof ManagementError ||
        error instanceof GraphValidationError ||
        error instanceof GraphTopologyError
      ) {
        return { error: error.message };
      }
      if (error instanceof z.ZodError) return { error: 'Invalid management tool arguments.' };
      if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
        return { error: 'This project already has a capability with that name.' };
      }
      throw error;
    });
    return {
      ...('error' in result ? { isError: true } : {}),
      content: [{ type: 'text' as const, text: JSON.stringify(result) }],
      structuredContent: result,
    };
  }

  private async dispatch(
    method: string,
    raw: unknown,
    actor: ManagementActor,
    signal: AbortSignal
  ) {
    const { userId, projectId } = actor;
    switch (method) {
      case 'list_capabilities': {
        toolInputs.list_capabilities.parse(raw);
        return { capabilities: await this.repository.listCapabilities(userId, projectId) };
      }
      case 'get_node_catalog': {
        toolInputs.get_node_catalog.parse(raw);
        return {
          nodes: nodeCatalog,
          approvedPublicGetRequests: [...this.httpsTargets]
            .filter(target => target.startsWith('GET '))
            .map(target => {
              const config = { method: 'GET', url: target.slice(4), retry: 'never' } as const;
              return {
                config,
                ...nodeHandles({
                  id: 'request',
                  type: 'https-request',
                  operation: 'request',
                  specVersion: 1,
                  config,
                }),
              };
            }),
          example: additionExample,
        };
      }
      case 'get_draft': {
        const { capabilityId, revision } = toolInputs.get_draft.parse(raw);
        return {
          capabilityId,
          revision,
          graph: await this.readGraph(actor, capabilityId, revision),
        };
      }
      case 'create_tool': {
        const { name, title } = toolInputs.create_tool.parse(raw);
        const created = await this.repository.createCapability(userId, projectId, name, title);
        if (!created) throw new ManagementError('Project unavailable.');
        return { capabilityId: created.id, name: created.name, revision: created.headRevision };
      }
      case 'save_draft': {
        const { capabilityId, expectedRevision, graph } = toolInputs.save_draft.parse(raw);
        const { bindings, ...definition } = graph;
        const saved = await this.repository.saveRevision(
          userId,
          projectId,
          capabilityId,
          expectedRevision,
          { ...definition, id: capabilityId, ...(bindings ? { bindings } : {}) }
        );
        if (saved.status === 'conflict')
          throw new ManagementError('Draft changed. Use the current revision.');
        if (saved.status !== 'saved') throw new ManagementError('Capability unavailable.');
        return { capabilityId, revision: saved.revision.revision };
      }
      case 'validate_tool': {
        const { capabilityId, revision } = toolInputs.validate_tool.parse(raw);
        const draft = await this.readGraph(actor, capabilityId, revision);
        compileGraph(draft);
        let publicationIssue: string | undefined;
        try {
          compilePublishedGraph(draft, this.httpsTargets);
        } catch (error) {
          if (!(error instanceof GraphValidationError)) throw error;
          publicationIssue = error.message;
        }
        return {
          capabilityId,
          revision,
          valid: true,
          unusedInputs: unusedInputs(draft),
          publishable: !publicationIssue,
          ...(publicationIssue ? { publicationIssue } : {}),
          requiresOwnerTest: draft.nodes.some(
            node =>
              node.type === 'https-request' ||
              node.type === 'external-mcp' ||
              node.type === 'resend-email'
          ),
        };
      }
      case 'test_tool': {
        const {
          capabilityId,
          revision,
          arguments: args,
          expectedOutput,
        } = toolInputs.test_tool.parse(raw);
        const draft = await this.readGraph(actor, capabilityId, revision);
        if (
          draft.nodes.some(
            node =>
              node.type === 'https-request' ||
              node.type === 'external-mcp' ||
              node.type === 'resend-email'
          )
        ) {
          throw new ManagementError('This draft requires an owner-confirmed test in Studio.');
        }
        if (this.running >= 4) throw new ManagementError('Draft test capacity is busy. Try again.');
        this.running++;
        try {
          const run = await inspectGraphDraft(draft, args, signal);
          const assertion =
            expectedOutput === undefined
              ? undefined
              : !run.success
                ? 'not-run'
                : Object.keys(run.output).length === Object.keys(expectedOutput).length &&
                    Object.entries(expectedOutput).every(
                      ([key, value]) => Object.hasOwn(run.output, key) && run.output[key] === value
                    )
                  ? 'matched'
                  : 'mismatch';
          const success = run.success && assertion !== 'mismatch';
          const traceId = randomUUID();
          if (this.traces.size >= 128) {
            const oldest = this.traces.keys().next().value;
            if (oldest) this.traces.delete(oldest);
          }
          this.traces.set(traceId, {
            actor,
            capabilityId,
            revision,
            success,
            expiresAt: Date.now() + 600_000,
            states: run.nodes.map(({ status }, index) => ({ index, status })),
            ...(!run.success
              ? { errorCode: run.error.code }
              : assertion === 'mismatch'
                ? { errorCode: 'EXPECTED_OUTPUT_MISMATCH' }
                : {}),
            ...(assertion ? { assertion } : {}),
          });
          return { capabilityId, revision, success, traceId, ...(assertion ? { assertion } : {}) };
        } finally {
          this.running--;
        }
      }
      case 'get_execution_trace': {
        const { traceId } = toolInputs.get_execution_trace.parse(raw);
        const trace = this.traces.get(traceId);
        if (
          !trace ||
          trace.expiresAt <= Date.now() ||
          trace.actor.projectId !== projectId ||
          trace.actor.userId !== userId
        ) {
          throw new ManagementError('Trace unavailable.');
        }
        const { capabilityId, revision, success, states, errorCode, assertion } = trace;
        return {
          capabilityId,
          revision,
          success,
          states,
          ...(errorCode ? { errorCode } : {}),
          ...(assertion ? { assertion } : {}),
        };
      }
      case 'request_approval': {
        const { capabilityId, revision, name, testTraceId } =
          toolInputs.request_approval.parse(raw);
        if (testTraceId) {
          const trace = this.traces.get(testTraceId);
          if (
            !trace ||
            trace.expiresAt <= Date.now() ||
            trace.actor.projectId !== projectId ||
            trace.actor.userId !== userId ||
            trace.capabilityId !== capabilityId ||
            trace.revision !== revision ||
            !trace.success ||
            trace.assertion !== 'matched'
          ) {
            throw new ManagementError(
              'Run a passing expected-output test for this exact revision before requesting approval with a test trace.'
            );
          }
        }
        if (
          !(await this.deployments.requestReview(userId, projectId, capabilityId, revision, name))
        ) {
          throw new ManagementError('This revision or name is no longer available for review.');
        }
        return { capabilityId, revision, status: 'review-requested' };
      }
      default:
        throw new ManagementError('Unknown management tool.');
    }
  }

  private async readGraph(actor: ManagementActor, capabilityId: string, revision: number) {
    const draft = await this.repository.getRevision(
      actor.userId,
      actor.projectId,
      capabilityId,
      revision,
      true
    );
    if (!draft || draft.graph === null) throw new ManagementError('Saved graph unavailable.');
    return draft.graph;
  }
}
