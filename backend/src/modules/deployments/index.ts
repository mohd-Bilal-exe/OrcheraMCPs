import { randomUUID } from 'node:crypto';
import { builtInNodeSpecs, isPublicHttpsRead } from '@orchera/contracts';
import type { DeploymentOverview, GraphArtifact, ObjectSchema } from '@orchera/contracts';
import type { Pool, PoolClient } from 'pg';
import type { ExternalToolSnapshot } from '../external-mcp/index.ts';
import { ExternalMcpPins } from '../external-mcp/pins.ts';
import type { ToolPin } from '../external-mcp/pins.ts';
import { ProjectConnections } from '../project-connections/index.ts';
import { DatabaseConnections } from '../database-query/index.ts';
import { compileGraph, GraphValidationError } from '../graph-compiler/index.ts';
import { executionLimits } from '../graph-runtime/index.ts';
import { isPublishedHttpsApproved } from '../https-request/index.ts';
import { ArtifactCache } from './artifact-cache.ts';
export { ArtifactCache } from './artifact-cache.ts';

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

export interface PublishedGraphArtifact {
  readonly schemaVersion: 1;
  readonly type: 'graph';
  readonly revision: number;
  readonly graph: GraphArtifact;
  readonly inputSchema: ObjectSchema;
  readonly outputSchema: ObjectSchema;
  readonly externalPins?: readonly Omit<ToolPin, 'createdAt'>[];
}

interface PublishedTool {
  id: string;
  name: string;
  artifact: DirectToolArtifact | PublishedGraphArtifact;
}

type GrantedTool = PublishedTool & { capabilityId: string };

export function compilePublishedGraph(
  source: unknown,
  httpsTargets: ReadonlySet<string> = new Set()
): PublishedGraphArtifact {
  const graph = compileGraph(source);
  if (graph.nodes.some(node => node.type === 'db-query'))
    throw new GraphValidationError('Database publication requires approved project connections.');
  if (graph.nodes.some(node => node.type === 'external-mcp')) {
    throw new GraphValidationError(
      'External MCP nodes cannot be published inside graphs; use a direct re-export.'
    );
  }
  const requests = graph.nodes.filter(node => node.type === 'https-request');
  if (requests.some(node => !isPublishedHttpsApproved(node.config, httpsTargets))) {
    throw new GraphValidationError(
      'Published HTTPS requests require an operator-approved, credential-free GET URL or template.'
    );
  }
  if (requests.length && graph.nodes.some(node => node.type === 'resend-email')) {
    throw new GraphValidationError(
      'Publishing a graph combining general HTTPS requests and Resend is unsupported.'
    );
  }
  return publishedGraph(graph);
}

export function isSafeGraph(graph: Pick<GraphArtifact, 'nodes'>) {
  return graph.nodes.every(
    node =>
      builtInNodeSpecs[node.type].effect === 'deterministic' ||
      (node.type === 'https-request' && isPublicHttpsRead(node.config))
  );
}

function publishedGraph(
  graph: GraphArtifact,
  externalPins?: readonly Omit<ToolPin, 'createdAt'>[]
): PublishedGraphArtifact {
  if (graph.nodes.length > executionLimits.maxNodes) {
    throw new GraphValidationError(
      `A published graph may have at most ${executionLimits.maxNodes} nodes.`
    );
  }
  const input = graph.nodes[graph.topology.entryIndex];
  const output = graph.nodes[graph.topology.terminalIndices[0]!];
  if (input?.type !== 'tool-input' || output?.type !== 'tool-output') {
    throw new GraphValidationError('A published graph needs Tool Input and Tool Output nodes.');
  }
  if (
    graph.nodes.some(node => node.type === 'resend-email') &&
    Object.hasOwn(input.config.schema.properties, 'eventId')
  ) {
    throw new GraphValidationError(
      'Resend publication reserves eventId for the MCP caller event ID.'
    );
  }
  return {
    schemaVersion: 1,
    type: 'graph',
    revision: graph.revision,
    graph,
    inputSchema: input.config.schema,
    outputSchema: output.config.schema,
    ...(externalPins?.length ? { externalPins } : {}),
  };
}

export async function compileProjectGraph(
  source: unknown,
  projectId: string,
  connections: Pick<ProjectConnections, 'authorizeHttps' | 'externalTarget'>,
  pins: Pick<ExternalMcpPins, 'findPins'>,
  authorizeDatabase?: (config: import('@orchera/contracts').DatabaseQueryConfig) => Promise<boolean>
) {
  const graph = compileGraph(source);
  if (
    graph.nodes.some(node => node.type === 'resend-email') &&
    graph.nodes.some(
      node =>
        node.type === 'external-mcp' ||
        (node.type === 'db-query' && node.config.action !== 'select') ||
        (node.type === 'https-request' && !isPublicHttpsRead(node.config))
    )
  ) {
    throw new GraphValidationError(
      'Resend cannot be combined with another privileged connector because replay could repeat its effects.'
    );
  }
  for (const node of graph.nodes) {
    if (node.type === 'db-query' && !(await authorizeDatabase?.(node.config)))
      throw new GraphValidationError(
        `Database node ${node.id} needs an approved connection and operation.`
      );
    if (
      node.type === 'https-request' &&
      !(await connections.authorizeHttps(projectId, node.config))
    )
      throw new GraphValidationError(
        `HTTPS node ${node.id} needs an approved project connection or enabled public-read policy.`
      );
  }
  const ids = [
    ...new Set(
      graph.nodes.flatMap(node => (node.type === 'external-mcp' ? [node.config.pinId] : []))
    ),
  ];
  const snapshots = ids.length ? await pins.findPins(projectId, ids) : [];
  if (snapshots.length !== ids.length)
    throw new GraphValidationError('An external MCP tool pin is unavailable.');
  for (const pin of snapshots) {
    const target = await connections.externalTarget(projectId, pin.url);
    if (
      !target ||
      !target.operations.includes(pin.snapshot.name) ||
      target.credentialId !== pin.credentialId
    )
      throw new GraphValidationError('An external MCP tool needs an approved project connection.');
  }
  return publishedGraph(
    graph,
    snapshots.map(({ id, url, snapshot, credentialId }) => ({ id, url, snapshot, credentialId }))
  );
}

const activeTools = `
  FROM "ActiveDeployment" h
  JOIN "PublishedDeployment" d ON d."projectId" = h."projectId"
    AND d."capabilityId" = h."capabilityId" AND d."id" = h."deploymentId"
  JOIN "Capability" c ON c."projectId" = h."projectId" AND c."id" = h."capabilityId"`;
const executableFormat = `d."artifact" -> 'schemaVersion' = '1'::jsonb
  AND d."artifact" ->> 'type' IN ('external-mcp', 'graph')`;
const executable = `h."projectId" = $1 AND c."archivedAt" IS NULL AND ${executableFormat}`;
const granted = `WHERE ${executable} AND h."capabilityId" = ANY($2::uuid[])
  AND ($3::text IS NULL OR h."name" = $3) ORDER BY h."name"`;

type PublishedVersion = Omit<GrantedTool, 'artifact'> & { digest: string };

const memberDraft = `FROM "Capability" c
       JOIN "CapabilityRevision" r ON r."projectId" = c."projectId" AND r."capabilityId" = c."id"
         AND r."revision" = c."headRevision"
       JOIN "ProjectMembership" m ON m."projectId" = c."projectId"
       WHERE m."userId" = $1 AND c."projectId" = $2 AND c."id" = $3
         AND r."revision" = $4 AND c."name" = $5 AND c."archivedAt" IS NULL`;
const currentDraft = memberDraft + ` AND m."role" = 'owner'`;

type Activation =
  | { status: 'activated'; deploymentId: string }
  | { status: 'not-found' | 'conflict' | 'approval-unavailable' };

export class DirectToolDeployments {
  private readonly pool: Pool;
  private readonly cache: ArtifactCache<PublishedTool['artifact']> | undefined;
  private readonly httpsTargets: ReadonlySet<string>;
  private readonly runtimeConnections: boolean;

  constructor(
    pool: Pool,
    cache?: ArtifactCache<PublishedTool['artifact']>,
    httpsTargets: ReadonlySet<string> = new Set(),
    runtimeConnections = false
  ) {
    this.pool = pool;
    this.cache = cache;
    this.httpsTargets = httpsTargets;
    this.runtimeConnections = runtimeConnections;
  }

  async compileForProject(
    source: unknown,
    projectId: string,
    database: Pick<Pool, 'query'> = this.pool
  ) {
    return this.runtimeConnections
      ? compileProjectGraph(
          source,
          projectId,
          new ProjectConnections(database),
          new ExternalMcpPins(database),
          config => DatabaseConnections.authorize(database, projectId, config)
        )
      : compilePublishedGraph(source, this.httpsTargets);
  }

  /** The caller derives actorId from the authenticated approval actor. */
  async approve(
    actorId: string,
    projectId: string,
    capabilityId: string,
    revision: number,
    reviewedName: string,
    confirmResend?: true,
    transaction?: PoolClient
  ) {
    const database = transaction ?? this.pool;
    const scope = [actorId, projectId, capabilityId, revision, reviewedName];
    const draft = await database.query<{ graph: unknown; approvalEpoch: number }>(
      `SELECT r."graph", c."approvalEpoch" ${currentDraft}`,
      scope
    );
    if (!draft.rows[0]) return;
    if (draft.rows[0].graph !== null) {
      const artifact = await this.compileForProject(draft.rows[0].graph, projectId, database);
      if (artifact.graph.nodes.some(node => node.type === 'resend-email') && !confirmResend) {
        throw new GraphValidationError(
          'Review and confirm the Resend policy for this exact revision.'
        );
      }
    }
    // The immutable revision is still the one reviewed, even if the head moved during validation.
    const { rows } = await database.query<{ id: string; expiresAt: Date }>(
      `INSERT INTO "DeploymentApproval"
         ("projectId", "capabilityId", "id", "revision", "name", "approvedBy", "expiresAt", "approvalEpoch")
       SELECT c."projectId", c."id", $6, r."revision", c."name", m."userId",
              CURRENT_TIMESTAMP + INTERVAL '15 minutes', c."approvalEpoch"
       ${currentDraft}
       AND c."approvalEpoch" = $7
       FOR SHARE OF c, m
       RETURNING "id", "expiresAt"`,
      [...scope, randomUUID(), draft.rows[0].approvalEpoch]
    );
    return rows[0];
  }

  publish(
    actorId: string,
    projectId: string,
    capabilityId: string,
    approvalId: string,
    expectedDeploymentId: string | null,
    transaction?: PoolClient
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
           AND a."approvalEpoch" = c."approvalEpoch"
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
            ? await this.compileForProject(approved.graph, projectId, client)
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
      'publish',
      transaction
    );
  }

  async publishSafe(
    actorId: string,
    projectId: string,
    capabilityId: string,
    revision: number,
    name: string,
    expectedDeploymentId: string | null
  ) {
    if (!this.runtimeConnections)
      throw new GraphValidationError('Runtime publishing policy is unavailable.');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const authorized = await client.query(
        `SELECT 1 FROM "Project" p
         JOIN "ProjectMembership" m ON m."projectId" = p.id
         JOIN "McpManagementGrant" g ON g."projectId" = m."projectId" AND g."userId" = m."userId"
         WHERE p.id = $1 AND m."userId" = $2 AND m.role = 'owner'
           AND p."agentPublishEnabled" AND p."mcpEnabled" FOR UPDATE OF p FOR SHARE OF m, g`,
        [projectId, actorId]
      );
      if (authorized.rowCount !== 1)
        throw new GraphValidationError('An owner must enable safe agent publishing.');
      const { rows } = await client.query<{ graph: unknown }>(
        `SELECT r.graph ${currentDraft} FOR SHARE OF c, m`,
        [actorId, projectId, capabilityId, revision, name]
      );
      if (!rows[0]?.graph)
        throw new GraphValidationError('The saved revision is no longer current.');
      const artifact = await this.compileForProject(rows[0].graph, projectId, client);
      if (!isSafeGraph(artifact.graph))
        throw new GraphValidationError('This graph needs human publication approval.');
      const approval = await this.approve(
        actorId,
        projectId,
        capabilityId,
        revision,
        name,
        undefined,
        client
      );
      if (!approval) throw new GraphValidationError('The revision is unavailable for approval.');
      const result = await this.publish(
        actorId,
        projectId,
        capabilityId,
        approval.id,
        expectedDeploymentId,
        client
      );
      if (result.status !== 'activated') {
        await client.query('ROLLBACK');
        return result;
      }
      await client.query(
        `INSERT INTO "McpExecutionGrant" ("projectId", "userId", "capabilityId")
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [projectId, actorId, capabilityId]
      );
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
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
      `SELECT d."id", d."name", d."artifact" ${activeTools} WHERE ${executable} AND h."name" = $2
         AND ($3::uuid IS NULL OR d."id" = $3)`,
      [projectId, name, expectedDeploymentId ?? null]
    );
    return rows[0];
  }

  async listGranted(projectId: string, capabilityIds: readonly string[], name?: string) {
    const params = [projectId, capabilityIds, name ?? null];
    const cache = this.cache;
    if (!cache) {
      const { rows } = await this.pool.query<GrantedTool>(
        `SELECT d."id", d."name", h."capabilityId", d."artifact" ${activeTools} ${granted}`,
        params
      );
      return rows;
    }
    const { rows: versions } = await this.pool.query<PublishedVersion>(
      `SELECT d."id", d."name", h."capabilityId",
         encode(sha256(convert_to(d."artifact"::text, 'UTF8')), 'hex') AS "digest"
       ${activeTools} ${granted}`,
      params
    );
    const artifacts = await Promise.all(versions.map(version => cache.get(projectId, version)));
    const misses = versions.filter((_version, index) => artifacts[index] === undefined);
    if (misses.length) {
      // Load the exact immutable versions captured by the authorized active-head query.
      const { rows: stored } = await this.pool.query<{ capabilityId: string; artifact: string }>(
        `SELECT d."capabilityId", d."artifact"::text AS "artifact"
         FROM "PublishedDeployment" d
         JOIN unnest($2::uuid[], $3::uuid[]) AS requested("capabilityId", "id")
           ON d."capabilityId" = requested."capabilityId" AND d."id" = requested."id"
         WHERE d."projectId" = $1`,
        [projectId, misses.map(version => version.capabilityId), misses.map(version => version.id)]
      );
      const byCapability = new Map(stored.map(row => [row.capabilityId, row.artifact]));
      await Promise.all(
        versions.map(async (version, index) => {
          if (artifacts[index] !== undefined) return;
          const artifact = byCapability.get(version.capabilityId);
          if (artifact === undefined) throw new Error('Active deployment artifact is unavailable');
          artifacts[index] = await cache.store(projectId, version, artifact);
        })
      );
    }
    return versions.map(({ id, name, capabilityId }, index) => ({
      id,
      name,
      capabilityId,
      artifact: artifacts[index]!,
    }));
  }

  async resolveProjectMember(projectId: string, issuer: string, subject: string) {
    const { rows } = await this.pool.query<{ id: string; role: 'owner' | 'editor' }>(
      `SELECT m."userId" AS "id", m."role" FROM "ProjectMembership" m
       JOIN "UserIdentity" i ON i."userId" = m."userId"
       WHERE m."projectId" = $1 AND i."issuer" = $2 AND i."subject" = $3`,
      [projectId, issuer, subject]
    );
    return rows[0];
  }

  async hasIdentity(issuer: string, subject: string) {
    const { rowCount } = await this.pool.query(
      'SELECT 1 FROM "UserIdentity" WHERE "issuer" = $1 AND "subject" = $2',
      [issuer, subject]
    );
    return rowCount === 1;
  }

  async requestReview(
    actorId: string,
    projectId: string,
    capabilityId: string,
    revision: number,
    name: string
  ) {
    const currentGraph = memberDraft + ' AND r."graph" IS NOT NULL';
    const args = [actorId, projectId, capabilityId, revision, name];
    const { rows } = await this.pool.query<{ graph: unknown }>(
      `SELECT r."graph" ${currentGraph}`,
      args
    );
    if (!rows[0]) return false;
    await this.compileForProject(rows[0].graph, projectId);
    const changed = await this.pool.query(
      `INSERT INTO "DeploymentReviewRequest" ("projectId", "capabilityId", "revision", "name", "requestedBy")
       SELECT $2, $3, $4, $5, $1 ${currentGraph} FOR SHARE OF c, m
       ON CONFLICT ("projectId", "capabilityId", "revision")
       DO UPDATE SET "name" = EXCLUDED."name", "requestedBy" = EXCLUDED."requestedBy",
                     "requestedAt" = clock_timestamp()`,
      args
    );
    return changed.rowCount === 1;
  }

  async getHead(actorId: string, projectId: string, capabilityId: string, before?: string) {
    const pageSize = 20;
    const { rows } = await this.pool.query<Omit<DeploymentOverview, 'nextCursor'>>(
      `SELECT h."deploymentId", h."name", active."revision" AS "activeRevision",
              EXISTS (
                SELECT 1 FROM "PublishedDeployment" active_artifact
                WHERE active_artifact."projectId" = h."projectId"
                  AND active_artifact."capabilityId" = h."capabilityId"
                  AND active_artifact."id" = h."deploymentId"
                  AND active_artifact."artifact" @> '{"graph":{"nodes":[{"type":"resend-email"}]}}'::jsonb
              ) AS "activeResend",
              c."headRevision" AS "draftRevision", c."name" AS "draftName",
              (SELECT jsonb_build_object('requestedAt', r."requestedAt")
               FROM "DeploymentReviewRequest" r WHERE r."projectId" = c."projectId"
                 AND r."capabilityId" = c."id" AND r."revision" = c."headRevision"
                 AND r."name" = c."name") AS "reviewRequest",
              (SELECT row_to_json(approval) FROM (
                SELECT a."id", a."expiresAt" FROM "DeploymentApproval" a
                WHERE a."projectId" = c."projectId" AND a."capabilityId" = c."id"
                  AND a."approvedBy" = m."userId" AND a."expiresAt" > clock_timestamp()
                  AND a."approvalEpoch" = c."approvalEpoch"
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
    action: 'publish' | 'rollback',
    transaction?: PoolClient
  ): Promise<Activation> {
    const client = transaction ?? (await this.pool.connect());
    try {
      if (!transaction) await client.query('BEGIN');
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
      if (!transaction) await client.query('COMMIT');
      return result;
    } catch (error) {
      if (transaction) throw error;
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
      if (!transaction) client.release();
    }
  }
}
