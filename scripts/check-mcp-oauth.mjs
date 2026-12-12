import assert from 'node:assert/strict';

function httpsUrl(value, label) {
  const url = URL.parse(value ?? '');
  assert(
    url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash,
    `${label} must be an HTTPS URL without credentials, query, or fragment`
  );
  return url;
}

async function getMetadata(url, label) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
  assert(response.status === 200, `${label} returned HTTP ${response.status}`);
  return response.json();
}

async function checkChallenge(resource, metadataUrl, token) {
  const response = await fetch(resource, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  const challenge = response.headers.get('www-authenticate') ?? '';
  await response.body?.cancel();
  assert(response.status === 401, `Protected resource returned HTTP ${response.status}`);
  assert(
    /^Bearer(?:\s|$)/i.test(challenge),
    'Protected resource did not return a Bearer challenge'
  );
  assert(
    /\bresource_metadata="([^"]+)"/i.exec(challenge)?.[1] === metadataUrl.href,
    'Bearer challenge did not advertise the expected resource metadata'
  );
  if (token) {
    assert(
      /\berror="invalid_token"/i.test(challenge),
      'Malformed token was not identified in the challenge'
    );
  }
  console.log(
    token
      ? 'Malformed token rejected with HTTP 401'
      : 'Unauthenticated MCP request challenged with HTTP 401'
  );
}

async function checkResource(resource, issuer, scope, excludedScope) {
  const metadataUrl = new URL(
    '/.well-known/oauth-protected-resource' + resource.pathname,
    resource.origin
  );
  const metadata = await getMetadata(metadataUrl, 'Protected resource metadata');
  assert(
    metadata.resource === resource.href,
    'Resource metadata did not identify the expected resource'
  );
  assert(
    Array.isArray(metadata.authorization_servers) &&
      metadata.authorization_servers.includes(issuer.href),
    'Resource metadata did not advertise the expected issuer'
  );
  assert(
    Array.isArray(metadata.scopes_supported) && metadata.scopes_supported.includes(scope),
    'Resource metadata did not advertise the expected scope'
  );
  if (excludedScope) {
    assert(
      metadata.authorization_servers.length === 1 &&
        !metadata.scopes_supported.includes(excludedScope),
      'Resource metadata did not keep the two audiences scoped separately'
    );
  }
  console.log('Protected resource metadata matched the expected resource, issuer, and scope');

  await checkChallenge(resource, metadataUrl);
  if (!excludedScope) await checkChallenge(resource, metadataUrl, 'orchera-malformed-token');
}

async function checkIssuer(issuer, selfHosted = false) {
  const issuerPath = issuer.pathname.replace(/\/$/, '');
  const discovery = [
    [
      'OAuth authorization server discovery',
      '/.well-known/oauth-authorization-server' + issuerPath,
    ],
  ];
  if (!selfHosted)
    discovery.push(['OpenID discovery', issuerPath + '/.well-known/openid-configuration']);
  let endpoints;
  for (const [label, path] of discovery) {
    const config = await getMetadata(new URL(path, issuer.origin), label);
    assert(config.issuer === issuer.href, `${label} did not report the expected issuer`);
    const authorization = httpsUrl(config.authorization_endpoint, 'Authorization endpoint').href;
    const token = httpsUrl(config.token_endpoint, 'Token endpoint').href;
    assert(
      !endpoints || (endpoints.authorization === authorization && endpoints.token === token),
      'OAuth and OpenID metadata did not agree on the authorization and token endpoints'
    );
    endpoints = { authorization, token };
    assert(
      Array.isArray(config.code_challenge_methods_supported) &&
        config.code_challenge_methods_supported.includes('S256'),
      `${label} did not advertise PKCE S256`
    );
    if (selfHosted && path.startsWith('/.well-known/oauth-authorization-server')) {
      assert(
        config.client_id_metadata_document_supported === true,
        'Issuer did not advertise CIMD'
      );
      assert(
        Array.isArray(config.token_endpoint_auth_methods_supported) &&
          config.token_endpoint_auth_methods_supported.includes('none'),
        'Issuer did not advertise public token endpoint authentication'
      );
      assert(
        config.registration_endpoint === undefined,
        'Issuer advertised dynamic client registration'
      );
      assert(
        authorization === `${issuer.href}/oauth2/authorize` &&
          token === `${issuer.href}/oauth2/token` &&
          config.revocation_endpoint === `${issuer.href}/oauth2/revoke`,
        'Issuer did not advertise the canonical authorization, token, and revocation URLs'
      );
    }
    console.log(`${label} matched the expected issuer and advertised S256`);
  }
}

try {
  const args = process.argv.slice(2);
  assert(
    args.length === 3,
    'Usage: node scripts/check-mcp-oauth.mjs <resource-url> <issuer-url> <scope>\n       node scripts/check-mcp-oauth.mjs --self-hosted <public-origin> <project-uuid>'
  );
  if (args[0] === '--self-hosted') {
    const origin = httpsUrl(args[1], 'Orchera origin');
    assert(origin.pathname === '/', 'Orchera origin must not include a path');
    const project = args[2];
    assert(
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(project),
      'Expected a canonical project UUID'
    );
    const issuer = new URL('/api/auth', origin);
    const toolsScope = 'mcp:tools';
    const manageScope = 'mcp:manage:drafts';
    await checkResource(
      new URL(`/mcp/projects/${project}`, origin),
      issuer,
      toolsScope,
      manageScope
    );
    await checkResource(
      new URL(`/mcp/management/projects/${project}`, origin),
      issuer,
      manageScope,
      toolsScope
    );
    await checkIssuer(issuer, true);
    const signIn = await fetch(new URL('/sign-in', origin), {
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    await signIn.body?.cancel();
    assert(signIn.status === 200, `Sign-in page returned HTTP ${signIn.status}`);
    assert(
      /\bno-store\b/i.test(signIn.headers.get('cache-control') ?? ''),
      'Sign-in page did not prohibit caching'
    );
    console.log('Self-hosted OAuth readiness checks passed without signing in');
  } else {
    const resource = httpsUrl(args[0], 'Resource');
    const issuer = httpsUrl(args[1], 'Issuer');
    const scope = args[2];
    assert(/^[A-Za-z0-9:._-]+$/.test(scope), 'Expected one scope name');
    await checkResource(resource, issuer, scope);
    await checkIssuer(issuer);
  }
} catch (error) {
  // Keep responding endpoints and any returned response content out of the report.
  console.error(
    error instanceof assert.AssertionError
      ? error.message
      : 'OAuth preflight could not reach or read a metadata endpoint.'
  );
  process.exitCode = 1;
}
