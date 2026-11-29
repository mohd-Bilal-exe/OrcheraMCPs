import { generateKeyPair, SignJWT } from 'jose';
import { once } from 'node:events';
import { request } from 'node:http';
import { expect, it } from 'vitest';
import { createProofServer } from '../src/apps/mcp-proof/server.ts';
import { createTokenVerifier } from '../src/apps/mcp-proof/token.ts';

it('advertises its resource and enforces signed access tokens, audience and scope', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const resource = new URL('https://mcp.example.test/mcp');
  const issuer = new URL('https://issuer.example.test/');
  const scope = 'echo:read';
  const verify = createTokenVerifier(
    { issuer: issuer.href, audience: resource.href, scope },
    async () => publicKey
  );
  const sign = (
    tokenScope: string,
    audience = resource.href,
    tokenIssuer = issuer.href,
    expiration: string | number = '2m'
  ) =>
    new SignJWT({ scope: tokenScope })
      .setProtectedHeader({ alg: 'RS256' })
      .setAudience(audience)
      .setIssuer(tokenIssuer)
      .setExpirationTime(expiration)
      .sign(privateKey);

  const server = createProofServer({ resource, issuer, scope, verify });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No port');
    const local = `http://127.0.0.1:${address.port}`;
    function call(path: string, token?: string, body?: string) {
      return new Promise<{
        status: number | undefined;
        challenge: string | undefined;
        body: string;
      }>((resolve, reject) => {
        const req = request(
          local + path,
          {
            method: body ? 'POST' : 'GET',
            headers: {
              host: resource.host,
              ...(token ? { authorization: `Bearer ${token}` } : {}),
              ...(body
                ? {
                    'content-type': 'application/json',
                    accept: 'application/json, text/event-stream',
                  }
                : {}),
            },
          },
          res => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', chunk => {
              text += chunk;
            });
            res.on('end', () =>
              resolve({
                status: res.statusCode,
                challenge: res.headers['www-authenticate'],
                body: text,
              })
            );
            res.on('error', reject);
          }
        );
        req.on('error', reject);
        req.end(body);
      });
    }

    const metadata = await call('/.well-known/oauth-protected-resource/mcp');
    expect(metadata.status).toBe(200);
    expect(JSON.parse(metadata.body)).toMatchObject({
      resource: resource.href,
      authorization_servers: [issuer.href],
      scopes_supported: [scope],
    });

    const missing = await call('/mcp');
    expect(missing.status).toBe(401);
    expect(missing.challenge).toContain('resource_metadata=');
    for (const [token, status] of [
      [await sign(scope, 'https://different.example.test/mcp'), 401],
      [await sign(scope, resource.href, 'https://different.example.test/'), 401],
      [await sign(scope, resource.href, issuer.href, 1), 401],
      [await sign('other:read'), 403],
    ] as const) {
      expect((await call('/mcp', token)).status).toBe(status);
    }
    const response = await call(
      '/mcp',
      await sign(scope),
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    );
    expect(response.status).toBe(200);
    expect(response.body).toContain('"name":"echo"');
  } finally {
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
});
