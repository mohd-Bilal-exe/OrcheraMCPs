import { randomUUID } from 'node:crypto';
import {
  httpsMethods,
  httpsRequestParameters,
  isPublicHttpsRead,
  parseHttpsTarget,
  parseHttpsTemplate,
} from '@orchera/contracts';
import type {
  HttpsRequestConfig,
  ProjectConnection,
  ProjectConnectionSettings,
} from '@orchera/contracts';
import type { Pool } from 'pg';
import type { PublishedResendScope } from '../credential-vault/index.ts';
import { z } from 'zod';

export const connectionProposal = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    kind: z.enum(['https', 'external-mcp']),
    url: z.string().max(2048),
    operations: z.array(z.string().min(1).max(128)).min(1).max(32),
    requiresCredential: z.boolean(),
  })
  .superRefine((value, ctx) => {
    const unique = new Set(value.operations);
    const valid =
      unique.size === value.operations.length &&
      (value.kind === 'https'
        ? Boolean(parseHttpsTarget(value.url) ?? parseHttpsTemplate(value.url)) &&
          value.operations.every(method => (httpsMethods as readonly string[]).includes(method))
        : Boolean(parseHttpsTarget(value.url)) &&
          value.operations.every(name => /^[A-Za-z0-9_.-]{1,128}$/.test(name)));
    if (!valid)
      ctx.addIssue({
        code: 'custom',
        message: 'Use a valid HTTPS destination and unique supported operations.',
      });
  });

export const projectPolicyInput = z.strictObject({
  publicReadsEnabled: z.boolean(),
  agentPublishEnabled: z.boolean(),
});

type Database = Pick<Pool, 'query'>;
const columns =
  '"id", "name", "kind", "url", "origin", "operations", "requiresCredential", "credentialId", "status"';
const membership = 'SELECT 1 FROM "ProjectMembership" WHERE "projectId" = $1 AND "userId" = $2';
const owner = membership + ' AND "role" = \'owner\'';

export class ProjectConnections {
  constructor(database: Database) {
    this.database = database;
  }
  private readonly database: Database;

  async policy(projectId: string) {
    const { rows } = await this.database.query<z.infer<typeof projectPolicyInput>>(
      'SELECT "publicReadsEnabled", "agentPublishEnabled" FROM "Project" WHERE id = $1',
      [projectId]
    );
    return rows[0];
  }

  async settings(
    projectId: string,
    actorId: string
  ): Promise<ProjectConnectionSettings | undefined> {
    const { rows } = await this.database.query<Omit<ProjectConnectionSettings, 'connections'>>(
      `SELECT p."publicReadsEnabled", p."agentPublishEnabled", m.role
       FROM "Project" p JOIN "ProjectMembership" m ON m."projectId" = p.id
       WHERE p.id = $1 AND m."userId" = $2`,
      [projectId, actorId]
    );
    if (!rows[0]) return;
    const connections = await this.database.query<ProjectConnection>(
      `SELECT ${columns} FROM "ProjectConnection" WHERE "projectId" = $1
       AND EXISTS (${membership}) ORDER BY "createdAt" DESC, id`,
      [projectId, actorId]
    );
    return { ...rows[0], connections: connections.rows };
  }

  async updatePolicy(
    projectId: string,
    actorId: string,
    input: z.infer<typeof projectPolicyInput>
  ) {
    const { rowCount } = await this.database.query(
      `UPDATE "Project" SET "publicReadsEnabled" = $3, "agentPublishEnabled" = $4
       WHERE id = $1 AND EXISTS (${owner} FOR SHARE)`,
      [projectId, actorId, input.publicReadsEnabled, input.agentPublishEnabled]
    );
    return rowCount === 1;
  }

  async propose(projectId: string, actorId: string, input: z.infer<typeof connectionProposal>) {
    const proposal = connectionProposal.parse(input);
    const origin = (parseHttpsTarget(proposal.url) ?? parseHttpsTemplate(proposal.url))!.origin;
    const { rows } = await this.database.query<ProjectConnection>(
      `INSERT INTO "ProjectConnection" ("projectId", id, name, kind, url, origin, operations, "requiresCredential", "requestedBy")
       SELECT $1, $3, $4, $5, $6, $7, $8, $9, $2 FROM (${membership} FOR SHARE) member
       RETURNING ${columns}`,
      [
        projectId,
        actorId,
        randomUUID(),
        proposal.name,
        proposal.kind,
        proposal.url,
        origin,
        proposal.operations,
        proposal.requiresCredential,
      ]
    );
    return rows[0];
  }

  async approve(projectId: string, actorId: string, id: string, credentialId: string | null) {
    try {
      const { rows } = await this.database.query<ProjectConnection>(
        `UPDATE "ProjectConnection" c SET status = 'approved', "approvedBy" = $2,
         "credentialId" = $4, "updatedAt" = clock_timestamp()
         WHERE c."projectId" = $1 AND c.id = $3 AND c.status = 'pending'
           AND EXISTS (${owner} FOR SHARE)
           AND c."requiresCredential" = ($4::uuid IS NOT NULL)
           AND ($4::uuid IS NULL OR EXISTS (
             SELECT 1 FROM "ProjectCredential" k WHERE k."projectId" = $1 AND k.id = $4 AND k.origin = c.origin
           ))
         RETURNING ${columns}`,
        [projectId, actorId, id, credentialId]
      );
      return rows[0];
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === '23505') return;
      throw error;
    }
  }

  async revoke(projectId: string, actorId: string, id: string) {
    const { rowCount } = await this.database.query(
      `UPDATE "ProjectConnection" SET status = 'revoked', "updatedAt" = clock_timestamp()
       WHERE "projectId" = $1 AND id = $3 AND status <> 'revoked' AND EXISTS (${owner} FOR SHARE)`,
      [projectId, actorId, id]
    );
    return rowCount === 1;
  }

  async approved(projectId: string, id: string) {
    const { rows } = await this.database.query<ProjectConnection>(
      `SELECT ${columns} FROM "ProjectConnection" c WHERE "projectId" = $1 AND id = $2
       AND status = 'approved' AND (
         NOT "requiresCredential" OR EXISTS (
           SELECT 1 FROM "ProjectCredential" k WHERE k."projectId" = c."projectId" AND k.id = c."credentialId" AND k.origin = c.origin
         )
       )`,
      [projectId, id]
    );
    return rows[0];
  }

  async authorizeHttps(projectId: string, config: HttpsRequestConfig) {
    if (httpsRequestParameters(config) === undefined || config.retry !== 'never') return false;
    if (!config.connectionId)
      return (
        isPublicHttpsRead(config) && (await this.policy(projectId))?.publicReadsEnabled === true
      );
    const connection = await this.approved(projectId, config.connectionId);
    return (
      connection?.kind === 'https' &&
      connection.url === config.url &&
      connection.operations.includes(config.method) &&
      connection.credentialId === (config.credentialId?.toLowerCase() ?? null)
    );
  }

  async externalTarget(projectId: string, url: string) {
    const { rows } = await this.database.query<ProjectConnection>(
      `SELECT ${columns} FROM "ProjectConnection" c
       WHERE "projectId" = $1 AND kind = 'external-mcp' AND url = $2 AND status = 'approved'
         AND (NOT "requiresCredential" OR EXISTS (
           SELECT 1 FROM "ProjectCredential" k WHERE k."projectId" = c."projectId" AND k.id = c."credentialId" AND k.origin = c.origin
         ))`,
      [projectId, url]
    );
    return rows[0];
  }

  async externalKnown(projectId: string, url: string) {
    const { rowCount } = await this.database.query(
      'SELECT 1 FROM "ProjectConnection" WHERE "projectId" = $1 AND kind = \'external-mcp\' AND url = $2 LIMIT 1',
      [projectId, url]
    );
    return Boolean(rowCount);
  }

  async externalUrls(projectId: string) {
    const { rows } = await this.database.query<{ url: string }>(
      'SELECT url FROM "ProjectConnection" WHERE "projectId" = $1 AND kind = \'external-mcp\' AND status = \'approved\' ORDER BY url',
      [projectId]
    );
    return rows.map(row => row.url);
  }

  async liveRun(scope: PublishedResendScope) {
    const { rowCount } = await this.database.query(
      `SELECT 1 FROM "Project" p
       JOIN "ProjectMembership" m ON m."projectId" = p.id
       JOIN "McpExecutionGrant" g ON g."projectId" = m."projectId" AND g."userId" = m."userId"
       JOIN "Capability" c ON c."projectId" = g."projectId" AND c.id = g."capabilityId"
       JOIN "ActiveDeployment" d ON d."projectId" = c."projectId" AND d."capabilityId" = c.id
       WHERE p.id = $1 AND m."userId" = $2 AND c.id = $3 AND d."deploymentId" = $4
         AND p."mcpEnabled" AND c."archivedAt" IS NULL`,
      [scope.projectId, scope.memberId, scope.capabilityId, scope.deploymentId]
    );
    return rowCount === 1;
  }
}
