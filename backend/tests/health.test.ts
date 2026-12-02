import { describe, expect, it } from 'vitest';
import { buildHealthApp } from '../src/shared/health-app.ts';

describe('plane liveness', () => {
  it.each(['control', 'execution'] as const)('identifies the %s plane', async plane => {
    const app = buildHealthApp(plane);
    try {
      const response = await app.inject('/health/live');
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok', plane });
    } finally {
      await app.close();
    }
  });
});

describe('request log redaction', () => {
  it.each([
    ['control', '/api/auth/callback'],
    ['control', '/mcp/management/projects/example'],
    ['control', '/.well-known/oauth-protected-resource/mcp/management/projects/example'],
    ['execution', '/mcp/projects/example'],
    ['execution', '/.well-known/oauth-protected-resource/mcp/projects/example'],
  ] as const)('omits the raw URL for %s requests to %s', async (plane, path) => {
    const logs: string[] = [];
    const app = buildHealthApp(plane, {
      stream: {
        write: line => {
          logs.push(line);
        },
      },
    });
    app.get(path, async (_request, reply) => reply.code(404).send());
    try {
      expect((await app.inject(path + '?code=synthetic-query-secret')).statusCode).toBe(404);
      expect((await app.inject('/health/live')).statusCode).toBe(200);
      expect(logs.join('')).toContain('/health/live');
      expect(logs.join('')).not.toContain(path);
      expect(logs.join('')).not.toContain('synthetic-query-secret');
    } finally {
      await app.close();
    }
  });
});
