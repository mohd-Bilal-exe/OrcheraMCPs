import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { ExternalToolSnapshot } from './index.ts';

export interface ToolPin {
  id: string;
  url: string;
  snapshot: ExternalToolSnapshot;
  credentialId: string | null;
  createdAt: Date;
}

const columns = '"id", "url", "snapshot", "credentialId", "createdAt"';
const owner = `SELECT 1 FROM "ProjectMembership"
  WHERE "userId" = $1 AND "projectId" = $2 AND "role" = 'owner'`;

export class ExternalMcpPins {
  private readonly pool: Pick<Pool, 'query'>;

  constructor(pool: Pick<Pool, 'query'>) {
    this.pool = pool;
  }

  async save(
    actor: string,
    projectId: string,
    url: string,
    snapshot: ExternalToolSnapshot,
    credentialId?: string
  ) {
    const { rows } = await this.pool.query<ToolPin>(
      `INSERT INTO "ExternalMcpToolPin"
         ("projectId", "id", "url", "fingerprint", "snapshot", "credentialId")
       SELECT $2, $3, $4, $5, $6, $7 FROM (${owner} FOR SHARE) AS membership
       ON CONFLICT ("projectId", "fingerprint") DO NOTHING
       RETURNING ${columns}`,
      [actor, projectId, randomUUID(), url, snapshot.fingerprint, snapshot, credentialId ?? null]
    );
    if (rows[0]) return rows[0];
    // A separate statement sees the winner of a concurrent insert after the unique check.
    const existing = await this.pool.query<ToolPin>(
      `SELECT ${columns} FROM "ExternalMcpToolPin"
       WHERE "projectId" = $2 AND "fingerprint" = $3 AND EXISTS (${owner})`,
      [actor, projectId, snapshot.fingerprint]
    );
    return existing.rows[0];
  }

  async get(actor: string, projectId: string, id: string) {
    return (await this.getMany(actor, projectId, [id]))[0];
  }

  async getMany(actor: string, projectId: string, ids: readonly string[]) {
    const { rows } = await this.pool.query<ToolPin>(
      `SELECT ${columns} FROM "ExternalMcpToolPin"
       WHERE "projectId" = $2 AND "id" = ANY($3::uuid[]) AND EXISTS (${owner})`,
      [actor, projectId, ids]
    );
    return rows;
  }

  /** Trusted policy and compiler callers must first check project membership. */
  async findPins(projectId: string, ids: readonly string[]) {
    const { rows } = await this.pool.query<ToolPin>(
      `SELECT ${columns} FROM "ExternalMcpToolPin" WHERE "projectId" = $1 AND id = ANY($2::uuid[])`,
      [projectId, ids]
    );
    return rows;
  }

  async listForMember(actor: string, projectId: string) {
    const { rows } = await this.pool.query<ToolPin>(
      `SELECT ${columns} FROM "ExternalMcpToolPin" WHERE "projectId" = $2 AND EXISTS (
        SELECT 1 FROM "ProjectMembership" WHERE "userId" = $1 AND "projectId" = $2
      ) ORDER BY "createdAt" DESC`,
      [actor, projectId]
    );
    return rows;
  }
}
