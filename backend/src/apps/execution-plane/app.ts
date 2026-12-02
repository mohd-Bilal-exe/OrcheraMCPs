import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { createMcpHandler, Server } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { publishedInvocations } from '../../modules/published-invocation/index.ts';
import type { PublishedInvocationDependencies } from '../../modules/published-invocation/index.ts';
import { buildHealthApp } from '../../shared/health-app.ts';
import { grantKey, scope } from './auth.ts';

interface ExecutionOptions extends PublishedInvocationDependencies {
  origin: URL;
  issuer: string;
  grants: ReadonlyMap<string, readonly string[]>;
  verify: (
    token: string,
    audience: string
  ) => Promise<{ subject: string; hasScope: boolean } | undefined>;
}

const projectParams = z.strictObject({
  projectId: z.uuid().transform(value => value.toLowerCase()),
});
const mcpPath = '/mcp/projects/';
const metadataPrefix = '/.well-known/oauth-protected-resource';
export function buildExecutionApp(
  options: ExecutionOptions,
  logger: Parameters<typeof buildHealthApp>[1] = false
) {
  const app = buildHealthApp('execution', logger);
  const { origin, issuer, grants, verify, deployments, resendVault } = options;
  app.get(metadataPrefix + mcpPath + ':projectId', async (request, reply) => {
    const parsed = projectParams.safeParse(request.params);
    if (!parsed.success || request.headers.host !== origin.host) return reply.code(404).send();
    const resource = new URL(mcpPath + parsed.data.projectId, origin);
    if (request.url !== metadataPrefix + resource.pathname) return reply.code(404).send();
    return {
      resource: resource.href,
      authorization_servers: [issuer],
      bearer_methods_supported: ['header'],
      scopes_supported: [scope],
    };
  });

  app.route({
    method: ['POST', 'GET', 'DELETE'],
    url: mcpPath + ':projectId',
    bodyLimit: 32 * 1024,
    async handler(request, reply) {
      reply.header('Cache-Control', 'no-store');
      const parsed = projectParams.safeParse(request.params);
      if (!parsed.success || request.headers.host !== origin.host) return reply.code(404).send();
      const { projectId } = parsed.data;
      const resource = new URL(mcpPath + projectId, origin);
      if (request.url !== resource.pathname) return reply.code(404).send();
      if (request.headers.origin !== undefined && request.headers.origin !== origin.origin) {
        return reply.code(403).send();
      }
      const metadata = new URL(metadataPrefix + resource.pathname, origin);
      const challenge = `Bearer resource_metadata="${metadata.href}", scope="${scope}"`;
      const header = request.headers.authorization;
      const match = /^Bearer ([A-Za-z0-9._~-]+)$/i.exec(header ?? '');
      try {
        const principal = match ? await verify(match[1]!, resource.href) : undefined;
        if (!principal) {
          return reply
            .code(401)
            .header('WWW-Authenticate', header ? challenge + ', error="invalid_token"' : challenge)
            .send();
        }
        if (!principal.hasScope) {
          return reply
            .code(403)
            .header('WWW-Authenticate', challenge + ', error="insufficient_scope"')
            .send();
        }
        const configured = grants.get(grantKey(projectId, principal.subject)) ?? [];
        const member =
          configured.length || resendVault
            ? await deployments.resolveProjectMember(projectId, issuer, principal.subject)
            : undefined;
        if (!member) return reply.code(403).send();
        const resendGrants = (await resendVault?.listResendGrants(member.id, projectId)) ?? [];
        const allowed = [...new Set([...configured, ...resendGrants])];
        if (!allowed.length) return reply.code(403).send();
        if (request.method !== 'POST') return reply.code(405).header('Allow', 'POST').send();

        const { available, invoke } = publishedInvocations(
          options,
          projectId,
          member,
          configured,
          allowed
        );
        const handler = createMcpHandler(
          () => {
            const server = new Server(
              { name: 'orchera-execution', version: '0.0.0' },
              { capabilities: { tools: {} } }
            );
            server.setRequestHandler('tools/list', async ({ params }) => {
              const cursor = params?.cursor ?? '';
              const tools = (await available())
                .filter(({ tool }) => tool.name > cursor)
                .sort((left, right) =>
                  left.tool.name < right.tool.name ? -1 : left.tool.name > right.tool.name ? 1 : 0
                );
              const page = tools.slice(0, 8);
              return {
                tools: page.map(({ tool: { name, artifact }, resend }) => {
                  if (artifact.type === 'graph') {
                    const { inputSchema, outputSchema } = artifact;
                    return {
                      name,
                      inputSchema: {
                        ...inputSchema,
                        properties: {
                          ...inputSchema.properties,
                          ...(resend
                            ? { eventId: { type: 'string', minLength: 1, maxLength: 128 } }
                            : {}),
                        },
                        required: [...inputSchema.required, ...(resend ? ['eventId'] : [])],
                      },
                      outputSchema: { ...outputSchema, required: [...outputSchema.required] },
                    };
                  }
                  const { pin } = artifact;
                  return {
                    name,
                    description: pin.snapshot.description,
                    inputSchema: pin.snapshot.inputSchema,
                    ...(!pin.credentialId && pin.snapshot.outputSchema
                      ? { outputSchema: pin.snapshot.outputSchema }
                      : {}),
                  };
                }),
                ...(tools.length > page.length ? { nextCursor: page.at(-1)!.tool.name } : {}),
              };
            });
            server.setRequestHandler('tools/call', ({ params }, context) =>
              invoke(
                params.name,
                params.arguments ?? {},
                AbortSignal.any([request.signal, context.mcpReq.signal]),
                request.log
              )
            );
            return server;
          },
          { maxSubscriptions: 0 }
        );
        const headers = new Headers();
        for (const name of [
          'accept',
          'content-type',
          'mcp-protocol-version',
          'mcp-session-id',
          'mcp-method',
          'mcp-name',
        ]) {
          const value = request.headers[name];
          if (typeof value === 'string') headers.set(name, value);
        }
        const response = await handler.fetch(
          new Request(resource, {
            method: 'POST',
            headers,
            signal: request.signal,
          }),
          { parsedBody: request.body }
        );
        for (const [name, value] of response.headers) {
          if (name !== 'cache-control') reply.header(name, value);
        }
        return reply
          .code(response.status)
          .send(
            response.body
              ? Readable.fromWeb(response.body as ReadableStream<Uint8Array>)
              : undefined
          );
      } catch {
        request.log.error('Execution MCP request failed');
        return reply.code(503).send();
      }
    },
  });
  return app;
}
