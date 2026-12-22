import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { createMcpHandler, Server } from '@modelcontextprotocol/server';
import type { FastifyInstance } from 'fastify';
import { createRemoteJWKSet } from 'jose';
import { z } from 'zod';
import {
  managementInstructions,
  managementTools,
  type ManagementTools,
} from '../../modules/management/index.ts';
import type { DirectToolDeployments } from '../../modules/deployments/index.ts';
import {
  createMcpVerifier,
  grantKey,
  logMcpDenial,
  managementResourcePath as resourcePath,
  managementScope,
  type McpDenial,
} from '../../shared/mcp-authorization.ts';

export { managementScope };
const metadataPrefix = '/.well-known/oauth-protected-resource';
const uuid = z.uuid().transform(value => value.toLowerCase());
const projectParams = z.strictObject({ projectId: uuid });
const httpsUrl = z.string().refine(value => {
  const url = URL.parse(value);
  return (
    url?.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    (value === url.href || value === url.origin)
  );
});

export function readManagementConfig(env: NodeJS.ProcessEnv) {
  const {
    MANAGEMENT_MCP_ORIGIN,
    MANAGEMENT_OAUTH_ISSUER,
    MANAGEMENT_OAUTH_JWKS_URL,
    MANAGEMENT_MCP_USERS,
  } = env;
  if (
    ![
      MANAGEMENT_MCP_ORIGIN,
      MANAGEMENT_OAUTH_ISSUER,
      MANAGEMENT_OAUTH_JWKS_URL,
      MANAGEMENT_MCP_USERS,
    ].some(Boolean)
  )
    return;
  const settings = z
    .strictObject({
      origin: httpsUrl.transform(value => new URL(value)).refine(url => url.pathname === '/'),
      issuer: httpsUrl,
      jwks: httpsUrl.transform(value => new URL(value)),
      users: z
        .array(z.strictObject({ projectId: uuid, subject: z.string().min(1).max(255) }))
        .min(1)
        .max(512),
    })
    .parse({
      origin: MANAGEMENT_MCP_ORIGIN,
      issuer: MANAGEMENT_OAUTH_ISSUER,
      jwks: MANAGEMENT_OAUTH_JWKS_URL,
      users: JSON.parse(MANAGEMENT_MCP_USERS ?? '[]'),
    });
  return {
    origin: settings.origin,
    issuer: settings.issuer,
    allowed: new Set(settings.users.map(user => grantKey(user.projectId, user.subject))),
    verify: createMcpVerifier(
      settings.issuer,
      createRemoteJWKSet(settings.jwks, { timeoutDuration: 2500 }),
      managementScope
    ),
  };
}

type ManagementOptions = NonNullable<ReturnType<typeof readManagementConfig>> & {
  tools: ManagementTools;
  resolveMember: DirectToolDeployments['resolveProjectMember'];
  hasIdentity?: DirectToolDeployments['hasIdentity'];
  hasManagementGrant?: (projectId: string, userId: string) => Promise<boolean>;
  resourceEnabled?: (projectId: string) => Promise<boolean>;
  discoverResource?: (projectId: string) => Promise<boolean>;
};

export function registerManagement(app: FastifyInstance, options: ManagementOptions) {
  const { origin, issuer, allowed, resolveMember, tools, verify } = options;
  const discoverResource = options.discoverResource ?? options.resourceEnabled;
  app.get(metadataPrefix + resourcePath + ':projectId', async (request, reply) => {
    const params = projectParams.safeParse(request.params);
    if (!params.success || request.headers.host !== origin.host) return reply.code(404).send();
    const resource = new URL(resourcePath + params.data.projectId, origin);
    if (request.url !== metadataPrefix + resource.pathname) return reply.code(404).send();
    if (discoverResource && !(await discoverResource(params.data.projectId)))
      return reply.code(404).send();
    return {
      resource: resource.href,
      authorization_servers: [issuer],
      bearer_methods_supported: ['header'],
      scopes_supported: [managementScope],
    };
  });

  app.route({
    method: ['POST', 'GET', 'DELETE'],
    url: resourcePath + ':projectId',
    bodyLimit: 64 * 1024,
    async handler(request, reply) {
      reply.header('Cache-Control', 'no-store');
      const params = projectParams.safeParse(request.params);
      if (!params.success || request.headers.host !== origin.host) return reply.code(404).send();
      if (request.headers.origin !== undefined && request.headers.origin !== origin.origin) {
        logMcpDenial(request, 'origin');
        return reply.code(403).send();
      }
      const { projectId } = params.data;
      const resource = new URL(resourcePath + projectId, origin);
      if (request.url !== resource.pathname) return reply.code(404).send();
      const metadata = new URL(metadataPrefix + resource.pathname, origin);
      const challenge = `Bearer resource_metadata="${metadata.href}", scope="${managementScope}"`;
      const raw = request.headers.authorization;
      const bearer = /^Bearer ([A-Za-z0-9._~-]+)$/i.exec(raw ?? '');
      try {
        let tokenDenial: McpDenial = raw ? 'invalid_token' : 'missing_token';
        const principal = bearer
          ? await verify(bearer[1]!, resource.href, reason => {
              tokenDenial = reason;
            })
          : undefined;
        if (!principal) {
          logMcpDenial(request, tokenDenial);
          return reply
            .code(401)
            .header('WWW-Authenticate', raw ? challenge + ', error="invalid_token"' : challenge)
            .send();
        }
        if (!principal.hasScope) {
          logMcpDenial(request, 'scope');
          return reply
            .code(403)
            .header('WWW-Authenticate', challenge + ', error="insufficient_scope"')
            .send();
        }
        if (!options.hasManagementGrant && !allowed.has(grantKey(projectId, principal.subject))) {
          logMcpDenial(request, 'management_grant');
          return reply.code(403).send();
        }
        const member = await resolveMember(projectId, issuer, principal.subject);
        if (!member) {
          const mapped = await options
            .hasIdentity?.(issuer, principal.subject)
            .catch(() => undefined);
          logMcpDenial(request, mapped === false ? 'identity' : 'membership');
          return reply.code(403).send();
        }
        if (options.resourceEnabled && !(await options.resourceEnabled(projectId))) {
          logMcpDenial(request, 'resource_disabled');
          return reply.code(403).send();
        }
        if (
          options.hasManagementGrant &&
          !(await options.hasManagementGrant(projectId, member.id))
        ) {
          logMcpDenial(request, 'management_grant');
          return reply.code(403).send();
        }
        if (request.method !== 'POST') return reply.code(405).header('Allow', 'POST').send();
        const handler = createMcpHandler(
          () => {
            const server = new Server(
              { name: 'orchera-management', version: '0.0.0' },
              {
                capabilities: { tools: {} },
                instructions: managementInstructions,
              }
            );
            server.setRequestHandler('tools/list', () => ({ tools: managementTools }));
            server.setRequestHandler('tools/call', async ({ params }, context) => {
              const signal = AbortSignal.any([request.signal, context.mcpReq.signal]);
              const tool = managementTools.find(tool => tool.name === params.name)?.name;
              const result = await tools.invoke(
                tool ?? '',
                params.arguments ?? {},
                { projectId, userId: member.id },
                signal
              );
              request.log.info(
                { projectId, actorId: member.id, tool, success: !result.isError },
                'Management MCP call'
              );
              return result;
            });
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
          new Request(resource, { method: 'POST', headers, signal: request.signal }),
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
        request.log.error('Management MCP request failed');
        return reply.code(503).send();
      }
    },
  });
}
