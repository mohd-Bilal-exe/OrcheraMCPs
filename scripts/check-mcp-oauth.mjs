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

try {
  assert(
    process.argv.length === 5,
    'Usage: node scripts/check-mcp-oauth.mjs <resource-url> <issuer-url> <scope>'
  );
  const resource = httpsUrl(process.argv[2], 'Resource');
  const issuer = httpsUrl(process.argv[3], 'Issuer');
  const scope = process.argv[4];
  assert(typeof scope === 'string' && /^[A-Za-z0-9:._-]+$/.test(scope), 'Expected one scope name');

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
  console.log('Protected resource metadata matched the expected resource, issuer, and scope');

  await checkChallenge(resource, metadataUrl);
  await checkChallenge(resource, metadataUrl, 'orchera-malformed-token');

  const issuerPath = issuer.pathname.replace(/\/$/, '');
  const discovery = [
    [
      'OAuth authorization server discovery',
      '/.well-known/oauth-authorization-server' + issuerPath,
    ],
    ['OpenID discovery', issuerPath + '/.well-known/openid-configuration'],
  ];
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
    console.log(`${label} matched the expected issuer and advertised S256`);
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
