import type { Pool } from 'pg';

export class McpGrants {
  private readonly database: Pick<Pool, 'query'>;

  constructor(database: Pick<Pool, 'query'>) {
    this.database = database;
  }

  async listExecution(projectId: string, userId: string) {
    const { rows } = await this.database.query<{ capabilityId: string }>(
      `SELECT g."capabilityId" FROM "McpExecutionGrant" g
       JOIN "Capability" c ON c."projectId" = g."projectId" AND c."id" = g."capabilityId"
       WHERE g."projectId" = $1 AND g."userId" = $2 AND c."archivedAt" IS NULL
       ORDER BY g."capabilityId"`,
      [projectId, userId]
    );
    return rows.map(row => row.capabilityId);
  }

  async hasManagement(projectId: string, userId: string) {
    const { rowCount } = await this.database.query(
      'SELECT 1 FROM "McpManagementGrant" WHERE "projectId" = $1 AND "userId" = $2',
      [projectId, userId]
    );
    return rowCount === 1;
  }

  async listForOwner(projectId: string, actorId: string) {
    const { rows } = await this.database.query<{
      userId: string;
      role: 'owner' | 'editor';
      isSelf: boolean;
      execution: string[];
      management: boolean;
    }>(
      `SELECT m."userId", m.role, m."userId" = $2 AS "isSelf",
         ARRAY(SELECT g."capabilityId" FROM "McpExecutionGrant" g
               JOIN "Capability" c ON c."projectId" = g."projectId" AND c.id = g."capabilityId"
               WHERE g."projectId" = m."projectId" AND g."userId" = m."userId"
                 AND c."archivedAt" IS NULL ORDER BY g."capabilityId") AS execution,
         EXISTS (SELECT 1 FROM "McpManagementGrant" g
                 WHERE g."projectId" = m."projectId" AND g."userId" = m."userId") AS management
       FROM "ProjectMembership" m
       WHERE m."projectId" = $1 AND EXISTS (
         SELECT 1 FROM "ProjectMembership" owner
         WHERE owner."projectId" = $1 AND owner."userId" = $2 AND owner.role = 'owner'
       )
       ORDER BY "isSelf" DESC, m.role, m."userId"`,
      [projectId, actorId]
    );
    return rows;
  }

  async setGrant(
    projectId: string,
    actorId: string,
    userId: string,
    enabled: boolean,
    capabilityId?: string
  ) {
    const member = `SELECT m."projectId", m."userId" FROM "ProjectMembership" m
      JOIN "ProjectMembership" owner ON owner."projectId" = m."projectId"
      WHERE m."projectId" = $1 AND owner."userId" = $2 AND owner.role = 'owner' AND m."userId" = $3
      FOR SHARE OF owner, m`;
    const fields = capabilityId ? '"projectId", "userId", "capabilityId"' : '"projectId", "userId"';
    const table = capabilityId ? '"McpExecutionGrant"' : '"McpManagementGrant"';
    const allowed = capabilityId
      ? `SELECT m.*, c.id AS "capabilityId" FROM member m
         JOIN "Capability" c ON c."projectId" = m."projectId"
         WHERE c.id = $4 AND (c."archivedAt" IS NULL OR NOT $5::boolean) FOR SHARE OF c`
      : 'SELECT * FROM member';
    const change = enabled
      ? `INSERT INTO ${table} (${fields}) SELECT ${fields} FROM allowed ON CONFLICT DO NOTHING`
      : `DELETE FROM ${table} g USING allowed a
         WHERE g."projectId" = a."projectId" AND g."userId" = a."userId"
         ${capabilityId ? 'AND g."capabilityId" = a."capabilityId"' : ''}`;
    const { rows } = await this.database.query<{ allowed: boolean }>(
      `WITH member AS (${member}), allowed AS (${allowed}), changed AS (${change})
       SELECT EXISTS (SELECT 1 FROM allowed) AS allowed`,
      capabilityId
        ? [projectId, actorId, userId, capabilityId, enabled]
        : [projectId, actorId, userId]
    );
    return rows[0]?.allowed === true;
  }
}
