import { errors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import type { FastifyRequest } from 'fastify';

export const managementScope = 'mcp:manage:drafts';
export const managementResourcePath = '/mcp/management/projects/';

export type McpDenial =
  | 'origin'
  | 'missing_token'
  | 'invalid_token'
  | 'issuer'
  | 'audience'
  | 'scope'
  | 'identity'
  | 'membership'
  | 'resource_disabled'
  | 'capability_grant'
  | 'management_grant'
  | 'verification_unavailable';

export function logMcpDenial(request: FastifyRequest, reason: McpDenial) {
  request.log.info({ reason, requestId: request.id }, 'MCP authorization denied');
}
export function grantKey(projectId: string, subject: string) {
  return JSON.stringify([projectId, subject]);
}

export function createMcpVerifier(issuer: string, key: JWTVerifyGetKey, requiredScope: string) {
  return async (token: string, audience: string, deny?: (reason: McpDenial) => void) => {
    try {
      const { payload } = await jwtVerify(token, key, {
        issuer,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'sub'],
      });
      const audiences = typeof payload.aud === 'string' ? [payload.aud] : payload.aud;
      if (audiences?.length !== 1 || !payload.sub) {
        deny?.(audiences?.length !== 1 ? 'audience' : 'invalid_token');
        return;
      }
      return {
        subject: payload.sub,
        hasScope:
          typeof payload.scope === 'string' && payload.scope.split(' ').includes(requiredScope),
      };
    } catch (error) {
      if (error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout)) {
        const claim = error instanceof errors.JWTClaimValidationFailed ? error.claim : undefined;
        deny?.(claim === 'aud' ? 'audience' : claim === 'iss' ? 'issuer' : 'invalid_token');
        return;
      }
      throw error;
    }
  };
}
