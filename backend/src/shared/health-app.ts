import Fastify from 'fastify';
import type { HealthResponse, Plane } from '@orchera/contracts';

export function buildHealthApp(plane: Plane, logger = false) {
  const app = Fastify({ logger });

  app.get<{ Reply: HealthResponse }>(
    '/health/live',
    {
      schema: {
        response: {
          200: {
            type: 'object',
            required: ['status', 'plane'],
            additionalProperties: false,
            properties: {
              status: { const: 'ok' },
              plane: { const: plane },
            },
          },
        },
      },
    },
    async () => ({ status: 'ok', plane })
  );

  return app;
}
