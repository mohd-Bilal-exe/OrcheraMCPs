import { Redis } from 'ioredis';
import pg from 'pg';
import { expect, it } from 'vitest';

it('can query PostgreSQL', async () => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 2000,
    query_timeout: 2000,
  });
  try {
    await client.connect();
    const response = await client.query('SELECT 1 AS value');
    expect(response.rows).toEqual([{ value: 1 }]);
  } finally {
    await client.end();
  }
});

it('can ping Redis', async () => {
  const address = process.env.REDIS_URL;
  if (!address) throw new Error('REDIS_URL is required');
  const redis = new Redis(address, {
    lazyConnect: true,
    connectTimeout: 2000,
    commandTimeout: 2000,
    retryStrategy: () => null,
  });
  try {
    await redis.connect();
    expect(await redis.ping()).toBe('PONG');
  } finally {
    redis.disconnect();
  }
});
