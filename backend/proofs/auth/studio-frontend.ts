import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ProofConfig } from './config.ts';

const frontend = fileURLToPath(new URL('../../../frontend/', import.meta.url));
const next = fileURLToPath(
  new URL('../../../frontend/node_modules/next/dist/bin/next', import.meta.url)
);
const requestHeaders = [
  'accept',
  'cookie',
  'rsc',
  'next-router-state-tree',
  'next-router-prefetch',
  'next-router-segment-prefetch',
  'next-url',
];
const responseHeaders = [
  'content-type',
  'cache-control',
  'etag',
  'last-modified',
  'link',
  'vary',
  'x-nextjs-stale-time',
  'x-nextjs-postponed',
  'x-nextjs-rewritten-path',
  'x-nextjs-rewritten-query',
];

export function studioFrontendOrigin(env: NodeJS.ProcessEnv, config: ProofConfig) {
  const port = Number(env.AUTH_STUDIO_FRONTEND_PORT ?? '3026');
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === config.port)
    throw new Error('Choose a distinct local port for AUTH_STUDIO_FRONTEND_PORT');
  return new URL(`http://127.0.0.1:${port}`);
}

export function runStudioFrontend(config: ProofConfig, origin: URL, command: 'build' | 'start') {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^(AUTH_|BETTER_AUTH_|DATABASE_URL$)/i.test(name)
    )
  );
  const args = command === 'start' ? ['--hostname', origin.hostname, '--port', origin.port] : [];
  return spawn(process.execPath, [next, command, ...args], {
    cwd: frontend,
    env: {
      ...env,
      NODE_ENV: 'production',
      CONTROL_HOST: '127.0.0.1',
      CONTROL_PORT: String(config.port),
      ORCHERA_STUDIO_PUBLIC_ORIGIN: config.origin.origin,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  });
}

export async function buildStudioFrontend(config: ProofConfig, origin: URL) {
  const [code] = await once(runStudioFrontend(config, origin, 'build'), 'exit');
  if (code !== 0) throw new Error('Studio frontend build failed');
}

export function registerStudioFrontend(app: FastifyInstance, origin: URL) {
  async function page(request: FastifyRequest, reply: FastifyReply) {
    const target = new URL(origin.origin + request.url);
    const headers = new Headers({ 'accept-encoding': 'identity' });
    const staticAsset = target.pathname.startsWith('/_next/static/');
    for (const name of requestHeaders) {
      if (staticAsset && name === 'cookie') continue;
      const value = request.headers[name];
      if (typeof value === 'string') headers.set(name, value);
    }
    const response = await fetch(target, {
      method: request.method,
      headers,
      redirect: 'manual',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
    });
    for (const name of responseHeaders) {
      if (!staticAsset && name === 'cache-control') continue;
      const value = response.headers.get(name);
      if (value) reply.header(name, value);
    }
    const location = response.headers.get('location');
    if (location) {
      const next = new URL(location, origin);
      if (next.origin !== origin.origin) return reply.code(502).send();
      reply.header('Location', next.pathname + next.search + next.hash);
    }
    return reply
      .code(response.status)
      .send(
        response.body ? Readable.fromWeb(response.body as ReadableStream<Uint8Array>) : undefined
      );
  }
  for (const path of ['/studio', '/studio/*', '/_next/static/*', '/favicon.ico'])
    app.get(path, page);
}
