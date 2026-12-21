import { describe, expect, it } from 'vitest';
import { readProofDatabase } from '../proofs/auth/database.ts';

const internal = 'postgresql://test:test@dpg-fixture-a/orchera_studio_rehearsal';

function settings(base: string) {
  return {
    RENDER: 'true',
    AUTH_PROOF_CONTAINER: '1',
    AUTH_PROOF_MODE: 'oauth',
    AUTH_STUDIO_REHEARSAL_DATABASE_URL: base,
    AUTH_PROOF_DATABASE_URL: base + '?schema=orchera_auth',
  };
}

describe('Render rehearsal database', () => {
  it('shares the dedicated internal database across Studio and the auth schema', () => {
    expect(readProofDatabase(settings(internal))).toEqual({
      url: internal,
      schema: 'orchera_auth',
    });
  });

  it.each([
    internal.replace('dpg-fixture-a', 'dpg-fixture-a.example.com'),
    internal.replace('orchera_studio_rehearsal', 'production'),
    internal.replace('postgresql:', 'https:'),
    internal + '?schema=public',
  ])('rejects an unsupported Render target', base => {
    expect(() => readProofDatabase(settings(base))).toThrow();
  });

  it('requires Render container OAuth mode and matching Studio credentials', () => {
    for (const change of [
      { RENDER: 'false' },
      { AUTH_PROOF_CONTAINER: '0' },
      { AUTH_PROOF_MODE: 'test' },
      { AUTH_STUDIO_REHEARSAL_DATABASE_URL: internal.replace('dpg-fixture-a', 'dpg-another-a') },
    ])
      expect(() => readProofDatabase({ ...settings(internal), ...change })).toThrow();
  });
});
