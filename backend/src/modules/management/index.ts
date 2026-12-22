import { builtInNodeSpecs } from '@orchera/contracts';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuthoringRepository } from '../authoring/index.ts';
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
  save_draft: z.strictObject({
    capabilityId: uuid,
    expectedRevision: z.int().min(0).max(2_147_483_646),
    graph: graphSchema,
  }),
  validate_tool: savedRevision,
  test_tool: savedRevision.extend({ arguments: z.record(z.string(), z.unknown()) }),
  get_execution_trace: z.strictObject({ traceId: uuid }),
  request_approval: savedRevision.extend({ name }),
};
const descriptions = {
  create_tool: 'Create an empty capability in this project.',
  save_draft: 'Save a graph to a new revision using the expected current revision.',
  validate_tool: 'Compile and validate an exact saved graph revision.',
  test_tool: 'Test a saved deterministic graph and return a redacted trace ID.',
  get_execution_trace: 'Inspect the node states and outcome of your recent draft test.',
  request_approval: 'Request a human review of an exact saved revision.',
};
type ToolName = keyof typeof toolInputs;

const advertisedObjectSchema = z.looseObject({
  type: z.literal('object'),
  properties: z.record(z.string(), z.json()).optional(),
  required: z.array(z.string()).optional(),
});

export const managementInstructions = [
  'Design the requested behavior before calling create_tool. Use the save_draft schema and these built-in nodes:',
  ...Object.values(builtInNodeSpecs).map(
    spec =>
      `${spec.type}/${spec.operation}: inputs [${spec.inputs.map(port => port.id).join(', ')}], outputs [${spec.outputs.map(port => port.id).join(', ')}].`
  ),
  'Tool-input exposes fields from its argument schema. Wire the requested operation to the named fields of tool-output.',
  'If the request cannot be implemented with available nodes and approved integrations, explain the limitation before creating a draft. Never substitute addition for multiplication.',
  'Save with the expected revision. Validate the saved revision and test deterministic graphs with inputs that distinguish the requested behavior (for example, 3 and 4 give 7 for addition and 12 for multiplication). Compare actual and expected results before requesting owner review.',
].join('\n');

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
};

class ManagementError extends Error {}

type ManagementRepository = Pick<
  AuthoringRepository,
  'createCapability' | 'saveRevision' | 'getRevision'
>;
type ManagementDeployments = Pick<DirectToolDeployments, 'requestReview'>;

export class ManagementTools {
  private readonly traces = new Map<string, Trace>();
  private running = 0;
  private readonly repository: ManagementRepository;
  private readonly deployments: ManagementDeployments;

  constructor(repository: ManagementRepository, deployments: ManagementDeployments) {
    this.repository = repository;
    this.deployments = deployments;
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
        return { capabilityId, revision, valid: true };
      }
      case 'test_tool': {
        const { capabilityId, revision, arguments: args } = toolInputs.test_tool.parse(raw);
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
          const traceId = randomUUID();
          if (this.traces.size >= 128) {
            const oldest = this.traces.keys().next().value;
            if (oldest) this.traces.delete(oldest);
          }
          this.traces.set(traceId, {
            actor,
            capabilityId,
            revision,
            success: run.success,
            expiresAt: Date.now() + 600_000,
            states: run.nodes.map(({ status }, index) => ({ index, status })),
            ...(!run.success ? { errorCode: run.error.code } : {}),
          });
          return { capabilityId, revision, success: run.success, traceId };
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
        const { capabilityId, revision, success, states, errorCode } = trace;
        return { capabilityId, revision, success, states, ...(errorCode ? { errorCode } : {}) };
      }
      case 'request_approval': {
        const { capabilityId, revision, name } = toolInputs.request_approval.parse(raw);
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
