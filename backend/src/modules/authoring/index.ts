import { randomUUID } from 'node:crypto';
import type { GraphDefinition } from '@orchera/contracts';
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

interface Revision {
  projectId: string;
  capabilityId: string;
  revision: number;
  schemaVersion: number;
  graph: GraphDefinition;
  createdBy: string;
  createdAt: Date;
}

type SaveResult =
  | { status: 'saved'; revision: Revision }
  | { status: 'not-found' }
  | { status: 'conflict' };

// Write statements lock the membership row until the data operation finishes.
const member = `SELECT 1 FROM "ProjectMembership" m
  WHERE m."userId" = $1 AND m."projectId" = $2 FOR SHARE`;

export class AuthoringRepository {
  constructor(privatePool: Pool) {
    this.pool = privatePool;
  }

  private readonly pool: Pool;

  /** Call only with issuer and subject obtained from verified dashboard identity. */
  async ensureUser(issuer: string, subject: string): Promise<string> {
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO "User" ("id", "issuer", "subject") VALUES ($1, $2, $3)
       ON CONFLICT ("issuer", "subject") DO UPDATE SET "subject" = EXCLUDED."subject"
       RETURNING "id"`,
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
  async addEditor(actorId: string, projectId: string, userId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO "ProjectMembership" ("projectId", "userId", "role")
       SELECT $2, $3, 'editor' FROM "ProjectMembership" m
       WHERE m."userId" = $1 AND m."projectId" = $2 AND m."role" = 'owner'
       FOR SHARE ON CONFLICT DO NOTHING`,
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

  async getRevision(
    actorId: string,
    projectId: string,
    capabilityId: string,
    revision: number
  ): Promise<Revision | undefined> {
    const { rows } = await this.pool.query<Revision>(
      `SELECT r.* FROM "CapabilityRevision" r
       JOIN "ProjectMembership" m ON m."projectId" = r."projectId"
       WHERE m."userId" = $1 AND r."projectId" = $2 AND r."capabilityId" = $3 AND r."revision" = $4`,
      [actorId, projectId, capabilityId, revision]
    );
    return rows[0];
  }

  async saveRevision(
    actorId: string,
    projectId: string,
    capabilityId: string,
    expectedRevision: number,
    graph: GraphDefinition
  ): Promise<SaveResult> {
    const { rows } = await this.pool.query<{
      status: 'saved' | 'conflict' | 'not-found';
      revision: (Omit<Revision, 'createdAt'> & { createdAt: string }) | null;
    }>(
      `WITH membership AS MATERIALIZED (${member}), updated AS (
         UPDATE "Capability" SET "headRevision" = "headRevision" + 1
         WHERE "projectId" = $2 AND "id" = $3 AND "archivedAt" IS NULL
           AND "headRevision" = $4 AND EXISTS (SELECT 1 FROM membership)
         RETURNING "projectId", "id", "headRevision"
       ), saved AS (
         INSERT INTO "CapabilityRevision" ("projectId", "capabilityId", "revision", "schemaVersion", "graph", "createdBy")
         SELECT "projectId", "id", "headRevision", $5,
           jsonb_set($6::jsonb, '{revision}', to_jsonb("headRevision")), $1
         FROM updated RETURNING *
       )
       SELECT 'saved' AS status, row_to_json(saved) AS revision FROM saved
       UNION ALL
       SELECT CASE WHEN EXISTS (
         SELECT 1 FROM "Capability"
         WHERE "projectId" = $2 AND "id" = $3 AND "archivedAt" IS NULL
       ) AND EXISTS (SELECT 1 FROM membership) THEN 'conflict' ELSE 'not-found' END, NULL
       WHERE NOT EXISTS (SELECT 1 FROM saved)`,
      [
        actorId,
        projectId,
        capabilityId,
        expectedRevision,
        graph.schemaVersion,
        JSON.stringify(graph),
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
