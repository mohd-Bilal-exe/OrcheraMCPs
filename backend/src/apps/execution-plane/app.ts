import { Readable } from 'node:stream';
import type { ObjectSchema } from '@orchera/contracts';
import type { ReadableStream } from 'node:stream/web';
import { createMcpHandler, Server } from '@modelcontextprotocol/server';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { publishedInvocations } from '../../modules/published-invocation/index.ts';
import type { PublishedInvocationDependencies } from '../../modules/published-invocation/index.ts';
import { buildHealthApp } from '../../shared/health-app.ts';
import { logMcpDenial, type McpDenial } from '../../shared/mcp-authorization.ts';
import { grantKey, scope } from './auth.ts';

interface ExecutionOptions extends PublishedInvocationDependencies {
  origin: URL;
  issuer: string;
  grants: ReadonlyMap<string, readonly string[]>;
  resolveCapabilityGrants?: (projectId: string, userId: string) => Promise<readonly string[]>;
  resourceEnabled?: (projectId: string) => Promise<boolean>;
  discoverResource?: (projectId: string) => Promise<boolean>;
  scopes?: readonly string[];
  resolveProfile?: (
    profileId: string
  ) => Promise<{ projectId: string; capabilityIds: readonly string[] } | undefined>;
  hasIdentity?: (issuer: string, subject: string) => Promise<boolean>;
  verify: (
    token: string,
    audience: string,
    deny?: (reason: McpDenial) => void
  ) => Promise<{ subject: string; hasScope: boolean } | undefined>;
}

const resourceParams = z.strictObject({
  resourceId: z.uuid().transform(value => value.toLowerCase()),
});
const metadataPrefix = '/.well-known/oauth-protected-resource';

function advertisedGraphSchema(schema: ObjectSchema) {
  return {
    ...schema,
    properties: Object.fromEntries(
      Object.entries(schema.properties).map(([name, property]) => [
        name,
        property.type === 'array' ? { ...property, items: {} } : property,
      ])
    ),
    required: [...schema.required],
  };
}

export function buildExecutionApp(
  options: ExecutionOptions,
  logger: Parameters<typeof buildHealthApp>[1] = false
) {
  const app = buildHealthApp('execution', logger);
  registerExecutionRoutes(app, options);
  return app;
}

export function registerExecutionRoutes(app: FastifyInstance, options: ExecutionOptions) {
  const {
    origin,
    issuer,
    grants,
    verify,
    deployments,
    resendVault,
    resolveCapabilityGrants,
    resourceEnabled,
    resolveProfile,
  } = options;
  const mcpPath = resolveProfile ? '/mcp/profiles/' : '/mcp/projects/';
  const scopes = options.scopes ?? [scope];
  const discoverResource = options.discoverResource ?? resourceEnabled;
  app.get(metadataPrefix + mcpPath + ':resourceId', async (request, reply) => {
    const parsed = resourceParams.safeParse(request.params);
    if (!parsed.success || request.headers.host !== origin.host) return reply.code(404).send();
    const resource = new URL(mcpPath + parsed.data.resourceId, origin);
    if (request.url !== metadataPrefix + resource.pathname) return reply.code(404).send();
    if (discoverResource && !(await discoverResource(parsed.data.resourceId)))
      return reply.code(404).send();
    return {
      resource: resource.href,
      authorization_servers: [issuer],
      bearer_methods_supported: ['header'],
      scopes_supported: scopes,
    };
  });

  app.route({
    method: ['POST', 'GET', 'DELETE'],
    url: mcpPath + ':resourceId',
    bodyLimit: 32 * 1024,
    async handler(request, reply) {
      reply.header('Cache-Control', 'no-store');
      const parsed = resourceParams.safeParse(request.params);
      if (!parsed.success || request.headers.host !== origin.host) return reply.code(404).send();
      const { resourceId } = parsed.data;
      const resource = new URL(mcpPath + resourceId, origin);
      if (request.url !== resource.pathname) return reply.code(404).send();
      if (request.headers.origin !== undefined && request.headers.origin !== origin.origin) {
        logMcpDenial(request, 'origin');
        return reply.code(403).send();
      }
      const metadata = new URL(metadataPrefix + resource.pathname, origin);
      const challenge = `Bearer resource_metadata="${metadata.href}", scope="${scopes.join(' ')}"`;
      const header = request.headers.authorization;
      const match = /^Bearer ([A-Za-z0-9._~-]+)$/i.exec(header ?? '');
      try {
        let tokenDenial: McpDenial = header ? 'invalid_token' : 'missing_token';
        const principal = match
          ? await verify(match[1]!, resource.href, reason => {
              tokenDenial = reason;
            })
          : undefined;
        if (!principal) {
          logMcpDenial(request, tokenDenial);
          return reply
            .code(401)
            .header('WWW-Authenticate', header ? challenge + ', error="invalid_token"' : challenge)
            .send();
        }
        if (!principal.hasScope) {
          logMcpDenial(request, 'scope');
          return reply
            .code(403)
            .header('WWW-Authenticate', challenge + ', error="insufficient_scope"')
            .send();
        }
        const profile = await resolveProfile?.(resourceId);
        if (resolveProfile && !profile) {
          logMcpDenial(request, 'resource_disabled');
          return reply.code(403).send();
        }
        const projectId = profile?.projectId ?? resourceId;
        const legacy = grants.get(grantKey(projectId, principal.subject)) ?? [];
        if (!legacy.length && !resendVault && !resolveCapabilityGrants) {
          logMcpDenial(request, 'capability_grant');
          return reply.code(403).send();
        }
        const member = await deployments.resolveProjectMember(projectId, issuer, principal.subject);
        if (!member) {
          const mapped = await options
            .hasIdentity?.(issuer, principal.subject)
            .catch(() => undefined);
          logMcpDenial(request, mapped === false ? 'identity' : 'membership');
          return reply.code(403).send();
        }
        if (resourceEnabled && !(await resourceEnabled(resourceId))) {
          logMcpDenial(request, 'resource_disabled');
          return reply.code(403).send();
        }
        const grantsForProject = resolveCapabilityGrants
          ? [...new Set([...legacy, ...(await resolveCapabilityGrants(projectId, member.id))])]
          : legacy;
        const resendGrants = (await resendVault?.listResendGrants(member.id, projectId)) ?? [];
        const selected = profile ? new Set(profile.capabilityIds) : undefined;
        const configured = selected
          ? grantsForProject.filter(id => selected.has(id))
          : grantsForProject;
        const allowed = [
          ...new Set([...configured, ...resendGrants.filter(id => !selected || selected.has(id))]),
        ];
        if (!allowed.length) {
          logMcpDenial(request, 'capability_grant');
          return reply.code(403).send();
        }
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
                    const advertisedInput = advertisedGraphSchema(inputSchema);
                    return {
                      name,
                      ...(artifact.graph.description
                        ? { description: artifact.graph.description }
                        : {}),
                      inputSchema: {
                        ...advertisedInput,
                        properties: {
                          ...advertisedInput.properties,
                          ...(resend
                            ? { eventId: { type: 'string', minLength: 1, maxLength: 128 } }
                            : {}),
                        },
                        required: [...inputSchema.required, ...(resend ? ['eventId'] : [])],
                      },
                      outputSchema: advertisedGraphSchema(outputSchema),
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
}
