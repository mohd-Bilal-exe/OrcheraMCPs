import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { isPublicHttpsRead } from '@orchera/contracts';
import { connectionProposal, projectPolicyInput } from '../../modules/project-connections/index.ts';
import type { ProjectConnections } from '../../modules/project-connections/index.ts';
import type { AuthoringRepository } from '../../modules/authoring/index.ts';
import type { CapabilityProfiles } from '../../modules/capability-profiles/index.ts';
import type { McpGrants } from '../../modules/mcp-grants/index.ts';
import { credentialInputSchema } from '../../modules/credential-vault/index.ts';
import type { CredentialVault } from '../../modules/credential-vault/index.ts';
import type { DirectToolDeployments } from '../../modules/deployments/index.ts';
import {
  discoveryInput,
  ExternalMcpError,
  pinnedTestInput,
  toolPinInput,
  toolTestInput,
} from '../../modules/external-mcp/index.ts';
import type { ExternalMcp, ExternalMcpPins } from '../../modules/external-mcp/index.ts';
import {
  graphSchema,
  GraphTopologyError,
  GraphValidationError,
} from '../../modules/graph-compiler/index.ts';
import { inspectGraphDraft } from '../../modules/graph-draft/index.ts';
import { databaseConnectionInput } from '../../modules/database-query/index.ts';
import type { DatabaseConnections } from '../../modules/database-query/index.ts';
import { resendEventId, sendResendEmail } from '../../modules/resend/index.ts';
import { buildHealthApp } from '../../shared/health-app.ts';

interface AuthoringOptions {
  readonly repository: Pick<
    AuthoringRepository,
    | 'archiveCapability'
    | 'createCapability'
    | 'createExternalCapability'
    | 'createProject'
    | 'getProjectRole'
    | 'getRevision'
    | 'listCapabilities'
    | 'listProjects'
    | 'saveRevision'
    | 'saveExternalRevision'
    | 'updateCapability'
  > &
    Partial<Pick<AuthoringRepository, 'listArchivedCapabilities' | 'restoreCapability'>>;
  readonly dashboardOrigin: string;
  readonly credentialVault?: CredentialVault;
  readonly httpsTargets?: ReadonlySet<string>;
  readonly projectConnections?: ProjectConnections;
  readonly databases?: DatabaseConnections;
  readonly externalMcp?: ExternalMcp;
  readonly externalMcpPins?: Pick<ExternalMcpPins, 'save' | 'get' | 'getMany'> &
    Partial<Pick<ExternalMcpPins, 'listForMember'>>;
  readonly deployments?: DirectToolDeployments;
  readonly provisionProjectResource?: (projectId: string) => Promise<unknown>;
  readonly capabilityProfiles?: {
    repository: CapabilityProfiles;
    synchronize: (profileId: string) => Promise<void>;
  };
  readonly mcpGrants?: Pick<McpGrants, 'listForOwner' | 'setGrant'>;
  readonly inviteProjectEditor?: (
    actorId: string,
    projectId: string,
    email: string
  ) => Promise<string | undefined>;
  readonly projectEditors?: Pick<AuthoringRepository, 'addEditor' | 'removeEditor'>;
  readonly projectMcpAccess?: Pick<
    AuthoringRepository,
    'getProjectMcpAccess' | 'setProjectMcpAccess'
  >;
  readonly sendResend?: typeof sendResendEmail;
  /** Resolves an active browser session to its server-owned local user ID. */
  readonly resolveSession: (cookieHeader: string | undefined) => Promise<{ userId: string } | null>;
}

type AuthoringHandler = (
  actor: string,
  request: FastifyRequest,
  reply: FastifyReply
) => Promise<unknown>;
const projectParams = z.strictObject({ projectId: z.uuid() });
const pinParams = projectParams.extend({ pinId: z.uuid() });
const credentialParams = projectParams.extend({ credentialId: z.uuid() });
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
const createCapabilityBody = capabilityBody.extend({ pinId: z.uuid().optional() });
const externalRevisionBody = z.strictObject({
  expectedRevision: z.int().min(1).max(2_147_483_646),
  pinId: z.uuid(),
});
const revisionBody = z.strictObject({
  expectedRevision: z.int().min(0).max(2_147_483_646),
  graph: graphSchema,
});

function notFound(reply: FastifyReply) {
  return reply.code(404).send({ error: 'NOT_FOUND' });
}

export function buildControlApp(
  options: AuthoringOptions,
  logger: Parameters<typeof buildHealthApp>[1] = false
) {
  const origin = new URL(options.dashboardOrigin);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== options.dashboardOrigin) {
    throw new Error('dashboardOrigin must be an HTTP origin without a path');
  }
  const app = buildHealthApp('control', logger);
  registerAuthoringRoutes(app, options);
  return app;
}

export function registerAuthoringRoutes(app: FastifyInstance, options: AuthoringOptions) {
  const repo = options.repository;

  function route(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    handler: AuthoringHandler,
    bodyLimit = 256 * 1024
  ) {
    app.route({
      method,
      url: '/api' + url,
      bodyLimit,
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
          if (error instanceof ExternalMcpError) {
            const statuses = {
              TARGET_NOT_APPROVED: 403,
              TOOL_NOT_APPROVED: 403,
              SCHEMA_CHANGED: 409,
              CREDENTIAL_UNAVAILABLE: 409,
              INVALID_ARGUMENTS: 422,
              UPSTREAM_FAILED: 502,
              UPSTREAM_TIMEOUT: 504,
              BUSY: 429,
            } as const;
            return reply.code(statuses[error.code]).send({ error: error.code });
          }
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
  async function syncProjectResource(id: string, request: FastifyRequest) {
    try {
      await options.provisionProjectResource?.(id);
      return true;
    } catch {
      request.log.warn('Project OAuth resource provisioning deferred');
      return false;
    }
  }

  route('POST', '/projects', async (actor, request, reply) => {
    const body = z.strictObject({ name: title }).parse(request.body);
    const project = await repo.createProject(actor, body.name);
    await syncProjectResource(project.id, request);
    return reply.code(201).send(project);
  });
  const mcpAccess = options.projectMcpAccess;
  if (mcpAccess) {
    const path = '/projects/:projectId/mcp-access';
    route('GET', path, async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      const access = await mcpAccess.getProjectMcpAccess(actor, projectId);
      return access
        ? {
            ...access,
            ...(options.inviteProjectEditor && access.canManage ? { canInvite: true } : {}),
            ...(options.projectEditors && access.canManage ? { canManageEditors: true } : {}),
          }
        : notFound(reply);
    });
    route('PATCH', path, async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      const { enabled } = z.strictObject({ enabled: z.boolean() }).parse(request.body);
      const current = await mcpAccess.getProjectMcpAccess(actor, projectId);
      if (!current) return notFound(reply);
      if (!current.canManage) return reply.code(403).send({ error: 'PROJECT_OWNER_REQUIRED' });
      if (!(await mcpAccess.setProjectMcpAccess(actor, projectId, enabled))) return notFound(reply);
      return { enabled, synchronized: await syncProjectResource(projectId, request) };
    });
  }

  const editors = options.projectEditors;
  if (editors) {
    route('GET', '/account-id', async userId => ({ userId }));
    const path = '/projects/:projectId/editors/:userId';
    const editorParams = projectParams.extend({ userId: z.uuid() });
    route('PUT', path, async (actor, request, reply) => {
      const { projectId, userId } = editorParams.parse(request.params);
      return (await editors.addEditor(actor, projectId, userId))
        ? reply.code(204).send()
        : notFound(reply);
    });
    route('DELETE', path, async (actor, request, reply) => {
      const { projectId, userId } = editorParams.parse(request.params);
      return (await editors.removeEditor(actor, projectId, userId))
        ? reply.code(204).send()
        : notFound(reply);
    });
  }

  const inviteEditor = options.inviteProjectEditor;
  if (inviteEditor) {
    route('POST', '/projects/:projectId/editor-invitations', async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      const { email } = z
        .strictObject({ email: z.string().trim().max(254).pipe(z.email()) })
        .parse(request.body);
      const url = await inviteEditor(actor, projectId, email);
      if (url === undefined) return notFound(reply);
      return reply.code(201).send({ url });
    });
  }

  const grants = options.mcpGrants;
  if (grants) {
    const path = '/projects/:projectId/mcp-grants';
    const memberParams = projectParams.extend({ userId: z.uuid() });
    const changeGrant = z.discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('execution'),
        enabled: z.boolean(),
        capabilityId: z.uuid(),
      }),
      z.strictObject({ kind: z.literal('management'), enabled: z.boolean() }),
    ]);
    route('GET', path, async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      const role = await repo.getProjectRole(actor, projectId);
      if (!role) return notFound(reply);
      if (role !== 'owner') return reply.code(403).send({ error: 'PROJECT_OWNER_REQUIRED' });
      return grants.listForOwner(projectId, actor);
    });
    route('PATCH', path + '/:userId', async (actor, request, reply) => {
      const { projectId, userId } = memberParams.parse(request.params);
      const role = await repo.getProjectRole(actor, projectId);
      if (!role) return notFound(reply);
      if (role !== 'owner') return reply.code(403).send({ error: 'PROJECT_OWNER_REQUIRED' });
      const input = changeGrant.parse(request.body);
      const changed = await grants.setGrant(
        projectId,
        actor,
        userId,
        input.enabled,
        input.kind === 'execution' ? input.capabilityId : undefined
      );
      return changed ? reply.code(204).send() : notFound(reply);
    });
  }

  const profiles = options.capabilityProfiles;
  if (profiles) {
    const path = '/projects/:projectId/profiles';
    const settings = z.strictObject({
      name: title,
      enabled: z.boolean(),
      capabilityIds: z
        .array(z.uuid().transform(value => value.toLowerCase()))
        .max(64)
        .transform(values => [...new Set(values)]),
    });
    const profileParams = projectParams.extend({ profileId: z.uuid() });
    route('GET', path, async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      if (!(await repo.getProjectRole(actor, projectId))) return notFound(reply);
      return profiles.repository.list(projectId);
    });
    const saveProfile: AuthoringHandler = async (actor, request, reply) => {
      const { projectId, profileId } = profileParams
        .partial({ profileId: true })
        .parse(request.params);
      const role = await repo.getProjectRole(actor, projectId);
      if (!role) return notFound(reply);
      if (role !== 'owner') return reply.code(403).send({ error: 'PROJECT_OWNER_REQUIRED' });
      const input = settings.parse(request.body);
      const saved = await profiles.repository.save(actor, projectId, input, profileId);
      if (saved === 'not_found') return notFound(reply);
      if (saved === 'invalid_selection')
        return reply.code(422).send({ error: 'INVALID_PROFILE_SELECTION' });
      let synchronized = true;
      try {
        await profiles.synchronize(saved.id);
      } catch {
        synchronized = false;
        request.log.warn('Profile OAuth resource provisioning deferred');
      }
      return reply.code(profileId ? 200 : 201).send({ ...saved, synchronized });
    };
    route('POST', path, saveProfile);
    route('PATCH', path + '/:profileId', saveProfile);
  }

  const externalMcp = options.externalMcp;
  const pins = options.externalMcpPins;
  const connections = options.projectConnections;
  if (connections) {
    const path = '/projects/:projectId/connections';
    route('GET', path, async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      return (await connections.settings(projectId, actor)) ?? notFound(reply);
    });
    route('POST', path, async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      const proposal = await connections.propose(
        projectId,
        actor,
        connectionProposal.parse(request.body)
      );
      return proposal ? reply.code(201).send(proposal) : notFound(reply);
    });
    route('PATCH', path + '/policy', async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      return (await connections.updatePolicy(
        projectId,
        actor,
        projectPolicyInput.parse(request.body)
      ))
        ? reply.code(204).send()
        : notFound(reply);
    });
    const connectionParams = projectParams.extend({ connectionId: z.uuid() });
    route('POST', path + '/:connectionId/approve', async (actor, request, reply) => {
      const { projectId, connectionId } = connectionParams.parse(request.params);
      const { credentialId } = z
        .strictObject({ credentialId: z.uuid().nullable() })
        .parse(request.body);
      const approved = await connections.approve(projectId, actor, connectionId, credentialId);
      if (!approved) return reply.code(409).send({ error: 'CONNECTION_APPROVAL_UNAVAILABLE' });
      request.log.info({ actor, projectId, connectionId }, 'Project connection approved');
      return approved;
    });
    route('POST', path + '/:connectionId/revoke', async (actor, request, reply) => {
      const { projectId, connectionId } = connectionParams.parse(request.params);
      if (!(await connections.revoke(projectId, actor, connectionId))) return notFound(reply);
      request.log.info({ actor, projectId, connectionId }, 'Project connection revoked');
      return reply.code(204).send();
    });
  }
  if (externalMcp) {
    const path = '/projects/:projectId/external-mcp';
    function forOwner(
      action: (
        actor: string,
        projectId: string,
        request: FastifyRequest,
        reply: FastifyReply
      ) => Promise<unknown>
    ): AuthoringHandler {
      return async (actor, request, reply) => {
        const { projectId } = projectParams.strip().parse(request.params);
        const role = await repo.getProjectRole(actor, projectId);
        if (!role) return notFound(reply);
        if (role !== 'owner') return reply.code(403).send({ error: 'PROJECT_OWNER_REQUIRED' });
        return action(actor, projectId, request, reply);
      };
    }
    route(
      'POST',
      path + '/discover',
      forOwner(async (actor, projectId, request) => {
        const { url } = discoveryInput.parse(request.body);
        return { tools: await externalMcp.discover(projectId, url, request.signal, actor) };
      })
    );
    route(
      'POST',
      path + '/test',
      forOwner(async (actor, projectId, request) =>
        externalMcp.test(projectId, toolTestInput.parse(request.body), request.signal, actor)
      )
    );
    if (pins) {
      if (pins.listForMember)
        route('GET', path + '/pins', async (actor, request) => {
          const { projectId } = projectParams.parse(request.params);
          return { pins: await pins.listForMember!(actor, projectId) };
        });
      route(
        'GET',
        path + '/targets',
        forOwner(async (_actor, projectId) => ({ urls: await externalMcp.listTargets(projectId) }))
      );
      route(
        'POST',
        path + '/pins',
        forOwner(async (actor, projectId, request, reply) => {
          const input = toolPinInput.parse(request.body);
          const { snapshot, credentialId } = await externalMcp.pin(
            projectId,
            input,
            request.signal,
            actor
          );
          request.signal.throwIfAborted();
          return (
            (await pins.save(actor, projectId, input.url, snapshot, credentialId)) ??
            notFound(reply)
          );
        })
      );
      route(
        'GET',
        path + '/pins/:pinId',
        forOwner(async (actor, projectId, request, reply) => {
          const { pinId } = pinParams.parse(request.params);
          return (await pins.get(actor, projectId, pinId)) ?? notFound(reply);
        })
      );
      route(
        'POST',
        path + '/pins/:pinId/test',
        forOwner(async (actor, projectId, request, reply) => {
          const { pinId } = pinParams.parse(request.params);
          const input = pinnedTestInput.parse(request.body);
          const saved = await pins.get(actor, projectId, pinId);
          if (!saved) return notFound(reply);
          return externalMcp.testPinned(actor, projectId, saved, input, request.signal);
        })
      );
    }
  }

  const vault = options.credentialVault;
  if (vault) {
    const credentials = '/projects/:projectId/credentials';
    const credential = credentials + '/:credentialId';
    route('GET', credentials, async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      return (await vault.list(actor, projectId)) ?? notFound(reply);
    });
    route('POST', credentials, async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      const input = credentialInputSchema.safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: 'INVALID_CREDENTIAL' });
      const created = await vault.create(actor, projectId, input.data);
      if (!created) return notFound(reply);
      request.log.info(
        { actor, projectId, credentialId: created.id },
        'Project credential created'
      );
      return reply.code(201).send(created);
    });
    route('POST', credential + '/rewrap', async (actor, request, reply) => {
      const { projectId, credentialId } = credentialParams.parse(request.params);
      const result = await vault.rewrap(actor, projectId, credentialId);
      if (result === 'missing') return notFound(reply);
      if (result === 'conflict') return reply.code(409).send({ error: 'CREDENTIAL_CHANGED' });
      if (result === 'updated') {
        request.log.info({ actor, projectId, credentialId }, 'Project credential rewrapped');
      }
      return reply.code(204).send();
    });
    route('DELETE', credential, async (actor, request, reply) => {
      const { projectId, credentialId } = credentialParams.parse(request.params);
      if (!(await vault.revoke(actor, projectId, credentialId))) return notFound(reply);
      request.log.info({ actor, projectId, credentialId }, 'Project credential revoked');
      return reply.code(204).send();
    });
  }

  const capabilities = '/projects/:projectId/capabilities';
  if (options.databases) {
    const databases = options.databases;
    const path = '/projects/:projectId/database-connections';
    const params = projectParams.extend({ databaseId: z.uuid() });
    route('GET', path, async (actor, request, reply) => {
      const { projectId } = projectParams.parse(request.params);
      if (!(await repo.getProjectRole(actor, projectId))) return notFound(reply);
      return databases.list(projectId, actor);
    });
    route(
      'POST',
      path,
      async (actor, request, reply) => {
        const { projectId } = projectParams.parse(request.params);
        if ((await repo.getProjectRole(actor, projectId)) !== 'owner') return notFound(reply);
        const input = databaseConnectionInput.safeParse(request.body);
        if (!input.success)
          return reply.code(400).send({
            error: 'INVALID_DATABASE_CONNECTION',
            message: input.error.issues.map(issue => issue.message).join(' '),
          });
        const created = await databases.create(projectId, actor, input.data);
        return created ? reply.code(201).send(created) : notFound(reply);
      },
      768 * 1024
    );
    route('DELETE', path + '/:databaseId', async (actor, request, reply) => {
      const { projectId, databaseId } = params.parse(request.params);
      return (await databases.revoke(projectId, actor, databaseId))
        ? reply.code(204).send()
        : notFound(reply);
    });
    route('POST', path + '/:databaseId/preview', async (actor, request, reply) => {
      const { projectId, databaseId } = params.parse(request.params);
      if ((await repo.getProjectRole(actor, projectId)) !== 'owner') return notFound(reply);
      return databases.execute(
        projectId,
        actor,
        { connectionId: databaseId, action: 'select', filters: {}, values: {}, limit: 5 },
        {},
        request.signal
      );
    });
  }
  const capability = capabilities + '/:capabilityId';
  if (vault) {
    route('GET', capability + '/resend-grants', async (actor, request, reply) => {
      const { projectId, capabilityId } = capabilityParams.parse(request.params);
      const members = await vault.listResendGrantMembers(actor, projectId, capabilityId);
      return members ? { members } : notFound(reply);
    });
    route('POST', capability + '/resend-grants', async (actor, request, reply) => {
      const { projectId, capabilityId } = capabilityParams.parse(request.params);
      const { memberId, enabled } = z
        .strictObject({
          memberId: z.uuid(),
          enabled: z.boolean(),
        })
        .parse(request.body);
      if (!(await vault.setResendGrant(actor, projectId, capabilityId, memberId, enabled)))
        return notFound(reply);
      request.log.info(
        { actor, projectId, capabilityId, memberId, enabled },
        'Resend invocation grant updated'
      );
      return reply.code(204).send();
    });
  }
  const deployments = options.deployments;
  if (deployments) {
    const path = capability + '/deployments';
    const activation = (
      result: Awaited<ReturnType<DirectToolDeployments['publish']>>,
      reply: FastifyReply
    ) => {
      if (result.status === 'activated') return reply.send(result);
      if (result.status === 'not-found') return notFound(reply);
      return reply.code(409).send({
        error: result.status === 'conflict' ? 'DEPLOYMENT_CONFLICT' : 'APPROVAL_UNAVAILABLE',
      });
    };
    const deploymentWrite = async <T>(reply: FastifyReply, write: () => Promise<T>) => {
      try {
        return await write();
      } catch (error) {
        if (error instanceof GraphValidationError || error instanceof GraphTopologyError) {
          return reply.code(422).send({ error: 'INVALID_GRAPH', message: error.message });
        }
        throw error;
      }
    };
    route('GET', path, async (actor, request, reply) => {
      const { projectId, capabilityId } = capabilityParams.parse(request.params);
      const { before } = z.strictObject({ before: z.uuid().optional() }).parse(request.query);
      return (await deployments.getHead(actor, projectId, capabilityId, before)) ?? notFound(reply);
    });
    route('POST', path + '/approvals', async (actor, request, reply) => {
      const { projectId, capabilityId } = capabilityParams.parse(request.params);
      const { revision, name, confirmResend } = z
        .strictObject({
          revision: z.int().min(1).max(2_147_483_647),
          name: capabilityBody.shape.name,
          confirmResend: z.literal(true).optional(),
        })
        .parse(request.body);
      return deploymentWrite(reply, async () => {
        const approved = await deployments.approve(
          actor,
          projectId,
          capabilityId,
          revision,
          name,
          confirmResend
        );
        return approved ? reply.code(201).send(approved) : notFound(reply);
      });
    });
    route('POST', path, async (actor, request, reply) => {
      const { projectId, capabilityId } = capabilityParams.parse(request.params);
      const { approvalId, expectedDeploymentId } = z
        .strictObject({
          approvalId: z.uuid(),
          expectedDeploymentId: z.uuid().nullable(),
        })
        .parse(request.body);
      return deploymentWrite(reply, async () =>
        activation(
          await deployments.publish(
            actor,
            projectId,
            capabilityId,
            approvalId,
            expectedDeploymentId
          ),
          reply
        )
      );
    });
    route('POST', path + '/rollback', async (actor, request, reply) => {
      const { projectId, capabilityId } = capabilityParams.parse(request.params);
      const { deploymentId, expectedDeploymentId } = z
        .strictObject({
          deploymentId: z.uuid(),
          expectedDeploymentId: z.uuid(),
        })
        .parse(request.body);
      return activation(
        await deployments.rollback(
          actor,
          projectId,
          capabilityId,
          deploymentId,
          expectedDeploymentId
        ),
        reply
      );
    });
  }
  route('GET', capabilities, async (actor, request, reply) => {
    const { projectId } = projectParams.parse(request.params);
    if (!(await repo.getProjectRole(actor, projectId))) return notFound(reply);
    return repo.listCapabilities(actor, projectId);
  });
  route('GET', capabilities + '/archived', async (actor, request, reply) => {
    const { projectId } = projectParams.parse(request.params);
    if ((await repo.getProjectRole(actor, projectId)) !== 'owner' || !repo.listArchivedCapabilities)
      return notFound(reply);
    return repo.listArchivedCapabilities(actor, projectId);
  });
  route('POST', capability + '/restore', async (actor, request, reply) => {
    const { projectId, capabilityId } = capabilityParams.parse(request.params);
    return (await repo.restoreCapability?.(actor, projectId, capabilityId))
      ? reply.code(204).send()
      : notFound(reply);
  });
  route('POST', capabilities, async (actor, request, reply) => {
    const { projectId } = projectParams.parse(request.params);
    const { name, title, pinId } = createCapabilityBody.parse(request.body);
    const created = pinId
      ? await repo.createExternalCapability(actor, projectId, name, title, pinId)
      : await repo.createCapability(actor, projectId, name, title);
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
      .strictObject({
        arguments: z.record(z.string(), z.unknown()),
        allowPost: z.literal(true).optional(),
        allowExternalMcp: z.literal(true).optional(),
        allowResend: z.literal(true).optional(),
        resendEventId: resendEventId.optional(),
      })
      .parse(request.body);
    const draft = await repo.getRevision(actor, projectId, capabilityId, revision);
    if (!draft) return notFound(reply);
    if (draft.graph === null) {
      const role = await repo.getProjectRole(actor, projectId);
      if (!role) return notFound(reply);
      if (role !== 'owner') return reply.code(403).send({ error: 'PROJECT_OWNER_REQUIRED' });
      if (!body.allowExternalMcp) {
        return reply.code(422).send({
          error: 'EXTERNAL_MCP_CONFIRMATION_REQUIRED',
          message: 'Confirm the external MCP call before running this revision.',
        });
      }
      const saved = await pins?.get(actor, projectId, draft.externalMcpPinId);
      if (!externalMcp || !saved) {
        return reply.code(422).send({
          error: 'EXTERNAL_MCP_PIN_UNAVAILABLE',
          message: 'The external MCP pin is unavailable.',
        });
      }
      const input = pinnedTestInput.parse({ arguments: body.arguments, confirm: true });
      const output = await externalMcp.testPinned(actor, projectId, saved, input, request.signal);
      return { success: true, output, nodes: [] };
    }
    try {
      const requests = draft.graph.nodes?.filter(node => node.type === 'https-request') ?? [];
      const toolNodes = draft.graph.nodes?.filter(node => node.type === 'external-mcp') ?? [];
      const hasResend = draft.graph.nodes?.some(node => node.type === 'resend-email');
      const approvedTargets = options.httpsTargets;
      const requiresOwner =
        toolNodes.length ||
        hasResend ||
        requests.some(node => !connections || !isPublicHttpsRead(node.config));
      if (requiresOwner) {
        const role = await repo.getProjectRole(actor, projectId);
        if (!role) return notFound(reply);
        if (role !== 'owner') {
          return reply.code(403).send({ error: 'PROJECT_OWNER_REQUIRED' });
        }
      }
      if (hasResend && (!body.allowResend || !body.resendEventId)) {
        return reply.code(422).send({
          error: 'RESEND_CONFIRMATION_REQUIRED',
          message: 'Confirm the Resend send and provide an event ID for this revision.',
        });
      }
      if (hasResend && !vault) {
        return reply.code(422).send({
          error: 'RESEND_VAULT_UNAVAILABLE',
          message: 'Configure the project credential vault before sending with Resend.',
        });
      }
      if (requests.length) {
        if (
          requests.some(node => node.config.method !== 'GET' && node.config.method !== 'HEAD') &&
          !body.allowPost
        ) {
          return reply.code(422).send({
            error: 'POST_CONFIRMATION_REQUIRED',
            message: 'Confirm the outbound write requests before running this revision.',
          });
        }
        if (
          !(
            await Promise.all(
              requests.map(node =>
                connections
                  ? connections.authorizeHttps(projectId, node.config)
                  : Boolean(approvedTargets?.has(`${node.config.method} ${node.config.url}`))
              )
            )
          ).every(Boolean)
        ) {
          return reply.code(422).send({
            error: 'HTTPS_TARGET_NOT_APPROVED',
            message: 'Enable public reads or approve a project connection for each HTTPS request.',
          });
        }
      }
      let callExternal;
      if (toolNodes.length) {
        if (!body.allowExternalMcp) {
          return reply.code(422).send({
            error: 'EXTERNAL_MCP_CONFIRMATION_REQUIRED',
            message: 'Confirm the external MCP calls before running this revision.',
          });
        }
        const ids = [...new Set(toolNodes.map(node => node.config.pinId.toLowerCase()))];
        const saved =
          externalMcp && pins && ids.every(Boolean)
            ? await pins.getMany(actor, projectId, ids)
            : [];
        if (!externalMcp || saved.length !== ids.length) {
          return reply.code(422).send({
            error: 'EXTERNAL_MCP_PIN_UNAVAILABLE',
            message: 'Each external MCP node needs a tool pin from this project.',
          });
        }
        const byId = new Map(saved.map(pin => [pin.id, pin]));
        callExternal = async (id: string, args: unknown, signal: AbortSignal) => {
          const pinned = byId.get(id.toLowerCase())!;
          const input = pinnedTestInput.parse({ arguments: args, confirm: true });
          return externalMcp.testPinned(actor, projectId, pinned, input, signal);
        };
      }
      const eventId = body.resendEventId;
      return await inspectGraphDraft(draft.graph, body.arguments, request.signal, {
        ...(options.databases
          ? {
              queryDatabase: (config, values, signal) =>
                options.databases!.execute(projectId, actor, config, values, signal),
            }
          : {}),
        ...(approvedTargets || connections
          ? {
              https: {
                approvedTargets: connections
                  ? config => connections.authorizeHttps(projectId, config)
                  : approvedTargets!,
                resolveBearer: async (id, destination) =>
                  vault?.resolveBearer(actor, projectId, id, destination),
              },
            }
          : {}),
        ...(callExternal ? { callExternal } : {}),
        ...(hasResend && vault && eventId
          ? {
              sendResend: (config, inputs, signal) =>
                (options.sendResend ?? sendResendEmail)(config, inputs, {
                  projectId: projectId.toLowerCase(),
                  capabilityId: capabilityId.toLowerCase(),
                  draftRevision: revision,
                  eventId,
                  signal,
                  resolveBearer: (id, destination) =>
                    vault.resolveBearer(actor, projectId, id, destination),
                }),
            }
          : {}),
      });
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
  route('POST', capability + '/revisions/external', async (actor, request, reply) => {
    const { projectId, capabilityId } = capabilityParams.parse(request.params);
    const { expectedRevision, pinId } = externalRevisionBody.parse(request.body);
    const saved = await repo.saveExternalRevision(
      actor,
      projectId,
      capabilityId,
      expectedRevision,
      pinId
    );
    if (saved.status === 'not-found') return notFound(reply);
    if (saved.status === 'conflict') return reply.code(409).send({ error: 'REVISION_CONFLICT' });
    return reply.code(201).send(saved.revision);
  });
}
