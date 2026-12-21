import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { verifyOAuthQueryParams } from '@better-auth/oauth-provider';
import Fastify, { LogController, type FastifyInstance, type FastifyReply } from 'fastify';
import { z } from 'zod';
import { logMcpDenial } from '../../src/shared/mcp-authorization.ts';
import { resourceUrl } from './domain.ts';
import { inspectToken, verifyToken } from './introspection.ts';
import { linkInput, redeemLinkInvite } from './link-invite.ts';
import { authPath, executionScope } from './provider.ts';
import { clientIpHeader, type ProofAuth, type ProofConfig, type ProofDatabase } from './config.ts';

const params = z.object({
  kind: z.enum(['projects', 'profiles']),
  id: z.uuid().refine(id => id === id.toLowerCase()),
});
const rehearsalOwnership = z.object({ rehearsalRole: z.literal('owner') });
const metadataPrefix = '/.well-known/oauth-protected-resource';
const formStyles = `
  :root { color-scheme: dark; font: 100%/1.5 system-ui, sans-serif; color: #ededed; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100svh; display: grid; place-items: center; padding: 1rem;
    background: radial-gradient(circle, #353535 1px, transparent 1px) 0 0 / 18px 18px #0a0a0a;
  }
  main {
    width: min(100%, 26rem); padding: clamp(1.25rem, 6vw, 2.5rem);
    background: #141414; border: 1px solid #353535; border-top: 3px solid #bfff00;
    box-shadow: 6px 6px 0 #090909; overflow-wrap: anywhere;
  }
  h1 { margin: 0 0 1.5rem; font-size: clamp(1.6rem, 5vw, 2rem); line-height: 1.15; }
  form, label { display: grid; gap: 1rem; }
  label { gap: .4rem; font-size: .9rem; font-weight: 500; }
  input, button { min-height: 2.8rem; font: inherit; padding: .6rem .8rem; }
  input { width: 100%; min-width: 0; color: inherit; background: #0a0a0a; border: 1px solid #555; }
  button { cursor: pointer; font-weight: 650; background: #bfff00; color: #111407; border: 1px solid transparent; }
  button:hover { background: #d4ff4d; }
  button[value="deny"] { background: transparent; border-color: #555; color: inherit; }
  button:disabled { cursor: wait; opacity: .65; }
  :focus-visible { outline: 2px solid #bfff00; outline-offset: 3px; }
  p { margin: 0; }
  [role="status"]:not(:empty) { color: #fda4af; margin-top: 1rem; }
`;
const publicAuthRoutes = new Set([
  'sign-in/email',
  'sign-out',
  'get-session',
  'oauth2/authorize',
  'oauth2/consent',
  'oauth2/token',
  'oauth2/revoke',
]);

function send(reply: FastifyReply, response: Response) {
  for (const [key, value] of response.headers) if (key !== 'set-cookie') reply.header(key, value);
  if (response.headers.has('set-cookie'))
    reply.header('Set-Cookie', response.headers.getSetCookie());
  return reply
    .code(response.status)
    .send(
      response.body ? Readable.fromWeb(response.body as ReadableStream<Uint8Array>) : undefined
    );
}

function form(
  reply: FastifyReply,
  mode: 'login' | 'consent' | 'logout' | 'link',
  description = ''
) {
  const nonce = randomBytes(18).toString('base64');
  const title = {
    login: 'Sign in to Orchera',
    consent: 'Authorize access to Orchera',
    logout: 'Orchera proof dashboard',
    link: 'Link your Orchera account',
  }[mode];
  const fields = {
    login:
      '<label>Email <input name="email" type="email" autocomplete="username" required></label><label>Password <input name="password" type="password" autocomplete="current-password" required></label><button>Sign in</button>',
    consent:
      '<p id="request"></p><button name="decision" value="allow">Allow</button><button name="decision" value="deny">Deny</button>',
    logout: '<p id="request"></p><button>Sign out</button>',
    link: '<p>Set a password for your Orchera account, then sign in with the email on your invitation.</p><label>New password <input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label><button>Link account</button>',
  }[mode];
  const script = `const mode=${JSON.stringify(mode)};
const query=new URLSearchParams(location.search);
const description=${JSON.stringify(description).replaceAll('<', '\\u003c')};
const invitation=mode==='link'?location.hash.slice(1):'';
if(mode==='link') history.replaceState(null,'',location.pathname);
if(mode==='consent'||mode==='logout') document.querySelector('#request').textContent=description;
document.querySelector('form').addEventListener('submit',async(event)=>{
  event.preventDefault();
  const data=Object.fromEntries(new FormData(event.target));
  const buttons=event.target.querySelectorAll('button');
  buttons.forEach(button=>button.disabled=true);
  try {
    const path={login:'/api/auth/sign-in/email',consent:'/api/auth/oauth2/consent',logout:'/api/auth/sign-out',link:'/rehearsal/link'}[mode];
    const body=mode==='consent'?{accept:event.submitter.value==='allow'}:mode==='link'?{token:invitation,password:data.password}:data;
    if(query.has('sig')) body.oauth_query=query.toString();
    const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body)});
    const result=await response.json();
    if(!response.ok) throw new Error();
    location.assign(result.url||'/');
  } catch { document.querySelector('[role=status]').textContent='This request could not be completed.'; }
  finally { buttons.forEach(button=>button.disabled=false); }
});`;
  return reply
    .type('text/html; charset=utf-8')
    .header(
      'Content-Security-Policy',
      `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`
    )
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style nonce="${nonce}">${formStyles}</style></head><body><main><h1>${title}</h1><form>${fields}</form><p role="status"></p></main><script nonce="${nonce}">${script}</script></body></html>`
    );
}

export function buildProofApp(
  db: ProofDatabase,
  auth: ProofAuth,
  config: ProofConfig,
  inspect = inspectToken(auth, config),
  registerRehearsal?: (app: FastifyInstance) => void,
  studio = false
): FastifyInstance {
  const app = Fastify({
    logger: true,
    trustProxy: false,
    logController: new LogController({ disableRequestLogging: () => true }),
    bodyLimit: 32 * 1024,
  });
  app.setErrorHandler((error, request, reply) => {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      typeof error.code === 'string' &&
      /^FST_ERR_[A-Z_]+$/.test(error.code)
    ) {
      request.log.warn({ code: error.code }, 'Proof HTTP request failed');
    }
    return reply.code(503).send();
  });
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, body, done) => done(null, body)
  );
  app.addHook('onRequest', async (request, reply) => {
    reply
      .header('Cache-Control', 'no-store')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff');
    if (request.headers.host !== config.origin.host) return reply.code(404).send();
  });
  app.get('/.well-known/oauth-authorization-server/api/auth', async () =>
    auth.api.getOAuthServerConfig()
  );
  app.route({
    method: ['GET', 'POST'],
    url: `${authPath}/*`,
    async handler(request, reply) {
      const url = new URL(config.origin.origin + request.url);
      if (!publicAuthRoutes.has(url.pathname.slice(authPath.length + 1)))
        return reply.code(404).send();
      const method = request.method;
      const headers = new Headers(request.headers as Record<string, string>);
      headers.set(clientIpHeader, request.ip);
      const payload =
        typeof request.body === 'string' ? request.body : JSON.stringify(request.body);
      return send(
        reply,
        await auth.handler(
          new Request(url, {
            method,
            headers,
            ...(method === 'POST' && payload !== undefined ? { body: payload } : {}),
          })
        )
      );
    },
  });
  app.get('/', async (request, reply) => {
    if (studio) return reply.redirect('/studio');
    const session = await auth.api.getSession({
      headers: new Headers(request.headers as Record<string, string>),
    });
    if (!session) return reply.redirect('/sign-in');
    const identity = await db.identity.findUnique({
      where: { issuer_subject: { issuer: config.issuer, subject: session.user.id } },
    });
    if (!identity) return reply.code(403).send();
    const resources = await db.resource.findMany({
      where: {
        kind: 'projects',
        enabled: true,
        permissions: { some: { userId: identity.userId, member: true } },
      },
    });
    const projects = await db.oauthResource.findMany({
      where: {
        identifier: { in: resources.map(resource => resourceUrl(config, 'projects', resource.id)) },
        disabled: false,
      },
      select: { name: true, metadata: true },
      orderBy: { name: 'asc' },
    });
    return form(
      reply,
      'logout',
      projects.length
        ? `Projects: ${projects.map(project => (rehearsalOwnership.safeParse(project.metadata).success ? `${project.name} (staging owner)` : project.name)).join(', ')}`
        : 'No projects assigned.'
    );
  });
  app.get('/rehearsal/link', async (_request, reply) => form(reply, 'link'));
  app.post('/rehearsal/link', async (request, reply) => {
    if (request.headers.origin !== config.origin.origin) return reply.code(403).send();
    const input = linkInput.safeParse(request.body);
    if (!input.success || !(await redeemLinkInvite(db, auth, config, input.data, studio))) {
      return reply.code(400).send({ error: 'Invalid or expired invitation' });
    }
    return { url: '/sign-in' };
  });
  app.get('/sign-in', async (_request, reply) => form(reply, 'login'));
  if (studio) {
    app.get('/api/auth/login', async (_request, reply) => reply.redirect('/sign-in'));
    app.register(async studioAuth => {
      // Sign-out only uses the session cookie. Some gateways add a content type to empty POSTs.
      studioAuth.removeAllContentTypeParsers();
      studioAuth.addContentTypeParser(
        '*',
        { parseAs: 'buffer', bodyLimit: 1024 },
        (_request, _body, done) => done(null, undefined)
      );
      studioAuth.post(
        '/api/auth/logout',
        {
          bodyLimit: 1024,
          async onRequest(request, reply) {
            if (request.headers.origin !== config.origin.origin) return reply.code(403).send();
          },
        },
        async (request, reply) => {
          const headers = new Headers({ origin: config.origin.origin });
          if (request.headers.cookie) headers.set('Cookie', request.headers.cookie);
          return send(
            reply,
            await auth.handler(
              new Request(`${config.issuer}/sign-out`, { method: 'POST', headers })
            )
          );
        }
      );
    });
  }
  app.get('/consent', async (request, reply) => {
    const query = new URL(config.origin.origin + request.url).searchParams;
    if (!(await verifyOAuthQueryParams(query.toString(), config.secret)))
      return reply.code(400).send();
    const client = query.get('client_id') ?? '';
    const label = URL.parse(client)?.hostname ?? 'Registered client';
    const resource = query.get('resource') ?? '';
    return form(reply, 'consent', `${label} requests ${query.get('scope') ?? ''} for ${resource}.`);
  });
  if (registerRehearsal) {
    registerRehearsal(app);
    return app;
  }
  app.get(`${metadataPrefix}/mcp/:kind/:id`, async (request, reply) => {
    const result = params.safeParse(request.params);
    if (!result.success) return reply.code(404).send();
    const { kind, id } = result.data;
    if (
      request.url !== `${metadataPrefix}/mcp/${kind}/${id}` ||
      !(await db.resource.findFirst({ where: { id, kind, enabled: true } }))
    )
      return reply.code(404).send();
    return {
      resource: resourceUrl(config, kind, id),
      authorization_servers: [config.issuer],
      scopes_supported: [executionScope, 'offline_access'],
      bearer_methods_supported: ['header'],
    };
  });

  const handler = createMcpHandler(
    () => {
      const server = new McpServer({ name: 'orchera-auth-proof', version: '1.0.0' });
      const output = z.object({ sum: z.number() });
      server.registerTool(
        'staging_add',
        {
          description: 'Add two numbers in the Orchera authentication proof.',
          inputSchema: z.object({ left: z.number(), right: z.number() }).strict(),
          outputSchema: output,
          annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async ({ left, right }) => {
          const structuredContent = output.parse({ sum: left + right });
          return {
            content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
            structuredContent,
          };
        }
      );
      return server;
    },
    { maxSubscriptions: 0 }
  );

  app.route({
    method: ['POST', 'GET', 'DELETE'],
    url: '/mcp/:kind/:id',
    async handler(request, reply) {
      const result = params.safeParse(request.params);
      if (!result.success) return reply.code(404).send();
      const { kind, id } = result.data;
      if (request.url !== `/mcp/${kind}/${id}`) return reply.code(404).send();
      if (request.headers.origin !== undefined && request.headers.origin !== config.origin.origin) {
        logMcpDenial(request, 'origin');
        return reply.code(403).send();
      }
      const audience = resourceUrl(config, kind, id);
      const challenge = `Bearer resource_metadata="${config.origin.origin}${metadataPrefix}${request.url}", scope="${executionScope} offline_access"`;
      const rawToken = request.headers.authorization;
      const token = /^Bearer ([A-Za-z0-9._~-]+)$/i.exec(rawToken ?? '')?.[1];
      const verified = token
        ? await verifyToken(inspect, token, config.issuer, audience)
        : rawToken
          ? 'invalid_token'
          : 'missing_token';
      if (typeof verified === 'string') {
        logMcpDenial(request, verified);
        if (verified === 'verification_unavailable') return reply.code(503).send();
        const details =
          verified === 'scope'
            ? ', error="insufficient_scope"'
            : rawToken
              ? ', error="invalid_token"'
              : '';
        return reply
          .code(verified === 'scope' ? 403 : 401)
          .header('WWW-Authenticate', challenge + details)
          .send();
      }
      const [resource, identity] = await Promise.all([
        db.resource.findFirst({ where: { id, kind, enabled: true } }),
        db.identity.findUnique({
          where: { issuer_subject: { issuer: config.issuer, subject: verified.sub } },
        }),
      ]);
      const permissions =
        resource && identity
          ? await db.permission.findMany({
              where: { resourceId: { in: [id, resource.projectId] }, userId: identity.userId },
            })
          : [];
      const permission = permissions.find(entry => entry.resourceId === id);
      const parentMembership = permissions.find(entry => entry.resourceId === resource?.projectId);
      const denial = !resource
        ? 'resource_disabled'
        : !identity
          ? 'identity'
          : !permission?.member || !parentMembership?.member
            ? 'membership'
            : !permission.tool
              ? 'capability_grant'
              : undefined;
      if (denial) {
        logMcpDenial(request, denial);
        return reply.code(403).send();
      }
      if (request.method !== 'POST') return reply.code(405).header('Allow', 'POST').send();
      const headers = new Headers();
      for (const name of [
        'accept',
        'content-type',
        'mcp-protocol-version',
        'mcp-session-id',
        'mcp-method',
        'mcp-name',
      ]) {
        const header = request.headers[name];
        if (typeof header === 'string') headers.set(name, header);
      }
      return send(
        reply,
        await handler.fetch(
          new Request(audience, { method: 'POST', headers, signal: request.signal }),
          { parsedBody: request.body }
        )
      );
    },
  });
  return app;
}
