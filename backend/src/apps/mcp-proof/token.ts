import { errors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';

export function createTokenVerifier(
  { issuer, audience, scope }: { issuer: string; audience: string; scope: string },
  key: JWTVerifyGetKey
) {
  return async (token: string) => {
    try {
      const { payload } = await jwtVerify(token, key, {
        issuer,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['exp'],
      });
      const scopes = typeof payload.scope === 'string' ? payload.scope.split(' ') : [];
      return scopes.includes(scope) ? 'authorized' : 'insufficient_scope';
    } catch (error) {
      if (error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout)) {
        return 'invalid_token';
      }
      throw error;
    }
  };
}
