import pg from 'pg';
import { z } from 'zod';
import { readExecutionConfig } from '../src/apps/execution-plane/auth.ts';
import { readManagementConfig } from '../src/apps/control-plane/management.ts';
import { importLegacyGrants, reconcileLegacyGrants } from '../src/modules/auth-migration/index.ts';

const grantKey = z.tuple([z.uuid(), z.string()]);

async function run() {
  const connectionString = process.env.AUTH_REHEARSAL_DATABASE_URL;
  if (!connectionString) throw new Error('Missing explicit rehearsal database');
  const args = process.argv.slice(2);
  const apply = args.length === 1 && args[0] === '--apply';
  if (args.length && !apply) throw new Error('Unknown command option');
  if (apply) {
    const database = new URL(connectionString);
    if (
      process.env.AUTH_PROOF_MODE !== 'test' ||
      process.env.NODE_ENV === 'production' ||
      !['postgres:', 'postgresql:'].includes(database.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname) ||
      database.pathname !== '/orchera_studio_rehearsal' ||
      database.search ||
      database.hash
    )
      throw new Error('Grant import requires the disposable Studio rehearsal database');
  }
  const env = { ...process.env, DATABASE_URL: connectionString };
  const execution = readExecutionConfig(env);
  const management = readManagementConfig(env);
  if (!execution && !management) throw new Error('Missing legacy configuration');

  const grants = [
    ...(execution
      ? Array.from(execution.grants).flatMap(([key, capabilityIds]) => {
          const [projectId, subject] = grantKey.parse(JSON.parse(key));
          return capabilityIds.map(capabilityId => ({
            kind: 'execution' as const,
            issuer: execution.issuer,
            projectId,
            subject,
            capabilityId,
          }));
        })
      : []),
    ...(management
      ? Array.from(management.allowed, key => {
          const [projectId, subject] = grantKey.parse(JSON.parse(key));
          return { kind: 'management' as const, issuer: management.issuer, projectId, subject };
        })
      : []),
  ];
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  try {
    if (apply) {
      const { mappings, exceptions, inserted } = await importLegacyGrants(pool, grants);
      console.log(
        JSON.stringify({ checked: grants.length, mapped: mappings.length, inserted, exceptions })
      );
      if (exceptions.length) process.exitCode = 1;
      return;
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      const { mappings, exceptions } = await reconcileLegacyGrants(client, grants);
      await client.query('COMMIT');
      console.log(
        JSON.stringify({ checked: grants.length, mapped: mappings.length, exceptions }, null, 2)
      );
      if (exceptions.length) process.exitCode = 1;
    } finally {
      client.release(true);
    }
  } finally {
    await pool.end();
  }
}

run().catch(() => {
  console.error(
    'Grant reconciliation failed. Check legacy MCP configuration and the migrated rehearsal database.'
  );
  process.exitCode = 1;
});
