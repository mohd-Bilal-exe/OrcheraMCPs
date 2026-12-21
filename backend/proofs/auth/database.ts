export const proofDatabaseName = 'orchera_auth_proof';
export const studioDatabaseName = 'orchera_studio_rehearsal';
export const sharedAuthSchema = 'orchera_auth';

function isDatabase(url: URL | null, env: NodeJS.ProcessEnv): url is URL {
  if (!url || env.AUTH_PROOF_CONTAINER !== '1') return false;
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hash) return false;
  if (env.RENDER !== 'true') return url.hostname === 'postgres';
  return (
    env.AUTH_PROOF_MODE === 'oauth' &&
    /^dpg-[a-z0-9]+-[a-z]$/.test(url.hostname) &&
    url.pathname === '/' + studioDatabaseName &&
    Boolean(url.username && url.password)
  );
}

export function readStudioDatabase(env: NodeJS.ProcessEnv) {
  const database = URL.parse(env.AUTH_STUDIO_REHEARSAL_DATABASE_URL ?? '');
  if (
    env.NODE_ENV === 'production' ||
    !['local', 'test', 'oauth'].includes(env.AUTH_PROOF_MODE ?? '') ||
    !isDatabase(database, env) ||
    database.pathname !== '/' + studioDatabaseName ||
    database.search
  )
    throw new Error('Studio rehearsal requires the isolated proof database');
  return database.href;
}

export function readProofDatabase(env: NodeJS.ProcessEnv) {
  const database = URL.parse(env.AUTH_PROOF_DATABASE_URL ?? '');
  if (isDatabase(database, env)) {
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
