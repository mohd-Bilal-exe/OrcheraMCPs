import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { request as forward } from 'node:http';
import { createServer } from 'node:https';
import type { FastifyInstance } from 'fastify';
import type { ProofConfig } from './config.ts';

export async function withLoopbackHttps(
  app: FastifyInstance,
  config: ProofConfig,
  files: { cert: string; key: string },
  check: () => Promise<void>
) {
  assert.equal(config.mode, 'test');
  assert.equal(config.origin.protocol, 'https:');
  assert.equal(config.origin.hostname, '127.0.0.1');
  assert.notEqual(
    process.env.NODE_TLS_REJECT_UNAUTHORIZED,
    '0',
    'Trust the test certificate without disabling TLS verification'
  );
  const port = Number(config.origin.port);
  assert.ok(port >= 1024 && port !== config.port, 'Choose separate loopback TLS and proof ports');
  const [cert, key] = await Promise.all([readFile(files.cert), readFile(files.key)]);
  const gateway = createServer({ cert, key }, (request, reply) => {
    const upstream = forward(
      {
        hostname: '127.0.0.1',
        port: config.port,
        method: request.method,
        path: request.url,
        headers: request.headers,
      },
      response => {
        reply.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(reply);
      }
    );
    upstream.once('error', () => {
      if (!reply.headersSent) reply.writeHead(502);
      reply.end();
    });
    reply.once('close', () => upstream.destroy());
    request.pipe(upstream);
  });
  await app.listen({ host: '127.0.0.1', port: config.port });
  try {
    await once(gateway.listen(port, '127.0.0.1'), 'listening');
    await check();
  } finally {
    await new Promise<void>(resolve => {
      gateway.close(() => resolve());
      gateway.closeAllConnections();
    });
  }
}
