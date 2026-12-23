import { randomUUID } from 'node:crypto';
import type { CapabilityRevisionSource, GraphDefinition } from '@orchera/contracts';
import type { Pool } from 'pg';

interface Project {
  id: string;
  name: string;
}

interface Capability {
  id: string;
  projectId: string;
  name: string;
  title: string;
  headRevision: number;
}

interface RevisionFields {
  projectId: string;
  capabilityId: string;
  revision: number;
  schemaVersion: number;
  createdBy: string;
  createdAt: Date;
}
type Revision = RevisionFields & CapabilityRevisionSource;

type SaveResult =
  | { status: 'saved'; revision: Revision }
  | { status: 'not-found' }
  | { status: 'conflict' };

// Write statements lock the membership row until the data operation finishes.
const membership = `SELECT 1 FROM "ProjectMembership" m
  WHERE m."userId" = $1 AND m."projectId" = $2`;
const member = membership + ' FOR SHARE';
const owner = membership + ` AND m."role" = 'owner' FOR SHARE`;

export class AuthoringRepository {
  constructor(privatePool: Pick<Pool, 'query'>) {
    this.pool = privatePool;
  }

  private readonly pool: Pick<Pool, 'query'>;

  /** Call only with issuer and subject obtained from verified dashboard identity. */
  async ensureUser(issuer: string, subject: string): Promise<string> {
    const { rows } = await this.pool.query<{ id: string }>(
      `WITH identity AS (
         SELECT "userId" AS "id" FROM "UserIdentity" WHERE "issuer" = $2 AND "subject" = $3
       ), created AS (
         INSERT INTO "User" ("id", "issuer", "subject")
         SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM identity)
         ON CONFLICT ("issuer", "subject") DO UPDATE SET "subject" = EXCLUDED."subject"
         RETURNING "id"
       )
       SELECT "id" FROM identity UNION ALL SELECT "id" FROM created`,
      [randomUUID(), issuer, subject]
    );
    return rows[0]!.id;
  }

  async createProject(actorId: string, name: string): Promise<Project> {
    const { rows } = await this.pool.query<Project>(
      `WITH project AS (
         INSERT INTO "Project" ("id", "name") VALUES ($2, $3) RETURNING "id", "name"
       )
       INSERT INTO "ProjectMembership" ("projectId", "userId", "role")
       SELECT "id", $1, 'owner' FROM project
       RETURNING "projectId" AS "id", $3::text AS "name"`,
      [actorId, randomUUID(), name]
    );
    return rows[0]!;
  }

  async listProjects(actorId: string): Promise<Project[]> {
    const { rows } = await this.pool.query<Project>(
      `SELECT p."id", p."name" FROM "Project" p
       JOIN "ProjectMembership" m ON m."projectId" = p."id"
       WHERE m."userId" = $1 ORDER BY p."name", p."id"`,
      [actorId]
    );
    return rows;
  }

  async getProjectRole(
    actorId: string,
    projectId: string
  ): Promise<'owner' | 'editor' | undefined> {
    const { rows } = await this.pool.query<{ role: 'owner' | 'editor' }>(
      'SELECT "role" FROM "ProjectMembership" WHERE "userId" = $1 AND "projectId" = $2',
      [actorId, projectId]
    );
    return rows[0]?.role;
  }

  async getProjectMcpAccess(actorId: string, projectId: string) {
    const { rows } = await this.pool.query<{ enabled: boolean; canManage: boolean }>(
      `SELECT p."mcpEnabled" AS enabled, m.role = 'owner' AS "canManage"
       FROM "Project" p JOIN "ProjectMembership" m ON m."projectId" = p.id
       WHERE m."userId" = $1 AND p.id = $2`,
      [actorId, projectId]
    );
    return rows[0];
  }

  async setProjectMcpAccess(actorId: string, projectId: string, enabled: boolean) {
    const { rowCount } = await this.pool.query(
      `UPDATE "Project" SET "mcpEnabled" = $3 WHERE id = $2 AND EXISTS (${owner})`,
      [actorId, projectId, enabled]
    );
    return rowCount === 1;
  }

  async addEditor(
    actorId: string,
    projectId: string,
    userId: string,
    issuer?: string
  ): Promise<boolean> {
    const { rows } = await this.pool.query<{ added: boolean; allowed: boolean }>(
      `WITH eligible AS MATERIALIZED (
         SELECT u.id FROM "User" u
         WHERE u.id = $3 AND EXISTS (${owner})
           AND ($4::text IS NULL OR EXISTS (
             SELECT 1 FROM "UserIdentity" i WHERE i."userId" = u.id AND i.issuer = $4 FOR SHARE
           ))
         FOR KEY SHARE OF u
       ), inserted AS (
         INSERT INTO "ProjectMembership" ("projectId", "userId", role)
         SELECT $2, id, 'editor' FROM eligible ON CONFLICT DO NOTHING RETURNING 1
       )
       SELECT EXISTS (SELECT 1 FROM inserted) AS added, EXISTS (SELECT 1 FROM eligible) AS allowed`,
      [actorId, projectId, userId, issuer ?? null]
    );
    // Existing-account assignments can be retried after a successful write.
    return issuer === undefined ? rows[0]?.added === true : rows[0]?.allowed === true;
  }

  async removeEditor(actorId: string, projectId: string, userId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `DELETE FROM "ProjectMembership" target
       WHERE target."projectId" = $2 AND target."userId" = $3 AND target.role = 'editor'
         AND EXISTS (${owner})`,
      [actorId, projectId, userId]
    );
    return rowCount === 1;
  }

  async createCapability(
    actorId: string,
    projectId: string,
    name: string,
    title: string
  ): Promise<Capability | undefined> {
    const { rows } = await this.pool.query<Capability>(
      `INSERT INTO "Capability" ("projectId", "id", "name", "title")
       SELECT $2, $3, $4, $5 FROM (${member}) AS membership
       RETURNING "id", "projectId", "name", "title", "headRevision"`,
      [actorId, projectId, randomUUID(), name, title]
    );
    return rows[0];
  }

  async listCapabilities(actorId: string, projectId: string): Promise<Capability[]> {
    const { rows } = await this.pool.query<Capability>(
      `SELECT c."id", c."projectId", c."name", c."title", c."headRevision"
       FROM "Capability" c JOIN "ProjectMembership" m ON m."projectId" = c."projectId"
       WHERE m."userId" = $1 AND c."projectId" = $2 AND c."archivedAt" IS NULL
       ORDER BY c."name", c."id"`,
      [actorId, projectId]
    );
    return rows;
  }

  async createExternalCapability(
    actorId: string,
    projectId: string,
    name: string,
    title: string,
    pinId: string
  ): Promise<Capability | undefined> {
    const { rows } = await this.pool.query<Capability>(
      `WITH created AS (
         INSERT INTO "Capability" ("projectId", "id", "name", "title", "headRevision")
         SELECT $2, $3, $4, $5, 1 FROM "ExternalMcpToolPin"
         WHERE "projectId" = $2 AND "id" = $6 AND EXISTS (${owner})
         RETURNING "id", "projectId", "name", "title", "headRevision"
       ), saved AS (
         INSERT INTO "CapabilityRevision"
           ("projectId", "capabilityId", "revision", "schemaVersion", "externalMcpPinId", "createdBy")
         SELECT "projectId", "id", "headRevision", 1, $6, $1 FROM created
         RETURNING "capabilityId"
       )
       SELECT created.* FROM created JOIN saved ON saved."capabilityId" = created."id"`,
      [actorId, projectId, randomUUID(), name, title, pinId]
    );
    return rows[0];
  }

  async updateCapability(
    actorId: string,
    projectId: string,
    capabilityId: string,
    name: string,
    title: string
  ): Promise<Capability | undefined> {
    const { rows } = await this.pool.query<Capability>(
      `UPDATE "Capability" SET "name" = $4, "title" = $5
       WHERE "projectId" = $2 AND "id" = $3 AND "archivedAt" IS NULL AND EXISTS (${member})
       RETURNING "id", "projectId", "name", "title", "headRevision"`,
      [actorId, projectId, capabilityId, name, title]
    );
    return rows[0];
  }

  async archiveCapability(
    actorId: string,
    projectId: string,
    capabilityId: string
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE "Capability" SET "archivedAt" = CURRENT_TIMESTAMP
       WHERE "projectId" = $2 AND "id" = $3 AND "archivedAt" IS NULL AND EXISTS (${member})`,
      [actorId, projectId, capabilityId]
    );
    return rowCount === 1;
  }

  async listArchivedCapabilities(actorId: string, projectId: string): Promise<Capability[]> {
    const { rows } = await this.pool.query<Capability>(
      `SELECT c."id", c."projectId", c."name", c."title", c."headRevision"
       FROM "Capability" c WHERE c."projectId" = $2 AND c."archivedAt" IS NOT NULL
       AND EXISTS (${owner}) ORDER BY c."name", c."id"`,
      [actorId, projectId]
    );
    return rows;
  }

  async restoreCapability(
    actorId: string,
    projectId: string,
    capabilityId: string
  ): Promise<boolean> {
    const { rows } = await this.pool.query<{ restored: boolean }>(
      `WITH restored AS (
         UPDATE "Capability" SET "archivedAt" = NULL, "approvalEpoch" = "approvalEpoch" + 1
         WHERE "projectId" = $2 AND id = $3 AND "archivedAt" IS NOT NULL AND EXISTS (${owner})
         RETURNING id
       ), deactivated AS (
         DELETE FROM "ActiveDeployment" WHERE "projectId" = $2 AND "capabilityId" IN (SELECT id FROM restored)
       ), cleared_reviews AS (
         DELETE FROM "DeploymentReviewRequest" WHERE "projectId" = $2 AND "capabilityId" IN (SELECT id FROM restored)
       ) SELECT EXISTS (SELECT 1 FROM restored) AS restored`,
      [actorId, projectId, capabilityId]
    );
    return rows[0]?.restored === true;
  }

  async getRevision(
    actorId: string,
    projectId: string,
    capabilityId: string,
    revision: number,
    activeOnly = false
  ): Promise<Revision | undefined> {
    const { rows } = await this.pool.query<Revision>(
      `SELECT r.* FROM "CapabilityRevision" r
       JOIN "ProjectMembership" m ON m."projectId" = r."projectId"
       WHERE m."userId" = $1 AND r."projectId" = $2 AND r."capabilityId" = $3 AND r."revision" = $4
         AND ((NOT $5::boolean AND r."externalMcpPinId" IS NULL) OR EXISTS (
           SELECT 1 FROM "Capability" c
           WHERE c."projectId" = r."projectId" AND c."id" = r."capabilityId" AND c."archivedAt" IS NULL
         ))`,
      [actorId, projectId, capabilityId, revision, activeOnly]
    );
    return rows[0];
  }

  saveRevision(
    actorId: string,
    projectId: string,
    capabilityId: string,
    expectedRevision: number,
    graph: GraphDefinition
  ): Promise<SaveResult> {
    return this.saveSource(actorId, projectId, capabilityId, expectedRevision, {
      graph,
      externalMcpPinId: null,
    });
  }

  saveExternalRevision(
    actorId: string,
    projectId: string,
    capabilityId: string,
    expectedRevision: number,
    pinId: string
  ): Promise<SaveResult> {
    return this.saveSource(actorId, projectId, capabilityId, expectedRevision, {
      graph: null,
      externalMcpPinId: pinId,
    });
  }

  private async saveSource(
    actorId: string,
    projectId: string,
    capabilityId: string,
    expectedRevision: number,
    source: CapabilityRevisionSource
  ): Promise<SaveResult> {
    const requiredMembership = source.graph ? member : owner;
    const { rows } = await this.pool.query<{
      status: 'saved' | 'conflict' | 'not-found';
      revision:
        | (Omit<RevisionFields, 'createdAt'> & { createdAt: string } & CapabilityRevisionSource)
        | null;
    }>(
      `WITH eligible AS MATERIALIZED (
         SELECT 1 FROM (${requiredMembership}) AS membership
         WHERE $7::uuid IS NULL OR EXISTS (
           SELECT 1 FROM "ExternalMcpToolPin" WHERE "projectId" = $2 AND "id" = $7
         )
       ), updated AS (
         UPDATE "Capability" SET "headRevision" = "headRevision" + 1
         WHERE "projectId" = $2 AND "id" = $3 AND "archivedAt" IS NULL
           AND "headRevision" = $4 AND EXISTS (SELECT 1 FROM eligible)
           AND (($4 = 0 AND $7 IS NULL) OR EXISTS (
             SELECT 1 FROM "CapabilityRevision" r
             WHERE r."projectId" = $2 AND r."capabilityId" = $3 AND r."revision" = $4
               AND (r."externalMcpPinId" IS NULL) = ($7 IS NULL)
           ))
         RETURNING "projectId", "id", "headRevision"
       ), saved AS (
         INSERT INTO "CapabilityRevision"
           ("projectId", "capabilityId", "revision", "schemaVersion", "graph", "externalMcpPinId", "createdBy")
         SELECT "projectId", "id", "headRevision", $5,
           jsonb_set($6::jsonb, '{revision}', to_jsonb("headRevision")), $7, $1
         FROM updated RETURNING *
       )
       SELECT 'saved' AS status, row_to_json(saved) AS revision FROM saved
       UNION ALL
       SELECT CASE WHEN EXISTS (
         SELECT 1 FROM "Capability"
         WHERE "projectId" = $2 AND "id" = $3 AND "archivedAt" IS NULL
       ) AND EXISTS (SELECT 1 FROM eligible) THEN 'conflict' ELSE 'not-found' END, NULL
       WHERE NOT EXISTS (SELECT 1 FROM saved)`,
      [
        actorId,
        projectId,
        capabilityId,
        expectedRevision,
        source.graph?.schemaVersion ?? 1,
        source.graph ? JSON.stringify(source.graph) : null,
        source.externalMcpPinId,
      ]
    );
    const row = rows[0]!;
    if (row.status === 'saved' && row.revision) {
      return {
        status: 'saved',
        revision: { ...row.revision, createdAt: new Date(row.revision.createdAt) },
      };
    }
    return { status: row.status === 'conflict' ? 'conflict' : 'not-found' };
  }
}
