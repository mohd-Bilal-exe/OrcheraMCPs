import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthoringRepository } from '../../modules/authoring/index.ts';
import {
  graphSchema,
  GraphTopologyError,
  GraphValidationError,
} from '../../modules/graph-compiler/index.ts';
import { inspectGraphDraft } from '../../modules/graph-draft/index.ts';
import { buildHealthApp } from '../../shared/health-app.ts';

interface AuthoringOptions {
  readonly repository: Pick<
    AuthoringRepository,
    | 'archiveCapability'
    | 'createCapability'
    | 'createProject'
    | 'getProjectRole'
    | 'getRevision'
    | 'listCapabilities'
    | 'listProjects'
    | 'saveRevision'
    | 'updateCapability'
  >;
  readonly dashboardOrigin: string;
  /** Resolves an active browser session to its server-owned local user ID. */
  readonly resolveSession: (cookieHeader: string | undefined) => Promise<{ userId: string } | null>;
}

type AuthoringHandler = (
  actor: string,
  request: FastifyRequest,
  reply: FastifyReply
) => Promise<unknown>;
const projectParams = z.strictObject({ projectId: z.uuid() });
const capabilityParams = projectParams.extend({ capabilityId: z.uuid() });
const revisionParams = capabilityParams.extend({
  revision: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int().max(2_147_483_647)),
});
const title = z.string().trim().min(1).max(120);
const capabilityBody = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/),
  title,
});
const revisionBody = z.strictObject({
  expectedRevision: z.int().min(0).max(2_147_483_646),
  graph: graphSchema,
});

function notFound(reply: FastifyReply) {
  return reply.code(404).send({ error: 'NOT_FOUND' });
}

export function buildControlApp(options: AuthoringOptions, logger = false) {
  const origin = new URL(options.dashboardOrigin);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== options.dashboardOrigin) {
    throw new Error('dashboardOrigin must be an HTTP origin without a path');
  }
  const app = buildHealthApp('control', logger);
  registerAuthoringRoutes(app, options);
  return app;
}

function registerAuthoringRoutes(app: FastifyInstance, options: AuthoringOptions) {
  const repo = options.repository;

  function route(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    handler: AuthoringHandler
  ) {
    app.route({
      method,
      url: '/api' + url,
      bodyLimit: 256 * 1024,
      async handler(request, reply) {
        reply.header('Cache-Control', 'no-store');
        try {
          const session = await options.resolveSession(request.headers.cookie);
          if (!session) return reply.code(401).send({ error: 'UNAUTHENTICATED' });
          if (method !== 'GET' && request.headers.origin !== options.dashboardOrigin) {
            return reply.code(403).send({ error: 'INVALID_ORIGIN' });
          }
          return await handler(session.userId, request, reply);
        } catch (error) {
          if (error instanceof z.ZodError) {
            return reply.code(400).send({
              error: 'INVALID_REQUEST',
              issues: error.issues.map(issue => ({ path: issue.path, message: issue.message })),
            });
          }
          if (
            error instanceof Error &&
            'code' in error &&
            error.code === '23505' &&
            'constraint' in error &&
            error.constraint === 'Capability_projectId_name_key'
          ) {
            return reply.code(409).send({ error: 'CAPABILITY_NAME_CONFLICT' });
          }
          request.log.error('Authoring request failed');
          return reply.code(500).send({ error: 'INTERNAL_ERROR' });
        }
      },
    });
  }

  route('GET', '/projects', async actor => repo.listProjects(actor));
  route('POST', '/projects', async (actor, request, reply) => {
    const body = z.strictObject({ name: title }).parse(request.body);
    return reply.code(201).send(await repo.createProject(actor, body.name));
  });

  const capabilities = '/projects/:projectId/capabilities';
  const capability = capabilities + '/:capabilityId';
  route('GET', capabilities, async (actor, request, reply) => {
    const { projectId } = projectParams.parse(request.params);
    if (!(await repo.getProjectRole(actor, projectId))) return notFound(reply);
    return repo.listCapabilities(actor, projectId);
  });
  route('POST', capabilities, async (actor, request, reply) => {
    const { projectId } = projectParams.parse(request.params);
    const { name, title } = capabilityBody.parse(request.body);
    const created = await repo.createCapability(actor, projectId, name, title);
    return created ? reply.code(201).send(created) : notFound(reply);
  });
  route('PATCH', capability, async (actor, request, reply) => {
    const { projectId, capabilityId } = capabilityParams.parse(request.params);
    const { name, title } = capabilityBody.parse(request.body);
    return (
      (await repo.updateCapability(actor, projectId, capabilityId, name, title)) ?? notFound(reply)
    );
  });
  route('DELETE', capability, async (actor, request, reply) => {
    const { projectId, capabilityId } = capabilityParams.parse(request.params);
    return (await repo.archiveCapability(actor, projectId, capabilityId))
      ? reply.code(204).send()
      : notFound(reply);
  });
  route('GET', capability + '/revisions/:revision', async (actor, request, reply) => {
    const { projectId, capabilityId, revision } = revisionParams.parse(request.params);
    return (await repo.getRevision(actor, projectId, capabilityId, revision)) ?? notFound(reply);
  });
  route('POST', capability + '/revisions/:revision/run', async (actor, request, reply) => {
    const { projectId, capabilityId, revision } = revisionParams.parse(request.params);
    const body = z
      .strictObject({ arguments: z.record(z.string(), z.unknown()) })
      .parse(request.body);
    const draft = await repo.getRevision(actor, projectId, capabilityId, revision);
    if (!draft) return notFound(reply);
    try {
      return await inspectGraphDraft(draft.graph, body.arguments, request.signal);
    } catch (error) {
      if (error instanceof GraphValidationError || error instanceof GraphTopologyError) {
        return reply.code(422).send({ error: 'INVALID_GRAPH', message: error.message });
      }
      throw error;
    }
  });
  route('POST', capability + '/revisions', async (actor, request, reply) => {
    const { projectId, capabilityId } = capabilityParams.parse(request.params);
    const { expectedRevision, graph } = revisionBody.parse(request.body);
    const { bindings, ...definition } = graph;
    const saved = await repo.saveRevision(actor, projectId, capabilityId, expectedRevision, {
      ...definition,
      id: capabilityId,
      ...(bindings ? { bindings } : {}),
    });
    if (saved.status === 'not-found') return notFound(reply);
    if (saved.status === 'conflict') return reply.code(409).send({ error: 'REVISION_CONFLICT' });
    return reply.code(201).send(saved.revision);
  });
}
