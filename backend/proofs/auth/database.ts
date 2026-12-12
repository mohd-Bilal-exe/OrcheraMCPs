export const proofDatabaseName = 'orchera_auth_proof';
export const studioDatabaseName = 'orchera_studio_rehearsal';
export const sharedAuthSchema = 'orchera_auth';

function isDatabase(url: URL | null): url is URL {
  return Boolean(
    url &&
    ['postgres:', 'postgresql:'].includes(url.protocol) &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
    !url.hash
  );
}

export function readStudioDatabase(env: NodeJS.ProcessEnv) {
  const database = URL.parse(env.AUTH_STUDIO_REHEARSAL_DATABASE_URL ?? '');
  if (
    env.NODE_ENV === 'production' ||
    !['local', 'test', 'oauth'].includes(env.AUTH_PROOF_MODE ?? '') ||
    !isDatabase(database) ||
    database.pathname !== '/' + studioDatabaseName ||
    database.search
  )
    throw new Error('Studio rehearsal requires a disposable loopback database');
  return database.href;
}

export function readProofDatabase(env: NodeJS.ProcessEnv) {
  const database = URL.parse(env.AUTH_PROOF_DATABASE_URL ?? '');
  if (isDatabase(database)) {
    if (database.pathname === '/' + proofDatabaseName && !database.search)
      return { url: database.href, schema: 'public' as const };
    if (
      database.pathname === '/' + studioDatabaseName &&
      database.search === '?schema=' + sharedAuthSchema
    ) {
      const target = new URL(database);
      target.search = '';
      if (target.href === readStudioDatabase(env))
        return { url: target.href, schema: sharedAuthSchema };
    }
  }
  throw new Error('Invalid isolated authentication proof database');
}
