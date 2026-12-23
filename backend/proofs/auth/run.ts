import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { symmetricDecrypt } from 'better-auth/crypto';
import { z } from 'zod';
import { readClientActivity, revokeClientAccess } from './activity.ts';
import { buildProofApp } from './app.ts';
import { introspectionClient, openProof, readConfig } from './config.ts';
import {
  bootstrap,
  initialProject,
  recoverAdministrator,
  resourceUrl,
  setResource,
} from './domain.ts';
import { sharedAuthSchema } from './database.ts';
import {
  buildStudioFrontend,
  registerStudioFrontend,
  runStudioFrontend,
  studioFrontendOrigin,
} from './studio-frontend.ts';
import {
  initializeStudioAdmin,
  openStudioRehearsal,
  registerStudioRehearsal,
} from './studio-rehearsal.ts';

const [command, kind, rawId, rawProjectId] = process.argv.slice(2);
const renderStart = command === 'render-start';
if (renderStart) {
  const env = process.env;
  const origin = URL.parse(env.RENDER_EXTERNAL_URL ?? '');
  if (env.RENDER !== 'true' || origin?.protocol !== 'https:' || origin.href !== origin.origin + '/')
    throw new Error('Render startup requires the assigned public HTTPS service URL');
  env.AUTH_PROOF_ORIGIN = origin.origin;
  env.AUTH_PROOF_MODE = 'oauth';
  env.AUTH_PROOF_PORT = env.PORT ?? '3010';
  env.AUTH_STUDIO_REHEARSAL_DATABASE_URL = env.DATABASE_URL ?? '';
  env.AUTH_PROOF_DATABASE_URL =
    env.AUTH_STUDIO_REHEARSAL_DATABASE_URL + '?schema=' + sharedAuthSchema;
}
const config = readConfig(process.env);
const container = process.env.AUTH_PROOF_CONTAINER === '1';
const { auth, db } = openProof(config);
const studioOrigin = config.includeManagement
  ? studioFrontendOrigin(process.env, config)
  : undefined;

async function verifySetup() {
  const identity = await db.identity.findFirst({
    where: { issuer: config.issuer, user: { admin: true } },
  });
  const client = await db.oauthClient.findUnique({ where: { clientId: introspectionClient } });
  const context = await auth.$context;
  const matches =
    client?.clientSecret &&
    (await symmetricDecrypt({ key: context.secretConfig, data: client.clientSecret }).catch(
      () => undefined
    )) === config.clientSecret;
  if (!identity || !matches)
    throw new Error('Proof issuer or secrets differ from the initialized database');
}

async function promptForAdmin() {
  if (!process.stdin.isTTY)
    throw new Error('Administrator bootstrap requires an interactive terminal');
  let hidden = false;
  const output = new Writable({
    write(chunk, _, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const prompt = createInterface({ input: process.stdin, output, terminal: true });
  try {
    const email = z
      .email()
      .parse((await prompt.question('Administrator email: ')).trim().toLowerCase());
    process.stdout.write('Administrator password (12–128 characters): ');
    hidden = true;
    const password = await prompt.question('');
    process.stdout.write('\nRepeat password: ');
    if (password !== (await prompt.question(''))) throw new Error('Passwords differ');
    await bootstrap(db, auth, config, email, password);
  } finally {
    prompt.close();
    process.stdout.write('\n');
  }
}

async function setup() {
  const recover = renderStart && process.env.AUTH_RECOVER_ADMIN === 'true';
  if (!(await db.bootstrap.findUnique({ where: { id: 1 } }))) {
    if (recover) throw new Error('Administrator recovery requires an initialized database');
    if (renderStart) {
      const email = process.env.AUTH_BOOTSTRAP_EMAIL?.trim().toLowerCase();
      const password = process.env.AUTH_BOOTSTRAP_PASSWORD;
      if (!z.email().safeParse(email).success || !email || !password)
        throw new Error(
          'Set AUTH_BOOTSTRAP_EMAIL and AUTH_BOOTSTRAP_PASSWORD for the first deploy'
        );
      await bootstrap(db, auth, config, email, password);
    } else await promptForAdmin();
  }
  await verifySetup();
  if (recover) {
    const email = process.env.AUTH_BOOTSTRAP_EMAIL?.trim().toLowerCase();
    const password = process.env.AUTH_BOOTSTRAP_PASSWORD;
    if (!email || !z.email().safeParse(email).success || !password)
      throw new Error(
        'Set AUTH_BOOTSTRAP_EMAIL and AUTH_BOOTSTRAP_PASSWORD for administrator recovery'
      );
    const changed = await recoverAdministrator(db, auth, config, email, password);
    console.log(
      changed
        ? 'Administrator credentials recovered. Remove AUTH_RECOVER_ADMIN after successful sign-in.'
        : 'Administrator credentials already match. Remove AUTH_RECOVER_ADMIN after successful sign-in.'
    );
  }
  if (!studioOrigin && !(await db.resource.findUnique({ where: { id: initialProject } }))) {
    await setResource(db, config, 'projects', initialProject, initialProject, true);
  }
}

try {
  if (renderStart || command === 'start' || command === 'serve') {
    if (renderStart) {
      // Both URLs and the public issuer have passed readConfig before either migration.
      for (const path of ['backend/prisma.config.ts', 'backend/proofs/auth/prisma.config.ts']) {
        execFileSync(
          process.execPath,
          ['backend/node_modules/prisma/build/index.js', 'migrate', 'deploy', '--config', path],
          { stdio: 'inherit' }
        );
      }
    }
    if (command === 'start' || renderStart) await setup();
    else if (!(await db.bootstrap.findUnique({ where: { id: 1 } })))
      throw new Error('Run proof setup first');
    else await verifySetup();
    if (command === 'start' && studioOrigin && !container)
      await buildStudioFrontend(config, studioOrigin);
    const pool = studioOrigin ? openStudioRehearsal(process.env) : undefined;
    try {
      if (pool) await initializeStudioAdmin(pool, db, config);
    } catch (error) {
      await pool?.end();
      throw error;
    }
    const app = buildProofApp(
      db,
      auth,
      config,
      undefined,
      pool && studioOrigin
        ? server => {
            registerStudioRehearsal(server, pool, db, auth, config);
            registerStudioFrontend(server, studioOrigin);
          }
        : undefined,
      Boolean(studioOrigin)
    );
    app.addHook('onClose', async () => db.$disconnect());
    if (pool) app.addHook('onClose', () => pool.end());
    let frontend: ReturnType<typeof runStudioFrontend> | undefined;
    app.addHook('onClose', async () => {
      frontend?.kill();
    });
    for (const signal of ['SIGINT', 'SIGTERM'] as const)
      process.once(signal, () => void app.close());
    try {
      await app.listen({ host: container ? '0.0.0.0' : '127.0.0.1', port: config.port });
      if (studioOrigin) {
        const child = runStudioFrontend(config, studioOrigin, 'start');
        frontend = child;
        let failed = false;
        child.once('error', () => {
          failed = true;
        });
        child.once('exit', () => {
          failed = true;
          if (!child.killed) {
            process.exitCode = 1;
            void app.close();
          }
        });
        const endpoint = new URL('/studio', studioOrigin);
        const deadline = Date.now() + 20_000;
        let ready = false;
        while (!failed && Date.now() < deadline && !ready) {
          ready = await fetch(endpoint, { signal: AbortSignal.timeout(1000) })
            .then(async response => {
              await response.body?.cancel();
              return response.ok;
            })
            .catch(() => false);
          if (!ready) await delay(250);
        }
        if (!ready) throw new Error('Studio frontend did not become ready');
        console.log(`Studio ${config.origin.origin}/studio`);
      } else {
        console.log(`Dashboard ${config.origin.origin}/sign-in`);
        console.log(`MCP endpoint ${resourceUrl(config, 'projects', initialProject)}`);
      }
    } catch (error) {
      await app.close();
      throw error;
    }
  } else {
    if (command === 'setup') {
      await setup();
      if (studioOrigin) {
        const pool = openStudioRehearsal(process.env);
        try {
          await initializeStudioAdmin(pool, db, config);
          if (!container) await buildStudioFrontend(config, studioOrigin);
        } finally {
          await pool.end();
        }
      } else console.log(`MCP endpoint ${resourceUrl(config, 'projects', initialProject)}`);
    } else if (command === 'resource' && (kind === 'projects' || kind === 'profiles')) {
      await verifySetup();
      const id = z.uuid().parse(rawId).toLowerCase();
      const parent = kind === 'projects' ? id : z.uuid().parse(rawProjectId).toLowerCase();
      console.log(
        await setResource(db, config, kind, id, parent, !process.argv.includes('--disable'))
      );
    } else if (
      (command === 'activity' || command === 'revoke-access') &&
      (kind === 'projects' || kind === 'profiles')
    ) {
      await verifySetup();
      const id = z.uuid().parse(rawId).toLowerCase();
      const client = z.url({ protocol: /^https$/ }).parse(rawProjectId);
      const resource = await db.resource.findFirst({ where: { id, kind } });
      if (!resource) throw new Error('Unknown proof resource');
      const audience = resourceUrl(config, kind, id);
      const result =
        command === 'activity'
          ? await readClientActivity(db, client, audience)
          : { revokedAccess: await revokeClientAccess(db, client, audience) };
      console.log(JSON.stringify(result));
    } else
      throw new Error(
        'Use start, setup, serve, resource projects|profiles <uuid> [parent uuid] [--disable], or activity|revoke-access projects|profiles <uuid> <CIMD client URL>'
      );
    await db.$disconnect();
  }
} catch (error) {
  await db.$disconnect();
  if (error instanceof Error && !/Prisma/.test(error.name)) console.error(error.message);
  else console.error('Proof command failed. Check the disposable database and applied migrations.');
  process.exitCode = 1;
}
