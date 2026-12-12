import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';

interface ProfileSettings {
  name: string;
  enabled: boolean;
  capabilityIds: string[];
}

interface Profile extends ProfileSettings {
  id: string;
  projectId: string;
}

const columns = `f.id, f."projectId", f.name, f.enabled,
  ARRAY(SELECT t."capabilityId" FROM "CapabilityProfileTool" t
        WHERE t."projectId" = f."projectId" AND t."profileId" = f.id
        ORDER BY t."capabilityId") AS "capabilityIds"`;

export class CapabilityProfiles {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async list(projectId: string) {
    const { rows } = await this.pool.query<Profile>(
      `SELECT ${columns} FROM "CapabilityProfile" f WHERE f."projectId" = $1 ORDER BY f.name, f.id`,
      [projectId]
    );
    return rows;
  }

  async resolve(id: string) {
    const { rows } = await this.pool.query<Profile & { mcpEnabled: boolean }>(
      `SELECT ${columns}, p."mcpEnabled" FROM "CapabilityProfile" f
       JOIN "Project" p ON p.id = f."projectId" WHERE f.id = $1`,
      [id]
    );
    return rows[0];
  }

  async save(userId: string, projectId: string, input: ProfileSettings, profileId?: string) {
    const id = profileId ?? randomUUID();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const owner = await client.query(
        `SELECT 1 FROM "ProjectMembership"
         WHERE "projectId" = $1 AND "userId" = $2 AND role = 'owner' FOR SHARE`,
        [projectId, userId]
      );
      if (owner.rowCount !== 1) {
        await client.query('ROLLBACK');
        return 'not_found';
      }
      const capabilities = await client.query(
        `SELECT id FROM "Capability" WHERE "projectId" = $1 AND id = ANY($2::uuid[])
         AND "archivedAt" IS NULL FOR SHARE`,
        [projectId, input.capabilityIds]
      );
      if (capabilities.rowCount !== input.capabilityIds.length) {
        await client.query('ROLLBACK');
        return 'invalid_selection';
      }
      const updated = await client.query(
        profileId
          ? 'UPDATE "CapabilityProfile" SET name = $3, enabled = $4 WHERE id = $1 AND "projectId" = $2'
          : 'INSERT INTO "CapabilityProfile" (id, "projectId", name, enabled) VALUES ($1, $2, $3, $4)',
        [id, projectId, input.name, input.enabled]
      );
      if (updated.rowCount !== 1) {
        await client.query('ROLLBACK');
        return 'not_found';
      }
      await client.query(
        `DELETE FROM "CapabilityProfileTool" WHERE "projectId" = $1 AND "profileId" = $2
         AND NOT ("capabilityId" = ANY($3::uuid[]))`,
        [projectId, id, input.capabilityIds]
      );
      await client.query(
        `INSERT INTO "CapabilityProfileTool" ("projectId", "profileId", "capabilityId")
         SELECT $1, $2, selected FROM unnest($3::uuid[]) AS selected ON CONFLICT DO NOTHING`,
        [projectId, id, input.capabilityIds]
      );
      await client.query('COMMIT');
      return { id, projectId, ...input };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
