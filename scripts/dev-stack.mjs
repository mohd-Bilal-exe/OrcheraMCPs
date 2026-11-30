import { spawn, spawnSync } from 'node:child_process';
import { get } from 'node:https';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import concurrently from 'concurrently';

const tunneled = process.argv.includes('--tunnel');
const services = [
  { name: 'frontend', port: 3000, path: '/studio' },
  { name: 'control', port: process.env.CONTROL_PORT ?? 3001, path: '/health/live' },
  { name: 'execution', port: process.env.EXECUTION_PORT ?? 3002, path: '/health/live' },
  { name: 'mcp-proof', port: 3003, path: '/mcp' },
].map(service => {
  const port = Number(service.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port for ${service.name}`);
  }
  return { ...service, host: `127.0.0.1:${port}` };
});

async function fetchTunnel(url) {
  // Resolve directly so an early NXDOMAIN in the system cache cannot hide a live tunnel.
  const query = new URL('https://cloudflare-dns.com/dns-query');
  query.search = new URLSearchParams({ name: url.hostname, type: 'A' });
  const dns = await fetch(query, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(5000),
  });
  const { Answer } = await dns.json();
  const address = Answer?.find(record => record.type === 1)?.data;
  if (!address) throw new Error('Waiting for the public DNS record');
  return new Promise((resolve, reject) => {
    get(
      url,
      {
        family: 4,
        lookup: (_hostname, _options, done) => done(null, address, 4),
        signal: AbortSignal.timeout(5000),
      },
      response => resolve(new Response(Readable.toWeb(response), { status: response.statusCode }))
    ).once('error', reject);
  });
}

async function probe(service, origin) {
  const response = origin
    ? await fetchTunnel(new URL(origin + service.path))
    : await fetch(`http://${service.host}${service.path}`, {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
  if (service.name === 'mcp-proof') {
    const health = response.status === 405;
    await response.body?.cancel();
    return health;
  }
  if (service.path === '/health/live' && response.ok) {
    const health = await response.json();
    return health.status === 'ok' && health.plane === service.name;
  }
  const page = await response.text();
  return response.ok && page.includes('Orchera');
}

async function waitFor(check, label, timeout = 60000) {
  const expires = Date.now() + timeout;
  do {
    if (await check().catch(() => false)) return;
    await delay(1000, undefined, { signal: shutdown.signal });
  } while (Date.now() < expires);
  throw new Error(`Timed out waiting for ${label}`);
}

const tunnels = [];
const shutdown = new AbortController();
let applications;
let stopping = false;
function stop() {
  stopping = true;
  shutdown.abort();
  for (const tunnel of tunnels) tunnel.kill();
  for (const command of applications?.commands ?? []) command.kill();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

function openTunnel(service) {
  let origin;
  let log = '';
  let probeError;
  const tunnel = spawn('cloudflared', [
    'tunnel',
    '--no-autoupdate',
    '--protocol',
    'http2',
    '--http-host-header',
    service.host,
    '--url',
    `http://${service.host}`,
  ]);
  tunnels.push(tunnel);
  for (const stream of [tunnel.stdout, tunnel.stderr]) {
    stream.on('data', chunk => {
      const output = log + chunk;
      if (!origin) {
        origin = output.match(/\|\s+(https:\/\/[a-z0-9-]+\.trycloudflare\.com)\s+\|/)?.[1];
        if (origin) console.log(`${service.name}: checking ${origin}`);
      }
      log = output.slice(-8192);
    });
  }
  const exited = new Promise((_, reject) => {
    tunnel.once('error', reject);
    tunnel.once('exit', code => {
      reject(new Error(`${service.name} tunnel exited (${code})\n${log.trim()}`));
    });
  });
  const ready = waitFor(
    async () => {
      if (!origin) return false;
      try {
        const ready = await probe(service, origin);
        probeError = ready ? undefined : 'Unexpected HTTP response';
        return ready;
      } catch (error) {
        probeError = error.cause?.message ?? error.message;
        return false;
      }
    },
    service.name,
    90000
  )
    .then(() => console.log(`${service.name}: ${origin}${service.path}`))
    .catch(error => {
      throw new Error(
        `${error.message}: ${origin ?? 'no URL'} ${probeError ?? ''}\n${log.trim()}`,
        {
          cause: error,
        }
      );
    });
  return { ready, exited };
}

async function run() {
  if (tunneled && spawnSync('cloudflared', ['--version']).status !== 0) {
    throw new Error('Install cloudflared to use tunneled mode.');
  }

  if (spawnSync('docker', ['--version']).error?.code === 'ENOENT') {
    console.warn('Docker is unavailable. Starting application servers without Compose.');
  } else if (
    spawnSync('docker', ['compose', 'up', '-d', '--wait'], { stdio: 'inherit' }).status !== 0
  ) {
    throw new Error('Docker Compose startup failed.');
  }

  const checks = await Promise.all(services.map(service => probe(service).catch(() => false)));
  const missing = services.filter((_, index) => !checks[index]);
  const exited = [];
  if (missing.length) {
    applications = concurrently(
      missing.map(({ name }) => ({ name, command: `pnpm dev:${name}` })),
      { killOthersOn: ['success', 'failure'] }
    );
    exited.push(
      applications.result.then(
        () => {
          throw new Error('Application servers stopped.');
        },
        () => {
          throw new Error('An application server exited.');
        }
      )
    );
    await Promise.race([
      Promise.all(missing.map(service => waitFor(() => probe(service), service.name))),
      ...exited,
    ]);
  }
  if (stopping) return;
  console.log('Local Orchera servers are ready.');

  if (tunneled) {
    const previews = services.map(openTunnel);
    exited.push(...previews.map(preview => preview.exited));
    await Promise.race([Promise.all(previews.map(preview => preview.ready)), ...exited]);
  }
  if (exited.length) await Promise.race(exited);
}

try {
  await run();
} catch (error) {
  if (!stopping) {
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  stop();
}
