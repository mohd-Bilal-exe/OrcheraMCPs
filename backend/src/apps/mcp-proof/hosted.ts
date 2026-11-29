import { createRemoteJWKSet } from 'jose';
import { createTokenVerifier } from './token.ts';
import { z } from 'zod';
import { createProofServer } from './server.ts';

const httpsUrl = z
  .url({ protocol: /^https$/ })
  .transform(value => new URL(value))
  .refine(value => !value.username && !value.password && !value.search && !value.hash);
const config = z
  .object({
    MCP_RESOURCE_URL: httpsUrl.refine(value => value.pathname === '/mcp'),
    MCP_OAUTH_ISSUER: httpsUrl.refine(value => value.pathname === '/'),
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  })
  .parse(process.env);

const scope = 'echo:read';
const issuer = config.MCP_OAUTH_ISSUER;
const resource = config.MCP_RESOURCE_URL;
const jwks = createRemoteJWKSet(new URL('/.well-known/jwks.json', issuer), {
  timeoutDuration: 2500,
});
const server = createProofServer({
  issuer,
  resource,
  scope,
  verify: createTokenVerifier({ issuer: issuer.href, audience: resource.href, scope }, jwks),
});
server.listen(config.PORT, '0.0.0.0');
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close());
}
