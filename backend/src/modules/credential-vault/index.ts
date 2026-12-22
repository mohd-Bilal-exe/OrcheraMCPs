import { randomUUID } from 'node:crypto';
import type { ResendGrantMember } from '@orchera/contracts';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { CredentialIdentity, CredentialKeys, EncryptedCredential } from './keys.ts';

export { readCredentialKeys, deriveRehearsalCredentialKeys } from './keys.ts';
export type { CredentialKeys } from './keys.ts';

export const credentialInputSchema = z.strictObject({
  kind: z.literal('https-bearer'),
  name: z.string().trim().min(1).max(120),
  origin: z
    .string()
    .max(512)
    .refine(value => {
      const url = URL.parse(value);
      return url?.protocol === 'https:' && url.origin === value;
    }),
  token: z
    .string()
    .min(1)
    .max(4096)
    .regex(/^[A-Za-z0-9._~+/-]+=*$/),
});

type CredentialInput = z.input<typeof credentialInputSchema>;
type CredentialMetadata = Omit<CredentialIdentity, 'projectId'> & {
  readonly name: string;
  readonly keyVersion: string;
};
type CredentialRow = CredentialIdentity & EncryptedCredential;

const ownedProject = `SELECT 1 FROM "ProjectMembership"
  WHERE "userId" = $1 AND "projectId" = $2 AND "role" = 'owner'`;
const metadata = `"id", "name", "kind", "origin", "keyVersion"`;

export class CredentialVault {
  private readonly pool: Pool;
  private readonly keys: CredentialKeys;

  constructor(pool: Pool, keys: CredentialKeys) {
    this.pool = pool;
    this.keys = keys;
  }

  async create(actorId: string, projectId: string, input: CredentialInput) {
    const { token, kind, name, origin } = credentialInputSchema.parse(input);
    const identity = { projectId: projectId.toLowerCase(), id: randomUUID(), kind, origin };
    const value = Buffer.from(token, 'ascii');
    try {
      const { keyVersion, nonce, ciphertext, tag } = this.keys.encrypt(identity, value);
      const { rows } = await this.pool.query<CredentialMetadata>(
        `INSERT INTO "ProjectCredential"
           ("projectId", "id", "name", "kind", "origin", "keyVersion", "nonce", "ciphertext", "tag")
         SELECT $2, $3, $4, $5, $6, $7, $8, $9, $10
         FROM (${ownedProject} FOR SHARE) AS membership
         RETURNING ${metadata}`,
        [
          actorId,
          identity.projectId,
          identity.id,
          name,
          kind,
          origin,
          keyVersion,
          nonce,
          ciphertext,
          tag,
        ]
      );
      return rows[0];
    } finally {
      value.fill(0);
    }
  }

  async list(actorId: string, projectId: string) {
    const { rows } = await this.pool.query<CredentialMetadata | { id: null }>(
      `SELECT ${metadata} FROM (${ownedProject}) AS membership
       LEFT JOIN "ProjectCredential" ON "projectId" = $2
       ORDER BY "name", "id"`,
      [actorId, projectId]
    );
    return rows.length ? rows.filter(row => row.id !== null) : undefined;
  }

  async revoke(actorId: string, projectId: string, id: string) {
    const { rowCount } = await this.pool.query(
      `DELETE FROM "ProjectCredential"
       WHERE "projectId" = $2 AND "id" = $3 AND EXISTS (${ownedProject} FOR SHARE)`,
      [actorId, projectId, id]
    );
    return rowCount === 1;
  }

  async rewrap(actorId: string, projectId: string, id: string) {
    const previous = await this.read(actorId, projectId, id);
    if (!previous) return 'missing';
    if (previous.keyVersion === this.keys.activeVersion) return 'unchanged';
    const value = this.keys.decrypt(previous, previous);
    try {
      const { keyVersion, nonce, ciphertext, tag } = this.keys.encrypt(previous, value);
      const { rowCount } = await this.pool.query(
        `UPDATE "ProjectCredential"
         SET "keyVersion" = $4, "nonce" = $5, "ciphertext" = $6, "tag" = $7
         WHERE "projectId" = $2 AND "id" = $3 AND "keyVersion" = $8 AND "nonce" = $9
           AND EXISTS (${ownedProject} FOR SHARE)`,
        [
          actorId,
          projectId,
          id,
          keyVersion,
          nonce,
          ciphertext,
          tag,
          previous.keyVersion,
          previous.nonce,
        ]
      );
      return rowCount === 1 ? 'updated' : 'conflict';
    } finally {
      value.fill(0);
    }
  }

  async resolveBearer(actorId: string, projectId: string, id: string, destination: URL) {
    if (destination.protocol !== 'https:' || destination.username || destination.password) return;
    const credential = await this.read(actorId, projectId, id, destination.origin);
    if (!credential) return;
    return this.decryptBearer(credential);
  }

  async setResendGrant(
    ownerId: string,
    projectId: string,
    capabilityId: string,
    memberId: string,
    enabled: boolean
  ) {
    const allowed = `SELECT c."projectId", c."id" AS "capabilityId", member."userId"
      FROM "Capability" c JOIN "ProjectMembership" member ON member."projectId" = c."projectId"
      WHERE c."projectId" = $2 AND c."id" = $3 AND c."archivedAt" IS NULL AND member."userId" = $4
        AND EXISTS (${ownedProject} FOR SHARE)
      FOR SHARE OF c, member`;
    const change = enabled
      ? `
      INSERT INTO "ResendCapabilityGrant" ("projectId", "capabilityId", "userId")
      SELECT * FROM allowed ON CONFLICT DO NOTHING`
      : `
      DELETE FROM "ResendCapabilityGrant" grant_row USING allowed
      WHERE grant_row."projectId" = allowed."projectId"
        AND grant_row."capabilityId" = allowed."capabilityId"
        AND grant_row."userId" = allowed."userId"`;
    const { rowCount } = await this.pool.query(
      `WITH allowed AS MATERIALIZED (${allowed}), changed AS (${change}) SELECT 1 FROM allowed`,
      [ownerId, projectId, capabilityId, memberId]
    );
    return rowCount === 1;
  }

  async listResendGrants(memberId: string, projectId: string) {
    const { rows } = await this.pool.query<{ capabilityId: string }>(
      `SELECT "capabilityId" FROM "ResendCapabilityGrant" WHERE "projectId" = $1 AND "userId" = $2`,
      [projectId, memberId]
    );
    return rows.map(row => row.capabilityId);
  }

  async listResendGrantMembers(ownerId: string, projectId: string, capabilityId: string) {
    const { rows } = await this.pool.query<ResendGrantMember>(
      `SELECT member."userId" AS "memberId", member."role",
              member."userId" = $1 AS "self", g."userId" IS NOT NULL AS "enabled"
       FROM "Capability" c
       JOIN "ProjectMembership" member ON member."projectId" = c."projectId"
       LEFT JOIN "ResendCapabilityGrant" g ON g."projectId" = c."projectId"
          AND g."capabilityId" = c."id" AND g."userId" = member."userId"
       WHERE c."projectId" = $2 AND c."id" = $3 AND c."archivedAt" IS NULL
         AND EXISTS (${ownedProject})
       ORDER BY "self" DESC, member."role", member."userId"`,
      [ownerId, projectId, capabilityId]
    );
    return rows.length ? rows : undefined;
  }

  async resolvePublishedResendBearer(scope: PublishedResendScope, id: string) {
    const credential = await this.readPublishedResendCredential(scope, id);
    return credential && this.decryptBearer(credential);
  }

  async hasPublishedResendCredential(scope: PublishedResendScope, id: string) {
    return Boolean(await this.readPublishedResendCredential(scope, id));
  }

  async resolvePublishedConnectionBearer(
    scope: PublishedResendScope,
    connectionId: string,
    id: string,
    destination: URL
  ) {
    if (destination.protocol !== 'https:' || destination.username || destination.password) return;
    const { rows } = await this.pool.query<CredentialRow>(
      `SELECT k.* FROM "ProjectCredential" k
       JOIN "ProjectConnection" connection ON connection."projectId" = k."projectId"
         AND connection."credentialId" = k.id AND connection.origin = k.origin
       JOIN "Project" p ON p.id = k."projectId"
       JOIN "McpExecutionGrant" g ON g."projectId" = p.id
       JOIN "ProjectMembership" m ON m."projectId" = g."projectId" AND m."userId" = g."userId"
       JOIN "Capability" c ON c."projectId" = g."projectId" AND c.id = g."capabilityId"
       JOIN "ActiveDeployment" a ON a."projectId" = c."projectId" AND a."capabilityId" = c.id
       JOIN "PublishedDeployment" d ON d."projectId" = a."projectId"
         AND d."capabilityId" = a."capabilityId" AND d.id = a."deploymentId"
       WHERE k."projectId" = $1 AND g."userId" = $2 AND g."capabilityId" = $3
         AND a."deploymentId" = $4 AND k.id = $5 AND connection.id = $6
         AND k.origin = $7 AND connection.status = 'approved'
         AND p."mcpEnabled" AND c."archivedAt" IS NULL
         AND (
           (connection.kind = 'https' AND EXISTS (
             SELECT 1 FROM jsonb_array_elements(d.artifact -> 'graph' -> 'nodes') node
             WHERE node ->> 'type' = 'https-request'
               AND lower(node -> 'config' ->> 'connectionId') = connection.id::text
               AND lower(node -> 'config' ->> 'credentialId') = k.id::text
               AND node -> 'config' ->> 'url' = connection.url
               AND node -> 'config' ->> 'method' = ANY(connection.operations)
           )) OR (connection.kind = 'external-mcp' AND (
             (d.artifact ->> 'type' = 'external-mcp'
               AND d.artifact -> 'pin' ->> 'url' = connection.url
               AND d.artifact -> 'pin' ->> 'credentialId' = k.id::text
               AND d.artifact -> 'pin' -> 'snapshot' ->> 'name' = ANY(connection.operations))
             OR EXISTS (
               SELECT 1 FROM jsonb_array_elements(d.artifact -> 'externalPins') pin
               WHERE pin ->> 'url' = connection.url AND pin ->> 'credentialId' = k.id::text
                 AND pin -> 'snapshot' ->> 'name' = ANY(connection.operations)
             )
           ))
         )`,
      [
        scope.projectId,
        scope.memberId,
        scope.capabilityId,
        scope.deploymentId,
        id,
        connectionId,
        destination.origin,
      ]
    );
    return rows[0] && this.decryptBearer(rows[0]);
  }

  private async readPublishedResendCredential(scope: PublishedResendScope, id: string) {
    const { rows } = await this.pool.query<CredentialRow>(
      `SELECT k.* FROM "ProjectCredential" k
       JOIN "ResendCapabilityGrant" g ON g."projectId" = k."projectId"
       JOIN "Capability" c ON c."projectId" = g."projectId" AND c."id" = g."capabilityId"
       JOIN "ActiveDeployment" a ON a."projectId" = g."projectId" AND a."capabilityId" = g."capabilityId"
       JOIN "PublishedDeployment" d ON d."projectId" = a."projectId"
          AND d."capabilityId" = a."capabilityId" AND d."id" = a."deploymentId"
       WHERE k."projectId" = $1 AND g."userId" = $2 AND g."capabilityId" = $3
         AND a."deploymentId" = $4 AND c."archivedAt" IS NULL AND k."id" = $5
         AND k."origin" = 'https://api.resend.com' AND k."kind" = 'https-bearer'
         AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(d."artifact" -> 'graph' -> 'nodes') AS node
           WHERE node ->> 'type' = 'resend-email'
             AND lower(node -> 'config' ->> 'credentialId') = k."id"::text
         )`,
      [scope.projectId, scope.memberId, scope.capabilityId, scope.deploymentId, id]
    );
    return rows[0];
  }

  private decryptBearer(credential: CredentialRow) {
    const value = this.keys.decrypt(credential, credential);
    try {
      return value.toString('ascii');
    } finally {
      value.fill(0);
    }
  }

  private async read(actorId: string, projectId: string, id: string, origin?: string) {
    const { rows } = await this.pool.query<CredentialRow>(
      `SELECT "projectId", "id", "kind", "origin", "keyVersion", "nonce", "ciphertext", "tag"
       FROM "ProjectCredential"
       WHERE "projectId" = $2 AND "id" = $3 AND ($4::text IS NULL OR "origin" = $4)
         AND EXISTS (${ownedProject})`,
      [actorId, projectId, id, origin ?? null]
    );
    return rows[0];
  }
}

export interface PublishedResendScope {
  projectId: string;
  memberId: string;
  capabilityId: string;
  deploymentId: string;
}
