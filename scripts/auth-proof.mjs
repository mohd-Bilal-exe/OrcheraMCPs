import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import {
  proofDatabaseName,
  sharedAuthSchema,
  studioDatabaseName,
} from '../backend/proofs/auth/database.ts';
import {
  managedDatabaseTargets,
  managedDatabaseUrl,
  prepareManagedDatabases,
} from '../backend/proofs/auth/managed-database.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const path = resolve(root, process.env.AUTH_PROOF_ENV_FILE ?? '.env.auth-proof');
const proof = 'backend/proofs/auth';
const [command, ...options] = process.argv.slice(2);
if (
  !['start', 'setup', 'serve', 'resource', 'activity', 'revoke-access', 'staging-link'].includes(
    command
  )
)
  throw new Error('Use start, setup, serve, resource, activity, revoke-access, or staging-link');
const initial = existsSync(path);
if (initial) process.loadEnvFile(path);
const saved = initial ? parseEnv(readFileSync(path, 'utf8')) : {};
const generateSecret = () => randomBytes(32).toString('base64url');
const managed =
  process.env.AUTH_PROOF_MANAGED_DATABASE === '1' ||
  !(process.env.AUTH_PROOF_DATABASE_URL || process.env.AUTH_STUDIO_REHEARSAL_DATABASE_URL);
const preparing = command === 'start' || command === 'setup';
const studioRequested = options.includes('--studio');
if (studioRequested && !preparing) throw new Error('Use --studio with start or setup');
const args = options.filter(option => option !== '--studio');
const studio =
  studioRequested ||
  process.env.AUTH_STUDIO_REHEARSAL === '1' ||
  Boolean(process.env.AUTH_STUDIO_REHEARSAL_DATABASE_URL);
const additions = {};
if (preparing) {
  const set = (key, value) => {
    if (process.env[key] === undefined) {
      const initialValue = typeof value === 'function' ? value() : value;
      if (initialValue === undefined) return;
      process.env[key] = initialValue;
    }
    if (saved[key] === undefined) additions[key] = process.env[key];
  };
  set('AUTH_PROOF_MODE', 'local');
  set('AUTH_PROOF_PORT', '3010');
  set('AUTH_PROOF_ORIGIN', `http://127.0.0.1:${process.env.AUTH_PROOF_PORT}`);
  set('AUTH_PROOF_SECRET', generateSecret);
  set('AUTH_PROOF_INTROSPECTION_SECRET', generateSecret);
  if (managed) {
    set('AUTH_PROOF_MANAGED_DATABASE', '1');
    set('AUTH_PROOF_POSTGRES_PASSWORD', generateSecret);
  }
  const managedUrl = name => managedDatabaseUrl(process.env.AUTH_PROOF_POSTGRES_PASSWORD, name);
  if (studio) {
    const suggested = managed ? managedUrl(studioDatabaseName) : undefined;
    set('AUTH_STUDIO_REHEARSAL_DATABASE_URL', suggested);
    const studioDatabase = URL.parse(process.env.AUTH_STUDIO_REHEARSAL_DATABASE_URL ?? '');
    if (!studioDatabase)
      throw new Error(
        'Configure AUTH_STUDIO_REHEARSAL_DATABASE_URL for an existing PostgreSQL server'
      );
    studioDatabase.searchParams.set('schema', sharedAuthSchema);
    set('AUTH_PROOF_DATABASE_URL', studioDatabase.href);
  } else set('AUTH_PROOF_DATABASE_URL', () => managedUrl(proofDatabaseName));
}

function run(executable, argv, env = process.env) {
  const result = spawnSync(executable, argv, {
    cwd: root,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (executable === 'docker' && result.error?.code === 'ENOENT')
    throw new Error(
      'Managed proof setup requires Docker Compose. To use an existing loopback PostgreSQL database, configure an unmanaged proof environment file.'
    );
  if (result.status !== 0)
    throw new Error(`${executable} failed${result.error ? ` (${result.error.code})` : ''}`);
}

if (preparing) {
  const targets = managed ? managedDatabaseTargets(process.env) : undefined;
  const prisma = 'backend/node_modules/prisma/build/index.js';
  const prismaConfig = `${proof}/prisma.config.ts`;
  run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/contracts']);
  run(process.execPath, [prisma, 'generate', '--config', prismaConfig]);
  run(process.execPath, [
    '--input-type=module',
    '-e',
    `import {readConfig} from './${proof}/config.ts'; import {readStudioDatabase} from './${proof}/database.ts'; import {studioFrontendOrigin} from './${proof}/studio-frontend.ts'; const config = readConfig(process.env); if (config.includeManagement) { readStudioDatabase(process.env); studioFrontendOrigin(process.env, config); }`,
  ]);
  if (Object.keys(additions).length) {
    writeFileSync(
      path,
      '\n' +
        Object.entries(additions)
          .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
          .join('\n') +
        '\n',
      { flag: initial ? 'a' : 'wx', mode: 0o600 }
    );
  }
  if (targets) {
    run('docker', [
      'compose',
      '-p',
      'orchera-auth-proof',
      '-f',
      `${proof}/compose.yaml`,
      'up',
      '-d',
      '--wait',
    ]);
    await prepareManagedDatabases(targets);
  }
  run(process.execPath, [prisma, 'migrate', 'deploy', '--config', prismaConfig]);
  if (studio) {
    run(process.execPath, [prisma, 'migrate', 'deploy', '--config', 'backend/prisma.config.ts'], {
      ...process.env,
      DATABASE_URL: process.env.AUTH_STUDIO_REHEARSAL_DATABASE_URL,
    });
  }
}
if (command === 'staging-link') run(process.execPath, [`${proof}/stage-rehearsal.ts`, ...args]);
else run(process.execPath, [`${proof}/run.ts`, command, ...args]);
