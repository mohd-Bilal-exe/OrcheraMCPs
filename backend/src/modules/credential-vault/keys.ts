import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { z } from 'zod';

const versionSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const keySchema = z.string().regex(/^[0-9a-fA-F]{64}$/);
const algorithm = 'aes-256-gcm';
const authTagLength = 16;

export interface CredentialIdentity {
  readonly projectId: string;
  readonly id: string;
  readonly kind: 'https-bearer' | 'database-connection';
  readonly origin: string;
}

export interface EncryptedCredential {
  readonly keyVersion: string;
  readonly nonce: Buffer;
  readonly ciphertext: Buffer;
  readonly tag: Buffer;
}

function authenticatedData(credential: CredentialIdentity, version: string) {
  return Buffer.from(
    JSON.stringify([
      'orchera-project-credential-v1',
      credential.projectId,
      credential.id,
      credential.kind,
      credential.origin,
      version,
    ])
  );
}

export class CredentialKeys {
  readonly activeVersion: string;
  private readonly keys: ReadonlyMap<string, KeyObject>;

  constructor(activeVersion: string, keys: ReadonlyMap<string, KeyObject>) {
    this.activeVersion = activeVersion;
    this.keys = keys;
  }

  private key(version: string) {
    const key = this.keys.get(version);
    if (!key) throw new Error('Credential encryption key unavailable');
    return key;
  }

  encrypt(identity: CredentialIdentity, value: Uint8Array): EncryptedCredential {
    const keyVersion = this.activeVersion;
    const nonce = randomBytes(12);
    const cipher = createCipheriv(algorithm, this.key(keyVersion), nonce, { authTagLength });
    cipher.setAAD(authenticatedData(identity, keyVersion));
    const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
    return { keyVersion, nonce, ciphertext, tag: cipher.getAuthTag() };
  }

  decrypt(identity: CredentialIdentity, value: EncryptedCredential): Buffer {
    const decipher = createDecipheriv(algorithm, this.key(value.keyVersion), value.nonce, {
      authTagLength,
    });
    decipher.setAAD(authenticatedData(identity, value.keyVersion));
    decipher.setAuthTag(value.tag);
    const bytes = decipher.update(value.ciphertext);
    try {
      return Buffer.concat([bytes, decipher.final()]);
    } finally {
      bytes.fill(0);
    }
  }
}

export function readCredentialKeys(env: NodeJS.ProcessEnv) {
  const { CREDENTIAL_VAULT_ACTIVE_KEY: activeVersion, CREDENTIAL_VAULT_KEYS: encoded } = env;
  if (!activeVersion && !encoded) return;

  let candidate: unknown;
  try {
    candidate = JSON.parse(encoded ?? '');
  } catch {
    throw new Error('CREDENTIAL_VAULT_KEYS must be a JSON object of versioned AES-256 keys');
  }
  const versions = z.record(versionSchema, keySchema).safeParse(candidate);
  if (
    !versions.success ||
    !versionSchema.safeParse(activeVersion).success ||
    !activeVersion ||
    !Object.hasOwn(versions.data, activeVersion)
  ) {
    throw new Error('Credential vault requires valid versioned AES-256 keys and an active version');
  }
  const entries = Object.entries(versions.data);
  if (new Set(entries.map(([, key]) => key.toLowerCase())).size !== entries.length) {
    throw new Error('Each credential key version must use distinct key material');
  }
  const keys = new Map(
    entries.map(([version, key]) => {
      const bytes = Buffer.from(key, 'hex');
      try {
        return [version, createSecretKey(bytes)] as const;
      } finally {
        bytes.fill(0);
      }
    })
  );
  return new CredentialKeys(activeVersion, keys);
}

/** A distinct vault key for the isolated combined installation's stable secret. */
export function deriveRehearsalCredentialKeys(installationSecret: string) {
  const version = 'rehearsal-v1';
  const key = Buffer.from(
    hkdfSync('sha256', installationSecret, '', 'orchera-project-vault-v1', 32)
  );
  try {
    return new CredentialKeys(version, new Map([[version, createSecretKey(key)]]));
  } finally {
    key.fill(0);
  }
}
