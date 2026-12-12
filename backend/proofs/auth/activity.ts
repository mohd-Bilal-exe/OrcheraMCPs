import type { ProofDatabase } from './config.ts';

function grant(clientId: string, resource: string) {
  return { clientId, resources: { equals: [resource] } };
}

export async function readClientActivity(db: ProofDatabase, clientId: string, resource: string) {
  const now = new Date();
  const where = grant(clientId, resource);
  const [issuedAccess, activeAccess, rotatedRefresh] = await db.$transaction(
    [
      db.oauthAccessToken.count({ where }),
      db.oauthAccessToken.count({ where: { ...where, revoked: null, expiresAt: { gt: now } } }),
      db.oauthRefreshToken.count({ where: { ...where, rotatedAt: { not: null } } }),
    ],
    { isolationLevel: 'RepeatableRead' }
  );
  return { issuedAccess, activeAccess, rotatedRefresh };
}

export async function revokeClientAccess(db: ProofDatabase, clientId: string, resource: string) {
  const now = new Date();
  const result = await db.oauthAccessToken.updateMany({
    where: { ...grant(clientId, resource), revoked: null, expiresAt: { gt: now } },
    data: { revoked: now },
  });
  return result.count;
}
