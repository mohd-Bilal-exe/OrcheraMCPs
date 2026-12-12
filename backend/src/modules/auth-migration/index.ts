import type { Pool } from 'pg';

type LegacyGrant = {
  issuer: string;
  subject: string;
  projectId: string;
} & ({ kind: 'execution'; capabilityId: string } | { kind: 'management'; capabilityId?: never });

type GrantMapping = {
  projectId: string;
  userId: string;
} & ({ kind: 'execution'; capabilityId: string } | { kind: 'management' });

export async function reconcileLegacyGrants(
  database: Pick<Pool, 'query'>,
  grants: readonly LegacyGrant[]
) {
  const { rows } = await database.query<{
    ordinal: number;
    userId: string | null;
    issue:
      | 'identity_missing'
      | 'membership_missing'
      | 'capability_missing'
      | 'capability_archived'
      | null;
  }>(
    `SELECT g.ordinal, i."userId", CASE
       WHEN i."userId" IS NULL THEN 'identity_missing'
       WHEN m."userId" IS NULL THEN 'membership_missing'
       WHEN g."capabilityId" IS NOT NULL AND c."id" IS NULL THEN 'capability_missing'
       WHEN c."archivedAt" IS NOT NULL THEN 'capability_archived'
       ELSE NULL END AS issue
     FROM jsonb_to_recordset($1::jsonb) AS g(
       ordinal integer, issuer text, subject text, "projectId" uuid, "capabilityId" uuid
     )
     LEFT JOIN "UserIdentity" i ON i."issuer" = g.issuer AND i."subject" = g.subject
     LEFT JOIN "ProjectMembership" m ON m."projectId" = g."projectId" AND m."userId" = i."userId"
     LEFT JOIN "Capability" c ON c."projectId" = g."projectId" AND c."id" = g."capabilityId"
     ORDER BY g.ordinal`,
    [JSON.stringify(grants.map((grant, ordinal) => ({ ...grant, ordinal })))]
  );
  const mappings: GrantMapping[] = [];
  const exceptions = [];
  for (const { ordinal, userId, issue } of rows) {
    const { kind, projectId, capabilityId } = grants[ordinal]!;
    if (issue) exceptions.push({ kind, projectId, capabilityId, ordinal: ordinal + 1, issue });
    else if (userId) {
      mappings.push(
        kind === 'execution'
          ? { kind, projectId, capabilityId, userId }
          : { kind, projectId, userId }
      );
    }
  }
  return { mappings, exceptions };
}

export async function importLegacyGrants(
  database: Pick<Pool, 'connect'>,
  grants: readonly LegacyGrant[]
) {
  const client = await database.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    const result = await reconcileLegacyGrants(client, grants);
    let inserted = 0;
    if (!result.exceptions.length && result.mappings.length) {
      const { rows } = await client.query<{ inserted: number }>(
        `WITH mapped AS (
           SELECT * FROM jsonb_to_recordset($1::jsonb)
             AS g(kind text, "projectId" uuid, "userId" uuid, "capabilityId" uuid)
         ), execution AS (
           INSERT INTO "McpExecutionGrant" ("projectId", "userId", "capabilityId")
           SELECT "projectId", "userId", "capabilityId" FROM mapped WHERE kind = 'execution'
           ON CONFLICT DO NOTHING RETURNING 1
         ), management AS (
           INSERT INTO "McpManagementGrant" ("projectId", "userId")
           SELECT "projectId", "userId" FROM mapped WHERE kind = 'management'
           ON CONFLICT DO NOTHING RETURNING 1
         )
         SELECT ((SELECT count(*) FROM execution) + (SELECT count(*) FROM management))::int AS inserted`,
        [JSON.stringify(result.mappings)]
      );
      inserted = rows[0]!.inserted;
    }
    await client.query('COMMIT');
    return { ...result, inserted };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
