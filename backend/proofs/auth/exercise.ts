import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { importLegacyGrants } from '../../src/modules/auth-migration/index.ts';
import { DirectToolDeployments } from '../../src/modules/deployments/index.ts';
import { executeGraphArtifact } from '../../src/modules/graph-runtime/index.ts';
import { McpGrants } from '../../src/modules/mcp-grants/index.ts';
import { managementScope } from '../../src/shared/mcp-authorization.ts';
import { readClientActivity, revokeClientAccess } from './activity.ts';
import { buildProofApp } from './app.ts';
import {
  stableChatGptClientId as chatGptClientId,
  withChatGptPublicClientNegotiation,
} from './cimd-metadata.ts';
import { codexClientId, invokeWithCodex } from './codex-client.ts';
import { clientIpHeader, introspectionClient, openProof, readConfig } from './config.ts';
import { sharedAuthSchema } from './database.ts';
import {
  bootstrap,
  managementResourceUrl,
  recoverAdministrator,
  resourceUrl,
  setResource,
} from './domain.ts';
import { inspectToken, verifyToken } from './introspection.ts';
import { issueLinkInvite } from './link-invite.ts';
import { withLoopbackHttps } from './loopback-https.ts';
import { importRehearsalOwner, previousIssuer, publishRehearsalGraph } from './studio-fixture.ts';
import { openStudioRehearsal, registerStudioRehearsal } from './studio-rehearsal.ts';

assert.equal(process.env.AUTH_PROOF_MODE, 'test', 'Use a disposable proof database in test mode');
const config = readConfig(process.env);
const clientId = `https://fixture.example/${randomUUID()}.json`;
const legacyClient = `https://fixture.example/legacy-${randomUUID()}.json`;
const pluralClient = `https://fixture.example/plural-${randomUUID()}.json`;
const managementClient = `https://fixture.example/management-${randomUUID()}.json`;
const inspectorClient = `https://fixture.example/inspector-${randomUUID()}.json`;
const inspectorCallback = 'http://127.0.0.1:6276/oauth/callback';
const redirectUri = 'https://fixture.example/callback';
const chatGptCallback = 'https://chatgpt.com/connector_platform_oauth_redirect';
const email = 'fixture@orchera.invalid';
const password = config.secret;
let queryCount = 0;
let metadataFetches = 0;
const providerTables = new Set([
  'oauthClient',
  'oauthResource',
  'oauthClientResource',
  'oauthRefreshToken',
  'oauthAccessToken',
  'user',
  'session',
  'oauthConsent',
]);
let providerQueryProfile: Map<string, { calls: number; durationMs: number }> | undefined;
const { db, auth } = openProof(config, {
  onQuery: (query, durationMs) => {
    queryCount++;
    if (!providerQueryProfile) return;
    const operation =
      /^\s*(SELECT|INSERT|UPDATE|DELETE)\b/i.exec(query)?.[1]?.toUpperCase() ?? 'OTHER';
    const table = /\b(?:FROM|INTO|UPDATE)\s+"[^"]+"\."([^"]+)"/i.exec(query)?.[1] ?? '';
    const key = `${operation} ${providerTables.has(table) ? table : 'other'}`;
    const current = providerQueryProfile.get(key) ?? { calls: 0, durationMs: 0 };
    current.calls++;
    current.durationMs += durationMs;
    providerQueryProfile.set(key, current);
  },
  fetchMetadata: async input => {
    const requested = String(input instanceof Request ? input.url : input);
    if (requested === chatGptClientId) {
      metadataFetches++;
      // Protocol fields from the public stable client document. This fixture never calls ChatGPT.
      return Response.json({
        client_id: chatGptClientId,
        client_name: 'ChatGPT',
        redirect_uris: [chatGptCallback],
        grant_types: [
          'authorization_code',
          'refresh_token',
          'urn:ietf:params:oauth:grant-type:jwt-bearer',
        ],
        response_types: ['code'],
        token_endpoint_auth_method: 'private_key_jwt',
        token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
        token_endpoint_auth_signing_alg: 'RS256',
        jwks_uri: 'https://chatgpt.com/oauth/jwks.json',
      });
    }
    if (requested === codexClientId && process.env.AUTH_PROOF_CODEX_BINARY) {
      metadataFetches++;
      return Response.json({
        client_id: codexClientId,
        client_name: 'Codex',
        application_type: 'native',
        redirect_uris: ['http://127.0.0.1/callback', 'http://localhost/callback'],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        token_endpoint_auth_methods_supported: ['none'],
      });
    }
    assert.ok(
      [clientId, legacyClient, pluralClient, managementClient, inspectorClient].includes(requested)
    );
    metadataFetches++;
    return Response.json({
      client_id: requested,
      client_name: 'Orchera synthetic client',
      redirect_uris: [requested === inspectorClient ? inspectorCallback : redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      ...(requested === managementClient ? { scope: `${managementScope} offline_access` } : {}),
      ...(requested === pluralClient ? {} : { token_endpoint_auth_method: 'none' }),
      ...(requested === legacyClient
        ? {}
        : { token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'] }),
    });
  },
});
const actualInspect = inspectToken(auth, config);
let available = true;
let benchmarkBypass = false;
let benchmarkToken: unknown;
const timings: number[] = [];
const runFile = promisify(execFile);
const app = buildProofApp(db, auth, config, async token => {
  if (!available) throw new Error('Synthetic introspection outage');
  if (benchmarkBypass) return Response.json(benchmarkToken);
  const start = performance.now();
  const response = await actualInspect(token);
  timings.push(performance.now() - start);
  return response;
});

type InjectMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
const request = (
  url: string,
  method: InjectMethod = 'GET',
  payload?: string | Record<string, unknown>,
  headers: Record<string, string> = {},
  target = app
) =>
  target.inject({
    method,
    url: url.startsWith('/') ? url : new URL(url).pathname + new URL(url).search,
    headers: { host: config.origin.host, ...headers },
    ...(payload === undefined ? {} : { payload }),
  });
const headers = { origin: config.origin.origin, accept: 'application/json' };
const tokenRequest = (route: string, fields: Record<string, string>) =>
  request(
    `${config.issuer}/oauth2/${route}`,
    'POST',
    new URLSearchParams({ client_id: clientId, ...fields }).toString(),
    { 'content-type': 'application/x-www-form-urlencoded' }
  );
const verifier = randomUUID() + randomUUID();
const challenge = createHash('sha256').update(verifier).digest('base64url');
let cookie = '';
const project = randomUUID();
const secondProject = randomUUID();
const profile = randomUUID();

type ConsentResponse = Pick<Awaited<ReturnType<typeof request>>, 'statusCode' | 'headers' | 'json'>;
type ConsentRequest = (...args: Parameters<typeof request>) => Promise<ConsentResponse>;

function redirect(response: ConsentResponse) {
  const target = response.headers.location ?? response.json().url;
  assert.equal(typeof target, 'string', `Expected a redirect, got ${response.statusCode}`);
  return new URL(target, config.origin);
}

async function finishConsent(
  url: string,
  loginEmail: string,
  session: string,
  target = app,
  send: ConsentRequest = request
) {
  const start = await send(
    url,
    'GET',
    undefined,
    {
      ...headers,
      ...(session ? { cookie: session } : {}),
    },
    target
  );
  let next = redirect(start);
  if (next.pathname === '/sign-in') {
    const login = await send(
      `${config.issuer}/sign-in/email`,
      'POST',
      { email: loginEmail, password, oauth_query: next.searchParams.toString() },
      headers,
      target
    );
    const setCookie = login.headers['set-cookie'];
    assert.ok(setCookie, `Login returned ${login.statusCode}`);
    session = (Array.isArray(setCookie) ? setCookie : [setCookie])
      .map(value => value.split(';', 1)[0])
      .join('; ');
    next = redirect(login);
  }
  if (next.pathname === '/consent') {
    assert.equal((await send(next.href, 'GET', undefined, {}, target)).statusCode, 200);
    next = redirect(
      await send(
        `${config.issuer}/oauth2/consent`,
        'POST',
        { accept: true, oauth_query: next.searchParams.toString() },
        { ...headers, cookie: session },
        target
      )
    );
  }
  return { next, session };
}

async function authorize(resource: string, client = clientId, scope = 'mcp:tools offline_access') {
  const state = randomUUID();
  const query = new URLSearchParams({
    resource,
    client_id: client,
    redirect_uri: redirectUri,
    scope,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  });
  const { next, session } = await finishConsent(
    `${config.issuer}/oauth2/authorize?${query}`,
    email,
    cookie
  );
  cookie = session;
  assert.equal(next.origin + next.pathname, redirectUri);
  assert.equal(next.searchParams.get('iss'), config.issuer);
  assert.equal(next.searchParams.get('state'), state);
  const code = next.searchParams.get('code');
  assert.ok(code);
  return {
    client_id: client,
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    resource,
  };
}

const mcp = (resource: string, token?: string, call = false, target = app) =>
  request(
    resource,
    'POST',
    JSON.stringify({
      jsonrpc: '2.0',
      id: randomUUID(),
      method: call ? 'tools/call' : 'tools/list',
      params: {
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': {},
        },
        ...(call ? { name: 'staging_add', arguments: { left: 4, right: 2 } } : {}),
      },
    }),
    {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': call ? 'tools/call' : 'tools/list',
      ...(call ? { 'mcp-name': 'staging_add' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    target
  );

async function withMcpClient(
  resource: string,
  token: string,
  legacy: boolean,
  target: typeof app,
  use: (client: Client) => Promise<void>
) {
  const client = new Client(
    { name: 'auth-proof-check', version: '1.0.0' },
    { versionNegotiation: { mode: legacy ? 'legacy' : { pin: '2026-07-28' } } }
  );
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: async (url, init) => {
          const outgoing = new Headers(init?.headers);
          assert.equal(
            outgoing.get('authorization') === `Bearer ${token}`,
            true,
            'MCP SDK request must carry the issued access token'
          );
          const result = await request(
            String(url),
            init?.method as InjectMethod,
            typeof init?.body === 'string' ? init.body : undefined,
            Object.fromEntries(outgoing),
            target
          );
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(result.headers))
            if (typeof value === 'string') responseHeaders.set(key, value);
          return new Response(result.body || null, {
            status: result.statusCode,
            headers: responseHeaders,
          });
        },
      })
    );
    await use(client);
  } finally {
    await client.close();
  }
}

async function invoke(resource: string, token: string, legacy: boolean, target = app) {
  await withMcpClient(resource, token, legacy, target, async client => {
    assert.equal((await client.listTools()).tools[0]?.name, 'staging_add');
    assert.deepEqual(
      (await client.callTool({ name: 'staging_add', arguments: { left: 4, right: 2 } }))
        .structuredContent,
      { sum: 6 }
    );
  });
}

async function checkHttpsGateway(
  resource: string,
  loginEmail: string,
  target: typeof app,
  grant: { userId: string; capabilityId: string }
) {
  const cert = process.env.AUTH_PROOF_LOOPBACK_TLS_CERT;
  const key = process.env.AUTH_PROOF_LOOPBACK_TLS_KEY;
  assert.ok(cert && key, 'Set both loopback TLS certificate and key paths');

  await withLoopbackHttps(target, config, { cert, key }, async () => {
    const projectId = new URL(resource).pathname.split('/').at(-1)!;
    const preflight = fileURLToPath(
      new URL('../../../scripts/check-mcp-oauth.mjs', import.meta.url)
    );
    const runPreflight = (...args: string[]) =>
      runFile(process.execPath, [preflight, ...args], {
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS,
        },
        timeout: 25_000,
        windowsHide: true,
      });
    assert.match(
      (await runPreflight('--self-hosted', config.origin.origin, projectId)).stdout,
      /readiness checks passed without signing in/
    );
    await assert.rejects(runPreflight(resource, config.issuer, 'mcp:tools'), {
      stdout: /Malformed token rejected with HTTP 401/,
      stderr: /OpenID discovery returned HTTP 404/,
    });
    await assert.rejects(runPreflight('--self-hosted', config.origin.origin, randomUUID()), {
      stderr: /Protected resource metadata returned HTTP 404/,
    });
    const sendHttps: ConsentRequest = async (path, method = 'GET', payload, fields = {}) => {
      const url = new URL(path, config.origin);
      assert.equal(url.origin, config.origin.origin);
      const outgoing = new Headers(fields);
      if (payload && typeof payload !== 'string') outgoing.set('content-type', 'application/json');
      const response = await fetch(url, {
        method,
        headers: outgoing,
        ...(payload === undefined
          ? {}
          : { body: typeof payload === 'string' ? payload : JSON.stringify(payload) }),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      const received = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (url.pathname === '/api/auth/sign-in/email' && response.ok)
        assert.ok(
          cookies.some(value => /^__Secure-.*session_token=.*;.*\bSecure\b/i.test(value)),
          'HTTPS sign-in did not set a Secure session cookie'
        );
      const body = await response.text();
      return {
        statusCode: response.status,
        headers: { ...received, ...(cookies.length ? { 'set-cookie': cookies } : {}) },
        json: () => JSON.parse(body),
      };
    };
    const listTools = (endpoint: string, token?: string) =>
      sendHttps(
        endpoint,
        'POST',
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        token ? { authorization: `Bearer ${token}` } : {}
      );
    const denied = await listTools(resource);
    assert.equal(denied.statusCode, 401);
    const metadataUrl = String(denied.headers['www-authenticate']).match(
      /resource_metadata="([^"]+)"/
    )?.[1];
    assert.ok(metadataUrl, 'MCP challenge did not advertise protected-resource metadata');
    const metadata = await sendHttps(metadataUrl);
    assert.equal(metadata.statusCode, 200);
    assert.equal(metadata.json().resource, resource);
    assert.deepEqual(metadata.json().authorization_servers, [config.issuer]);
    const discovery = await sendHttps('/.well-known/oauth-authorization-server/api/auth');
    assert.equal(discovery.statusCode, 200);
    assert.equal(discovery.json().issuer, config.issuer);
    assert.equal(discovery.json().client_id_metadata_document_supported, true);
    assert.ok(discovery.json().code_challenge_methods_supported.includes('S256'));
    assert.ok(discovery.json().token_endpoint_auth_methods_supported.includes('none'));
    assert.ok(!discovery.json().token_endpoint_auth_methods_supported.includes('private_key_jwt'));

    const state = randomUUID();
    const query = new URLSearchParams({
      resource,
      client_id: chatGptClientId,
      redirect_uri: chatGptCallback,
      response_type: 'code',
      scope: 'mcp:tools offline_access',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    const { next, session } = await finishConsent(
      `${config.issuer}/oauth2/authorize?${query}`,
      loginEmail,
      '',
      target,
      sendHttps
    );
    assert.equal(next.origin + next.pathname, chatGptCallback);
    assert.equal(next.searchParams.get('iss'), config.issuer);
    assert.ok(next.searchParams.get('state') === state);
    const code = next.searchParams.get('code');
    assert.ok(code && session, 'TLS login did not complete authorization');
    const tokenOperation = (path: string, fields: Record<string, string>) =>
      sendHttps(
        `${config.issuer}/oauth2/${path}`,
        'POST',
        new URLSearchParams({ resource, client_id: chatGptClientId, ...fields }).toString(),
        { 'content-type': 'application/x-www-form-urlencoded' }
      );
    const authorizationCode = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: chatGptCallback,
      code_verifier: verifier,
    };
    assert.equal(
      (await tokenOperation('token', { ...authorizationCode, redirect_uri: `${chatGptCallback}/` }))
        .statusCode,
      400
    );
    const exchanged = await tokenOperation('token', authorizationCode);
    assert.equal(exchanged.statusCode, 200);
    const invokePublished = async (token: string) => {
      const client = new Client(
        { name: 'orchera-loopback-https', version: '1.0.0' },
        { versionNegotiation: { mode: { pin: '2026-07-28' } } }
      );
      try {
        await client.connect(
          new StreamableHTTPClientTransport(new URL(resource), {
            requestInit: { headers: { authorization: `Bearer ${token}` } },
          })
        );
        assert.ok((await client.listTools()).tools.some(tool => tool.name === 'staging_add'));
        assert.deepEqual(
          (await client.callTool({ name: 'staging_add', arguments: { left: 4, right: 2 } }))
            .structuredContent,
          { sum: 6 }
        );
      } finally {
        await client.close();
      }
    };
    await invokePublished(exchanged.json().access_token);
    const refreshed = await tokenOperation('token', {
      grant_type: 'refresh_token',
      refresh_token: exchanged.json().refresh_token,
    });
    assert.equal(refreshed.statusCode, 200);
    const token: string = refreshed.json().access_token;
    await invokePublished(token);
    assert.equal(
      (await listTools(managementResourceUrl(config, projectId), token)).statusCode,
      401
    );
    assert.equal(
      (await tokenOperation('revoke', { token, token_type_hint: 'access_token' })).statusCode,
      200
    );
    assert.equal((await listTools(resource, token)).statusCode, 401);

    const recovered = await tokenOperation('token', {
      grant_type: 'refresh_token',
      refresh_token: refreshed.json().refresh_token,
    });
    assert.equal(recovered.statusCode, 200);
    await invokePublished(recovered.json().access_token);

    const setGrant = (enabled: boolean) =>
      sendHttps(
        `/api/projects/${projectId}/mcp-grants/${grant.userId}`,
        'PATCH',
        { kind: 'execution', enabled, capabilityId: grant.capabilityId },
        { ...headers, cookie: session }
      );
    assert.equal((await setGrant(false)).statusCode, 204);
    try {
      assert.equal((await listTools(resource, recovered.json().access_token)).statusCode, 403);
      const refreshedWhileDenied = await tokenOperation('token', {
        grant_type: 'refresh_token',
        refresh_token: recovered.json().refresh_token,
      });
      assert.equal(refreshedWhileDenied.statusCode, 200);
      assert.equal(
        (await listTools(resource, refreshedWhileDenied.json().access_token)).statusCode,
        403
      );
      assert.equal((await listTools(resource, token)).statusCode, 401);
    } finally {
      assert.equal((await setGrant(true)).statusCode, 204);
    }

    const projectList = () => sendHttps('/api/projects', 'GET', undefined, { cookie: session });
    assert.equal((await projectList()).statusCode, 200);
    const logout = await sendHttps('/api/auth/logout', 'POST', '', {
      ...headers,
      cookie: session,
      'content-type': 'application/json',
    });
    assert.equal(logout.statusCode, 200);
    assert.ok(String(logout.headers['set-cookie']).match(/Max-Age=0/i));
    assert.equal((await projectList()).statusCode, 401);
  });
  console.log(
    'Loopback HTTPS gateway passed: OAuth discovery, Secure login, consent, graph invocation, refresh, revocation, live grant denial, and sign-out.'
  );
}

async function checkInspector(resource: string, token: string, inspector: string) {
  const directory = await mkdtemp(join(tmpdir(), 'orchera-inspector-'));
  const configFile = join(directory, 'servers.json');
  try {
    const endpoint = new URL(resource);
    endpoint.protocol = 'http:';
    const port = Number(endpoint.port || 80);
    await app.listen({ host: '127.0.0.1', port });
    await writeFile(
      configFile,
      JSON.stringify({
        mcpServers: {
          orchera: {
            type: 'streamable-http',
            url: endpoint.href,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      }),
      { mode: 0o600 }
    );
    const run = async (method: string, ...args: string[]) => {
      try {
        const { stdout } = await runFile(
          process.execPath,
          [
            inspector,
            '--cli',
            '--config',
            configFile,
            '--server',
            'orchera',
            '--method',
            method,
            ...args,
          ],
          { timeout: 30000, windowsHide: true }
        );
        return stdout;
      } catch (error) {
        const output = error as { stderr?: string; stdout?: string; code?: string | number };
        const sanitized = (output.stderr || output.stdout || String(output.code)).replaceAll(
          token,
          '[redacted]'
        );
        throw new Error(`Inspector ${method} failed: ${sanitized.slice(0, 1500)}`);
      }
    };
    assert.match(await run('tools/list'), /staging_add/);
    assert.match(
      await run(
        'tools/call',
        '--tool-name',
        'staging_add',
        '--tool-arg',
        'left=4',
        '--tool-arg',
        'right=2'
      ),
      /"sum"\s*:\s*6/
    );
    console.log(
      'MCP Inspector independently discovered and invoked staging_add using an issued bearer token.'
    );
  } finally {
    await rm(configFile, { force: true });
    await rmdir(directory);
  }
}

async function checkInspectorOAuth(
  resource: string,
  inspector: string,
  loginEmail: string,
  target: typeof app
) {
  assert.equal(config.origin.origin, `http://127.0.0.1:${config.port}`);
  if (!target.server.listening) await target.listen({ host: '127.0.0.1', port: config.port });
  const directory = await mkdtemp(join(tmpdir(), 'orchera-inspector-oauth-'));
  const terminal = join(directory, 'terminal.cjs');
  try {
    // Provide the CLI's interactive terminal signal while the fixture drives the browser handoff.
    await writeFile(terminal, 'process.stderr.isTTY = true;\n');
    const args = [
      inspector,
      '--cli',
      resource,
      '--transport',
      'http',
      '--client-metadata-url',
      inspectorClient,
      '--callback-url',
      inspectorCallback,
    ];
    const env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      MCP_AUTO_OPEN_ENABLED: 'false',
      MCP_STORAGE_DIR: directory,
      MCP_CLIENT_CONFIG_PATH: join(directory, 'client.json'),
      MCP_INSPECTOR_SECRET_STORE: 'file',
      MCP_INSPECTOR_SECRET_FILE: join(directory, 'secrets.json'),
      NO_COLOR: '1',
    };
    const child = spawn(
      process.execPath,
      ['--require', terminal, ...args, '--method', 'tools/list'],
      {
        env,
        windowsHide: true,
        signal: AbortSignal.timeout(30_000),
      }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => {
      stdout += chunk;
    });
    const complete = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    try {
      const prompt = await new Promise<string>((resolve, reject) => {
        child.stderr.setEncoding('utf8').on('data', chunk => {
          stderr += chunk;
          const url = stderr.match(/Please navigate to: (https?:\/\/[^\s]+)\r?\n/)?.[1];
          if (url) resolve(url);
        });
        void complete.then(
          code => reject(new Error(`Inspector exited before OAuth handoff (${code})`)),
          reject
        );
      });
      const authorizeUrl = new URL(prompt);
      assert.equal(
        authorizeUrl.origin + authorizeUrl.pathname,
        `${config.issuer}/oauth2/authorize`
      );
      for (const [parameter, expected] of Object.entries({
        client_id: inspectorClient,
        resource,
        redirect_uri: inspectorCallback,
        code_challenge_method: 'S256',
      }))
        assert.equal(authorizeUrl.searchParams.get(parameter), expected, parameter);
      const { next } = await finishConsent(authorizeUrl.href, loginEmail, '', target);
      assert.equal(next.origin + next.pathname, inspectorCallback);
      assert.ok(
        next.searchParams.get('state') === authorizeUrl.searchParams.get('state'),
        'Inspector OAuth callback state did not match'
      );
      assert.ok(next.searchParams.has('code'));
      assert.equal(
        (await fetch(next, { redirect: 'error', signal: AbortSignal.timeout(5000) })).status,
        200
      );
      assert.equal(await complete, 0, 'Inspector OAuth discovery failed');
      assert.ok(stdout.includes('staging_add'), 'Inspector did not discover staging_add');
    } finally {
      if (child.exitCode === null) child.kill();
      await complete.catch(() => {});
    }
    const result = await runFile(
      process.execPath,
      [
        ...args,
        '--stored-auth-only',
        '--method',
        'tools/call',
        '--tool-name',
        'staging_add',
        '--tool-arg',
        'left=4',
        '--tool-arg',
        'right=2',
      ],
      { env, timeout: 30_000, windowsHide: true }
    ).catch(() => {
      throw new Error('Inspector authenticated tools/call failed');
    });
    assert.ok(/"sum"\s*:\s*6/.test(result.stdout), 'Inspector did not return the expected sum');
    console.log(
      'MCP Inspector completed CIMD, PKCE, login, consent, and invoked the published graph.'
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function percentiles(samples: number[]) {
  const sorted = samples.toSorted((a, b) => a - b);
  return Object.fromEntries(
    [50, 95, 99].map(percentile => [
      `p${percentile}`,
      Number(sorted[Math.ceil((sorted.length * percentile) / 100) - 1]!.toFixed(3)),
    ])
  );
}

async function benchmark(resource: string, token: string) {
  benchmarkToken = await (await actualInspect(token)).json();
  const samples = async (bypass: boolean) => {
    benchmarkBypass = bypass;
    timings.length = 0;
    const startCount = queryCount;
    const start = performance.now();
    const elapsed: number[] = [];
    for (let batch = 0; batch < 30; batch++)
      await Promise.all(
        Array.from({ length: 10 }, async () => {
          const begin = performance.now();
          const response = await mcp(resource, token, true);
          assert.equal(
            response.statusCode,
            200,
            response.statusCode === 200 ? undefined : response.body
          );
          elapsed.push(performance.now() - begin);
        })
      );
    return {
      invocationMs: percentiles(elapsed),
      introspectionMs: timings.length ? percentiles(timings) : undefined,
      queriesPerCall: (queryCount - startCount) / elapsed.length,
      callsPerSecond: Math.round((elapsed.length * 1000) / (performance.now() - start)),
    };
  };
  const baseline = await samples(true);
  const authenticated = await samples(false);
  available = false;
  const outageStart = performance.now();
  const outage = await Promise.all(Array.from({ length: 10 }, () => mcp(resource, token, true)));
  assert.ok(outage.every(response => response.statusCode === 503));
  available = true;
  console.log(
    JSON.stringify({
      concurrency: 10,
      callsPerSample: 300,
      baseline,
      authenticated,
      outageBatchMs: Number((performance.now() - outageStart).toFixed(3)),
    })
  );
}

try {
  await bootstrap(db, auth, config, email, password);
  const signedOnly = withChatGptPublicClientNegotiation(() =>
    Response.json({
      client_id: chatGptClientId,
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_methods_supported: ['private_key_jwt'],
    })
  );
  assert.equal((await signedOnly(chatGptClientId)).status, 400);
  const localConfig = { ...config, mode: 'local' as const };
  const limited = openProof(localConfig);
  const limitedApp = buildProofApp(limited.db, limited.auth, localConfig);
  try {
    const signIn = (peer: string, forwarded: string) =>
      limitedApp.inject({
        method: 'POST',
        url: `${config.issuer}/sign-in/email`,
        remoteAddress: peer,
        headers: {
          ...headers,
          host: config.origin.host,
          'x-forwarded-for': forwarded,
          [clientIpHeader]: forwarded,
        },
        payload: { email, password },
      });
    for (let index = 1; index <= 3; index++)
      assert.equal((await signIn('192.0.2.10', `198.51.100.${index}`)).statusCode, 200);
    const limitedResponse = await signIn('192.0.2.10', '198.51.100.4');
    assert.equal(limitedResponse.statusCode, 429);
    assert.ok(Number(limitedResponse.headers['x-retry-after']) > 0);
    assert.equal((await signIn('192.0.2.11', '198.51.100.4')).statusCode, 200);
    console.log('Local sign-in rate limiting passed using the connected peer address.');
  } finally {
    await limitedApp.close();
    await limited.db.$disconnect();
  }
  const stagedOwnerId = randomUUID();
  const stagedProjectId = randomUUID();
  const stagedEmail = `${stagedOwnerId}@orchera.invalid`;
  await db.domainUser.create({ data: { id: stagedOwnerId } });
  const stagedResource = await setResource(
    db,
    config,
    'projects',
    stagedProjectId,
    stagedProjectId,
    true,
    { ownerId: stagedOwnerId }
  );
  await db.oauthResource.update({
    where: { identifier: stagedResource },
    data: { name: 'Staged migration fixture' },
  });
  const invite = await issueLinkInvite(db, stagedOwnerId, stagedEmail);
  assert.equal(
    (await request('/rehearsal/link', 'POST', { token: invite, password })).statusCode,
    403
  );
  const claimsOfInvite = await Promise.all([
    request('/rehearsal/link', 'POST', { token: invite, password }, headers),
    request('/rehearsal/link', 'POST', { token: invite, password }, headers),
  ]);
  assert.deepEqual(claimsOfInvite.map(result => result.statusCode).sort(), [200, 400]);
  const stagedUser = await db.user.findUniqueOrThrow({ where: { email: stagedEmail } });
  const stagedIdentity = await db.identity.findUniqueOrThrow({
    where: { issuer_subject: { issuer: config.issuer, subject: stagedUser.id } },
  });
  assert.equal(stagedIdentity.userId, stagedOwnerId);
  const stagedLogin = await request(
    `${config.issuer}/sign-in/email`,
    'POST',
    { email: stagedEmail, password },
    headers
  );
  const stagedCookie = [stagedLogin.headers['set-cookie']]
    .flat()
    .filter(Boolean)
    .map(value => value!.split(';', 1)[0])
    .join('; ');
  assert.equal(stagedLogin.statusCode, 200);
  assert.match(
    (await request('/', 'GET', undefined, { cookie: stagedCookie })).body,
    /Staged migration fixture/
  );
  if (process.env.AUTH_STUDIO_REHEARSAL_DATABASE_URL) {
    const pool = openStudioRehearsal(process.env);
    const grants = new McpGrants(pool);
    let rehearsalInspect = actualInspect;
    const importExecution = async (projectId: string, capabilityId: string) => {
      const result = await importLegacyGrants(pool, [
        {
          kind: 'execution',
          issuer: previousIssuer,
          subject: stagedOwnerId,
          projectId,
          capabilityId,
        },
      ]);
      assert.deepEqual(result.exceptions, []);
      assert.equal(result.inserted, 1);
    };
    let introspectionAvailable = true;
    const buildRehearsal = () =>
      buildProofApp(
        db,
        auth,
        config,
        actualInspect,
        server => {
          registerStudioRehearsal(server, pool, db, auth, config, async token => {
            if (!introspectionAvailable) throw new Error('Synthetic introspection outage');
            return rehearsalInspect(token);
          });
        },
        true
      );
    let rehearsal = buildRehearsal();
    try {
      if (config.databaseSchema === sharedAuthSchema) {
        const directory = await mkdtemp(join(tmpdir(), 'orchera-owner-link-'));
        try {
          const projection = {
            userId: randomUUID(),
            projectId: randomUUID(),
            name: 'Projected Studio owner',
            role: 'owner',
          };
          const path = join(directory, 'projection.json');
          const invitation = join(directory, 'invitation.txt');
          const retry = join(directory, 'retry-invitation.txt');
          const email = `${projection.userId}@orchera.invalid`;
          await writeFile(path, JSON.stringify(projection));
          const launcher = fileURLToPath(
            new URL('../../../scripts/auth-proof.mjs', import.meta.url)
          );
          const issue = (output: string) =>
            runFile(
              process.execPath,
              [launcher, 'staging-link', path, output, email, '--publish-fixture'],
              {
                env: { ...process.env, AUTH_PROOF_ENV_FILE: join(directory, 'unused.env') },
              }
            );
          await issue(invitation);
          await issue(retry);
          const prepared = await pool.query<{
            exactOwner: string[];
            approvals: number;
            auditedOperator: boolean;
          }>(
            `SELECT ARRAY(SELECT "userId" FROM "ProjectMembership" WHERE "projectId" = $1) AS "exactOwner",
               (SELECT count(*)::int FROM "DeploymentApproval" WHERE "projectId" = $1) AS approvals,
               EXISTS (SELECT 1 FROM "DeploymentActivation" a
                 JOIN "UserIdentity" i ON i."userId" = a."actorId" AND i.issuer = $2
                 JOIN "orchera_auth"."Identity" l ON l.issuer = i.issuer AND l.subject = i.subject
                 JOIN "orchera_auth"."DomainUser" u ON u.id = l."userId" AND u.admin
                 WHERE a."projectId" = $1) AS "auditedOperator"`,
            [projection.projectId, config.issuer]
          );
          assert.deepEqual(prepared.rows, [
            { exactOwner: [projection.userId], approvals: 1, auditedOperator: true },
          ]);
          const readInvite = async (file: string) => {
            const href = (await readFile(file, 'utf8'))
              .split('\n')
              .find(line => line.startsWith(config.origin.origin + '/rehearsal/link#'));
            assert.ok(href, 'Expected an invitation in the private file');
            return { token: new URL(href).hash.slice(1), password };
          };
          const editableRole = async (role: 'owner' | 'editor') =>
            pool.query(
              'UPDATE "ProjectMembership" SET role = $1 WHERE "projectId" = $2 AND "userId" = $3',
              [role, projection.projectId, projection.userId]
            );
          await editableRole('editor');
          try {
            assert.equal(
              (
                await request(
                  '/rehearsal/link',
                  'POST',
                  await readInvite(retry),
                  headers,
                  rehearsal
                )
              ).statusCode,
              400
            );
            assert.equal(await db.user.findUnique({ where: { email } }), null);
          } finally {
            await editableRole('owner');
          }
          const input = await readInvite(invitation);
          assert.equal((await request('/rehearsal/link', 'POST', input, headers)).statusCode, 400);
          assert.equal(
            (await request('/rehearsal/link', 'POST', input, {}, rehearsal)).statusCode,
            403
          );
          const claims = await Promise.all([
            request('/rehearsal/link', 'POST', input, headers, rehearsal),
            request('/rehearsal/link', 'POST', input, headers, rehearsal),
          ]);
          assert.deepEqual(claims.map(response => response.statusCode).sort(), [200, 400]);
          const linked = await db.user.findUniqueOrThrow({ where: { email } });
          const mapped = await pool.query<{ userId: string }>(
            'SELECT "userId" FROM "UserIdentity" WHERE issuer = $1 AND subject = $2',
            [config.issuer, linked.id]
          );
          assert.deepEqual(mapped.rows, [{ userId: projection.userId }]);
          const login = await request(
            `${config.issuer}/sign-in/email`,
            'POST',
            { email, password },
            headers,
            rehearsal
          );
          assert.equal(login.statusCode, 200);
          const linkedCookie = [login.headers['set-cookie']]
            .flat()
            .filter(Boolean)
            .map(value => value!.split(';', 1)[0])
            .join('; ');
          const { projectId, userId } = projection;
          const capabilities = await request(
            `/api/projects/${projectId}/capabilities`,
            'GET',
            undefined,
            { ...headers, cookie: linkedCookie },
            rehearsal
          );
          assert.equal(capabilities.statusCode, 200);
          const tools: { id: string; name: string }[] = capabilities.json();
          assert.deepEqual(
            tools.map(tool => tool.name),
            ['staging_add']
          );
          const resource = resourceUrl(config, 'projects', projectId);
          const metadata = await request(
            '/.well-known/oauth-protected-resource' + new URL(resource).pathname,
            'GET',
            undefined,
            {},
            rehearsal
          );
          assert.equal(metadata.statusCode, 200);
          cookie = linkedCookie;
          const token = await tokenRequest('token', await authorize(resource));
          assert.equal(token.statusCode, 200);
          await invoke(resource, token.json().access_token, false, rehearsal);
          const revoked = await request(
            `/api/projects/${projectId}/mcp-grants/${userId}`,
            'PATCH',
            { kind: 'execution', capabilityId: tools[0]!.id, enabled: false },
            { ...headers, cookie: linkedCookie },
            rehearsal
          );
          assert.equal(revoked.statusCode, 204);
          await assert.rejects(issue(join(directory, 'revoked-retry.txt')), {
            stderr: /Existing staging_add or its grant differs/,
          });
          assert.equal(
            (await mcp(resource, token.json().access_token, true, rehearsal)).statusCode,
            403
          );
          cookie = '';
          console.log(
            'Projected Studio owner passed: one-time link kept the owner UUID and invoked the prepublished fixture.'
          );
        } finally {
          await rm(directory, { force: true, recursive: true });
        }
      }
      await importRehearsalOwner(pool, stagedIdentity, stagedProjectId);
      const capabilityId = await publishRehearsalGraph(
        rehearsal,
        config,
        stagedProjectId,
        stagedCookie
      );
      await importExecution(stagedProjectId, capabilityId);
      const auditScript = fileURLToPath(
        new URL('../../scripts/check-auth-grants.ts', import.meta.url)
      );
      for (const inserted of [1, 0]) {
        const { stdout }: { stdout: string } = await runFile(
          process.execPath,
          [auditScript, '--apply'],
          {
            encoding: 'utf8',
            env: {
              ...process.env,
              AUTH_REHEARSAL_DATABASE_URL: process.env.AUTH_STUDIO_REHEARSAL_DATABASE_URL,
              EXECUTION_MCP_ORIGIN: 'https://execution.example.test',
              EXECUTION_OAUTH_ISSUER: previousIssuer,
              EXECUTION_OAUTH_JWKS_URL: previousIssuer + '.well-known/jwks.json',
              EXECUTION_MCP_GRANTS: JSON.stringify([
                {
                  projectId: stagedProjectId,
                  subject: stagedOwnerId,
                  capabilityIds: [capabilityId],
                },
              ]),
              MANAGEMENT_MCP_ORIGIN: 'https://management.example.test',
              MANAGEMENT_OAUTH_ISSUER: previousIssuer,
              MANAGEMENT_OAUTH_JWKS_URL: previousIssuer + '.well-known/jwks.json',
              MANAGEMENT_MCP_USERS: JSON.stringify([
                { projectId: stagedProjectId, subject: stagedOwnerId },
              ]),
            },
          }
        );
        assert.deepEqual(JSON.parse(stdout), { checked: 2, mapped: 2, inserted, exceptions: [] });
      }
      if (process.env.AUTH_STUDIO_REHEARSAL_FRONTEND) {
        const frontend = new URL(process.env.AUTH_STUDIO_REHEARSAL_FRONTEND);
        if (
          frontend.protocol !== 'http:' ||
          frontend.hostname !== '127.0.0.1' ||
          frontend.href !== `${frontend.origin}/` ||
          config.origin.origin !== `http://127.0.0.1:${config.port}`
        )
          throw new Error('Studio page smoke test requires loopback HTTP origins');
        await rehearsal.listen({ host: '127.0.0.1', port: config.port });
        const getPage = async (path: string, cookie?: string) => {
          const response = await fetch(new URL(path, frontend), {
            headers: cookie ? { cookie } : {},
            redirect: 'error',
            signal: AbortSignal.timeout(45_000),
          });
          assert.equal(response.status, 200);
          return response.text();
        };
        const signedOutPage = await getPage('/studio');
        assert.match(signedOutPage, /Build your/);
        assert.doesNotMatch(signedOutPage, /Your Orchera user ID/);
        const projectList = await getPage('/studio', stagedCookie);
        assert.match(projectList, /Staged migration fixture/);
        const projectPath = `/studio/projects/${stagedProjectId}`;
        const projectPage = await getPage(projectPath, stagedCookie);
        assert.match(projectPage, /Staging add/);
        assert.match(projectPage, /Disable MCP access/);
        assert.match(projectPage, /Capability profiles/);
        assert.match(projectPage, /MCP permissions/);
        assert.match(projectPage, /Copy URL to run tools/);
        if (config.databaseSchema === sharedAuthSchema) {
          assert.match(projectList, /Your Orchera user ID/);
          assert.ok(projectList.includes(stagedOwnerId));
          assert.match(projectPage, /New editor’s email/);
          assert.match(projectPage, /Existing editor’s Orchera user ID/);
        }
        const profileResponse = await request(
          `/api/projects/${stagedProjectId}/profiles`,
          'POST',
          { name: 'Studio page profile', enabled: true, capabilityIds: [capabilityId] },
          { ...headers, cookie: stagedCookie },
          rehearsal
        );
        assert.equal(profileResponse.statusCode, 201);
        const withProfile = await getPage(projectPath, stagedCookie);
        assert.match(withProfile, /Studio page profile/);
        assert.ok(withProfile.includes(`/mcp/profiles/${profileResponse.json().id}`));
        for (const enabled of [false, true]) {
          const changed = await request(
            `/api/projects/${stagedProjectId}/mcp-access`,
            'PATCH',
            { enabled },
            { ...headers, cookie: stagedCookie },
            rehearsal
          );
          assert.deepEqual(changed.json(), { enabled, synchronized: true });
          assert.match(
            await getPage(projectPath, stagedCookie),
            enabled ? /Disable MCP access/ : /Enable MCP access/
          );
        }
        console.log(
          'Next.js Studio rendered the signed-out view, linked owner project and both MCP access settings.'
        );
      }
      cookie = stagedCookie;
      const issued = await tokenRequest('token', await authorize(stagedResource));
      assert.equal(issued.statusCode, 200);
      const token: string = issued.json().access_token;
      await invoke(stagedResource, token, false, rehearsal);
      await invoke(stagedResource, token, true, rehearsal);
      if (process.env.AUTH_PROOF_INSPECTOR_OAUTH_CLI)
        await checkInspectorOAuth(
          stagedResource,
          process.env.AUTH_PROOF_INSPECTOR_OAUTH_CLI,
          stagedEmail,
          rehearsal
        );
      if (process.env.AUTH_PROOF_CODEX_BINARY) {
        assert.equal(config.origin.origin, `http://127.0.0.1:${config.port}`);
        if (!rehearsal.server.listening)
          await rehearsal.listen({ host: '127.0.0.1', port: config.port });
        await invokeWithCodex(process.env.AUTH_PROOF_CODEX_BINARY, stagedResource, async url => {
          assert.equal(url.origin + url.pathname, `${config.issuer}/oauth2/authorize`);
          assert.equal(url.searchParams.get('client_id'), codexClientId);
          assert.equal(url.searchParams.get('resource'), stagedResource);
          assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
          const callback = new URL(url.searchParams.get('redirect_uri') ?? '');
          assert.equal(callback.protocol, 'http:');
          assert.equal(callback.hostname, '127.0.0.1');
          assert.equal(callback.pathname, '/callback');
          assert.ok(callback.port && !callback.search && !callback.hash);
          const { next } = await finishConsent(url.href, stagedEmail, '', rehearsal);
          assert.equal(next.origin + next.pathname, callback.href);
          assert.equal(next.searchParams.get('iss'), config.issuer);
          assert.ok(next.searchParams.get('state') === url.searchParams.get('state'));
          assert.ok(next.searchParams.has('code'));
          const response = await fetch(next, {
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
          });
          await response.body?.cancel();
          assert.equal(response.status, 200, 'Codex rejected the loopback callback');
        });
        console.log('Codex completed CIMD, PKCE and invoked the published staging_add graph.');
      }
      if (process.env.AUTH_PROOF_LOOPBACK_TLS_CERT || process.env.AUTH_PROOF_LOOPBACK_TLS_KEY)
        await checkHttpsGateway(stagedResource, stagedEmail, rehearsal, {
          userId: stagedOwnerId,
          capabilityId,
        });
      await rehearsal.close();
      rehearsal = buildRehearsal();
      await invoke(stagedResource, token, false, rehearsal);
      const executionStatus = async (resource: string, authorization?: string, session?: string) =>
        (
          await request(
            resource,
            'POST',
            { jsonrpc: '2.0', method: 'tools/list' },
            {
              ...(authorization ? { authorization: `Bearer ${authorization}` } : {}),
              ...(session ? { cookie: session } : {}),
            },
            rehearsal
          )
        ).statusCode;
      assert.equal(await executionStatus(stagedResource, undefined, stagedCookie), 401);
      assert.equal(await executionStatus(stagedResource, issued.json().refresh_token), 401);
      const managementResource = managementResourceUrl(config, stagedProjectId);
      const managementMetadata = await request(
        '/.well-known/oauth-protected-resource' + new URL(managementResource).pathname,
        'GET',
        undefined,
        {},
        rehearsal
      );
      assert.equal(managementMetadata.statusCode, 200);
      assert.equal(managementMetadata.json().resource, managementResource);
      assert.deepEqual(managementMetadata.json().scopes_supported, [managementScope]);
      assert.equal(await executionStatus(managementResource, undefined, stagedCookie), 401);
      assert.equal(await executionStatus(managementResource, token), 401);
      const managementGrant = await authorize(
        managementResource,
        managementClient,
        `${managementScope} offline_access`
      );
      const managed = await tokenRequest('token', managementGrant);
      assert.equal(managed.statusCode, 200);
      const managementToken: string = managed.json().access_token;
      const offlineOnly = await tokenRequest(
        'token',
        await authorize(managementResource, managementClient, 'offline_access')
      );
      assert.equal(offlineOnly.statusCode, 200);
      assert.equal(await executionStatus(managementResource, offlineOnly.json().access_token), 403);
      assert.equal(await executionStatus(stagedResource, managementToken), 401);
      await withMcpClient(managementResource, managementToken, false, rehearsal, async client => {
        const names = (await client.listTools()).tools.map(tool => tool.name);
        assert.ok(names.includes('test_tool'));
        assert.ok(!names.some(name => /publish|activate/.test(name)));
        const tested = await client.callTool({
          name: 'test_tool',
          arguments: { capabilityId, revision: 1, arguments: { left: 4, right: 2 } },
        });
        assert.equal(tested.isError, undefined);
        assert.partialDeepStrictEqual(tested.structuredContent, {
          capabilityId,
          revision: 1,
          success: true,
        });
      });
      await pool.query(
        'DELETE FROM "McpManagementGrant" WHERE "projectId" = $1 AND "userId" = $2',
        [stagedProjectId, stagedOwnerId]
      );
      assert.equal(await executionStatus(managementResource, managementToken), 403);
      await invoke(stagedResource, token, false, rehearsal);
      const restored = await importLegacyGrants(pool, [
        {
          kind: 'management',
          issuer: previousIssuer,
          subject: stagedOwnerId,
          projectId: stagedProjectId,
        },
      ]);
      assert.equal(restored.inserted, 1);
      const rotatedManagement = await tokenRequest('token', {
        client_id: managementClient,
        grant_type: 'refresh_token',
        refresh_token: managed.json().refresh_token,
        resource: managementResource,
      });
      assert.equal(rotatedManagement.statusCode, 200);
      const freshManagementToken: string = rotatedManagement.json().access_token;
      await withMcpClient(
        managementResource,
        freshManagementToken,
        false,
        rehearsal,
        async client => {
          const validated = await client.callTool({
            name: 'validate_tool',
            arguments: { capabilityId, revision: 1 },
          });
          assert.deepEqual(validated.structuredContent, { capabilityId, revision: 1, valid: true });
        }
      );
      assert.equal(
        (
          await tokenRequest('revoke', {
            client_id: managementClient,
            token: freshManagementToken,
            token_type_hint: 'access_token',
            resource: managementResource,
          })
        ).statusCode,
        200
      );
      assert.equal(await executionStatus(managementResource, freshManagementToken), 401);
      assert.equal(
        await executionStatus(resourceUrl(config, 'projects', secondProject), token),
        401
      );
      await pool.query('DELETE FROM "ProjectMembership" WHERE "projectId" = $1 AND "userId" = $2', [
        stagedProjectId,
        stagedOwnerId,
      ]);
      assert.equal(await executionStatus(stagedResource, token), 403);
      assert.equal(await executionStatus(managementResource, managementToken), 403);
      await pool.query(
        'INSERT INTO "ProjectMembership" ("projectId", "userId", role) VALUES ($1, $2, $3)',
        [stagedProjectId, stagedOwnerId, 'owner']
      );
      assert.deepEqual(await grants.listExecution(stagedProjectId, stagedOwnerId), []);
      assert.equal(await executionStatus(stagedResource, token), 403);
      await importExecution(stagedProjectId, capabilityId);
      await pool.query(
        'DELETE FROM "McpExecutionGrant" WHERE "projectId" = $1 AND "userId" = $2 AND "capabilityId" = $3',
        [stagedProjectId, stagedOwnerId, capabilityId]
      );
      assert.equal(await executionStatus(stagedResource, token), 403);
      await importExecution(stagedProjectId, capabilityId);
      introspectionAvailable = false;
      assert.equal(await executionStatus(stagedResource, token), 503);
      introspectionAvailable = true;
      const rotated = await tokenRequest('token', {
        grant_type: 'refresh_token',
        refresh_token: issued.json().refresh_token,
        resource: stagedResource,
      });
      assert.equal(rotated.statusCode, 200);
      const replacement: string = rotated.json().access_token;
      await invoke(stagedResource, replacement, false, rehearsal);
      if (process.env.AUTH_PROOF_BENCHMARK_PUBLISHED === '1') {
        const [deployed] = await new DirectToolDeployments(pool).listGranted(
          stagedProjectId,
          [capabilityId],
          'staging_add'
        );
        assert.ok(deployed?.artifact.type === 'graph');
        const artifact = deployed.artifact.graph;
        const originalQuery = pool.query;
        let domainQueries = 0;
        pool.query = new Proxy(originalQuery, {
          apply(query, receiver, args) {
            domainQueries++;
            return Reflect.apply(query, receiver, args);
          },
        });
        const concurrency = 10;
        const callsPerSample = 300;
        const measure = async (call: () => Promise<unknown>) => {
          const batch = () =>
            Promise.all(
              Array.from({ length: concurrency }, async () => {
                const started = performance.now();
                await call();
                return performance.now() - started;
              })
            );
          await batch();
          await batch();
          const authStart = queryCount;
          const domainStart = domainQueries;
          const started = performance.now();
          const latencies: number[] = [];
          for (let batchIndex = 0; batchIndex < callsPerSample / concurrency; batchIndex++)
            latencies.push(...(await batch()));
          return {
            latencyMs: percentiles(latencies),
            callsPerSecond: Math.round((callsPerSample * 1000) / (performance.now() - started)),
            providerQueriesPerCall: (queryCount - authStart) / callsPerSample,
            domainQueriesPerCall: (domainQueries - domainStart) / callsPerSample,
          };
        };
        const callPublished = async () => {
          const response = await mcp(stagedResource, replacement, true, rehearsal);
          assert.equal(response.statusCode, 200);
          assert.match(response.body, /"structuredContent":\s*\{\s*"sum":\s*6\s*\}/);
        };
        try {
          const validate = async () => {
            assert.equal(
              typeof (await verifyToken(actualInspect, replacement, config.issuer, stagedResource)),
              'object'
            );
          };
          const introspection = await measure(validate);
          const profile = new Map<string, { calls: number; durationMs: number }>();
          const profileCalls = 20;
          providerQueryProfile = profile;
          try {
            for (let index = 0; index < profileCalls; index++) await validate();
          } finally {
            providerQueryProfile = undefined;
          }
          const providerOperations = [...profile]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([operation, sample]) => ({
              operation,
              queriesPerVerification: sample.calls / profileCalls,
              queryMsPerVerification: Number((sample.durationMs / profileCalls).toFixed(2)),
            }));
          assert.equal(
            providerOperations.reduce(
              (total, operation) => total + operation.queriesPerVerification,
              0
            ),
            introspection.providerQueriesPerCall
          );
          const graph = await measure(async () => {
            const result = await executeGraphArtifact(artifact, { left: 4, right: 2 });
            assert.ok(result.success);
            assert.deepEqual(result.output, { sum: 6 });
          });
          const claims = await (await actualInspect(replacement)).json();
          rehearsalInspect = async () => Response.json(claims);
          const fixedIntrospection = await measure(callPublished);
          rehearsalInspect = actualInspect;
          const authenticated = await measure(callPublished);
          introspectionAvailable = false;
          const outageStart = performance.now();
          const outage = await Promise.all(
            Array.from({ length: concurrency }, () =>
              mcp(stagedResource, replacement, true, rehearsal)
            )
          );
          assert.ok(outage.every(response => response.statusCode === 503));
          console.log(
            JSON.stringify({
              benchmark: 'published-graph',
              databaseSchema: config.databaseSchema,
              concurrency,
              callsPerSample,
              introspection,
              providerOperations,
              graph,
              fixedIntrospection,
              authenticated,
              outageBatchMs: Number((performance.now() - outageStart).toFixed(3)),
            })
          );
        } finally {
          introspectionAvailable = true;
          rehearsalInspect = actualInspect;
          pool.query = originalQuery;
        }
      }
      assert.equal(
        (
          await tokenRequest('revoke', {
            token: replacement,
            token_type_hint: 'access_token',
            resource: stagedResource,
          })
        ).statusCode,
        200
      );
      assert.equal(await executionStatus(stagedResource, replacement), 401);
      const createProject = async (name: string) => {
        const response = await request(
          '/api/projects',
          'POST',
          { name },
          {
            ...headers,
            cookie: stagedCookie,
          },
          rehearsal
        );
        assert.equal(response.statusCode, 201);
        return response.json().id as string;
      };
      const metadataFor = (id: string) =>
        request(
          `/.well-known/oauth-protected-resource/mcp/projects/${id}`,
          'GET',
          undefined,
          {},
          rehearsal
        );
      const created = await createProject('Created after startup');
      const createdResource = resourceUrl(config, 'projects', created);
      assert.ok(await db.oauthResource.findUnique({ where: { identifier: createdResource } }));
      assert.equal((await metadataFor(created)).json().resource, createdResource);
      const internalId = `${introspectionClient}-temporarily-unavailable`;
      const moveIntrospectionClient = (from: string, to: string) =>
        db.oauthClient.update({ where: { clientId: from }, data: { clientId: to } });
      await moveIntrospectionClient(introspectionClient, internalId);
      let pending: string;
      try {
        pending = await createProject('Provisioning retry fixture');
        assert.equal(await db.resource.findUnique({ where: { id: pending } }), null);
        assert.equal((await metadataFor(pending)).statusCode, 503);
      } finally {
        await moveIntrospectionClient(internalId, introspectionClient);
      }
      const recovered = await Promise.all([metadataFor(pending), metadataFor(pending)]);
      for (const response of recovered) {
        assert.equal(response.statusCode, 200);
        assert.equal(response.json().resource, resourceUrl(config, 'projects', pending));
      }
      assert.equal((await metadataFor(randomUUID())).statusCode, 404);
      const newCapability = await publishRehearsalGraph(rehearsal, config, created, stagedCookie);
      const studioHeaders = { ...headers, cookie: stagedCookie };
      const grantPath = `/api/projects/${created}/mcp-grants`;
      const ownerGrant = `${grantPath}/${stagedOwnerId}`;
      const grantExecution = (enabled: boolean, capabilityId = newCapability) =>
        request(
          ownerGrant,
          'PATCH',
          { kind: 'execution', enabled, capabilityId },
          studioHeaders,
          rehearsal
        );
      const grantManagement = (enabled: boolean) =>
        request(ownerGrant, 'PATCH', { kind: 'management', enabled }, studioHeaders, rehearsal);
      const readGrants = () => request(grantPath, 'GET', undefined, studioHeaders, rehearsal);
      assert.deepEqual((await readGrants()).json(), [
        {
          userId: stagedOwnerId,
          role: 'owner',
          isSelf: true,
          execution: [],
          management: false,
          ...(config.databaseSchema === sharedAuthSchema ? { email: stagedEmail } : {}),
        },
      ]);
      assert.equal((await grantExecution(true, capabilityId)).statusCode, 404);
      const sameClient = await db.oauthClient.findUniqueOrThrow({ where: { clientId } });
      const newToken = await tokenRequest('token', await authorize(createdResource));
      assert.equal(newToken.statusCode, 200);
      assert.equal(
        (await db.oauthClient.findUniqueOrThrow({ where: { clientId } })).id,
        sameClient.id
      );
      const projectToken: string = newToken.json().access_token;
      assert.equal(await executionStatus(createdResource, projectToken), 403);
      assert.equal((await grantExecution(true)).statusCode, 204);
      assert.equal((await grantExecution(true)).statusCode, 204);
      await invoke(createdResource, projectToken, false, rehearsal);
      assert.equal((await grantExecution(false)).statusCode, 204);
      assert.equal(await executionStatus(createdResource, projectToken), 403);
      assert.equal((await grantExecution(true)).statusCode, 204);
      const mcpAccess = `/api/projects/${created}/mcp-access`;
      const setAccess = (enabled: boolean) =>
        request(mcpAccess, 'PATCH', { enabled }, studioHeaders, rehearsal);
      const profilePath = `/api/projects/${created}/profiles`;
      const settings = {
        name: 'Arithmetic profile',
        enabled: true,
        capabilityIds: [newCapability],
      };
      assert.equal(
        (
          await request(
            profilePath,
            'POST',
            {
              ...settings,
              capabilityIds: [capabilityId],
            },
            studioHeaders,
            rehearsal
          )
        ).statusCode,
        422
      );
      await moveIntrospectionClient(introspectionClient, internalId);
      let profileId: string;
      try {
        const response = await request(profilePath, 'POST', settings, studioHeaders, rehearsal);
        assert.equal(response.statusCode, 201);
        assert.equal(response.json().synchronized, false);
        profileId = response.json().id;
        assert.equal(await db.resource.findUnique({ where: { id: profileId } }), null);
      } finally {
        await moveIntrospectionClient(internalId, introspectionClient);
      }
      const profileResource = resourceUrl(config, 'profiles', profileId);
      const profileMetadata = () =>
        request(
          '/.well-known/oauth-protected-resource' + new URL(profileResource).pathname,
          'GET',
          undefined,
          {},
          rehearsal
        );
      assert.equal((await profileMetadata()).json().resource, profileResource);
      const issuedProfile = await tokenRequest('token', await authorize(profileResource));
      assert.equal(issuedProfile.statusCode, 200);
      const profileToken: string = issuedProfile.json().access_token;
      assert.equal(await executionStatus(profileResource, newToken.json().access_token), 401);
      assert.equal(await executionStatus(createdResource, profileToken), 401);
      const excluded = await publishRehearsalGraph(
        rehearsal,
        config,
        created,
        stagedCookie,
        'zz_other_tool'
      );
      const updateProfile = (payload: typeof settings) =>
        request(`${profilePath}/${profileId}`, 'PATCH', payload, studioHeaders, rehearsal);
      assert.equal(
        (await updateProfile({ ...settings, capabilityIds: [excluded] })).statusCode,
        200
      );
      assert.equal(await executionStatus(profileResource, profileToken), 403);
      assert.equal((await grantExecution(true, excluded)).statusCode, 204);
      const renamed = { ...settings, name: 'Renamed arithmetic profile' };
      assert.equal((await updateProfile(renamed)).json().id, profileId);
      assert.equal((await profileMetadata()).json().resource, profileResource);
      await withMcpClient(profileResource, profileToken, false, rehearsal, async client => {
        assert.deepEqual(
          (await client.listTools()).tools.map(tool => tool.name),
          ['staging_add']
        );
        const forbidden = await client.callTool({
          name: 'zz_other_tool',
          arguments: { left: 4, right: 2 },
        });
        assert.equal(forbidden.isError, true);
      });
      await invoke(profileResource, profileToken, false, rehearsal);
      assert.equal((await updateProfile({ ...renamed, enabled: false })).statusCode, 200);
      assert.equal((await profileMetadata()).statusCode, 404);
      assert.equal(await executionStatus(profileResource, profileToken), 403);
      assert.equal((await updateProfile(renamed)).statusCode, 200);
      const createdManagement = managementResourceUrl(config, created);
      const managementForNewProject = await tokenRequest(
        'token',
        await authorize(createdManagement, managementClient, managementScope)
      );
      assert.equal(managementForNewProject.statusCode, 200);
      const manager: string = managementForNewProject.json().access_token;
      assert.equal(await executionStatus(createdManagement, manager), 403);
      assert.equal((await grantManagement(true)).statusCode, 204);
      await withMcpClient(createdManagement, manager, false, rehearsal, async client => {
        assert.ok((await client.listTools()).tools.some(tool => tool.name === 'test_tool'));
      });
      assert.equal((await grantManagement(false)).statusCode, 204);
      assert.equal(await executionStatus(createdManagement, manager), 403);
      assert.equal((await grantManagement(true)).statusCode, 204);
      assert.equal((await readGrants()).json()[0]?.management, true);
      console.log(
        'Studio grants passed: a new project granted and revoked both MCP permissions without a grant import.'
      );
      await moveIntrospectionClient(introspectionClient, internalId);
      try {
        const disabled = await setAccess(false);
        assert.equal(disabled.statusCode, 200);
        assert.deepEqual(disabled.json(), { enabled: false, synchronized: false });
      } finally {
        await moveIntrospectionClient(internalId, introspectionClient);
      }
      assert.equal(
        (
          await db.oauthResource.findUniqueOrThrow({
            where: { identifier: createdResource },
          })
        ).disabled,
        false
      );
      assert.equal(await executionStatus(createdResource, newToken.json().access_token), 403);
      assert.equal(await executionStatus(createdManagement, manager), 403);
      assert.equal(await executionStatus(profileResource, profileToken), 403);
      assert.equal((await metadataFor(created)).statusCode, 404);
      assert.equal(
        (await db.oauthResource.findUniqueOrThrow({ where: { identifier: createdManagement } }))
          .disabled,
        true
      );
      assert.deepEqual(
        (await request(mcpAccess, 'GET', undefined, studioHeaders, rehearsal)).json(),
        {
          enabled: false,
          canManage: true,
          ...(config.databaseSchema === sharedAuthSchema
            ? { canInvite: true, canManageEditors: true }
            : {}),
        }
      );
      assert.equal(
        (
          await request(
            `/api/projects/${created}/capabilities`,
            'POST',
            { name: 'authoring_still_available', title: 'Authoring still available' },
            studioHeaders,
            rehearsal
          )
        ).statusCode,
        201
      );
      assert.equal(
        (
          await request(
            '/.well-known/oauth-protected-resource' +
              new URL(managementResourceUrl(config, created)).pathname,
            'GET',
            undefined,
            {},
            rehearsal
          )
        ).statusCode,
        404
      );
      assert.deepEqual((await setAccess(true)).json(), { enabled: true, synchronized: true });
      assert.equal((await metadataFor(created)).statusCode, 200);
      await invoke(createdResource, newToken.json().access_token, false, rehearsal);
      assert.equal((await profileMetadata()).statusCode, 200);
      await invoke(profileResource, profileToken, false, rehearsal);
      if (config.databaseSchema === sharedAuthSchema) {
        const invitePath = `/api/projects/${created}/editor-invitations`;
        const memberEmail = `${randomUUID()}@orchera.invalid`;
        const issue = (candidate: string, authHeaders = studioHeaders, path = invitePath) =>
          request(path, 'POST', { email: candidate }, authHeaders, rehearsal);
        const issueToken = async (candidate: string) => {
          const response = await issue(candidate);
          assert.equal(response.statusCode, 201);
          const url = new URL(response.json().url);
          assert.equal(url.origin + url.pathname, `${config.origin.origin}/rehearsal/link`);
          assert.equal(url.search, '');
          return url.hash.slice(1);
        };
        const redeem = (token: string, origin = config.origin.origin) =>
          request(
            '/rehearsal/link',
            'POST',
            { token, password },
            { ...headers, origin },
            rehearsal
          );
        assert.equal((await issue(memberEmail, { ...studioHeaders, cookie: '' })).statusCode, 401);
        assert.equal(
          (await issue(memberEmail, { ...studioHeaders, origin: 'https://foreign.example.test' }))
            .statusCode,
          403
        );
        assert.equal(
          (
            await issue(
              memberEmail,
              studioHeaders,
              `/api/projects/${randomUUID()}/editor-invitations`
            )
          ).statusCode,
          404
        );
        const tickets = await Promise.all([
          issueToken(memberEmail.toUpperCase()),
          issueToken(memberEmail),
        ]);
        assert.equal((await redeem(tickets[0]!, 'https://foreign.example.test')).statusCode, 403);
        const redeemed = await Promise.all(tickets.map(ticket => redeem(ticket)));
        assert.deepEqual(redeemed.map(response => response.statusCode).sort(), [200, 400]);
        for (const ticket of tickets) assert.equal((await redeem(ticket)).statusCode, 400);
        const account = await db.user.findUniqueOrThrow({ where: { email: memberEmail } });
        const identity = await db.identity.findUniqueOrThrow({
          where: { issuer_subject: { issuer: config.issuer, subject: account.id } },
        });
        assert.equal(await grants.hasManagement(created, identity.userId), false);
        assert.deepEqual(await grants.listExecution(created, identity.userId), []);
        const members = (await readGrants()).json() as {
          email?: string;
          userId: string;
          role: string;
        }[];
        const editor = members.find(member => member.userId === identity.userId);
        assert.ok(
          editor?.email === memberEmail && editor.role === 'editor',
          'Editor is missing from the owner permission panel'
        );
        const login = await request(
          `${config.issuer}/sign-in/email`,
          'POST',
          { email: memberEmail, password },
          headers,
          rehearsal
        );
        assert.equal(login.statusCode, 200);
        const editorCookie = [login.headers['set-cookie']]
          .flat()
          .map(value => value?.split(';', 1)[0])
          .filter(Boolean)
          .join('; ');
        const editorHeaders = { ...headers, cookie: editorCookie };
        const editorProjects = await request(
          '/api/projects',
          'GET',
          undefined,
          editorHeaders,
          rehearsal
        );
        assert.equal(editorProjects.statusCode, 200);
        assert.deepEqual(
          editorProjects.json().map((item: { id: string }) => item.id),
          [created]
        );
        assert.equal((await issue(memberEmail, editorHeaders)).statusCode, 404);
        const accountId = await request(
          '/api/account-id',
          'GET',
          undefined,
          editorHeaders,
          rehearsal
        );
        assert.equal(accountId.statusCode, 200);
        assert.deepEqual(accountId.json(), { userId: identity.userId });
        assert.equal(
          (await request('/api/account-id', 'GET', undefined, headers, rehearsal)).statusCode,
          401
        );
        const changeEditor = (
          method: 'PUT' | 'DELETE',
          id = identity.userId,
          projectId = created,
          changeHeaders = studioHeaders
        ) =>
          request(
            `/api/projects/${projectId}/editors/${id}`,
            method,
            undefined,
            changeHeaders,
            rehearsal
          );
        assert.equal(
          (await changeEditor('PUT', identity.userId, pending, editorHeaders)).statusCode,
          404
        );
        assert.equal(
          (
            await changeEditor('PUT', identity.userId, pending, {
              ...studioHeaders,
              origin: 'https://foreign.example.test',
            })
          ).statusCode,
          403
        );
        assert.equal((await changeEditor('DELETE', stagedOwnerId)).statusCode, 404);
        const externalOnly = randomUUID();
        await pool.query('INSERT INTO "User" (id, issuer, subject) VALUES ($1, $2, $3)', [
          externalOnly,
          previousIssuer,
          externalOnly,
        ]);
        assert.equal((await changeEditor('PUT', externalOnly, pending)).statusCode, 404);
        assert.equal((await changeEditor('PUT', identity.userId, pending)).statusCode, 204);
        assert.equal((await changeEditor('PUT', identity.userId, pending)).statusCode, 204);
        assert.equal(
          (
            await request(
              `/api/projects/${pending}/capabilities`,
              'GET',
              undefined,
              editorHeaders,
              rehearsal
            )
          ).statusCode,
          200
        );
        const savedCookie = cookie;
        cookie = editorCookie;
        try {
          const response = await tokenRequest('token', await authorize(createdResource));
          assert.equal(response.statusCode, 200);
          const accessToken: string = response.json().access_token;
          const editorGrant = (enabled: boolean) =>
            request(
              `${grantPath}/${identity.userId}`,
              'PATCH',
              { kind: 'execution', capabilityId: newCapability, enabled },
              studioHeaders,
              rehearsal
            );
          assert.equal(await executionStatus(createdResource, accessToken), 403);
          assert.equal((await editorGrant(true)).statusCode, 204);
          await invoke(createdResource, accessToken, false, rehearsal);
          const manage = await request(
            `${grantPath}/${identity.userId}`,
            'PATCH',
            { kind: 'management', enabled: true },
            studioHeaders,
            rehearsal
          );
          assert.equal(manage.statusCode, 204);
          const editorManagement = await tokenRequest(
            'token',
            await authorize(
              createdManagement,
              managementClient,
              `${managementScope} offline_access`
            )
          );
          assert.equal(editorManagement.statusCode, 200);
          const managementAccess: string = editorManagement.json().access_token;
          await withMcpClient(
            createdManagement,
            managementAccess,
            false,
            rehearsal,
            async client => {
              assert.ok((await client.listTools()).tools.some(tool => tool.name === 'test_tool'));
            }
          );
          assert.equal((await editorGrant(false)).statusCode, 204);
          assert.equal(await executionStatus(createdResource, accessToken), 403);
          assert.equal((await editorGrant(true)).statusCode, 204);
          assert.equal(
            (await changeEditor('DELETE', identity.userId, created, editorHeaders)).statusCode,
            404
          );
          assert.equal((await changeEditor('DELETE')).statusCode, 204);
          assert.equal(await executionStatus(createdResource, accessToken), 403);
          assert.equal(await executionStatus(createdManagement, managementAccess), 403);
          assert.equal(
            (
              await request(
                `/api/projects/${created}/capabilities`,
                'GET',
                undefined,
                editorHeaders,
                rehearsal
              )
            ).statusCode,
            404
          );
          assert.equal(
            (
              await request(
                `/api/projects/${pending}/capabilities`,
                'GET',
                undefined,
                editorHeaders,
                rehearsal
              )
            ).statusCode,
            200
          );
          assert.equal((await changeEditor('PUT')).statusCode, 204);
          assert.deepEqual(await grants.listExecution(created, identity.userId), []);
          assert.equal(await grants.hasManagement(created, identity.userId), false);
          assert.equal(await executionStatus(createdResource, accessToken), 403);
          assert.equal(await executionStatus(createdManagement, managementAccess), 403);
        } finally {
          cookie = savedCookie;
        }
        const withheldEmail = `${randomUUID()}@orchera.invalid`;
        const withheld = await issueToken(withheldEmail);
        const changeOwner = (role: 'owner' | 'editor') =>
          pool.query(
            'UPDATE "ProjectMembership" SET role = $3 WHERE "projectId" = $1 AND "userId" = $2',
            [created, stagedOwnerId, role]
          );
        await changeOwner('editor');
        try {
          assert.equal((await redeem(withheld)).statusCode, 400);
          assert.equal(await db.user.findUnique({ where: { email: withheldEmail } }), null);
        } finally {
          await changeOwner('owner');
        }
        console.log(
          'Studio invitations passed: scoped editor onboarding, concurrent redemption, and owner revalidation.'
        );
        console.log(
          'Studio membership passed: account reuse, owner-only removal, isolated access, and immediate denial without restored grants.'
        );
      }
      const logoutHeaders = {
        cookie: stagedCookie,
        'content-type': 'application/json',
        'content-length': '0',
      };
      const logout = (origin: string) =>
        request('/api/auth/logout', 'POST', undefined, { ...logoutHeaders, origin }, rehearsal);
      assert.equal((await logout('https://foreign.example.test')).statusCode, 403);
      assert.equal(
        (await request('/api/projects', 'GET', undefined, studioHeaders, rehearsal)).statusCode,
        200
      );
      const signedOut = await logout(config.origin.origin);
      assert.equal(signedOut.statusCode, 200);
      assert.match(String(signedOut.headers['set-cookie']), /Max-Age=0/i);
      assert.equal(
        (await request('/api/projects', 'GET', undefined, studioHeaders, rehearsal)).statusCode,
        401
      );
      console.log(
        'Studio sign-out passed: empty JSON requests clear the cookie and reject session reuse.'
      );
      console.log(
        'Profile MCP passed: durable provisioning, exact audience and explicit live capability selection.'
      );
      console.log(
        'Owner MCP access passed: immediate disablement, recovery after interrupted synchronization, authoring, and re-enablement.'
      );
      console.log(
        'Management MCP passed: dedicated OAuth audience, draft test, cross-audience rejection, and live grant and membership removal.'
      );
      console.log(
        'Project OAuth provisioning passed: the existing client invoked a new project, interrupted provisioning recovered, and discovery preserved disablement.'
      );
      console.log(
        'Studio rehearsal passed: linked owner published a graph, both MCP modes returned sum 6, and refresh, revocation and live authorization checks passed.'
      );
    } finally {
      cookie = '';
      await rehearsal.close();
      await pool.end();
    }
  }
  const resource = await setResource(db, config, 'projects', project, project, true);
  const retries = await Promise.all([
    setResource(db, config, 'projects', project, project, true),
    setResource(db, config, 'projects', project, project, true),
  ]);
  assert.deepEqual(retries, [resource, resource]);
  const interrupted = randomUUID();
  const missingClient = `${introspectionClient}-unavailable`;
  await db.oauthClient.update({
    where: { clientId: introspectionClient },
    data: { clientId: missingClient },
  });
  try {
    await assert.rejects(setResource(db, config, 'projects', interrupted, interrupted, true));
    assert.equal(await db.resource.findUnique({ where: { id: interrupted } }), null);
    assert.equal(
      await db.oauthResource.findUnique({
        where: { identifier: resourceUrl(config, 'projects', interrupted) },
      }),
      null
    );
  } finally {
    await db.oauthClient.update({
      where: { clientId: missingClient },
      data: { clientId: introspectionClient },
    });
  }
  assert.equal(
    await setResource(db, config, 'projects', interrupted, interrupted, true),
    resourceUrl(config, 'projects', interrupted)
  );
  const anonymous = await mcp(resource);
  assert.equal(anonymous.statusCode, 401);
  assert.ok(
    anonymous.headers['www-authenticate']?.includes('/.well-known/oauth-protected-resource/')
  );
  const metadata = await request(
    `/.well-known/oauth-protected-resource${new URL(resource).pathname}`
  );
  assert.equal(metadata.json().resource, resource);
  const issuerMetadata = (await request('/.well-known/oauth-authorization-server/api/auth')).json();
  assert.equal(issuerMetadata.issuer, config.issuer);
  assert.equal(issuerMetadata.client_id_metadata_document_supported, true);
  assert.deepEqual(issuerMetadata.code_challenge_methods_supported, ['S256']);
  assert.equal(issuerMetadata.registration_endpoint, undefined);
  const grant = await authorize(resource);
  assert.equal(
    (await tokenRequest('token', { ...grant, code_verifier: 'x'.repeat(43) })).statusCode,
    400
  );
  assert.equal(
    (await tokenRequest('token', { ...grant, redirect_uri: `${redirectUri}/` })).statusCode,
    400
  );
  const issued = await tokenRequest('token', grant);
  assert.equal(issued.statusCode, 200, issued.statusCode === 200 ? undefined : issued.body);
  const tokens = issued.json();
  assert.ok(tokens.access_token && tokens.refresh_token);
  const inspected = await actualInspect(tokens.access_token);
  const claims = await inspected.json();
  assert.ok(
    claims.active,
    `Introspection was inactive (HTTP ${inspected.status}): ${claims.error ?? 'inactive'}`
  );
  assert.equal(claims.iss, config.issuer);
  assert.equal(claims.aud, resource);
  assert.ok(claims.sub, 'Introspection must include a user subject');
  assert.deepEqual(
    await verifyToken(actualInspect, tokens.access_token, config.issuer, resource),
    { sub: claims.sub },
    `Access-token validation failed (prefix ${tokens.access_token.startsWith('orchera_at_')}, token type ${claims.token_type}, exp ${typeof claims.exp}, scope ${typeof claims.scope})`
  );
  assert.equal((await mcp(resource, tokens.refresh_token)).statusCode, 401);
  assert.equal((await mcp(resource, cookie.split('=')[1])).statusCode, 401);
  await invoke(resource, tokens.access_token, false);
  await invoke(resource, tokens.access_token, true);
  for (const client of [legacyClient, pluralClient]) {
    const compatible = await tokenRequest('token', await authorize(resource, client));
    assert.equal(compatible.statusCode, 200);
    await invoke(resource, compatible.json().access_token, false);
  }
  if (process.env.AUTH_PROOF_INSPECTOR_CLI)
    await checkInspector(resource, tokens.access_token, process.env.AUTH_PROOF_INSPECTOR_CLI);
  const other = await setResource(db, config, 'projects', secondProject, secondProject, true);
  const profileUrl = await setResource(db, config, 'profiles', profile, secondProject, true);
  assert.equal((await mcp(other, tokens.access_token)).statusCode, 401);
  assert.equal((await mcp(profileUrl, tokens.access_token, true)).statusCode, 401);
  const otherTokens = await tokenRequest('token', await authorize(other));
  assert.equal(otherTokens.statusCode, 200);
  await invoke(other, otherTokens.json().access_token, false);
  const profileTokens = await tokenRequest('token', await authorize(profileUrl));
  assert.equal(profileTokens.statusCode, 200);
  await invoke(profileUrl, profileTokens.json().access_token, false);
  await setResource(db, config, 'projects', secondProject, secondProject, false);
  assert.ok(
    [401, 403].includes((await mcp(profileUrl, profileTokens.json().access_token)).statusCode)
  );
  assert.equal(
    (await request(`/.well-known/oauth-protected-resource${new URL(profileUrl).pathname}`))
      .statusCode,
    404
  );
  const refresh = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, resource };
  assert.equal((await tokenRequest('token', { ...refresh, resource: other })).statusCode, 400);
  const refreshed = await tokenRequest('token', refresh);
  assert.equal(refreshed.statusCode, 200);
  const next = refreshed.json();
  await invoke(resource, next.access_token, false);
  assert.deepEqual(await readClientActivity(db, clientId, resource), {
    issuedAccess: 2,
    activeAccess: 2,
    rotatedRefresh: 1,
  });
  await db.permission.updateMany({ where: { resourceId: project }, data: { member: false } });
  assert.equal((await mcp(resource, next.access_token)).statusCode, 403);
  await db.permission.updateMany({
    where: { resourceId: project },
    data: { member: true, tool: false },
  });
  assert.equal((await mcp(resource, next.access_token)).statusCode, 403);
  await db.permission.updateMany({ where: { resourceId: project }, data: { tool: true } });
  assert.equal(
    await verifyToken(
      () =>
        Promise.resolve(
          Response.json({
            active: true,
            token_type: 'Bearer',
            sub: 'fixture',
            aud: resource,
            iss: config.issuer,
            exp: Math.floor(Date.now() / 1000) + 300,
            scope: 'offline_access',
          })
        ),
      next.access_token,
      config.issuer,
      resource
    ),
    'scope'
  );
  await benchmark(resource, next.access_token);
  assert.equal(
    (await tokenRequest('revoke', { token: next.access_token, token_type_hint: 'access_token' }))
      .statusCode,
    200
  );
  assert.equal((await mcp(resource, next.access_token)).statusCode, 401);
  assert.ok((await revokeClientAccess(db, clientId, resource)) >= 1);
  assert.equal((await mcp(resource, tokens.access_token)).statusCode, 401);
  assert.equal((await readClientActivity(db, clientId, resource)).activeAccess, 0);
  await invoke(
    resource,
    (await tokenRequest('token', await authorize(resource, legacyClient))).json().access_token,
    false
  );
  assert.equal(
    (await tokenRequest('revoke', { token: next.refresh_token, token_type_hint: 'refresh_token' }))
      .statusCode,
    200
  );
  assert.equal(
    (await tokenRequest('token', { ...refresh, refresh_token: next.refresh_token })).statusCode,
    400
  );
  const replayGrant = await authorize(resource);
  const replayToken = (await tokenRequest('token', replayGrant)).json().access_token;
  assert.ok(replayToken);
  assert.equal((await tokenRequest('token', replayGrant)).statusCode, 400);
  assert.equal((await mcp(resource, replayToken)).statusCode, 401);
  const recoveryGrant = await authorize(resource);
  const beforeRecoveryTokens = (await tokenRequest('token', recoveryGrant)).json();
  assert.ok(beforeRecoveryTokens.access_token && beforeRecoveryTokens.refresh_token);
  const adminBefore = await db.identity.findFirstOrThrow({
    where: { issuer: config.issuer, user: { admin: true } },
  });
  const permissionsBefore = await db.permission.findMany({
    where: { userId: adminBefore.userId },
    orderBy: { resourceId: 'asc' },
  });
  const membershipsBefore = config.includeManagement
    ? await db.$queryRaw`SELECT * FROM public."ProjectMembership" WHERE "userId" = ${adminBefore.userId}::uuid ORDER BY "projectId"`
    : undefined;
  const recoveryEmail = 'recovered@orchera.invalid';
  const recoveryPassword = randomUUID() + randomUUID();
  assert.equal(await recoverAdministrator(db, auth, config, recoveryEmail, recoveryPassword), true);
  assert.deepEqual(
    await db.identity.findFirstOrThrow({ where: { issuer: config.issuer, user: { admin: true } } }),
    adminBefore
  );
  assert.deepEqual(
    await db.permission.findMany({
      where: { userId: adminBefore.userId },
      orderBy: { resourceId: 'asc' },
    }),
    permissionsBefore
  );
  if (config.includeManagement)
    assert.deepEqual(
      await db.$queryRaw`SELECT * FROM public."ProjectMembership" WHERE "userId" = ${adminBefore.userId}::uuid ORDER BY "projectId"`,
      membershipsBefore
    );
  assert.equal((await mcp(resource, beforeRecoveryTokens.access_token)).statusCode, 401);
  assert.equal(
    (await tokenRequest('token', { ...refresh, refresh_token: beforeRecoveryTokens.refresh_token }))
      .statusCode,
    400
  );
  assert.ok(
    (await request(`${config.issuer}/sign-in/email`, 'POST', { email, password }, headers))
      .statusCode >= 400
  );
  const recovered = await request(
    `${config.issuer}/sign-in/email`,
    'POST',
    { email: recoveryEmail, password: recoveryPassword },
    headers
  );
  assert.equal(recovered.statusCode, 200);
  const sessionCount = await db.session.count({ where: { userId: adminBefore.subject } });
  assert.equal(
    await recoverAdministrator(db, auth, config, recoveryEmail, recoveryPassword),
    false
  );
  assert.equal(await db.session.count({ where: { userId: adminBefore.subject } }), sessionCount);
  console.log(
    `Proof assertions passed. CIMD documents fetched ${metadataFetches} time(s) during this run.`
  );
} finally {
  await app.close();
  await db.$disconnect();
}
