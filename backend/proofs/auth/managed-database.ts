import { Client } from 'pg';
import { proofDatabaseName, sharedAuthSchema, studioDatabaseName } from './database.ts';

export function managedDatabaseUrl(password: string, name: string) {
  return `postgresql://orchera:${encodeURIComponent(password)}@127.0.0.1:55437/${name}`;
}

export function managedDatabaseTargets(env: NodeJS.ProcessEnv) {
  const password = env.AUTH_PROOF_POSTGRES_PASSWORD;
  if (!password) throw new Error('Set the managed proof PostgreSQL password');
  const url = (name: string) => managedDatabaseUrl(password, name);
  const studioUrl = env.AUTH_STUDIO_REHEARSAL_DATABASE_URL;
  const proofUrl = env.AUTH_PROOF_DATABASE_URL;
  const usesSharedDatabase = proofUrl === `${url(studioDatabaseName)}?schema=${sharedAuthSchema}`;
  if (
    (studioUrl && studioUrl !== url(studioDatabaseName)) ||
    (usesSharedDatabase && !studioUrl) ||
    (!usesSharedDatabase && proofUrl !== url(proofDatabaseName))
  )
    throw new Error(
      'Managed proof URLs must match the Compose service. Use unmanaged setup for existing PostgreSQL.'
    );
  return {
    maintenanceUrl: url('postgres'),
    createStudio: Boolean(studioUrl),
    createStandalone: !usesSharedDatabase,
  };
}

export async function prepareManagedDatabases(targets: ReturnType<typeof managedDatabaseTargets>) {
  const client = new Client({
    connectionString: targets.maintenanceUrl,
    connectionTimeoutMillis: 5000,
  });
  try {
    await client.connect();
    await client.query("SELECT pg_advisory_lock(hashtext('orchera-auth-proof-databases'))");
    const { rows } = await client.query<{ datname: string }>(
      'SELECT datname FROM pg_database WHERE datname IN ($1, $2)',
      [proofDatabaseName, studioDatabaseName]
    );
    const existing = new Set(rows.map(row => row.datname));
    if (targets.createStudio && !existing.has(studioDatabaseName))
      await client.query('CREATE DATABASE orchera_studio_rehearsal');
    if (targets.createStandalone && !existing.has(proofDatabaseName))
      await client.query('CREATE DATABASE orchera_auth_proof');
  } finally {
    await client.end();
  }
}
