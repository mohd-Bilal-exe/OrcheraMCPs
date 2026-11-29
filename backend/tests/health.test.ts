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
