import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';

export const loginLifetimeSeconds = 10 * 60;
export const sessionLifetimeSeconds = 8 * 60 * 60;

export interface DashboardLogin {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
}

function secret() {
  return randomBytes(32).toString('base64url');
}

function digest(token: string | undefined) {
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    return createHash('sha256').update(token).digest('hex');
  }
}

export class DashboardSessions {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async startLogin(login: DashboardLogin) {
    const token = secret();
    await this.pool.query('DELETE FROM "DashboardLogin" WHERE "expiresAt" <= CURRENT_TIMESTAMP');
    await this.pool.query(
      `INSERT INTO "DashboardLogin" ("digest", "state", "nonce", "verifier", "expiresAt")
       VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP + make_interval(secs => $5))`,
      [digest(token), login.state, login.nonce, login.verifier, loginLifetimeSeconds]
    );
    return token;
  }

  async consumeLogin(token: string | undefined): Promise<DashboardLogin | undefined> {
    const key = digest(token);
    if (!key) return;
    const { rows } = await this.pool.query<DashboardLogin>(
      `DELETE FROM "DashboardLogin" WHERE "digest" = $1 AND "expiresAt" > CURRENT_TIMESTAMP
       RETURNING "state", "nonce", "verifier"`,
      [key]
    );
    return rows[0];
  }

  async rotateSession(userId: string, previous: string | undefined) {
    const token = secret();
    await this.pool.query('DELETE FROM "DashboardSession" WHERE "expiresAt" <= CURRENT_TIMESTAMP');
    await this.pool.query(
      `WITH revoked AS (DELETE FROM "DashboardSession" WHERE "digest" = $2)
       INSERT INTO "DashboardSession" ("digest", "userId", "expiresAt")
       VALUES ($1, $3, CURRENT_TIMESTAMP + make_interval(secs => $4))`,
      [digest(token), digest(previous) ?? null, userId, sessionLifetimeSeconds]
    );
    return token;
  }

  async resolveSession(token: string | undefined) {
    const key = digest(token);
    if (!key) return null;
    const { rows } = await this.pool.query<{ userId: string }>(
      'SELECT "userId" FROM "DashboardSession" WHERE "digest" = $1 AND "expiresAt" > CURRENT_TIMESTAMP',
      [key]
    );
    return rows[0] ?? null;
  }

  async revokeSession(token: string | undefined) {
    const key = digest(token);
    if (key) await this.pool.query('DELETE FROM "DashboardSession" WHERE "digest" = $1', [key]);
  }
}
