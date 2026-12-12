import { z } from 'zod';
import { introspectionClient, type ProofAuth, type ProofConfig } from './config.ts';
import type { McpDenial, createMcpVerifier } from '../../src/shared/mcp-authorization.ts';
import { executionScope } from './provider.ts';

const activeToken = z.object({
  active: z.literal(true),
  token_type: z.string().refine(value => value.toLowerCase() === 'bearer'),
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]).optional(),
  sub: z.string().min(1),
  exp: z.number().int(),
  nbf: z.number().int().optional(),
  scope: z.string().optional(),
});

export function inspectToken(auth: ProofAuth, config: ProofConfig) {
  return (token: string) =>
    auth.handler(
      new Request(`${config.issuer}/oauth2/introspect`, {
        method: 'POST',
        body: new URLSearchParams({
          token,
          token_type_hint: 'access_token',
          client_id: introspectionClient,
          client_secret: config.clientSecret,
        }),
      })
    );
}

export async function verifyToken(
  inspect: (token: string) => Promise<Response>,
  token: string,
  issuer: string,
  audience: string,
  requiredScope = executionScope
): Promise<{ sub: string } | McpDenial> {
  if (!/^orchera_at_[A-Za-z0-9]+$/.test(token)) return 'invalid_token';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Introspection timed out')), 2500);
    });
    const result = await Promise.race([
      inspect(token).then(async response => {
        if (!response.ok) throw new Error('Introspection failed');
        return response.json();
      }),
      deadline,
    ]);
    const parsed = activeToken.safeParse(result);
    if (!parsed.success) return 'invalid_token';
    const { iss, aud, exp, nbf, scope, sub } = parsed.data;
    if (iss !== issuer) return 'issuer';
    const audiences = typeof aud === 'string' ? [aud] : aud;
    if (audiences?.length !== 1 || audiences[0] !== audience) return 'audience';
    const now = Date.now() / 1000;
    if (exp <= now || (nbf !== undefined && nbf > now)) return 'invalid_token';
    if (!scope?.split(' ').includes(requiredScope)) return 'scope';
    return { sub };
  } catch {
    return 'verification_unavailable';
  } finally {
    clearTimeout(timer);
  }
}

export function createOpaqueVerifier(
  inspect: (token: string) => Promise<Response>,
  issuer: string,
  scope: string
): ReturnType<typeof createMcpVerifier> {
  return async (token, audience, deny) => {
    const result = await verifyToken(inspect, token, issuer, audience, scope);
    if (typeof result !== 'string') return { subject: result.sub, hasScope: true };
    if (result === 'verification_unavailable') throw new Error('Introspection unavailable');
    if (result === 'scope') return { subject: '', hasScope: false };
    deny?.(result);
    return undefined;
  };
}
