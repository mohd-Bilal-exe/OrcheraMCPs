import Fastify, { LogController } from 'fastify';
import type { FastifyServerOptions } from 'fastify';
import type { HealthResponse, Plane } from '@orchera/contracts';

const sensitiveRequest = /^\/(?:mcp|\.well-known\/oauth-protected-resource)(?:[/?]|$)/;
const dashboardAuthRequest = /^\/api\/auth(?:[/?]|$)/;

export function buildHealthApp(plane: Plane, logger: FastifyServerOptions['logger'] = false) {
  // OIDC callbacks and rejected MCP requests can contain credentials in query parameters.
  const app = Fastify({
    logger,
    logController: new LogController({
      disableRequestLogging: request =>
        sensitiveRequest.test(request.url) ||
        (plane === 'control' && dashboardAuthRequest.test(request.url)),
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
