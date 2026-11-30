import { expect, it } from 'vitest';
import { readCredentialKeys } from '../src/modules/credential-vault/index.ts';

const firstKey = 'ab'.repeat(32);
const nextKey = 'cd'.repeat(32);

it('requires independent keys and a configured active version without including keys in errors', () => {
  expect(readCredentialKeys({})).toBeUndefined();
  const parse = (active: string, keyring: Record<string, string>) =>
    readCredentialKeys({
      CREDENTIAL_VAULT_ACTIVE_KEY: active,
      CREDENTIAL_VAULT_KEYS: JSON.stringify(keyring),
    });
  expect(() => parse('unknown', { one: firstKey })).toThrow(/active version/);
  expect(() => parse('one', { one: firstKey, two: firstKey.toUpperCase() })).toThrow(
    'Each credential key version must use distinct key material'
  );
  expect(() => parse('one', { one: 'bad-key' })).toThrow(
    'Credential vault requires valid versioned AES-256 keys and an active version'
  );
});

it('authenticates the credential identity, project, destination and key version', () => {
  const keys = readCredentialKeys({
    CREDENTIAL_VAULT_ACTIVE_KEY: 'one',
    CREDENTIAL_VAULT_KEYS: JSON.stringify({ one: firstKey, two: nextKey }),
  })!;
  const identity = {
    id: 'credential',
    projectId: 'project',
    origin: 'https://upstream.example.test',
    kind: 'https-bearer',
  } as const;
  const value = Buffer.from('synthetic-token');
  const encrypted = keys.encrypt(identity, value);
  expect(keys.decrypt(identity, encrypted)).toEqual(value);
  expect(keys.encrypt(identity, value).nonce).not.toEqual(encrypted.nonce);
  expect(() => keys.decrypt({ ...identity, projectId: 'other' }, encrypted)).toThrow();
  expect(() => keys.decrypt({ ...identity, id: 'other' }, encrypted)).toThrow();
  expect(() =>
    keys.decrypt({ ...identity, origin: 'https://other.example.test' }, encrypted)
  ).toThrow();
  expect(() => keys.decrypt(identity, { ...encrypted, keyVersion: 'two' })).toThrow();
});
