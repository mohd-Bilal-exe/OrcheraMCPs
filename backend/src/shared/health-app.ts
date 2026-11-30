import Fastify, { LogController } from 'fastify';
import type { HealthResponse, Plane } from '@orchera/contracts';

export function buildHealthApp(plane: Plane, logger = false) {
  // OIDC callbacks and rejected MCP requests can contain credentials in query parameters.
  const app = Fastify({
    logger,
    logController: new LogController({
      disableRequestLogging: request =>
        plane === 'control'
          ? /^\/api\/auth(?:[/?]|$)/.test(request.url)
          : /^\/mcp(?:[/?]|$)/.test(request.url),
    }),
  });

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
