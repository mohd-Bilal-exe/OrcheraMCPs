import Fastify, { LogController } from 'fastify';
import type { FastifyServerOptions } from 'fastify';
import type { HealthResponse, Plane } from '@orchera/contracts';

const sensitiveRequest = /^\/(?:mcp|\.well-known\/oauth-protected-resource)(?:[/?]|$)/;
const mcpRequest = /^\/mcp(?:[/?]|$)/;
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
  app.addHook('onError', async (request, _reply, error) => {
    if (!mcpRequest.test(request.url)) return;
    if (error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
      request.log.info(
        { requestId: request.id, statusCode: 415, reason: 'unsupported_media_type' },
        'MCP transport rejected'
      );
    }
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
