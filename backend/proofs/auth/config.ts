import { PrismaPg } from '@prisma/adapter-pg';
import { prismaAdapter } from '@better-auth/prisma-adapter';
import { PrismaClient } from './generated/client.ts';
import { authPath, createProvider } from './provider.ts';
import { readProofDatabase } from './database.ts';

export function readConfig(env: NodeJS.ProcessEnv) {
  const mode = env.AUTH_PROOF_MODE;
  const origin = URL.parse(env.AUTH_PROOF_ORIGIN ?? 'http://127.0.0.1:3010');
  const loopback = origin?.hostname === '127.0.0.1' || origin?.hostname === 'localhost';
  const secret = env.AUTH_PROOF_SECRET;
  const clientSecret = env.AUTH_PROOF_INTROSPECTION_SECRET;
  const port = Number(env.AUTH_PROOF_PORT ?? 3010);
  if (env.NODE_ENV === 'production')
    throw new Error('Unset NODE_ENV=production for the isolated authentication rehearsal');
  if (mode !== 'local' && mode !== 'oauth' && mode !== 'test')
    throw new Error('AUTH_PROOF_MODE must be local, oauth or test');
  if (
    !origin ||
    (mode !== 'oauth' && !loopback) ||
    origin.href !== `${origin.origin}/` ||
    (origin.protocol !== 'https:' && !(loopback && origin.protocol === 'http:'))
  )
    throw new Error('AUTH_PROOF_ORIGIN must be a valid origin for the selected mode');
  if (!secret || secret.length < 43)
    throw new Error('AUTH_PROOF_SECRET must contain at least 43 characters');
  if (!clientSecret || clientSecret.length < 43)
    throw new Error('AUTH_PROOF_INTROSPECTION_SECRET must contain at least 43 characters');
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error('AUTH_PROOF_PORT (PORT on Render) must be an integer from 1024 to 65535');
  const database = readProofDatabase(env);
  return {
    origin,
    mode,
    issuer: origin.origin + authPath,
    database: database.url,
    databaseSchema: database.schema,
    secret,
    clientSecret,
    port,
    includeManagement: Boolean(env.AUTH_STUDIO_REHEARSAL_DATABASE_URL),
  };
}

export type ProofConfig = ReturnType<typeof readConfig>;
export const introspectionClient = 'orchera-proof-introspection';
export const clientIpHeader = 'x-orchera-peer-ip';

export function openProof(
  config: ProofConfig,
  fixture?: {
    fetchMetadata?: Parameters<typeof createProvider>[1];
    onQuery?: (query: string, durationMs: number) => void;
  }
) {
  const onQuery = fixture?.onQuery;
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: config.database }, { schema: config.databaseSchema }),
    log: onQuery ? [{ level: 'query', emit: 'event' }] : [],
  });
  if (onQuery) db.$on('query', ({ query, duration }) => onQuery(query, duration));
  const auth = createProvider(
    {
      baseURL: config.origin.origin,
      secret: config.secret,
      trustedOrigins: [config.origin.origin],
      database: prismaAdapter(db, { provider: 'postgresql', transaction: true }),
      logger: { disabled: true },
      advanced: { ipAddress: { ipAddressHeaders: [clientIpHeader] } },
      rateLimit: { enabled: config.mode !== 'test' },
    },
    fixture?.fetchMetadata,
    config.includeManagement
  );
  return { db, auth };
}

export type ProofDatabase = ReturnType<typeof openProof>['db'];
export type ProofAuth = ReturnType<typeof openProof>['auth'];
