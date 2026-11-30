import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { CredentialIdentity, CredentialKeys, EncryptedCredential } from './keys.ts';

export { readCredentialKeys } from './keys.ts';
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
