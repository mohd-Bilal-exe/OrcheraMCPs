import { parseCookie, stringifySetCookie } from 'cookie';
import * as oidc from 'openid-client';
import { Pool } from 'pg';
import { AuthoringRepository } from '../../modules/authoring/index.ts';
import { CredentialVault, readCredentialKeys } from '../../modules/credential-vault/index.ts';
import { DatabaseConnections } from '../../modules/database-query/index.ts';
import type { CredentialKeys } from '../../modules/credential-vault/index.ts';
import { DirectToolDeployments } from '../../modules/deployments/index.ts';
import {
  DashboardSessions,
  loginLifetimeSeconds,
  sessionLifetimeSeconds,
} from '../../modules/dashboard-auth/index.ts';
import { buildControlApp } from './app.ts';
import { readManagementConfig, registerManagement } from './management.ts';
import { ManagementTools } from '../../modules/management/index.ts';
import { ProjectConnections } from '../../modules/project-connections/index.ts';
import { McpGrants } from '../../modules/mcp-grants/index.ts';
import { readHttpsTargets } from '../../modules/https-request/index.ts';
import {
  ExternalMcp,
  ExternalMcpPins,
  readExternalMcpTargets,
} from '../../modules/external-mcp/index.ts';

const callbackPath = '/api/auth/callback';

interface DashboardConfig {
  readonly origin: string;
  readonly issuer: URL;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly databaseUrl: string;
  readonly credentialKeys?: CredentialKeys;
  readonly httpsTargets?: ReadonlySet<string>;
  readonly mcpTargets?: ReturnType<typeof readExternalMcpTargets>;
  readonly management?: ReturnType<typeof readManagementConfig>;
}

export function readDashboardConfig(env: NodeJS.ProcessEnv): DashboardConfig | undefined {
  const {
    DASHBOARD_ORIGIN: origin,
    DASHBOARD_OIDC_ISSUER: issuer,
    DASHBOARD_OIDC_CLIENT_ID: clientId,
    DASHBOARD_OIDC_CLIENT_SECRET: clientSecret,
    DATABASE_URL: databaseUrl,
  } = env;
  if (!origin && !issuer && !clientId && !clientSecret) return;
  if (!origin || !issuer || !clientId || !clientSecret || !databaseUrl) {
    throw new Error(
      'Dashboard authentication requires origin, OIDC configuration and DATABASE_URL'
    );
  }
  const dashboard = URL.parse(origin);
  const provider = URL.parse(issuer);
  const loopback = dashboard?.hostname === '127.0.0.1' || dashboard?.hostname === 'localhost';
  if (
    !dashboard ||
    dashboard.origin !== origin ||
    (dashboard.protocol !== 'https:' &&
      !(dashboard.protocol === 'http:' && loopback && env.NODE_ENV !== 'production'))
  ) {
    throw new Error('DASHBOARD_ORIGIN must be an HTTPS origin or a local development HTTP origin');
  }
  if (!provider || provider.protocol !== 'https:' || provider.href !== `${provider.origin}/`) {
    throw new Error('DASHBOARD_OIDC_ISSUER must be an HTTPS issuer origin');
  }
  const credentialKeys = readCredentialKeys(env);
  return {
    origin,
    issuer: provider,
    clientId,
    clientSecret,
    databaseUrl,
    httpsTargets: readHttpsTargets(env.HTTPS_REQUEST_TARGETS),
    mcpTargets: readExternalMcpTargets(env.EXTERNAL_MCP_TARGETS),
    management: readManagementConfig(env),
    ...(credentialKeys ? { credentialKeys } : {}),
  };
}

export async function discoverDashboardProvider(settings: DashboardConfig) {
  const provider = await oidc.discovery(
    settings.issuer,
    settings.clientId,
    { id_token_signed_response_alg: 'RS256' },
    oidc.ClientSecretBasic(settings.clientSecret),
    { timeout: 5, execute: [oidc.enableNonRepudiationChecks] }
  );
  if (!provider.serverMetadata().supportsPKCE()) {
    throw new Error('Dashboard identity provider must advertise S256');
  }
  return provider;
}

export function buildDashboardApp(settings: DashboardConfig, provider: oidc.Configuration) {
  const pool = new Pool({ connectionString: settings.databaseUrl, connectionTimeoutMillis: 5000 });
  const repository = new AuthoringRepository(pool);
  const databases = new DatabaseConnections(pool, settings.credentialKeys);
  const connections = new ProjectConnections(pool);
  const grants = new McpGrants(pool);
  const deployments = new DirectToolDeployments(pool, undefined, settings.httpsTargets, true);
  const vault = settings.credentialKeys
    ? new CredentialVault(pool, settings.credentialKeys)
    : undefined;
  const externalMcp = new ExternalMcp(settings.mcpTargets ?? new Map(), vault, connections);
  const externalMcpPins = new ExternalMcpPins(pool);
  const sessions = new DashboardSessions(pool);
  const secure = settings.origin.startsWith('https:');
  const sessionCookie = secure ? '__Host-orchera_session' : 'orchera_session';
  const loginCookie = secure ? '__Host-orchera_login' : 'orchera_login';
  const redirectUri = new URL(callbackPath, settings.origin);
  const cookie = (name: string, value: string, maxAge: number) =>
    stringifySetCookie({ name, value, maxAge, secure, httpOnly: true, sameSite: 'lax', path: '/' });
  const app = buildControlApp(
    {
      repository,
      databases,
      deployments,
      projectConnections: connections,
      projectMcpAccess: repository,
      mcpGrants: grants,
      dashboardOrigin: settings.origin,
      resolveSession: header => sessions.resolveSession(parseCookie(header ?? '')[sessionCookie]),
      ...(settings.httpsTargets ? { httpsTargets: settings.httpsTargets } : {}),
      externalMcp,
      externalMcpPins,
      ...(vault ? { credentialVault: vault } : {}),
    },
    true
  );
  if (settings.management) {
    registerManagement(app, {
      ...settings.management,
      tools: new ManagementTools(repository, deployments, settings.httpsTargets, {
        connections,
        databases,
        externalMcp,
        pins: externalMcpPins,
        studioOrigin: settings.origin,
        ...(vault ? { vault } : {}),
      }),
      resolveMember: deployments.resolveProjectMember.bind(deployments),
      hasIdentity: deployments.hasIdentity.bind(deployments),
    });
  }
  pool.on('error', () => app.log.error('Dashboard database connection failed'));
  app.addHook('onClose', () => pool.end());

  app.register(
    async auth => {
      auth.addHook('onRequest', async (_request, reply) => {
        reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
      });
      auth.setErrorHandler((_error, request, reply) => {
        request.log.error('Dashboard authentication request failed');
        return reply.code(500).send({ error: 'INTERNAL_ERROR' });
      });

      auth.get('/login', { exposeHeadRoute: false }, async (_request, reply) => {
        const verifier = oidc.randomPKCECodeVerifier();
        const state = oidc.randomState();
        const nonce = oidc.randomNonce();
        const url = oidc.buildAuthorizationUrl(provider, {
          redirect_uri: redirectUri.href,
          scope: 'openid',
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: 'S256',
          state,
          nonce,
        });
        const token = await sessions.startLogin({ verifier, state, nonce });
        return reply
          .header('Set-Cookie', cookie(loginCookie, token, loginLifetimeSeconds))
          .redirect(url.href);
      });

      auth.get('/callback', { exposeHeadRoute: false }, async (request, reply) => {
        const cookies = parseCookie(request.headers.cookie ?? '');
        const expiredLogin = cookie(loginCookie, '', 0);
        reply.header('Set-Cookie', expiredLogin);
        const responseUrl = new URL(redirectUri);
        responseUrl.search = new URL(request.url, settings.origin).search;
        const login = await sessions.consumeLogin(cookies[loginCookie]);
        if (!login) return reply.code(400).send({ error: 'INVALID_LOGIN' });
        let claims: oidc.IDToken | undefined;
        try {
          const response = await oidc.authorizationCodeGrant(provider, responseUrl, {
            pkceCodeVerifier: login.verifier,
            expectedState: login.state,
            expectedNonce: login.nonce,
            idTokenExpected: true,
          });
          claims = response.claims();
        } catch {
          request.log.warn('Dashboard OIDC authorization failed');
          return reply.code(400).send({ error: 'INVALID_LOGIN' });
        }
        if (!claims) return reply.code(400).send({ error: 'INVALID_LOGIN' });
        const actorId = await repository.ensureUser(claims.iss, claims.sub);
        const token = await sessions.rotateSession(actorId, cookies[sessionCookie]);
        return reply
          .header('Set-Cookie', cookie(sessionCookie, token, sessionLifetimeSeconds))
          .redirect(settings.origin, 303);
      });

      auth.post('/logout', async (request, reply) => {
        if (request.headers.origin !== settings.origin) {
          return reply.code(403).send({ error: 'INVALID_ORIGIN' });
        }
        const cookies = parseCookie(request.headers.cookie ?? '');
        await sessions.revokeSession(cookies[sessionCookie]);
        await sessions.consumeLogin(cookies[loginCookie]);
        return reply
          .header('Set-Cookie', [cookie(sessionCookie, '', 0), cookie(loginCookie, '', 0)])
          .redirect(settings.origin, 303);
      });
    },
    { prefix: '/api/auth' }
  );

  return app;
}
