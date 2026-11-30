import { createRemoteJWKSet } from 'jose';
import { Pool } from 'pg';
import { listen } from '../../config/listen.ts';
import { CredentialVault, readCredentialKeys } from '../../modules/credential-vault/index.ts';
import { DirectToolDeployments } from '../../modules/deployments/index.ts';
import { ExternalMcp, readExternalMcpTargets } from '../../modules/external-mcp/index.ts';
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
  const app =
    config && pool && targets
      ? buildExecutionApp(
          {
            origin: config.origin,
            issuer: config.issuer,
            grants: config.grants,
            verify: createExecutionVerifier(
              config.issuer,
              createRemoteJWKSet(config.jwks, { timeoutDuration: 2500 })
            ),
            deployments: new DirectToolDeployments(pool),
            upstream: new ExternalMcp(targets, vault),
            ...(vault ? { vault } : {}),
          },
          true
        )
      : undefined;
  if (app && pool) {
    pool.on('error', () => app.log.error('Execution database connection failed'));
    app.addHook('onClose', () => pool.end());
  }
  await listen('execution', 'EXECUTION_PORT', 3002, app);
} catch {
  console.error(
    'Execution plane startup failed. Check MCP authorization and database configuration.'
  );
  process.exitCode = 1;
}
