import { errors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import { z } from 'zod';

export const scope = 'mcp:tools';
const uuid = z.uuid().transform(value => value.toLowerCase());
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
const grantSchema = z.strictObject({
  projectId: uuid,
  subject: z.string().min(1).max(255),
  capabilityIds: z.array(uuid).min(1).max(32),
});

export function grantKey(projectId: string, subject: string) {
  return JSON.stringify([projectId, subject]);
}

export function readExecutionConfig(env: NodeJS.ProcessEnv) {
  const {
    EXECUTION_MCP_ORIGIN,
    EXECUTION_OAUTH_ISSUER,
    EXECUTION_OAUTH_JWKS_URL,
    EXECUTION_MCP_GRANTS,
  } = env;
  if (
    ![
      EXECUTION_MCP_ORIGIN,
      EXECUTION_OAUTH_ISSUER,
      EXECUTION_OAUTH_JWKS_URL,
      EXECUTION_MCP_GRANTS,
    ].some(Boolean)
  ) {
    return;
  }
  const config = z
    .object({
      origin: httpsUrl.transform(value => new URL(value)).refine(url => url.pathname === '/'),
      issuer: httpsUrl,
      jwks: httpsUrl.transform(value => new URL(value)),
      databaseUrl: z.string().min(1),
    })
    .parse({
      origin: EXECUTION_MCP_ORIGIN,
      issuer: EXECUTION_OAUTH_ISSUER,
      jwks: EXECUTION_OAUTH_JWKS_URL,
      databaseUrl: env.DATABASE_URL,
    });
  const grants = new Map<string, readonly string[]>();
  const approved = z
    .array(grantSchema)
    .max(512)
    .parse(JSON.parse(EXECUTION_MCP_GRANTS ?? '[]'));
  for (const grant of approved) {
    const key = grantKey(grant.projectId, grant.subject);
    if (grants.has(key)) throw new Error('Duplicate project and subject grant');
    grants.set(key, [...new Set(grant.capabilityIds)]);
  }
  return { ...config, grants };
}

export function createExecutionVerifier(issuer: string, key: JWTVerifyGetKey) {
  return async (token: string, audience: string) => {
    try {
      const { payload } = await jwtVerify(token, key, {
        issuer,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'sub'],
      });
      const audiences = typeof payload.aud === 'string' ? [payload.aud] : payload.aud;
      if (audiences?.length !== 1 || !payload.sub) return;
      return {
        subject: payload.sub,
        hasScope: typeof payload.scope === 'string' && payload.scope.split(' ').includes(scope),
      };
    } catch (error) {
      if (error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout)) return;
      throw error;
    }
  };
}
