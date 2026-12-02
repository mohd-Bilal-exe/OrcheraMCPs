import { errors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
export function grantKey(projectId: string, subject: string) {
  return JSON.stringify([projectId, subject]);
}

export function createMcpVerifier(issuer: string, key: JWTVerifyGetKey, requiredScope: string) {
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
        hasScope:
          typeof payload.scope === 'string' && payload.scope.split(' ').includes(requiredScope),
      };
    } catch (error) {
      if (error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout)) return;
      throw error;
    }
  };
}
