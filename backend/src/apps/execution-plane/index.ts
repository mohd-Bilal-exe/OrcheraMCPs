import { Redis } from 'ioredis';
import { createRemoteJWKSet } from 'jose';
import { Pool } from 'pg';
import { listen } from '../../config/listen.ts';
import { CredentialVault, readCredentialKeys } from '../../modules/credential-vault/index.ts';
import { DatabaseConnections } from '../../modules/database-query/index.ts';
import { ArtifactCache, DirectToolDeployments } from '../../modules/deployments/index.ts';
import { ExternalMcp, readExternalMcpTargets } from '../../modules/external-mcp/index.ts';
import { readHttpsTargets } from '../../modules/https-request/index.ts';
import { ProjectConnections } from '../../modules/project-connections/index.ts';
import { McpGrants } from '../../modules/mcp-grants/index.ts';
import { buildExecutionApp } from './app.ts';
import { createExecutionVerifier, readExecutionConfig } from './auth.ts';

try {
  const config = readExecutionConfig(process.env);
  const targets = config && readExternalMcpTargets(process.env.EXTERNAL_MCP_TARGETS);
  const keys = config && readCredentialKeys(process.env);
  const pool =
    config &&
    new Pool({
      connectionString: config.databaseUrl,
      connectionTimeoutMillis: 2500,
      query_timeout: 2500,
    });
  const vault = pool && keys ? new CredentialVault(pool, keys) : undefined;
  const redis =
    config && process.env.REDIS_URL
      ? new Redis(process.env.REDIS_URL, {
          connectTimeout: 500,
          commandTimeout: 200,
          enableOfflineQueue: false,
          enableAutoPipelining: true,
          maxRetriesPerRequest: 0,
          retryStrategy: attempt => Math.min(attempt * 500, 5000),
        })
      : undefined;
  const deployments = pool
    ? new DirectToolDeployments(pool, new ArtifactCache(redis), undefined, true)
    : undefined;
  const connections = pool ? new ProjectConnections(pool) : undefined;
  const grants = pool ? new McpGrants(pool) : undefined;
  const app =
    config && pool && targets && deployments
      ? buildExecutionApp(
          {
            origin: config.origin,
            issuer: config.issuer,
            grants: config.grants,
            hasIdentity: deployments.hasIdentity.bind(deployments),
            verify: createExecutionVerifier(
              config.issuer,
              createRemoteJWKSet(config.jwks, { timeoutDuration: 2500 })
            ),
            deployments,
            databases: new DatabaseConnections(pool, keys),
            httpsTargets: readHttpsTargets(process.env.HTTPS_REQUEST_TARGETS),
            upstream: new ExternalMcp(targets, vault, connections),
            ...(connections ? { connections } : {}),
            ...(grants ? { resolveCapabilityGrants: grants.listExecution.bind(grants) } : {}),
            ...(vault ? { vault, resendVault: vault, connectionVault: vault } : {}),
          },
          true
        )
      : undefined;
  if (app && pool) {
    pool.on('error', () => app.log.error('Execution database connection failed'));
    let redisUnavailable = false;
    redis?.on('error', () => {
      if (!redisUnavailable) app.log.warn('Execution artifact cache unavailable');
      redisUnavailable = true;
    });
    redis?.on('ready', () => {
      redisUnavailable = false;
    });
    app.addHook('onClose', () => {
      redis?.disconnect();
      return pool.end();
    });
  }
  await listen('execution', 'EXECUTION_PORT', 3002, app);
} catch {
  console.error(
    'Execution plane startup failed. Check MCP authorization and database configuration.'
  );
  process.exitCode = 1;
}
