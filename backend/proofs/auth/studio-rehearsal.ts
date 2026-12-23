import { Pool } from 'pg';
import { DatabaseConnections } from '../../src/modules/database-query/index.ts';
import { registerAuthoringRoutes } from '../../src/apps/control-plane/app.ts';
import { registerManagement } from '../../src/apps/control-plane/management.ts';
import { registerExecutionRoutes } from '../../src/apps/execution-plane/app.ts';
import { AuthoringRepository } from '../../src/modules/authoring/index.ts';
import { CapabilityProfiles } from '../../src/modules/capability-profiles/index.ts';
import { DirectToolDeployments } from '../../src/modules/deployments/index.ts';
import {
  ExternalMcp,
  ExternalMcpPins,
  readExternalMcpTargets,
} from '../../src/modules/external-mcp/index.ts';
import {
  CredentialVault,
  deriveRehearsalCredentialKeys,
  readCredentialKeys,
} from '../../src/modules/credential-vault/index.ts';
import { ProjectConnections } from '../../src/modules/project-connections/index.ts';
import { readHttpsTargets } from '../../src/modules/https-request/index.ts';
import { ManagementTools } from '../../src/modules/management/index.ts';
import { McpGrants } from '../../src/modules/mcp-grants/index.ts';
import { managementScope } from '../../src/shared/mcp-authorization.ts';
import type { ProofAuth, ProofConfig, ProofDatabase } from './config.ts';
import { readStudioDatabase, sharedAuthSchema } from './database.ts';
import { managementResourceUrl, resourceUrl, setResource } from './domain.ts';
import { createOpaqueVerifier, inspectToken } from './introspection.ts';
import { issueMemberInvite } from './link-invite.ts';
import { executionScope } from './provider.ts';
import type { FastifyInstance } from 'fastify';

export function openStudioRehearsal(env: NodeJS.ProcessEnv) {
  return new Pool({
    connectionString: readStudioDatabase(env),
    options: '-c search_path=public',
    connectionTimeoutMillis: 5000,
  });
}

export async function initializeStudioAdmin(pool: Pool, db: ProofDatabase, config: ProofConfig) {
  const identity = await db.identity.findFirstOrThrow({
    where: { issuer: config.issuer, user: { admin: true } },
    select: { userId: true, subject: true },
  });
  await pool.query(
    'INSERT INTO "User" (id, issuer, subject) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [identity.userId, config.issuer, identity.subject]
  );
  const role = await pool.query<{ userId: string }>(
    'SELECT "userId" FROM "UserIdentity" WHERE issuer = $1 AND subject = $2',
    [config.issuer, identity.subject]
  );
  if (role.rows[0]?.userId !== identity.userId)
    throw new Error('Studio administrator identity conflicts with the initialized database');
  return identity.userId;
}

export function registerStudioRehearsal(
  app: FastifyInstance,
  pool: Pool,
  db: ProofDatabase,
  auth: ProofAuth,
  config: ProofConfig,
  inspect = inspectToken(auth, config)
) {
  const repository = new AuthoringRepository(pool);
  const httpsTargets = readHttpsTargets(process.env.HTTPS_REQUEST_TARGETS);
  const connections = new ProjectConnections(pool);
  const keys = readCredentialKeys(process.env) ?? deriveRehearsalCredentialKeys(config.secret);
  const vault = new CredentialVault(pool, keys);
  const databases = new DatabaseConnections(pool, keys);
  const externalMcp = new ExternalMcp(
    readExternalMcpTargets(process.env.EXTERNAL_MCP_TARGETS),
    vault,
    connections
  );
  const pins = new ExternalMcpPins(pool);
  const deployments = new DirectToolDeployments(pool, undefined, httpsTargets, true);
  const grants = new McpGrants(pool);
  const profiles = new CapabilityProfiles(pool);
  async function provisionProjectResource(id: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ mcpEnabled: boolean }>(
        'SELECT "mcpEnabled" FROM "Project" WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (rows[0]) {
        await setResource(db, config, 'projects', id, id, rows[0].mcpEnabled, {
          ownerId: null,
          includeManagement: config.includeManagement,
        });
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  async function readProjectResourceState(id: string, audience: string) {
    if (config.databaseSchema === sharedAuthSchema) {
      const { rows } = await pool.query<{
        desired: boolean;
        domainEnabled: boolean;
        providerEnabled: boolean;
      }>(
        `SELECT p."mcpEnabled" AS desired,
           r.enabled IS TRUE AS "domainEnabled",
           o.disabled IS FALSE AS "providerEnabled"
         FROM "Project" p
         LEFT JOIN "orchera_auth"."Resource" r
           ON r.id = p.id AND r.kind = 'projects' AND r."projectId" = p.id
         LEFT JOIN "orchera_auth"."oauthResource" o ON o.identifier = $2
         WHERE p.id = $1`,
        [id, audience]
      );
      return rows[0];
    }

    const [project, current, resource] = await Promise.all([
      pool.query<{ mcpEnabled: boolean }>('SELECT "mcpEnabled" FROM "Project" WHERE id = $1', [id]),
      db.resource.findUnique({
        where: { id },
        select: { kind: true, projectId: true, enabled: true },
      }),
      db.oauthResource.findUnique({
        where: { identifier: audience },
        select: { disabled: true },
      }),
    ]);
    const desired = project.rows[0]?.mcpEnabled;
    if (desired === undefined) return;
    return {
      desired,
      domainEnabled: current?.kind === 'projects' && current.projectId === id && current.enabled,
      providerEnabled: resource?.disabled === false,
    };
  }

  const resourceEnabled = async (id: string, audience: string, provisionMissing = false) => {
    const state = await readProjectResourceState(id, audience);
    if (!state) return false;
    const enabled = state.domainEnabled && state.providerEnabled;
    const needsReconciliation = state.desired
      ? !enabled
      : state.domainEnabled || state.providerEnabled;
    if (provisionMissing && needsReconciliation) {
      await provisionProjectResource(id);
      return resourceEnabled(id, audience);
    }
    return state.desired && enabled;
  };
  async function provisionProfileResource(id: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{
        projectId: string;
        enabled: boolean;
        mcpEnabled: boolean;
      }>(
        `SELECT f."projectId", f.enabled, p."mcpEnabled"
         FROM "CapabilityProfile" f JOIN "Project" p ON p.id = f."projectId"
         WHERE f.id = $1 FOR UPDATE OF p, f`,
        [id]
      );
      const profile = rows[0];
      if (profile) {
        const enabled = profile.enabled && profile.mcpEnabled;
        if (
          enabled &&
          !(await db.resource.findFirst({
            where: { id: profile.projectId, kind: 'projects', enabled: true },
          }))
        ) {
          await setResource(db, config, 'projects', profile.projectId, profile.projectId, true, {
            ownerId: null,
            includeManagement: config.includeManagement,
          });
        }
        await setResource(db, config, 'profiles', id, profile.projectId, enabled, {
          ownerId: null,
        });
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  const profileResourceEnabled = async (id: string, repair = false): Promise<boolean> => {
    const [profile, provisioned, oauth] = await Promise.all([
      profiles.resolve(id),
      db.resource.findUnique({ where: { id } }),
      db.oauthResource.findUnique({
        where: { identifier: resourceUrl(config, 'profiles', id) },
        select: { disabled: true },
      }),
    ]);
    if (!profile) return false;
    const desired = profile.enabled && profile.mcpEnabled;
    const matching =
      provisioned?.kind === 'profiles' && provisioned.projectId === profile.projectId;
    const current = matching && provisioned.enabled && oauth?.disabled === false;
    if (
      repair &&
      (desired ? !current : Boolean(provisioned?.enabled || oauth?.disabled === false))
    ) {
      await provisionProfileResource(id);
      return profileResourceEnabled(id);
    }
    return desired && current;
  };
  registerAuthoringRoutes(app, {
    repository,
    databases,
    deployments,
    httpsTargets,
    projectConnections: connections,
    credentialVault: vault,
    externalMcp,
    externalMcpPins: pins,
    provisionProjectResource,
    projectMcpAccess: repository,
    mcpGrants: grants,
    ...(config.databaseSchema === sharedAuthSchema
      ? {
          inviteProjectEditor: issueMemberInvite.bind(null, db, config),
          projectEditors: {
            addEditor: (actorId, projectId, userId) =>
              repository.addEditor(actorId, projectId, userId, config.issuer),
            removeEditor: repository.removeEditor.bind(repository),
          },
          mcpGrants: {
            setGrant: grants.setGrant.bind(grants),
            async listForOwner(projectId, actorId) {
              const members = await grants.listForOwner(projectId, actorId);
              const { rows } = await pool.query<{ userId: string; email: string }>(
                `SELECT m."userId", u.email FROM public."ProjectMembership" m
                 JOIN public."UserIdentity" i ON i."userId" = m."userId" AND i.issuer = $3
                 JOIN orchera_auth."user" u ON u.id = i.subject
                 WHERE m."projectId" = $1 AND EXISTS (
                   SELECT 1 FROM public."ProjectMembership" owner
                   WHERE owner."projectId" = $1 AND owner."userId" = $2 AND owner.role = 'owner'
                 )`,
                [projectId, actorId, config.issuer]
              );
              const byUser = new Map(rows.map(row => [row.userId, row.email]));
              return members.map(member => ({ ...member, email: byUser.get(member.userId) }));
            },
          },
        }
      : {}),
    capabilityProfiles: { repository: profiles, synchronize: provisionProfileResource },
    dashboardOrigin: config.origin.origin,
    async resolveSession(cookie) {
      if (!cookie) return null;
      const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
      if (!session) return null;
      const result = await pool.query<{ userId: string }>(
        'SELECT "userId" FROM "UserIdentity" WHERE issuer = $1 AND subject = $2',
        [config.issuer, session.user.id]
      );
      return result.rows[0] ?? null;
    },
  });
  const execution = {
    origin: config.origin,
    issuer: config.issuer,
    grants: new Map(),
    deployments,
    databases,
    upstream: externalMcp,
    connections,
    vault,
    resendVault: vault,
    connectionVault: vault,
    httpsTargets,
    resolveCapabilityGrants: grants.listExecution.bind(grants),
    hasIdentity: deployments.hasIdentity.bind(deployments),
    scopes: [executionScope, 'offline_access'],
    verify: createOpaqueVerifier(inspect, config.issuer, executionScope),
  };
  registerExecutionRoutes(app, {
    ...execution,
    resourceEnabled: id => resourceEnabled(id, resourceUrl(config, 'projects', id)),
    discoverResource: id => resourceEnabled(id, resourceUrl(config, 'projects', id), true),
  });
  registerExecutionRoutes(app, {
    ...execution,
    async resolveProfile(id) {
      const profile = await profiles.resolve(id);
      return profile?.enabled && profile.mcpEnabled ? profile : undefined;
    },
    resourceEnabled: profileResourceEnabled,
    discoverResource: id => profileResourceEnabled(id, true),
  });
  if (config.includeManagement) {
    registerManagement(app, {
      origin: config.origin,
      issuer: config.issuer,
      allowed: new Set(),
      tools: new ManagementTools(repository, deployments, httpsTargets, {
        connections,
        databases,
        externalMcp,
        pins,
        studioOrigin: config.origin.origin,
        vault,
      }),
      resolveMember: deployments.resolveProjectMember.bind(deployments),
      hasIdentity: deployments.hasIdentity.bind(deployments),
      hasManagementGrant: grants.hasManagement.bind(grants),
      resourceEnabled: id => resourceEnabled(id, managementResourceUrl(config, id)),
      discoverResource: id => resourceEnabled(id, managementResourceUrl(config, id), true),
      verify: createOpaqueVerifier(inspect, config.issuer, managementScope),
    });
  }
}
