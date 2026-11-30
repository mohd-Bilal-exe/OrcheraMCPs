import { randomUUID } from 'node:crypto';
import type { DeploymentOverview, GraphArtifact, ObjectSchema } from '@orchera/contracts';
import type { Pool, PoolClient } from 'pg';
import type { ExternalToolSnapshot } from '../external-mcp/index.ts';
import { compileGraph, GraphValidationError } from '../graph-compiler/index.ts';
import { executionLimits } from '../graph-runtime/index.ts';

interface DirectToolArtifact {
  readonly schemaVersion: 1;
  readonly type: 'external-mcp';
  readonly revision: number;
  readonly pin: {
    readonly id: string;
    readonly url: string;
    readonly snapshot: ExternalToolSnapshot;
    readonly credentialId: string | null;
  };
}

interface PublishedGraphArtifact {
  readonly schemaVersion: 1;
  readonly type: 'graph';
  readonly revision: number;
  readonly graph: GraphArtifact;
  readonly inputSchema: ObjectSchema;
  readonly outputSchema: ObjectSchema;
}

interface PublishedTool {
  id: string;
  name: string;
  artifact: DirectToolArtifact | PublishedGraphArtifact;
}

function compilePublishedGraph(source: unknown): PublishedGraphArtifact {
  const graph = compileGraph(source);
  if (graph.nodes.length > executionLimits.maxNodes) {
    throw new GraphValidationError(
      `A published graph may have at most ${executionLimits.maxNodes} nodes.`
    );
  }
  if (graph.nodes.some(node => node.type === 'https-request' || node.type === 'external-mcp')) {
    throw new GraphValidationError(
      'Graph publication currently supports built-in operations without outbound calls.'
    );
  }
  const input = graph.nodes[graph.topology.entryIndex];
  const output = graph.nodes[graph.topology.terminalIndices[0]!];
  if (input?.type !== 'tool-input' || output?.type !== 'tool-output') {
    throw new GraphValidationError('A published graph needs Tool Input and Tool Output nodes.');
  }
  return {
    schemaVersion: 1,
    type: 'graph',
    revision: graph.revision,
    graph,
    inputSchema: input.config.schema,
    outputSchema: output.config.schema,
  };
}

const activeTools = `SELECT d."id", d."name", d."artifact"
  FROM "ActiveDeployment" h
  JOIN "PublishedDeployment" d ON d."projectId" = h."projectId"
    AND d."capabilityId" = h."capabilityId" AND d."id" = h."deploymentId"
  JOIN "Capability" c ON c."projectId" = h."projectId" AND c."id" = h."capabilityId"`;
const executable = `h."projectId" = $1 AND c."archivedAt" IS NULL
  AND d."artifact" -> 'schemaVersion' = '1'::jsonb
  AND d."artifact" ->> 'type' IN ('external-mcp', 'graph')`;

const currentDraft = `FROM "Capability" c
       JOIN "CapabilityRevision" r ON r."projectId" = c."projectId" AND r."capabilityId" = c."id"
         AND r."revision" = c."headRevision"
       JOIN "ProjectMembership" m ON m."projectId" = c."projectId"
       WHERE m."userId" = $1 AND m."role" = 'owner' AND c."projectId" = $2 AND c."id" = $3
         AND r."revision" = $4 AND c."name" = $5 AND c."archivedAt" IS NULL`;

type Activation =
  | { status: 'activated'; deploymentId: string }
  | { status: 'not-found' | 'conflict' | 'approval-unavailable' };

export class DirectToolDeployments {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  /** The caller derives actorId from the human dashboard session. */
  async approve(
    actorId: string,
    projectId: string,
    capabilityId: string,
    revision: number,
    reviewedName: string
  ) {
    const scope = [actorId, projectId, capabilityId, revision, reviewedName];
    const draft = await this.pool.query<{ graph: unknown }>(
      `SELECT r."graph" ${currentDraft}`,
      scope
    );
    if (!draft.rows[0]) return;
    if (draft.rows[0].graph !== null) compilePublishedGraph(draft.rows[0].graph);
    // The immutable revision is still the one reviewed, even if the head moved during validation.
    const { rows } = await this.pool.query<{ id: string; expiresAt: Date }>(
      `INSERT INTO "DeploymentApproval"
         ("projectId", "capabilityId", "id", "revision", "name", "approvedBy", "expiresAt")
       SELECT c."projectId", c."id", $6, r."revision", c."name", m."userId",
              CURRENT_TIMESTAMP + INTERVAL '15 minutes'
       ${currentDraft}
       FOR SHARE OF c, m
       RETURNING "id", "expiresAt"`,
      [...scope, randomUUID()]
    );
    return rows[0];
  }

  publish(
    actorId: string,
    projectId: string,
    capabilityId: string,
    approvalId: string,
    expectedDeploymentId: string | null
  ): Promise<Activation> {
    return this.activate(
      actorId,
      projectId,
      capabilityId,
      expectedDeploymentId,
      async client => {
        const { rows } = await client.query<{
          name: string;
          revision: number;
          graph: unknown;
          pin: DirectToolArtifact['pin'] | null;
        }>(
          `SELECT a."name", a."revision", r."graph",
           CASE WHEN p."id" IS NOT NULL THEN
             jsonb_build_object('id', p."id", 'url', p."url", 'snapshot', p."snapshot",
                                'credentialId', p."credentialId") END AS "pin"
         FROM "DeploymentApproval" a
         JOIN "Capability" c ON c."projectId" = a."projectId" AND c."id" = a."capabilityId"
         JOIN "CapabilityRevision" r ON r."projectId" = a."projectId"
           AND r."capabilityId" = a."capabilityId" AND r."revision" = a."revision"
         LEFT JOIN "ExternalMcpToolPin" p ON p."projectId" = r."projectId" AND p."id" = r."externalMcpPinId"
         WHERE a."projectId" = $2 AND a."capabilityId" = $3 AND a."id" = $4
           AND a."approvedBy" = $1 AND a."expiresAt" > clock_timestamp()
           AND c."archivedAt" IS NULL AND c."headRevision" = a."revision" AND c."name" = a."name"
           AND NOT EXISTS (SELECT 1 FROM "PublishedDeployment" d
             WHERE d."projectId" = a."projectId" AND d."capabilityId" = a."capabilityId" AND d."id" = a."id")
         FOR SHARE OF c`,
          [actorId, projectId, capabilityId, approvalId]
        );
        const approved = rows[0];
        if (!approved) return;
        const artifact: PublishedTool['artifact'] | undefined = approved.pin
          ? {
              schemaVersion: 1,
              type: 'external-mcp',
              revision: approved.revision,
              pin: approved.pin,
            }
          : approved.graph !== null
            ? compilePublishedGraph(approved.graph)
            : undefined;
        if (!artifact || artifact.revision !== approved.revision) return;
        const published = await client.query<{ id: string; name: string }>(
          `INSERT INTO "PublishedDeployment" ("projectId", "capabilityId", "id", "name", "artifact")
           SELECT "projectId", "capabilityId", "id", "name", $4::jsonb
           FROM "DeploymentApproval"
           WHERE "projectId" = $1 AND "capabilityId" = $2 AND "id" = $3
             AND "expiresAt" > clock_timestamp()
           ON CONFLICT ("projectId", "capabilityId", "id") DO NOTHING
           RETURNING "id", "name"`,
          [projectId, capabilityId, approvalId, JSON.stringify(artifact)]
        );
        return published.rows[0];
      },
      'publish'
    );
  }

  rollback(
    actorId: string,
    projectId: string,
    capabilityId: string,
    deploymentId: string,
    expectedDeploymentId: string
  ): Promise<Activation> {
    return this.activate(
      actorId,
      projectId,
      capabilityId,
      expectedDeploymentId,
      async client => {
        const { rows } = await client.query<{ id: string; name: string }>(
          `SELECT d."id", d."name" FROM "PublishedDeployment" d
         JOIN "Capability" c ON c."projectId" = d."projectId" AND c."id" = d."capabilityId"
         WHERE d."projectId" = $1 AND d."capabilityId" = $2 AND d."id" = $3 AND c."archivedAt" IS NULL
         FOR SHARE OF c`,
          [projectId, capabilityId, deploymentId]
        );
        return rows[0];
      },
      'rollback'
    );
  }

  /** The execution caller must first authorize the project and tool. */
  async getActive(projectId: string, name: string, expectedDeploymentId?: string) {
    const { rows } = await this.pool.query<PublishedTool>(
      `${activeTools} WHERE ${executable} AND h."name" = $2
         AND ($3::uuid IS NULL OR d."id" = $3)`,
      [projectId, name, expectedDeploymentId ?? null]
    );
    return rows[0];
  }

  async listGranted(projectId: string, capabilityIds: readonly string[], name?: string) {
    const { rows } = await this.pool.query<PublishedTool>(
      `${activeTools} WHERE ${executable} AND h."capabilityId" = ANY($2::uuid[])
       AND ($3::text IS NULL OR h."name" = $3) ORDER BY h."name"`,
      [projectId, capabilityIds, name ?? null]
    );
    return rows;
  }

  async resolveProjectMember(projectId: string, issuer: string, subject: string) {
    const { rows } = await this.pool.query<{ id: string; role: 'owner' | 'editor' }>(
      `SELECT u."id", m."role" FROM "ProjectMembership" m
       JOIN "User" u ON u."id" = m."userId"
       WHERE m."projectId" = $1 AND u."issuer" = $2 AND u."subject" = $3`,
      [projectId, issuer, subject]
    );
    return rows[0];
  }

  async getHead(actorId: string, projectId: string, capabilityId: string, before?: string) {
    const pageSize = 20;
    const { rows } = await this.pool.query<Omit<DeploymentOverview, 'nextCursor'>>(
      `SELECT h."deploymentId", h."name", active."revision" AS "activeRevision",
              c."headRevision" AS "draftRevision", c."name" AS "draftName",
              (SELECT row_to_json(approval) FROM (
                SELECT a."id", a."expiresAt" FROM "DeploymentApproval" a
                WHERE a."projectId" = c."projectId" AND a."capabilityId" = c."id"
                  AND a."approvedBy" = m."userId" AND a."expiresAt" > clock_timestamp()
                  AND a."revision" = c."headRevision" AND a."name" = c."name"
                  AND NOT EXISTS (
                    SELECT 1 FROM "PublishedDeployment" d WHERE d."projectId" = a."projectId"
                      AND d."capabilityId" = a."capabilityId" AND d."id" = a."id"
                  )
                ORDER BY a."approvedAt" DESC, a."id" DESC LIMIT 1
              ) approval) AS "pendingApproval",
              COALESCE((SELECT jsonb_agg(to_jsonb(version) ORDER BY version."publishedAt" DESC, version."id" DESC) FROM (
                SELECT d."id", d."name", a."revision", d."publishedAt"
                FROM "PublishedDeployment" d
                JOIN "DeploymentApproval" a ON a."projectId" = d."projectId"
                  AND a."capabilityId" = d."capabilityId" AND a."id" = d."id"
                WHERE d."projectId" = c."projectId" AND d."capabilityId" = c."id"
                  AND ($4::uuid IS NULL OR (d."publishedAt", d."id") < (
                    SELECT older."publishedAt", older."id" FROM "PublishedDeployment" older
                    WHERE older."projectId" = c."projectId" AND older."capabilityId" = c."id" AND older."id" = $4
                  ))
                ORDER BY d."publishedAt" DESC, d."id" DESC LIMIT $5
              ) version), '[]'::jsonb) AS "versions"
       FROM "Capability" c
       JOIN "ProjectMembership" m ON m."projectId" = c."projectId"
       LEFT JOIN "ActiveDeployment" h ON h."projectId" = c."projectId" AND h."capabilityId" = c."id"
       LEFT JOIN "DeploymentApproval" active ON active."projectId" = h."projectId"
         AND active."capabilityId" = h."capabilityId" AND active."id" = h."deploymentId"
       WHERE m."userId" = $1 AND m."role" = 'owner'
         AND c."projectId" = $2 AND c."id" = $3 AND c."archivedAt" IS NULL`,
      [actorId, projectId, capabilityId, before ?? null, pageSize + 1]
    );
    const row = rows[0];
    if (!row) return;
    const versions = row.versions.slice(0, pageSize);
    return {
      ...row,
      versions,
      nextCursor: row.versions.length > pageSize ? versions.at(-1)!.id : null,
    } satisfies DeploymentOverview;
  }

  private async activate(
    actorId: string,
    projectId: string,
    capabilityId: string,
    expectedDeploymentId: string | null,
    select: (client: PoolClient) => Promise<{ id: string; name: string } | undefined>,
    action: 'publish' | 'rollback'
  ): Promise<Activation> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize active-name changes within a project, including the first publication.
      const owner = await client.query(
        `SELECT 1 FROM "Project" p
         JOIN "ProjectMembership" m ON m."projectId" = p."id"
         WHERE p."id" = $1 AND m."userId" = $2 AND m."role" = 'owner'
         FOR UPDATE OF p FOR SHARE OF m`,
        [projectId, actorId]
      );
      let result: Activation = { status: 'not-found' };
      if (owner.rowCount === 1) {
        const { rows } = await client.query<{ deploymentId: string }>(
          `SELECT "deploymentId" FROM "ActiveDeployment" WHERE "projectId" = $1 AND "capabilityId" = $2`,
          [projectId, capabilityId]
        );
        if ((rows[0]?.deploymentId ?? null) !== expectedDeploymentId) {
          result = { status: 'conflict' };
        } else {
          const target = await select(client);
          if (target) {
            await client.query(
              `INSERT INTO "ActiveDeployment" ("projectId", "capabilityId", "deploymentId", "name")
               VALUES ($1, $2, $3, $4)
               ON CONFLICT ("projectId", "capabilityId") DO UPDATE SET
                 "deploymentId" = EXCLUDED."deploymentId", "name" = EXCLUDED."name"`,
              [projectId, capabilityId, target.id, target.name]
            );
            await client.query(
              `INSERT INTO "DeploymentActivation"
                 ("id", "projectId", "capabilityId", "deploymentId", "actorId", "action")
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [randomUUID(), projectId, capabilityId, target.id, actorId, action]
            );
            result = { status: 'activated', deploymentId: target.id };
          } else {
            result = { status: action === 'publish' ? 'approval-unavailable' : 'not-found' };
          }
        }
      }
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      if (
        error instanceof Error &&
        'constraint' in error &&
        error.constraint === 'ActiveDeployment_projectId_name_key'
      ) {
        return { status: 'conflict' };
      }
      throw error;
    } finally {
      client.release();
    }
  }
}
