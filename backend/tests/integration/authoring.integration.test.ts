import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { GraphDefinition, ProjectConnection } from '@orchera/contracts';
import { Redis } from 'ioredis';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import * as oidc from 'openid-client';
import pg from 'pg';
import { expect, it, vi } from 'vitest';
import { buildControlApp } from '../../src/apps/control-plane/app.ts';
import { buildDashboardApp, readDashboardConfig } from '../../src/apps/control-plane/dashboard.ts';
import { managementScope, registerManagement } from '../../src/apps/control-plane/management.ts';
import { buildExecutionApp } from '../../src/apps/execution-plane/app.ts';
import { createExecutionVerifier, grantKey } from '../../src/apps/execution-plane/auth.ts';
import { AuthoringRepository } from '../../src/modules/authoring/index.ts';
import { CapabilityProfiles } from '../../src/modules/capability-profiles/index.ts';
import {
  importLegacyGrants,
  reconcileLegacyGrants,
} from '../../src/modules/auth-migration/index.ts';
import {
  CredentialVault,
  deriveRehearsalCredentialKeys,
  readCredentialKeys,
} from '../../src/modules/credential-vault/index.ts';
import { ArtifactCache, DirectToolDeployments } from '../../src/modules/deployments/index.ts';
import { ExternalMcp, ExternalMcpPins } from '../../src/modules/external-mcp/index.ts';
import { GraphExecutionError } from '../../src/modules/graph-runtime/index.ts';
import { ManagementTools } from '../../src/modules/management/index.ts';
import { McpGrants } from '../../src/modules/mcp-grants/index.ts';
import { ProjectConnections } from '../../src/modules/project-connections/index.ts';
import { DatabaseConnections } from '../../src/modules/database-query/index.ts';

async function measureLatency(run: () => Promise<unknown>) {
  for (let sample = 0; sample < 10; sample++) await run();
  const samples: number[] = [];
  for (let sample = 0; sample < 100; sample++) {
    const started = performance.now();
    await run();
    samples.push(performance.now() - started);
  }
  samples.sort((a, b) => a - b);
  return { medianMs: (samples[49]! + samples[50]!) / 2, p95Ms: samples[94] };
}

async function withAuthoringSchema(
  run: (pool: pg.Pool, databaseUrl: string) => Promise<void>,
  beforeIdentityBackfill?: (pool: pg.Pool) => Promise<void>
) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const schema = `authoring_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool({ connectionString });
  const scopedUrl = new URL(connectionString);
  scopedUrl.searchParams.set('options', `-c search_path=${schema}`);
  const pool = new pg.Pool({ connectionString: scopedUrl.href });
  let schemaCreated = false;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    for (const migration of [
      '20261129000100_authoring',
      '20261130000100_dashboard_sessions',
      '20261130000200_project_credentials',
      '20261130000300_external_mcp_tool_pins',
      '20261130000400_external_mcp_reexport_revisions',
      '20261130000500_direct_tool_deployments',
      '20261201000100_resend_capability_grants',
      '20261201000200_management_reviews',
      '20261207000100_user_identities',
      '20261207000200_mcp_grants',
      '20261207000300_project_mcp_enabled',
      '20261207000400_capability_profiles',
      '20261222000100_project_connections',
      '20261223000100_database_connections',
    ]) {
      if (migration === '20261207000100_user_identities') await beforeIdentityBackfill?.(pool);
      await pool.query(
        await readFile(
          new URL(`../../prisma/migrations/${migration}/migration.sql`, import.meta.url),
          'utf8'
        )
      );
    }
    await run(pool, scopedUrl.href);
  } finally {
    await pool.end();
    try {
      if (schemaCreated) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
}

it('supports approved project-managed database operations and archive restoration', async () => {
  await withAuthoringSchema(async pool => {
    const repo = new AuthoringRepository(pool);
    const owner = await repo.ensureUser('test', 'db-owner');
    const outsider = await repo.ensureUser('test', 'db-outsider');
    const { id: projectId } = await repo.createProject(owner, 'Database project');
    const { id: foreignProject } = await repo.createProject(outsider, 'Foreign project');
    const databases = new DatabaseConnections(
      pool,
      deriveRehearsalCredentialKeys('synthetic-db-vault-key')
    );
    const connection = (await databases.create(projectId, owner, {
      name: 'People',
      engine: 'orchera',
      table: 'people',
      columns: { id: 'integer', name: 'string' },
      operations: ['select', 'insert', 'update'],
    }))!;
    const config = {
      connectionId: connection.id,
      action: 'insert' as const,
      filters: {},
      values: { id: '{{id}}', name: '{{name}}' },
      parameterTypes: { id: 'integer' as const, name: 'string' as const },
      limit: 5,
    };
    const query = (
      action: 'select' | 'update' | 'delete',
      filters: Record<string, number>,
      values: Record<string, string> = {}
    ) => ({ ...config, action, filters, values });
    const signal = () => AbortSignal.timeout(3000);
    expect(
      await databases.create(projectId, outsider, {
        name: 'Forbidden',
        engine: 'orchera',
        table: 'people',
        columns: { id: 'integer' },
        operations: ['select'],
      })
    ).toBeUndefined();
    expect(await databases.list(foreignProject, outsider)).toEqual([]);
    const external = (await databases.create(projectId, owner, {
      name: 'External fixture',
      engine: 'postgresql',
      table: 'people',
      columns: { id: 'integer' },
      operations: ['select'],
      host: 'database.example.test',
      database: 'fixture',
      username: 'fixture-user',
      password: 'synthetic-db-password',
    }))!;
    expect(external).not.toHaveProperty('password');
    expect(external).not.toHaveProperty('ciphertext');
    const stored = await pool.query<{ ciphertext: Buffer; nonce: Buffer; tag: Buffer }>(
      'SELECT ciphertext,nonce,tag FROM "DatabaseConnection" WHERE "projectId"=$1 AND id=$2',
      [projectId, external.id]
    );
    expect(stored.rows[0]?.ciphertext.includes(Buffer.from('synthetic-db-password'))).toBe(false);
    expect(stored.rows[0]?.nonce.length).toBe(12);
    expect(stored.rows[0]?.tag.length).toBe(16);
    await expect(
      databases.execute(
        projectId,
        outsider,
        config,
        { 'variable:id': 1, 'variable:name': 'A' },
        signal()
      )
    ).rejects.toThrow('unavailable');
    expect(
      await databases.execute(
        projectId,
        owner,
        config,
        { 'variable:id': 1, 'variable:name': 'A' },
        signal()
      )
    ).toEqual({ rows: [], affected: 1 });
    expect(
      await databases.execute(
        projectId,
        owner,
        query('update', { id: 1 }, { name: 'B' }),
        {},
        signal()
      )
    ).toEqual({ rows: [], affected: 1 });
    expect(
      await databases.execute(projectId, owner, query('select', { id: 1 }), {}, signal())
    ).toEqual({ rows: [{ id: 1, name: 'B' }], affected: 0 });
    await expect(
      databases.execute(projectId, owner, query('delete', { id: 1 }), {}, signal())
    ).rejects.toThrow('unavailable');
    const capability = (await repo.createCapability(owner, projectId, 'archivable', 'Archivable'))!;
    const graph: GraphDefinition = {
      id: capability.id,
      revision: 1,
      schemaVersion: 1,
      nodes: [
        {
          id: 'input',
          type: 'tool-input',
          operation: 'arguments',
          specVersion: 1,
          config: {
            schema: {
              type: 'object',
              properties: { id: { type: 'integer' } },
              required: ['id'],
              additionalProperties: false,
            },
          },
        },
        {
          id: 'query',
          type: 'db-query',
          operation: 'query',
          specVersion: 1,
          config: { ...config, action: 'select', filters: { id: '{{id}}' }, values: {} },
        },
        {
          id: 'output',
          type: 'tool-output',
          operation: 'result',
          specVersion: 1,
          config: {
            schema: {
              type: 'object',
              properties: { rows: { type: 'array' } },
              required: ['rows'],
              additionalProperties: false,
            },
          },
        },
      ],
      edges: [
        {
          id: 'id',
          sourceNodeId: 'input',
          sourceHandleId: 'argument:id',
          targetNodeId: 'query',
          targetHandleId: 'variable:id',
        },
        {
          id: 'rows',
          sourceNodeId: 'query',
          sourceHandleId: 'rows',
          targetNodeId: 'output',
          targetHandleId: 'result:rows',
        },
      ],
    };
    expect((await repo.saveRevision(owner, projectId, capability.id, 0, graph)).status).toBe(
      'saved'
    );
    const deployments = new DirectToolDeployments(pool, new ArtifactCache(), new Set(), true);
    const approval = (await deployments.approve(owner, projectId, capability.id, 1, 'archivable'))!;
    expect(
      await deployments.publish(owner, projectId, capability.id, approval.id, null)
    ).toMatchObject({ status: 'activated' });
    const grants = new McpGrants(pool);
    await grants.setGrant(projectId, owner, owner, true, capability.id);
    const origin = new URL('https://database-execution.example.test');
    const execution = buildExecutionApp({
      origin,
      issuer: 'test',
      grants: new Map([[grantKey(projectId, 'db-owner'), [capability.id]]]),
      verify: async () => ({ subject: 'db-owner', hasScope: true }),
      deployments,
      connections: new ProjectConnections(pool),
      databases,
      upstream: {
        isTargetApproved: () => false,
        testPinned: async () => {
          throw new Error('unexpected upstream');
        },
      },
    });
    const rpc = async (method: string, params?: object) => {
      const response = await execution.inject({
        method: 'POST',
        url: '/mcp/projects/' + projectId,
        headers: {
          host: origin.host,
          authorization: 'Bearer synthetic',
          accept: 'application/json, text/event-stream',
        },
        payload: { id: 1, jsonrpc: '2.0', method, params },
      });
      expect(response.statusCode).toBe(200);
      const event = response.body.split('\n').find(line => line.startsWith('data: '));
      return event ? JSON.parse(event.slice(6)) : response.json();
    };
    try {
      expect(await rpc('tools/list')).toMatchObject({
        result: { tools: [{ name: 'archivable' }] },
      });
      expect(await rpc('tools/call', { name: 'archivable', arguments: { id: 1 } })).toMatchObject({
        result: { structuredContent: { rows: [{ id: 1, name: 'B' }] } },
      });
      const pendingApproval = (await deployments.approve(
        owner,
        projectId,
        capability.id,
        1,
        'archivable'
      ))!;
      expect(await repo.archiveCapability(owner, projectId, capability.id)).toBe(true);
      expect(await rpc('tools/list')).toMatchObject({ result: { tools: [] } });
      expect(
        (await repo.listArchivedCapabilities(owner, projectId)).map(item => item.id)
      ).toContain(capability.id);
      expect(await repo.restoreCapability(outsider, projectId, capability.id)).toBe(false);
      expect(await repo.restoreCapability(owner, projectId, capability.id)).toBe(true);
      expect(await deployments.getHead(owner, projectId, capability.id)).toMatchObject({
        pendingApproval: null,
      });
      expect(
        await deployments.publish(owner, projectId, capability.id, pendingApproval.id, null)
      ).not.toMatchObject({ status: 'activated' });
      expect(await repo.listArchivedCapabilities(owner, projectId)).toEqual([]);
      expect(await rpc('tools/list')).toMatchObject({ result: { tools: [] } });
      const restoredApproval = (await deployments.approve(
        owner,
        projectId,
        capability.id,
        1,
        'archivable'
      ))!;
      expect(
        await deployments.publish(owner, projectId, capability.id, restoredApproval.id, null)
      ).toMatchObject({ status: 'activated' });
      expect(await rpc('tools/list')).toMatchObject({
        result: { tools: [{ name: 'archivable' }] },
      });
      expect(await databases.revoke(projectId, owner, connection.id)).toBe(true);
      expect(await rpc('tools/list')).toMatchObject({ result: { tools: [] } });
      await expect(
        databases.execute(projectId, owner, query('select', {}), {}, signal())
      ).rejects.toThrow('unavailable');
    } finally {
      await execution.close();
    }
  });
});

it('preserves project ownership and accepts only identities linked to the same user UUID', async () => {
  const legacy = 'https://legacy.example.test/';
  const selfHosted = 'https://orchera.example.test/api/auth';
  let ownerId: string;
  let projectId: string;

  await withAuthoringSchema(
    async pool => {
      const repo = new AuthoringRepository(pool);
      const deployments = new DirectToolDeployments(pool);
      expect(await deployments.resolveProjectMember(projectId, legacy, 'owner')).toEqual({
        id: ownerId,
        role: 'owner',
      });
      expect(
        await deployments.resolveProjectMember(projectId, selfHosted, 'owner')
      ).toBeUndefined();
      await pool.query(
        'INSERT INTO "UserIdentity" ("issuer", "subject", "userId") VALUES ($1, $2, $3)',
        [selfHosted, 'linked', ownerId]
      );
      expect(await deployments.resolveProjectMember(projectId, selfHosted, 'linked')).toEqual({
        id: ownerId,
        role: 'owner',
      });
      expect(await repo.ensureUser(selfHosted, 'linked')).toBe(ownerId);
      const editor = await repo.ensureUser(legacy, 'new-editor');
      await repo.addEditor(ownerId, projectId, editor);
      expect(await deployments.hasIdentity(legacy, 'new-editor')).toBe(true);
      expect(await deployments.resolveProjectMember(projectId, legacy, 'new-editor')).toEqual({
        id: editor,
        role: 'editor',
      });
    },
    async pool => {
      const repo = new AuthoringRepository(pool);
      ownerId = randomUUID();
      await pool.query('INSERT INTO "User" ("id", "issuer", "subject") VALUES ($1, $2, $3)', [
        ownerId,
        legacy,
        'owner',
      ]);
      ({ id: projectId } = await repo.createProject(ownerId, 'Legacy project'));
    }
  );
});

it('reports only grants with verified identities, memberships, and live project capabilities', async () => {
  await withAuthoringSchema(async (pool, databaseUrl) => {
    const repo = new AuthoringRepository(pool);
    const issuer = 'https://legacy.example.test/';
    const userId = await repo.ensureUser(issuer, 'owner');
    const { id: projectId } = await repo.createProject(userId, 'First project');
    const { id: otherProject } = await repo.createProject(userId, 'Second project');
    await repo.ensureUser(issuer, 'outsider');
    const capability = (await repo.createCapability(userId, projectId, 'live', 'Live'))!;
    const archived = (await repo.createCapability(userId, projectId, 'archive', 'Archive'))!;
    const foreign = (await repo.createCapability(userId, otherProject, 'foreign', 'Foreign'))!;
    await pool.query(
      'UPDATE "Capability" SET "archivedAt" = now() WHERE "projectId" = $1 AND "id" = $2',
      [projectId, archived.id]
    );
    const grant = {
      kind: 'execution' as const,
      issuer,
      subject: 'owner',
      projectId,
      capabilityId: capability.id,
    };
    const batch = [
      grant,
      { kind: 'management' as const, issuer, subject: 'owner', projectId },
      { ...grant, issuer: 'https://another.example.test/' },
      { ...grant, subject: 'outsider' },
      { ...grant, capabilityId: foreign.id },
      { ...grant, capabilityId: archived.id },
    ];
    const { mappings, exceptions } = await reconcileLegacyGrants(pool, batch);
    expect(mappings).toEqual([
      { kind: 'execution', projectId, capabilityId: capability.id, userId },
      { kind: 'management', projectId, userId },
    ]);
    expect(exceptions.map(({ ordinal, issue }) => [ordinal, issue])).toEqual([
      [3, 'identity_missing'],
      [4, 'membership_missing'],
      [5, 'capability_missing'],
      [6, 'capability_archived'],
    ]);
    expect(JSON.stringify(exceptions)).not.toContain('outsider');
    const store = new McpGrants(pool);
    expect(await importLegacyGrants(pool, batch)).toMatchObject({ exceptions, inserted: 0 });
    expect(await store.listExecution(projectId, userId)).toEqual([]);
    expect(await store.hasManagement(projectId, userId)).toBe(false);
    expect((await importLegacyGrants(pool, batch.slice(0, 2))).inserted).toBe(2);
    expect((await importLegacyGrants(pool, batch.slice(0, 2))).inserted).toBe(0);
    expect(await store.listExecution(projectId, userId)).toEqual([capability.id]);
    expect(await store.listExecution(otherProject, userId)).toEqual([]);
    expect(await store.hasManagement(projectId, userId)).toBe(true);
    expect(await store.hasManagement(otherProject, userId)).toBe(false);
    const script = fileURLToPath(new URL('../../scripts/check-auth-grants.ts', import.meta.url));
    const output = execFileSync(process.execPath, [script], {
      encoding: 'utf8',
      timeout: 5000,
      env: {
        ...process.env,
        AUTH_REHEARSAL_DATABASE_URL: databaseUrl,
        EXECUTION_MCP_ORIGIN: 'https://mcp.example.test',
        EXECUTION_OAUTH_ISSUER: issuer,
        EXECUTION_OAUTH_JWKS_URL: `${issuer}.well-known/jwks.json`,
        EXECUTION_MCP_GRANTS: JSON.stringify([
          { projectId, subject: 'owner', capabilityIds: [capability.id] },
        ]),
        MANAGEMENT_MCP_ORIGIN: 'https://studio.example.test',
        MANAGEMENT_OAUTH_ISSUER: issuer,
        MANAGEMENT_OAUTH_JWKS_URL: `${issuer}.well-known/jwks.json`,
        MANAGEMENT_MCP_USERS: JSON.stringify([{ projectId, subject: 'owner' }]),
      },
    });
    expect(JSON.parse(output)).toEqual({ checked: 2, mapped: 2, exceptions: [] });
    await pool.query(
      'UPDATE "Capability" SET "archivedAt" = now() WHERE "projectId" = $1 AND id = $2',
      [projectId, capability.id]
    );
    expect(await store.listExecution(projectId, userId)).toEqual([]);
    await pool.query('DELETE FROM "ProjectMembership" WHERE "projectId" = $1 AND "userId" = $2', [
      projectId,
      userId,
    ]);
    expect(await store.hasManagement(projectId, userId)).toBe(false);
  });
});

it('publishes the approved compiled graph and invokes the active or rolled-back revision', async () => {
  await withAuthoringSchema(async pool => {
    const repo = new AuthoringRepository(pool);
    const deployments = new DirectToolDeployments(pool);
    const issuer = 'https://graph-issuer.example.test/';
    const owner = await repo.ensureUser(issuer, 'owner');
    const editor = await repo.ensureUser(issuer, 'editor');
    const { id: projectId } = await repo.createProject(owner, 'Graph project');
    await repo.addEditor(owner, projectId, editor);
    const { id } = (await repo.createCapability(owner, projectId, 'calculate', 'Calculate'))!;
    const scope = [projectId, id] as const;
    const inputSchema = {
      type: 'object',
      properties: { left: { type: 'number' } },
      required: ['left'],
      additionalProperties: false,
    } as const;
    const outputSchema = {
      ...inputSchema,
      properties: { sum: { type: 'number' } },
      required: ['sum'],
    } as const;
    const graph: GraphDefinition = {
      schemaVersion: 1,
      id,
      revision: 1,
      nodes: [
        {
          id: 'in',
          type: 'tool-input',
          operation: 'arguments',
          specVersion: 1,
          config: { schema: inputSchema },
        },
        { id: 'add', type: 'arithmetic', operation: 'add', specVersion: 1, config: {} },
        {
          id: 'out',
          type: 'tool-output',
          operation: 'result',
          specVersion: 1,
          config: { schema: outputSchema },
        },
      ],
      edges: [
        {
          id: 'left',
          sourceNodeId: 'in',
          sourceHandleId: 'argument:left',
          targetNodeId: 'add',
          targetHandleId: 'left',
        },
        {
          id: 'sum',
          sourceNodeId: 'add',
          sourceHandleId: 'sum',
          targetNodeId: 'out',
          targetHandleId: 'result:sum',
        },
      ],
    };
    const withRight = (value: number): GraphDefinition => ({
      ...graph,
      bindings: [
        {
          id: 'right',
          targetNodeId: 'add',
          targetHandleId: 'right',
          source: { kind: 'literal', value },
        },
      ],
    });
    const dashboardOrigin = 'https://graph-dashboard.example.test';
    const control = buildControlApp({
      repository: repo,
      dashboardOrigin,
      deployments,
      resolveSession: async cookie => (cookie === 'graph-owner' ? { userId: owner } : null),
    });
    const endpoint = `/api/projects/${projectId}/capabilities/${id}/deployments`;
    const approve = (revision: number) =>
      control.inject({
        method: 'POST',
        url: endpoint + '/approvals',
        headers: { origin: dashboardOrigin, cookie: 'graph-owner' },
        payload: { revision, name: 'calculate' },
      });
    const origin = new URL('https://graph-execution.example.test/');
    const resource = new URL('/mcp/projects/' + projectId, origin);
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const token = await new SignJWT({ scope: 'mcp:tools' })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(issuer)
      .setAudience(resource.href)
      .setSubject('editor')
      .setExpirationTime('2m')
      .sign(privateKey);
    const execution = buildExecutionApp({
      origin,
      issuer,
      grants: new Map([[grantKey(projectId, 'editor'), [id]]]),
      verify: createExecutionVerifier(issuer, async () => publicKey),
      deployments: new DirectToolDeployments(pool, new ArtifactCache()),
      upstream: {
        isTargetApproved: () => {
          throw new Error('Graph unexpectedly used upstream authorization');
        },
        testPinned: async () => {
          throw new Error('Graph unexpectedly invoked an upstream tool');
        },
      },
    });
    const mcp = async (method: string, params?: object): Promise<unknown> => {
      const response = await execution.inject({
        url: resource.pathname,
        method: 'POST',
        headers: {
          host: origin.host,
          authorization: 'Bearer ' + token,
          accept: 'application/json, text/event-stream',
        },
        payload: { id: 1, jsonrpc: '2.0', method, params },
      });
      expect(response.statusCode).toBe(200);
      const event = response.body.split('\n').find(line => line.startsWith('data: '));
      return event ? JSON.parse(event.slice(6)) : response.json();
    };
    const call = (args: object) => mcp('tools/call', { name: 'calculate', arguments: args });
    try {
      expect((await repo.saveRevision(owner, ...scope, 0, graph)).status).toBe('saved');
      expect((await approve(1)).json()).toMatchObject({ error: 'INVALID_GRAPH' });
      expect(await deployments.getHead(owner, ...scope)).toMatchObject({ pendingApproval: null });
      const outbound: GraphDefinition = {
        ...graph,
        nodes: [
          graph.nodes[0]!,
          {
            id: 'external',
            type: 'external-mcp',
            operation: 'call',
            specVersion: 1,
            config: { pinId: randomUUID() },
          },
          {
            id: 'out',
            type: 'tool-output',
            operation: 'result',
            specVersion: 1,
            config: { schema: { ...outputSchema, properties: { sum: { type: 'string' } } } },
          },
        ],
        edges: [
          {
            id: 'args',
            sourceNodeId: 'in',
            sourceHandleId: 'arguments',
            targetNodeId: 'external',
            targetHandleId: 'arguments',
          },
          {
            id: 'result',
            sourceNodeId: 'external',
            sourceHandleId: 'result',
            targetNodeId: 'out',
            targetHandleId: 'result:sum',
          },
        ],
      };
      expect((await repo.saveRevision(owner, ...scope, 1, outbound)).status).toBe('saved');
      const blocked = await approve(2);
      expect(blocked.statusCode).toBe(422);
      expect(blocked.json()).toMatchObject({
        message: expect.stringContaining('External MCP nodes cannot be published inside graphs'),
      });
      expect((await repo.saveRevision(owner, ...scope, 2, withRight(2))).status).toBe('saved');
      const approved = await approve(3);
      expect(approved.statusCode).toBe(201);
      const first: { id: string } = approved.json();
      expect(await deployments.approve(editor, ...scope, 3, 'calculate')).toBeUndefined();
      expect(await mcp('tools/list')).toMatchObject({ result: { tools: [] } });
      expect(await deployments.publish(owner, ...scope, first.id, null)).toMatchObject({
        status: 'activated',
      });
      expect(await mcp('tools/list')).toMatchObject({
        result: { tools: [{ name: 'calculate', inputSchema, outputSchema }] },
      });
      expect(await call({ left: 4 })).toMatchObject({
        result: { structuredContent: { sum: 6 } },
      });
      expect(await call({ left: '4' })).toMatchObject({ result: { isError: true } });
      const stale = (await deployments.approve(owner, ...scope, 3, 'calculate'))!;
      expect((await repo.saveRevision(owner, ...scope, 3, withRight(7))).status).toBe('saved');
      expect(await deployments.publish(owner, ...scope, stale.id, first.id)).toEqual({
        status: 'approval-unavailable',
      });
      expect(await call({ left: 4 })).toMatchObject({
        result: { structuredContent: { sum: 6 } },
      });
      const second = (await deployments.approve(owner, ...scope, 4, 'calculate'))!;
      expect(await deployments.publish(owner, ...scope, second.id, first.id)).toMatchObject({
        status: 'activated',
      });
      expect(await call({ left: 4 })).toMatchObject({
        result: { structuredContent: { sum: 11 } },
      });
      expect(await deployments.rollback(owner, ...scope, first.id, second.id)).toMatchObject({
        status: 'activated',
      });
      expect(await call({ left: 4 })).toMatchObject({
        result: { structuredContent: { sum: 6 } },
      });
      expect(await repo.archiveCapability(owner, ...scope)).toBe(true);
      expect(await mcp('tools/list')).toMatchObject({ result: { tools: [] } });
    } finally {
      await Promise.all([control.close(), execution.close()]);
    }
  });
});

it('approves and activates only a configured public GET revision and preserves its template in the artifact', async () => {
  await withAuthoringSchema(async pool => {
    const repo = new AuthoringRepository(pool);
    const owner = await repo.ensureUser('https://weather-issuer.example.test/', 'owner');
    const { id: projectId } = await repo.createProject(owner, 'Weather');
    const { id: capabilityId } = (await repo.createCapability(
      owner,
      projectId,
      'get_weather',
      'Weather'
    ))!;
    const url = 'https://example.test/{city}?format=3';
    const graph: GraphDefinition = {
      schemaVersion: 1,
      id: capabilityId,
      revision: 1,
      nodes: [
        {
          id: 'input',
          type: 'tool-input',
          operation: 'arguments',
          specVersion: 1,
          config: {
            schema: {
              type: 'object',
              properties: { city: { type: 'string' } },
              required: ['city'],
              additionalProperties: false,
            },
          },
        },
        {
          id: 'request',
          type: 'https-request',
          operation: 'request',
          specVersion: 1,
          config: { method: 'GET', url, retry: 'never' },
        },
        {
          id: 'output',
          type: 'tool-output',
          operation: 'result',
          specVersion: 1,
          config: {
            schema: {
              type: 'object',
              properties: { weather: { type: 'string' } },
              required: ['weather'],
              additionalProperties: false,
            },
          },
        },
      ],
      edges: [
        {
          id: 'city',
          sourceNodeId: 'input',
          sourceHandleId: 'argument:city',
          targetNodeId: 'request',
          targetHandleId: 'parameter:city',
        },
        {
          id: 'response',
          sourceNodeId: 'request',
          sourceHandleId: 'body',
          targetNodeId: 'output',
          targetHandleId: 'result:weather',
        },
      ],
    };
    expect(await repo.saveRevision(owner, projectId, capabilityId, 0, graph)).toMatchObject({
      status: 'saved',
    });
    const scope = [projectId, capabilityId] as const;
    const targets = new Set(['GET ' + url]);
    const deployments = new DirectToolDeployments(pool, undefined, targets);
    targets.clear();
    await expect(deployments.approve(owner, ...scope, 1, 'get_weather')).rejects.toThrow(
      'operator-approved'
    );
    targets.add('GET ' + url);
    const approval = await deployments.approve(owner, ...scope, 1, 'get_weather');
    expect(approval).toBeDefined();
    targets.clear();
    await expect(deployments.publish(owner, ...scope, approval!.id, null)).rejects.toThrow(
      'operator-approved'
    );
    expect(await deployments.getActive(projectId, 'get_weather')).toBeUndefined();
    targets.add('GET ' + url);
    expect(await deployments.publish(owner, ...scope, approval!.id, null)).toMatchObject({
      status: 'activated',
    });
    const active = await deployments.getActive(projectId, 'get_weather');
    expect(active).toMatchObject({
      artifact: {
        type: 'graph',
        revision: 1,
        graph: {
          nodes: expect.arrayContaining([
            expect.objectContaining({
              type: 'https-request',
              config: { method: 'GET', url, retry: 'never' },
            }),
          ]),
        },
      },
    });
  });
});

it('loads granted artifacts through memory, Redis, and PostgreSQL without caching active heads', async () => {
  const address = process.env.REDIS_URL;
  if (!address) throw new Error('REDIS_URL is required');
  const redis = new Redis(address, {
    lazyConnect: true,
    connectTimeout: 2000,
    commandTimeout: 2000,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  const keys = new Set<string>();
  try {
    await redis.connect();
    await withAuthoringSchema(async pool => {
      const repo = new AuthoringRepository(pool);
      const pins = new ExternalMcpPins(pool);
      const owner = await repo.ensureUser('test', 'cache-owner');
      const { id: projectId } = await repo.createProject(owner, 'Cached project');
      const { id: otherProject } = await repo.createProject(owner, 'Other project');
      const pin = (await pins.save(owner, projectId, 'https://tools.example.test/mcp', {
        name: 'echo',
        description: 'Echo ✓',
        inputSchema: { type: 'object' },
        fingerprint: 'cd'.repeat(32),
      }))!;
      const { id } = (await repo.createExternalCapability(
        owner,
        projectId,
        'cached_echo',
        'Echo',
        pin.id
      ))!;
      const cachedWorker = () =>
        new DirectToolDeployments(
          pool,
          new ArtifactCache({
            get: key => redis.get(key),
            set: (key, value, mode, seconds) => {
              keys.add(key);
              return redis.set(key, value, mode, seconds);
            },
          })
        );
      const writer = new DirectToolDeployments(pool);
      const first = (await writer.approve(owner, projectId, id, 1, 'cached_echo'))!;
      expect(await writer.publish(owner, projectId, id, first.id, null)).toMatchObject({
        status: 'activated',
      });
      const query = vi.spyOn(pool, 'query');
      const payloadReads = () =>
        query.mock.calls.filter(([sql]) => typeof sql === 'string' && sql.includes('AS requested'))
          .length;
      const firstWorker = cachedWorker();
      const load = (worker: DirectToolDeployments) =>
        worker.listGranted(projectId, [id], 'cached_echo');
      const expected = await load(firstWorker);
      expect(expected).toMatchObject([
        { id: first.id, artifact: { pin: { snapshot: { description: 'Echo ✓' } } } },
      ]);
      expect(payloadReads()).toBe(1);
      const [key] = keys;
      expect(key).toContain(projectId + ':' + id + ':' + first.id);
      expect(await redis.ttl(key!)).toBeGreaterThan(0);
      expect(await redis.del(key!)).toBe(1);
      expect(await load(firstWorker)).toEqual(expected);
      expect(payloadReads()).toBe(1);
      query.mockRejectedValueOnce(new Error('PostgreSQL unavailable'));
      await expect(load(firstWorker)).rejects.toThrow('PostgreSQL unavailable');

      await load(cachedWorker());
      expect(payloadReads()).toBe(2);
      expect(await load(cachedWorker())).toEqual(expected);
      expect(payloadReads()).toBe(2);
      await redis.set(key!, JSON.stringify({ ...expected[0]!.artifact, revision: 99 }), 'EX', 30);
      expect(await load(cachedWorker())).toEqual(expected);
      expect(payloadReads()).toBe(3);

      const unavailable = new DirectToolDeployments(
        pool,
        new ArtifactCache({
          get: async () => {
            throw new Error('Redis disconnected');
          },
          set: async () => {
            throw new Error('Redis disconnected');
          },
        })
      );
      expect(await load(unavailable)).toEqual(expected);
      expect(payloadReads()).toBe(4);
      expect(await firstWorker.listGranted(projectId, [])).toEqual([]);
      expect(await firstWorker.listGranted(otherProject, [id])).toEqual([]);
      if (process.env.ORCHERA_BENCHMARK_ARTIFACT_READS === '1') {
        const postgres = await measureLatency(() => load(writer));
        const redisHit = await measureLatency(() => load(cachedWorker()));
        const memory = await measureLatency(() => load(firstWorker));
        console.log('Artifact reads (100 sequential samples per path)', {
          postgres,
          redis: redisHit,
          memory,
        });
        query.mockClear();
      }
      const readsBeforeArchive = payloadReads();
      expect(await repo.archiveCapability(owner, projectId, id)).toBe(true);
      expect(await load(firstWorker)).toEqual([]);
      expect(payloadReads()).toBe(readsBeforeArchive);
    });
  } finally {
    try {
      if (keys.size) await redis.del(...keys);
    } finally {
      redis.disconnect();
    }
  }
});

it('publishes only the approved direct revision and rolls back within the same project', async () => {
  await withAuthoringSchema(async pool => {
    const repo = new AuthoringRepository(pool);
    const pins = new ExternalMcpPins(pool);
    const deployments = new DirectToolDeployments(pool);
    const issuer = 'https://deployment-issuer.example.test/';
    const owner = await repo.ensureUser(issuer, 'owner');
    const editor = await repo.ensureUser(issuer, 'editor');
    const { id: projectId } = await repo.createProject(owner, 'Deployment project');
    const { id: otherProjectId } = await repo.createProject(owner, 'Isolated deployment project');
    await repo.addEditor(owner, projectId, editor);
    const target = 'https://tools.example.test/mcp';
    const original = {
      name: 'echo',
      description: 'Original',
      inputSchema: { type: 'object' as const },
      fingerprint: 'ab'.repeat(32),
    };
    const pin = (await pins.save(owner, projectId, target, original))!;
    const nextPin = (await pins.save(owner, projectId, target, {
      ...original,
      description: 'New schema',
      fingerprint: 'cd'.repeat(32),
    }))!;
    const capability = (await repo.createExternalCapability(
      owner,
      projectId,
      'export_echo',
      'Echo',
      pin.id
    ))!;
    const scope = [projectId, capability.id] as const;
    await expect(deployments.approve(editor, ...scope, 1, 'export_echo')).resolves.toBeUndefined();
    await expect(deployments.approve(owner, ...scope, 1, 'other_name')).resolves.toBeUndefined();
    expect(await deployments.getActive(projectId, 'export_echo')).toBeUndefined();
    const dashboardOrigin = 'https://dashboard.example.test';
    const app = buildControlApp({
      repository: repo,
      dashboardOrigin,
      deployments,
      resolveSession: async cookie => (cookie === 'human-test' ? { userId: owner } : null),
    });
    const endpoint = `/api/projects/${projectId}/capabilities/${capability.id}/deployments`;
    let first: { id: string };
    try {
      const send = (
        suffix: string,
        payload: object,
        headers = { cookie: 'human-test', origin: dashboardOrigin }
      ) => app.inject({ method: 'POST', url: endpoint + suffix, payload, headers });
      expect(
        (
          await send(
            '/approvals',
            { revision: 1, name: 'export_echo' },
            {
              cookie: 'invalid-session',
              origin: dashboardOrigin,
            }
          )
        ).statusCode
      ).toBe(401);
      expect(
        (
          await send(
            '/approvals',
            { revision: 1, name: 'export_echo' },
            {
              cookie: 'human-test',
              origin: 'https://other.example.test',
            }
          )
        ).statusCode
      ).toBe(403);
      const approved = await send('/approvals', { revision: 1, name: 'export_echo' });
      expect(approved.statusCode).toBe(201);
      first = approved.json();
      expect(
        (await app.inject({ url: endpoint, headers: { cookie: 'human-test' } })).json()
      ).toMatchObject({
        deploymentId: null,
        draftRevision: 1,
        draftName: 'export_echo',
        pendingApproval: { id: first.id },
        versions: [],
      });
      expect(
        (
          await app.inject({
            url: endpoint + '?before=invalid',
            headers: { cookie: 'human-test' },
          })
        ).statusCode
      ).toBe(400);
      expect(
        (await send('', { approvalId: first.id, expectedDeploymentId: null })).json()
      ).toMatchObject({ status: 'activated', deploymentId: first.id });
    } finally {
      await app.close();
    }
    expect(await deployments.publish(owner, otherProjectId, capability.id, first.id, null)).toEqual(
      { status: 'approval-unavailable' }
    );
    expect(await deployments.publish(editor, ...scope, first.id, null)).toEqual({
      status: 'not-found',
    });
    expect(await deployments.publish(owner, ...scope, first.id, first.id)).toEqual({
      status: 'approval-unavailable',
    });
    expect(await deployments.getActive(projectId, 'export_echo')).toMatchObject({
      id: first.id,
      artifact: {
        type: 'external-mcp',
        revision: 1,
        pin: { id: pin.id, snapshot: original, credentialId: null },
      },
    });
    expect(await deployments.getActive(otherProjectId, 'export_echo')).toBeUndefined();
    expect(await deployments.getHead(owner, ...scope)).toMatchObject({
      activeRevision: 1,
      pendingApproval: null,
      versions: [{ id: first.id, revision: 1 }],
    });
    expect(await deployments.getHead(editor, ...scope)).toBeUndefined();
    expect(await deployments.getHead(owner, otherProjectId, capability.id)).toBeUndefined();
    expect(await deployments.listGranted(projectId, [capability.id], 'export_echo')).toMatchObject([
      { id: first.id },
    ]);
    expect(await deployments.listGranted(projectId, [], 'export_echo')).toEqual([]);
    expect(await deployments.listGranted(otherProjectId, [capability.id], 'export_echo')).toEqual(
      []
    );
    expect(await deployments.resolveProjectMember(projectId, issuer, 'editor')).toEqual({
      id: editor,
      role: 'editor',
    });
    expect(
      await deployments.resolveProjectMember(otherProjectId, issuer, 'editor')
    ).toBeUndefined();
    expect(
      await deployments.resolveProjectMember(projectId, 'different-issuer', 'editor')
    ).toBeUndefined();
    await expect(
      pool.query('UPDATE "PublishedDeployment" SET "name" = $1 WHERE "id" = $2', [
        'changed',
        first.id,
      ])
    ).rejects.toThrow('append-only');

    const stale = (await deployments.approve(owner, ...scope, 1, 'export_echo'))!;
    expect((await repo.saveExternalRevision(owner, ...scope, 1, nextPin.id)).status).toBe('saved');
    expect(await deployments.getHead(owner, ...scope)).toMatchObject({
      draftRevision: 2,
      activeRevision: 1,
      pendingApproval: null,
    });
    expect(await deployments.publish(owner, ...scope, stale.id, first.id)).toEqual({
      status: 'approval-unavailable',
    });
    await repo.updateCapability(owner, ...scope, 'echo_v2', 'Echo v2');
    const second = (await deployments.approve(owner, ...scope, 2, 'echo_v2'))!;
    const neverPublished = (await deployments.approve(owner, ...scope, 2, 'echo_v2'))!;
    const expired = randomUUID();
    await pool.query(
      `INSERT INTO "DeploymentApproval" ("projectId", "capabilityId", "id", "revision", "name", "approvedBy", "approvedAt", "expiresAt")
       VALUES ($1, $2, $3, 2, 'echo_v2', $4, now() - INTERVAL '2 hours', now() - INTERVAL '1 hour')`,
      [...scope, expired, owner]
    );
    expect(await deployments.publish(owner, ...scope, expired, first.id)).toEqual({
      status: 'approval-unavailable',
    });
    const attempts = await Promise.all([
      deployments.publish(owner, ...scope, second.id, first.id),
      deployments.publish(owner, ...scope, second.id, first.id),
    ]);
    expect(attempts.map(item => item.status).sort()).toEqual(['activated', 'conflict']);
    expect(await deployments.getActive(projectId, 'export_echo')).toBeUndefined();
    expect(await deployments.getActive(projectId, 'echo_v2', first.id)).toBeUndefined();
    expect(await deployments.getActive(projectId, 'echo_v2', second.id)).toMatchObject({
      id: second.id,
      artifact: { revision: 2, pin: { id: nextPin.id } },
    });
    expect(await deployments.getHead(owner, ...scope)).toMatchObject({
      activeRevision: 2,
      versions: [
        { id: second.id, name: 'echo_v2', revision: 2 },
        { id: first.id, name: 'export_echo', revision: 1 },
      ],
    });
    expect(await deployments.getHead(owner, ...scope, second.id)).toMatchObject({
      versions: [{ id: first.id, revision: 1 }],
    });
    const localTool = (await repo.createCapability(owner, projectId, 'local_echo', 'Local echo'))!;
    const echoSchema = {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    } as const;
    const echoGraph: GraphDefinition = {
      id: localTool.id,
      revision: 1,
      schemaVersion: 1,
      nodes: [
        {
          id: 'input',
          type: 'tool-input',
          operation: 'arguments',
          specVersion: 1,
          config: { schema: echoSchema },
        },
        {
          id: 'output',
          type: 'tool-output',
          operation: 'result',
          specVersion: 1,
          config: { schema: echoSchema },
        },
      ],
      edges: [
        {
          id: 'message',
          sourceNodeId: 'input',
          sourceHandleId: 'argument:message',
          targetNodeId: 'output',
          targetHandleId: 'result:message',
        },
      ],
    };
    expect((await repo.saveRevision(owner, projectId, localTool.id, 0, echoGraph)).status).toBe(
      'saved'
    );
    const localApproval = (await deployments.approve(
      owner,
      projectId,
      localTool.id,
      1,
      'local_echo'
    ))!;
    expect(
      (await deployments.publish(owner, projectId, localTool.id, localApproval.id, null)).status
    ).toBe('activated');
    const origin = new URL('https://deployment-execution.example.test/');
    const resource = new URL('/mcp/projects/' + projectId, origin);
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const token = await new SignJWT({ scope: 'mcp:tools' })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(issuer)
      .setAudience(resource.href)
      .setSubject('owner')
      .setExpirationTime('1m')
      .sign(privateKey);
    const execution = buildExecutionApp({
      origin,
      issuer,
      grants: new Map([[grantKey(projectId, 'owner'), [capability.id, localTool.id]]]),
      verify: createExecutionVerifier(issuer, async () => publicKey),
      deployments,
      upstream: {
        isTargetApproved: () => true,
        async testPinned(_actor, _project, pinned) {
          return { text: [pinned.snapshot.description] };
        },
      },
    });
    const requestMcp = (method: string, params?: object) =>
      execution.inject({
        url: resource.pathname,
        method: 'POST',
        headers: {
          host: origin.host,
          authorization: 'Bearer ' + token,
          accept: 'application/json, text/event-stream',
        },
        payload: { id: 1, jsonrpc: '2.0', method, params },
      });
    const invoke = () => requestMcp('tools/call', { name: 'echo_v2' });
    try {
      const catalog = await requestMcp('tools/list');
      expect(catalog.statusCode).toBe(200);
      expect(catalog.body).toContain('"name":"echo_v2"');
      expect(catalog.body).toContain('"name":"local_echo"');
      const compiled = await requestMcp('tools/call', {
        name: 'local_echo',
        arguments: { message: 'local result' },
      });
      expect(compiled.statusCode).toBe(200);
      expect(compiled.body).toContain('"structuredContent":{"message":"local result"}');
      const response = await invoke();
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('"text":"New schema"');
      if (process.env.ORCHERA_BENCHMARK_MCP_FORWARDING === '1') {
        console.log(
          'Local signed direct MCP forwarding with a synthetic upstream',
          await measureLatency(async () => {
            const response = await invoke();
            if (response.statusCode !== 200 || !response.body.includes('"text":"New schema"')) {
              throw new Error('Benchmark invocation failed');
            }
          })
        );
      }
    } finally {
      await execution.close();
    }
    expect(await deployments.rollback(owner, ...scope, neverPublished.id, second.id)).toEqual({
      status: 'not-found',
    });
    expect(await deployments.rollback(owner, ...scope, first.id, first.id)).toEqual({
      status: 'conflict',
    });
    expect(await deployments.rollback(owner, ...scope, first.id, second.id)).toEqual({
      status: 'activated',
      deploymentId: first.id,
    });
    expect(await deployments.getActive(projectId, 'export_echo')).toMatchObject({ id: first.id });
    const events = await pool.query<{ action: string }>(
      'SELECT "action" FROM "DeploymentActivation" WHERE "projectId" = $1 AND "capabilityId" = $2 ORDER BY "action"',
      [...scope]
    );
    expect(events.rows.map(event => event.action)).toEqual(['publish', 'publish', 'rollback']);
    await repo.archiveCapability(owner, ...scope);
    expect(await deployments.getActive(projectId, 'export_echo')).toBeUndefined();
    expect(await deployments.rollback(owner, ...scope, second.id, first.id)).toEqual({
      status: 'not-found',
    });
  });
});

it('stores immutable, idempotent, tenant-scoped external MCP pins', async () => {
  await withAuthoringSchema(async pool => {
    const repo = new AuthoringRepository(pool);
    const owner = await repo.ensureUser('pins-test', 'owner');
    const editor = await repo.ensureUser('pins-test', 'editor');
    const outsider = await repo.ensureUser('pins-test', 'outsider');
    const { id: project } = await repo.createProject(owner, 'Pins owner project');
    const { id: other } = await repo.createProject(outsider, 'Other project');
    expect(await repo.addEditor(owner, project, editor)).toBe(true);
    const url = 'https://tools.example.test/mcp';
    const snapshot = {
      name: 'echo',
      description: 'Pinned example',
      inputSchema: { type: 'object' as const, properties: { message: { type: 'string' } } },
      fingerprint: 'ab'.repeat(32),
    };
    const repository = new ExternalMcpPins(pool);
    expect(await repository.save(editor, project, url, snapshot)).toBeUndefined();
    const [first, duplicate] = await Promise.all([
      repository.save(owner, project, url, snapshot),
      repository.save(owner, project, url, snapshot),
    ]);
    expect(first).toBeDefined();
    expect(duplicate).toEqual(first);
    expect(await repository.get(editor, project, first!.id)).toBeUndefined();
    expect(await repository.get(outsider, other, first!.id)).toBeUndefined();
    expect(await repository.get(outsider, project, first!.id)).toBeUndefined();
    const updated = { ...snapshot, fingerprint: 'cd'.repeat(32), description: 'New metadata' };
    const next = await repository.save(owner, project, url, updated);
    expect(next?.id).not.toBe(first!.id);
    expect(await repository.get(owner, project, first!.id)).toMatchObject({ snapshot });
    expect(await repository.get(owner, project, next!.id)).toMatchObject({ snapshot: updated });

    expect(
      await repo.createExternalCapability(editor, project, 'echo', 'Echo', first!.id)
    ).toBeUndefined();
    expect(
      await repo.createExternalCapability(outsider, other, 'echo', 'Echo', first!.id)
    ).toBeUndefined();
    expect(await repo.listCapabilities(editor, project)).toEqual([]);
    const direct = (await repo.createExternalCapability(
      owner,
      project,
      'echo',
      'Echo',
      first!.id
    ))!;
    expect(direct.headRevision).toBe(1);
    await expect(repo.createCapability(owner, project, 'echo', 'Duplicate')).rejects.toMatchObject({
      code: '23505',
    });
    expect(await repo.getRevision(owner, project, direct.id, 1)).toMatchObject({
      graph: null,
      externalMcpPinId: first!.id,
    });
    expect(await repo.getRevision(outsider, project, direct.id, 1)).toBeUndefined();
    expect(
      await repo.saveRevision(owner, project, direct.id, 1, {
        id: direct.id,
        schemaVersion: 1,
        revision: 1,
        nodes: [],
        edges: [],
      })
    ).toEqual({ status: 'conflict' });
    expect(await repo.saveExternalRevision(editor, project, direct.id, 1, next!.id)).toEqual({
      status: 'not-found',
    });
    const updates = await Promise.all([
      repo.saveExternalRevision(owner, project, direct.id, 1, next!.id),
      repo.saveExternalRevision(owner, project, direct.id, 1, next!.id),
    ]);
    expect(updates.map(change => change.status).sort()).toEqual(['conflict', 'saved']);
    expect(await repo.getRevision(owner, project, direct.id, 1)).toMatchObject({
      externalMcpPinId: first!.id,
    });
    expect(await repo.getRevision(owner, project, direct.id, 2)).toMatchObject({
      externalMcpPinId: next!.id,
    });
    expect(await repo.archiveCapability(owner, project, direct.id)).toBe(true);
    expect(await repo.getRevision(owner, project, direct.id, 2)).toBeUndefined();
  });
});

it('stores only authenticated ciphertext and scopes credential management and resolution', async () => {
  await withAuthoringSchema(async pool => {
    const repo = new AuthoringRepository(pool);
    const owner = await repo.ensureUser('vault-test', 'owner');
    const editor = await repo.ensureUser('vault-test', 'editor');
    const outsider = await repo.ensureUser('vault-test', 'outsider');
    const { id: projectId } = await repo.createProject(owner, 'Credential owner');
    const { id: otherProject } = await repo.createProject(outsider, 'Other tenant');
    expect(await repo.addEditor(owner, projectId, editor)).toBe(true);

    const keyring = JSON.stringify({ v1: '17'.repeat(32), v2: '28'.repeat(32) });
    const forVersion = (active: 'v1' | 'v2') =>
      new CredentialVault(
        pool,
        readCredentialKeys({
          CREDENTIAL_VAULT_ACTIVE_KEY: active,
          CREDENTIAL_VAULT_KEYS: keyring,
        })!
      );
    const dashboardOrigin = 'https://dashboard.example.test';
    const origin = 'https://upstream.example.test';
    const token = 'synthetic-fixture-token';
    const payload = { kind: 'https-bearer' as const, name: 'Fixture upstream', origin, token };
    const path = `/api/projects/${projectId}/credentials`;
    const vault = forVersion('v1');
    const app = buildControlApp({
      repository: repo,
      dashboardOrigin,
      credentialVault: vault,
      resolveSession: async cookie =>
        cookie && [owner, editor, outsider].includes(cookie) ? { userId: cookie } : null,
    });
    const rotated = forVersion('v2');
    try {
      expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(401);
      const headers = { cookie: owner, origin: dashboardOrigin };
      expect(
        (await app.inject({ method: 'POST', url: path, headers: { cookie: owner }, payload }))
          .statusCode
      ).toBe(403);
      for (const actor of [editor, outsider]) {
        const actorHeaders = { ...headers, cookie: actor };
        expect(
          (await app.inject({ method: 'GET', url: path, headers: actorHeaders })).statusCode
        ).toBe(404);
        expect(
          (await app.inject({ method: 'POST', url: path, headers: actorHeaders, payload }))
            .statusCode
        ).toBe(404);
      }
      const invalid = await app.inject({
        method: 'POST',
        url: path,
        headers,
        payload: { ...payload, token: token + '\r\n' },
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json()).toEqual({ error: 'INVALID_CREDENTIAL' });
      expect((await app.inject({ method: 'GET', url: path, headers })).json()).toEqual([]);

      const response = await app.inject({ method: 'POST', url: path, headers, payload });
      expect(response.statusCode).toBe(201);
      const { id } = response.json<{ id: string }>();
      const metadata = { id, name: payload.name, kind: payload.kind, origin, keyVersion: 'v1' };
      expect(response.json()).toEqual(metadata);
      expect(response.headers['cache-control']).toBe('no-store');
      expect((await app.inject({ method: 'GET', url: path, headers })).json()).toEqual([metadata]);

      const stored = async () => {
        const { rows } = await pool.query<{
          keyVersion: string;
          nonce: Buffer;
          ciphertext: Buffer;
        }>(
          'SELECT "keyVersion", "nonce", "ciphertext" FROM "ProjectCredential" WHERE "projectId" = $1 AND "id" = $2',
          [projectId, id]
        );
        return rows[0]!;
      };
      const initial = await stored();
      expect(initial.ciphertext.includes(Buffer.from(token))).toBe(false);
      const destination = new URL(origin + '/v1/read');
      expect(await vault.resolveBearer(owner, projectId, id, destination)).toBe(token);
      expect(await vault.resolveBearer(editor, projectId, id, destination)).toBeUndefined();
      expect(await vault.resolveBearer(outsider, otherProject, id, destination)).toBeUndefined();
      expect(
        await vault.resolveBearer(owner, projectId, id, new URL('https://other.example.test'))
      ).toBeUndefined();
      expect(
        await vault.resolveBearer(
          owner,
          projectId,
          id,
          new URL('https://user@upstream.example.test')
        )
      ).toBeUndefined();

      const credentialPath = `${path}/${id}`;
      const rotationApp = buildControlApp({
        repository: repo,
        dashboardOrigin,
        credentialVault: rotated,
        resolveSession: async cookie => (cookie === owner ? { userId: owner } : null),
      });
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          expect(
            (await rotationApp.inject({ method: 'POST', url: credentialPath + '/rewrap', headers }))
              .statusCode
          ).toBe(204);
        }
      } finally {
        await rotationApp.close();
      }

      const resealed = await stored();
      expect(resealed.keyVersion).toBe('v2');
      expect(resealed.nonce).not.toEqual(initial.nonce);
      expect(resealed.ciphertext).not.toEqual(initial.ciphertext);
      expect(await rotated.resolveBearer(owner, projectId, id, destination)).toBe(token);
      const modified = Buffer.from(resealed.ciphertext);
      modified[0] = modified[0]! ^ 1;
      await pool.query('UPDATE "ProjectCredential" SET "ciphertext" = $1 WHERE "id" = $2', [
        modified,
        id,
      ]);
      await expect(rotated.resolveBearer(owner, projectId, id, destination)).rejects.toThrow();
      expect(
        (
          await app.inject({
            method: 'DELETE',
            url: credentialPath,
            headers: { ...headers, cookie: editor },
          })
        ).statusCode
      ).toBe(404);
      expect(
        (await app.inject({ method: 'DELETE', url: credentialPath, headers })).statusCode
      ).toBe(204);
      expect(await rotated.resolveBearer(owner, projectId, id, destination)).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});

it('isolates tenants, atomically creates owners, and appends one revision per head', async () => {
  await withAuthoringSchema(async pool => {
    const repo = new AuthoringRepository(pool);
    const owner = await repo.ensureUser('test', 'owner');
    const editor = await repo.ensureUser('test', 'editor');
    const outsider = await repo.ensureUser('test', 'outsider');
    expect(await repo.ensureUser('test', 'owner')).toBe(owner);
    await expect(repo.createProject(randomUUID(), 'Orphan')).rejects.toMatchObject({
      code: '23503',
    });
    expect((await pool.query('SELECT "id" FROM "Project"')).rowCount).toBe(0);

    const project = await repo.createProject(owner, 'First project');
    const other = await repo.createProject(outsider, 'Other project');
    expect(await repo.listProjects(owner)).toEqual([project]);
    expect(await repo.addEditor(outsider, project.id, editor)).toBe(false);
    expect(await repo.addEditor(owner, project.id, editor)).toBe(true);
    expect(await repo.addEditor(editor, project.id, outsider)).toBe(false);
    expect(await repo.listProjects(editor)).toEqual([project]);

    const dashboardOrigin = 'https://studio.example.test';
    const control = buildControlApp({
      repository: repo,
      dashboardOrigin,
      projectMcpAccess: repo,
      mcpGrants: new McpGrants(pool),
      capabilityProfiles: { repository: new CapabilityProfiles(pool), synchronize: async () => {} },
      resolveSession: async cookie =>
        cookie && [owner, editor, outsider].includes(cookie) ? { userId: cookie } : null,
    });
    try {
      const url = '/api/projects/' + project.id + '/mcp-access';
      const read = (cookie: string) => control.inject({ url, headers: { cookie } });
      const disable = (cookie: string, origin = dashboardOrigin) =>
        control.inject({
          method: 'PATCH',
          url,
          headers: { cookie, origin },
          payload: { enabled: false },
        });
      expect((await read(owner)).json()).toEqual({ enabled: true, canManage: true });
      expect((await read(editor)).json()).toEqual({ enabled: true, canManage: false });
      expect((await read(outsider)).statusCode).toBe(404);
      expect((await disable(owner, 'https://foreign.example.test')).statusCode).toBe(403);
      expect((await disable(editor)).statusCode).toBe(403);
      expect((await disable(outsider)).statusCode).toBe(404);
      expect((await disable(owner)).json()).toEqual({ enabled: false, synchronized: true });
      expect((await read(editor)).json()).toEqual({ enabled: false, canManage: false });
      expect(await repo.getProjectMcpAccess(outsider, other.id)).toEqual({
        enabled: true,
        canManage: true,
      });
      const profileUrl = '/api/projects/' + project.id + '/profiles';
      const createProfile = (cookie: string) =>
        control.inject({
          url: profileUrl,
          method: 'POST',
          headers: { cookie, origin: dashboardOrigin },
          payload: { name: 'Project-local profile', enabled: true, capabilityIds: [] },
        });
      expect((await createProfile(editor)).statusCode).toBe(403);
      expect((await createProfile(outsider)).statusCode).toBe(404);
      expect((await createProfile(owner)).statusCode).toBe(201);
      const profileList = await control.inject({ url: profileUrl, headers: { cookie: editor } });
      expect(profileList.json()).toMatchObject([
        { name: 'Project-local profile', capabilityIds: [] },
      ]);
      const grantsUrl = '/api/projects/' + project.id + '/mcp-grants';
      const manage = (actor: string, target: string) =>
        control.inject({
          method: 'PATCH',
          url: grantsUrl + '/' + target,
          headers: { cookie: actor, origin: dashboardOrigin },
          payload: { kind: 'management', enabled: true },
        });
      expect(
        (await control.inject({ url: grantsUrl, headers: { cookie: editor } })).statusCode
      ).toBe(403);
      expect((await manage(editor, editor)).statusCode).toBe(403);
      expect((await manage(outsider, outsider)).statusCode).toBe(404);
      expect((await manage(owner, outsider)).statusCode).toBe(404);
      expect((await manage(owner, editor)).statusCode).toBe(204);
      expect(await new McpGrants(pool).hasManagement(project.id, editor)).toBe(true);
    } finally {
      await control.close();
    }

    const capability = await repo.createCapability(editor, project.id, 'calculator', 'Calculator');
    expect(capability).toBeDefined();
    const { id } = capability!;
    const graph: GraphDefinition = {
      schemaVersion: 1,
      id,
      revision: 99,
      nodes: [{ id: 'add', type: 'arithmetic', operation: 'add', specVersion: 1, config: {} }],
      edges: [],
      positions: { add: { x: 24, y: 180 } },
    };
    await expect(
      repo.createCapability(owner, project.id, 'calculator', 'Duplicate')
    ).rejects.toMatchObject({ code: '23505' });
    expect(await repo.createCapability(outsider, project.id, 'blocked', 'Blocked')).toBeUndefined();
    expect(await repo.listCapabilities(outsider, project.id)).toEqual([]);
    expect(
      await repo.updateCapability(outsider, project.id, id, 'blocked', 'Blocked')
    ).toBeUndefined();
    expect(
      await repo.updateCapability(editor, project.id, id, 'calculator', 'Updated')
    ).toMatchObject({ title: 'Updated' });
    expect(await repo.saveRevision(outsider, project.id, id, 0, graph)).toEqual({
      status: 'not-found',
    });
    expect(await repo.saveRevision(outsider, other.id, id, 0, graph)).toEqual({
      status: 'not-found',
    });

    const writes = await Promise.all([
      repo.saveRevision(owner, project.id, id, 0, graph),
      repo.saveRevision(editor, project.id, id, 0, graph),
    ]);
    expect(writes.map(result => result.status).sort()).toEqual(['conflict', 'saved']);
    expect(await repo.getRevision(editor, project.id, id, 1)).toMatchObject({
      revision: 1,
      graph: { revision: 1, positions: graph.positions },
    });
    expect(await repo.getRevision(outsider, project.id, id, 1)).toBeUndefined();
    expect(await repo.getRevision(outsider, other.id, id, 1)).toBeUndefined();
    await expect(pool.query('UPDATE "CapabilityRevision" SET "schemaVersion" = 2')).rejects.toThrow(
      'append-only'
    );
    expect(await repo.archiveCapability(outsider, project.id, id)).toBe(false);
    expect(await repo.archiveCapability(owner, project.id, id)).toBe(true);
    expect(await repo.listCapabilities(owner, project.id)).toEqual([]);
    expect(await repo.getRevision(owner, project.id, id, 1)).toBeDefined();
  });
});

it('requires OIDC proof and a live dashboard session for authoring', async () => {
  await withAuthoringSchema(async (pool, databaseUrl) => {
    const origin = 'https://dashboard.example.test';
    const issuer = 'https://identity.example.test/';
    const clientId = 'dashboard-client';
    const clientSecret = 'test-client-secret';
    const settings = readDashboardConfig({
      DASHBOARD_ORIGIN: origin,
      DASHBOARD_OIDC_ISSUER: issuer,
      DASHBOARD_OIDC_CLIENT_ID: clientId,
      DASHBOARD_OIDC_CLIENT_SECRET: clientSecret,
      DATABASE_URL: databaseUrl,
    })!;
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'signing-key' };
    const provider = new oidc.Configuration(
      {
        issuer,
        authorization_endpoint: issuer + 'authorize',
        token_endpoint: issuer + 'token',
        jwks_uri: issuer + 'jwks',
        code_challenge_methods_supported: ['S256'],
      },
      clientId,
      { id_token_signed_response_alg: 'RS256' },
      oidc.ClientSecretBasic(clientSecret)
    );
    oidc.enableNonRepudiationChecks(provider);
    let expectedLogin: URL | undefined;
    const tokenRequests: { credentials: string; body: URLSearchParams }[] = [];
    provider[oidc.customFetch] = async (input, options) => {
      if (input === issuer + 'jwks') return Response.json({ keys: [jwk] });
      expect(input).toBe(issuer + 'token');
      const body = new URLSearchParams(options.body as URLSearchParams);
      const credentials = new Headers(options.headers).get('authorization') ?? '';
      tokenRequests.push({ credentials, body });
      const nonce =
        body.get('code') === 'bad-nonce' ? 'wrong-nonce' : expectedLogin!.searchParams.get('nonce');
      const idToken = await new SignJWT({ nonce })
        .setProtectedHeader({ alg: 'RS256', kid: 'signing-key' })
        .setIssuer(issuer)
        .setSubject('dashboard-user')
        .setAudience(clientId)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      return Response.json({ id_token: idToken, access_token: 'unused', token_type: 'Bearer' });
    };
    const app = buildDashboardApp(settings, provider);

    async function beginLogin() {
      const response = await app.inject('/api/auth/login');
      expect(response.statusCode).toBe(302);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.cookies[0]).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' });
      expectedLogin = new URL(response.headers.location!);
      expect(expectedLogin.searchParams.get('code_challenge_method')).toBe('S256');
      const cookie = `__Host-orchera_login=${response.cookies[0]!.value}`;
      const state = expectedLogin.searchParams.get('state')!;
      return { cookie, state };
    }

    try {
      expect((await app.inject('/api/projects')).statusCode).toBe(401);
      const first = await beginLogin();
      const mismatchedState = await app.inject({
        url: '/api/auth/callback?code=example&state=wrong',
        headers: { cookie: first.cookie },
      });
      expect(mismatchedState.statusCode).toBe(400);
      expect(tokenRequests).toHaveLength(0);

      const rejected = await beginLogin();
      expect(
        (
          await app.inject({
            url: `/api/auth/callback?code=bad-nonce&state=${rejected.state}`,
            headers: { cookie: rejected.cookie },
          })
        ).statusCode
      ).toBe(400);
      expect(tokenRequests).toHaveLength(1);

      const login = await beginLogin();
      const callback = {
        url: `/api/auth/callback?code=example&state=${login.state}`,
        headers: { cookie: login.cookie, 'x-forwarded-host': 'other.example.test' },
      };
      const results = await Promise.all([app.inject(callback), app.inject(callback)]);
      expect(results.map(result => result.statusCode).sort()).toEqual([303, 400]);
      expect(tokenRequests).toHaveLength(2);
      const { credentials, body } = tokenRequests[1]!;
      expect(credentials).toMatch(/^Basic /);
      expect(decodeURIComponent(Buffer.from(credentials.slice(6), 'base64').toString())).toBe(
        `${clientId}:${clientSecret}`
      );
      expect(body.get('redirect_uri')).toBe(origin + '/api/auth/callback');
      expect(await oidc.calculatePKCECodeChallenge(body.get('code_verifier')!)).toBe(
        expectedLogin?.searchParams.get('code_challenge')
      );
      const successful = results.find(result => result.statusCode === 303)!;
      expect(successful.headers.location).toBe(origin);
      const session = successful.cookies.find(cookie => cookie.name === '__Host-orchera_session')!;
      expect(session).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
        maxAge: 28800,
      });
      const headers = { cookie: `${session.name}=${session.value}`, origin };
      const created = await app.inject({
        method: 'POST',
        url: '/api/projects',
        headers,
        payload: { name: 'Dashboard project' },
      });
      expect(created.statusCode).toBe(201);
      expect((await app.inject({ url: '/api/projects', headers })).json()).toEqual([
        created.json(),
      ]);

      const badLogout = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: headers.cookie },
      });
      expect(badLogout.statusCode).toBe(403);
      expect((await app.inject({ url: '/api/projects', headers })).statusCode).toBe(200);
      const logout = await app.inject({ method: 'POST', url: '/api/auth/logout', headers });
      expect(logout.statusCode).toBe(303);
      expect(logout.cookies.find(cookie => cookie.name === session.name)?.maxAge).toBe(0);
      expect((await app.inject({ url: '/api/projects', headers })).statusCode).toBe(401);
      expect((await pool.query('SELECT 1 FROM "DashboardSession"')).rowCount).toBe(0);
    } finally {
      await app.close();
    }
  });
});

it('runs saved and approved Resend revisions and rechecks grants and credentials with a warm artifact', async () => {
  await withAuthoringSchema(async pool => {
    const issuer = 'https://resend-issuer.example.test/';
    const repo = new AuthoringRepository(pool);
    const vault = new CredentialVault(
      pool,
      readCredentialKeys({
        CREDENTIAL_VAULT_ACTIVE_KEY: 'test',
        CREDENTIAL_VAULT_KEYS: JSON.stringify({ test: '3d'.repeat(32) }),
      })!
    );
    const deployments = new DirectToolDeployments(pool, new ArtifactCache());
    const owner = await repo.ensureUser(issuer, 'owner');
    const editor = await repo.ensureUser(issuer, 'editor');
    const foreign = await repo.ensureUser(issuer, 'foreign');
    const { id: projectId } = await repo.createProject(owner, 'Resend project');
    await repo.addEditor(owner, projectId, editor);
    const { id: capabilityId } = (await repo.createCapability(
      owner,
      projectId,
      'send_notice',
      'Send notice'
    ))!;
    const credential = (await vault.create(owner, projectId, {
      kind: 'https-bearer',
      origin: 'https://api.resend.com',
      name: 'Resend test',
      token: 'synthetic-resend-token',
    }))!;
    const recipient = 'recipient@example.test';
    const emailId = randomUUID();
    const upstream = vi.fn<NonNullable<Parameters<typeof buildExecutionApp>[0]['sendResend']>>(
      async (config, input, context) => {
        if (!config.recipients.includes(String(input.recipient)))
          throw new GraphExecutionError('Resend recipient is outside the approved allowlist');
        const token = await context.resolveBearer(
          config.credentialId,
          new URL('https://api.resend.com/emails')
        );
        if (!token) throw new GraphExecutionError('Resend credential is unavailable');
        expect(token).toBe('synthetic-resend-token');
        return { emailId };
      }
    );
    const graph: GraphDefinition = {
      id: capabilityId,
      revision: 1,
      schemaVersion: 1,
      nodes: [
        {
          id: 'input',
          type: 'tool-input',
          operation: 'arguments',
          specVersion: 1,
          config: {
            schema: {
              type: 'object',
              properties: { to: { type: 'string' } },
              required: ['to'],
              additionalProperties: false,
            },
          },
        },
        {
          id: 'send',
          type: 'resend-email',
          operation: 'send',
          specVersion: 1,
          config: {
            credentialId: credential.id,
            sender: 'alerts@example.test',
            recipients: [recipient],
            format: 'text',
          },
        },
        {
          id: 'output',
          type: 'tool-output',
          operation: 'result',
          specVersion: 1,
          config: {
            schema: {
              type: 'object',
              properties: { id: { type: 'string' } },
              required: ['id'],
              additionalProperties: false,
            },
          },
        },
      ],
      edges: [
        {
          id: 'recipient',
          sourceNodeId: 'input',
          sourceHandleId: 'argument:to',
          targetNodeId: 'send',
          targetHandleId: 'recipient',
        },
        {
          id: 'id',
          sourceNodeId: 'send',
          sourceHandleId: 'emailId',
          targetNodeId: 'output',
          targetHandleId: 'result:id',
        },
      ],
      bindings: [
        {
          id: 'subject',
          targetNodeId: 'send',
          targetHandleId: 'subject',
          source: { kind: 'literal', value: 'Initial revision' },
        },
        {
          id: 'body',
          targetNodeId: 'send',
          targetHandleId: 'content',
          source: { kind: 'literal', value: 'Synthetic notice' },
        },
      ],
    };
    const origin = new URL('https://resend-resource.example.test');
    const resource = new URL('/mcp/projects/' + projectId, origin);
    const control = buildControlApp({
      repository: repo,
      dashboardOrigin: origin.origin,
      credentialVault: vault,
      deployments,
      sendResend: upstream,
      resolveSession: async cookie =>
        cookie === 'session=owner'
          ? { userId: owner }
          : cookie === 'session=editor'
            ? { userId: editor }
            : null,
    });
    const invocationLog: string[] = [];
    const execution = buildExecutionApp(
      {
        origin,
        issuer,
        grants: new Map([
          [grantKey(projectId, 'editor'), [capabilityId]],
          [grantKey(projectId, 'foreign'), [capabilityId]],
        ]),
        verify: async (token, audience) =>
          audience === resource.href ? { subject: token, hasScope: true } : undefined,
        deployments,
        upstream: { isTargetApproved: () => false, testPinned: async () => ({ text: [] }) },
        resendVault: vault,
        sendResend: upstream,
      },
      {
        stream: {
          write: line => {
            invocationLog.push(line);
          },
        },
      }
    );
    const base = '/api/projects/' + projectId + '/capabilities/' + capabilityId;
    const request = (path: string, payload: object, actor = 'owner') =>
      control.inject({
        method: 'POST',
        url: base + path,
        headers: { origin: origin.origin, cookie: 'session=' + actor },
        payload,
      });
    const setGrant = (enabled: boolean, actor?: string, memberId = editor) =>
      request('/resend-grants', { memberId, enabled }, actor);
    const access = (actor: string, url = base + '/resend-grants') =>
      control.inject({ url, headers: { cookie: 'session=' + actor } });
    const call = async (arguments_: object, token = 'editor') => {
      const response = await execution.inject({
        url: resource.pathname,
        method: 'POST',
        headers: {
          host: origin.host,
          authorization: 'Bearer ' + token,
          accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'send_notice', arguments: arguments_ },
        },
      });
      if (response.statusCode !== 200) return response.statusCode;
      const event = response.body.split('\n').find(line => line.startsWith('data: '));
      return event ? JSON.parse(event.slice(6)) : response.json();
    };
    const args = { to: recipient, eventId: 'test-event' };
    try {
      expect((await repo.saveRevision(owner, projectId, capabilityId, 0, graph)).status).toBe(
        'saved'
      );
      expect(
        (
          await request('/revisions/1/run', {
            arguments: { to: recipient },
            allowResend: true,
            resendEventId: 'test-event',
          })
        ).json()
      ).toMatchObject({ success: true, output: { id: emailId } });
      expect(upstream.mock.lastCall?.[2].draftRevision).toBe(1);
      expect(
        (await request('/deployments/approvals', { revision: 1, name: 'send_notice' })).statusCode
      ).toBe(422);
      const approved = await request('/deployments/approvals', {
        revision: 1,
        name: 'send_notice',
        confirmResend: true,
      });
      expect(approved.statusCode).toBe(201);
      const first = approved.json<{ id: string }>().id;
      expect(
        (await request('/deployments', { approvalId: first, expectedDeploymentId: null }))
          .statusCode
      ).toBe(200);
      expect(await deployments.getHead(owner, projectId, capabilityId)).toMatchObject({
        activeResend: true,
      });
      expect((await access('owner')).json()).toEqual({
        members: [
          { memberId: owner, role: 'owner', self: true, enabled: false },
          { memberId: editor, role: 'editor', self: false, enabled: false },
        ],
      });
      expect((await access('editor')).statusCode).toBe(404);
      expect((await access('signed-out')).statusCode).toBe(401);
      const { id: unrelatedProject } = await repo.createProject(owner, 'Unrelated');
      expect(
        (await access('owner', (base + '/resend-grants').replace(projectId, unrelatedProject)))
          .statusCode
      ).toBe(404);
      expect(await call(args)).toMatchObject({ result: { isError: true } });
      expect(upstream).toHaveBeenCalledTimes(1);
      expect((await setGrant(true, 'editor')).statusCode).toBe(404);
      expect((await setGrant(true, 'owner', foreign)).statusCode).toBe(404);
      expect((await setGrant(true)).statusCode).toBe(204);
      expect((await access('owner')).json().members[1]).toMatchObject({
        memberId: editor,
        enabled: true,
      });
      expect(await call(args, 'foreign')).toBe(403);
      expect(await call({ to: recipient })).toMatchObject({ result: { isError: true } });
      expect(await call(args)).toMatchObject({ result: { structuredContent: { id: emailId } } });
      expect(upstream.mock.lastCall?.[2]).toMatchObject({ eventId: 'test-event', capabilityId });
      expect(upstream.mock.lastCall?.[2].draftRevision).toBeUndefined();
      expect(await call({ ...args, to: 'denied@example.test' })).toMatchObject({
        result: { isError: true },
      });

      const replacement = {
        ...graph,
        bindings:
          graph.bindings?.map(binding =>
            binding.id === 'subject'
              ? { ...binding, source: { kind: 'literal' as const, value: 'Replacement revision' } }
              : binding
          ) ?? [],
      };
      expect((await repo.saveRevision(owner, projectId, capabilityId, 1, replacement)).status).toBe(
        'saved'
      );
      const next = (await deployments.approve(
        owner,
        projectId,
        capabilityId,
        2,
        'send_notice',
        true
      ))!;
      expect(
        (await deployments.publish(owner, projectId, capabilityId, next.id, first)).status
      ).toBe('activated');
      expect(await call({ ...args, eventId: 'replacement-event' })).toMatchObject({
        result: { structuredContent: { id: emailId } },
      });
      expect(upstream.mock.lastCall?.[1].subject).toBe('Replacement revision');
      expect(
        (await deployments.rollback(owner, projectId, capabilityId, first, next.id)).status
      ).toBe('activated');
      expect(await call(args)).toMatchObject({ result: { structuredContent: { id: emailId } } });
      expect(upstream.mock.lastCall?.[1].subject).toBe('Initial revision');

      const active = await deployments.getActive(projectId, 'send_notice', first);
      expect(active?.artifact).toMatchObject({
        type: 'graph',
        graph: {
          nodes: expect.arrayContaining([
            expect.objectContaining({
              type: 'resend-email',
              config: expect.objectContaining({ credentialId: credential.id }),
            }),
          ]),
        },
      });
      const artifactJson = JSON.stringify(active?.artifact);
      expect(artifactJson).not.toContain('synthetic-resend-token');
      expect(artifactJson).not.toContain(emailId);
      const audit = invocationLog
        .map(line => JSON.parse(line))
        .filter(entry => entry.msg === 'Resend invocation completed');
      expect(audit).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            projectId,
            capabilityId,
            deploymentId: first,
            revision: 1,
            outcome: 'accepted',
            durationMs: expect.any(Number),
          }),
          expect.objectContaining({
            projectId,
            capabilityId,
            deploymentId: first,
            revision: 1,
            outcome: 'failed-or-unknown',
          }),
        ])
      );
      for (const marker of [
        recipient,
        'denied@example.test',
        'alerts@example.test',
        'Synthetic notice',
        'Initial revision',
        'Replacement revision',
        'synthetic-resend-token',
        emailId,
        'test-event',
      ]) {
        expect(invocationLog.join('')).not.toContain(marker);
      }

      upstream.mockClear();
      expect((await setGrant(false)).statusCode).toBe(204);
      expect((await access('owner')).json().members[1]).toMatchObject({
        memberId: editor,
        enabled: false,
      });
      expect(await call(args)).toMatchObject({ result: { isError: true } });
      expect((await setGrant(true)).statusCode).toBe(204);
      expect(await vault.revoke(owner, projectId, credential.id)).toBe(true);
      expect(await call(args)).toMatchObject({ result: { isError: true } });
      expect(upstream).not.toHaveBeenCalled();
    } finally {
      await Promise.all([execution.close(), control.close()]);
    }
  });
});

it('lets a scoped management agent test a draft and request review without any publish authority', async () => {
  await withAuthoringSchema(async pool => {
    const repository = new AuthoringRepository(pool);
    const deployments = new DirectToolDeployments(pool);
    const origin = new URL('https://control.example.test');
    const issuer = 'https://management-issuer.example.test/';
    const owner = await repository.ensureUser(issuer, 'owner');
    const editor = await repository.ensureUser(issuer, 'agent');
    const { id: projectId } = await repository.createProject(owner, 'Managed project');
    const { id: otherProject } = await repository.createProject(owner, 'Other project');
    await repository.addEditor(owner, projectId, editor);
    const resource = new URL('/mcp/management/projects/' + projectId, origin);
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const tokenFor = (subject = 'agent', scope = managementScope, audience = resource.href) =>
      new SignJWT({ scope })
        .setProtectedHeader({ alg: 'RS256' })
        .setAudience(audience)
        .setIssuer(issuer)
        .setSubject(subject)
        .setExpirationTime('5m')
        .sign(privateKey);
    const app = buildControlApp({
      repository,
      deployments,
      dashboardOrigin: origin.origin,
      resolveSession: async () => null,
    });
    registerManagement(app, {
      origin,
      issuer,
      allowed: new Set([grantKey(projectId, 'agent'), grantKey(projectId, 'owner')]),
      verify: createExecutionVerifier(issuer, async () => publicKey, managementScope),
      tools: new ManagementTools(repository, deployments),
      resolveMember: deployments.resolveProjectMember.bind(deployments),
    });
    const agentToken = await tokenFor();
    const rpc = async (method: string, params?: object, token = agentToken) => {
      const response = await app.inject({
        url: resource.pathname,
        method: 'POST',
        headers: {
          host: origin.host,
          authorization: 'Bearer ' + token,
          accept: 'application/json, text/event-stream',
        },
        payload: { id: 1, jsonrpc: '2.0', method, params },
      });
      if (response.statusCode !== 200) return { status: response.statusCode };
      const event = response.body.split('\n').find(line => line.startsWith('data: '));
      return (event ? JSON.parse(event.slice(6)) : response.json()).result;
    };
    const call = (name: string, arguments_: object) =>
      rpc('tools/call', { name, arguments: arguments_ });
    try {
      expect(
        (
          await app.inject({
            url: '/.well-known/oauth-protected-resource' + resource.pathname,
            headers: { host: origin.host },
          })
        ).json()
      ).toMatchObject({ resource: resource.href, scopes_supported: [managementScope] });
      expect(await rpc('tools/list', undefined, await tokenFor('agent', 'mcp:tools'))).toEqual({
        status: 403,
      });
      expect(
        await rpc(
          'tools/list',
          undefined,
          await tokenFor(
            'agent',
            managementScope,
            new URL('/mcp/projects/' + projectId, origin).href
          )
        )
      ).toEqual({ status: 401 });
      expect(await rpc('tools/list', undefined, await tokenFor('intruder'))).toEqual({
        status: 403,
      });
      const list = await rpc('tools/list');
      expect(list.tools.map((tool: { name: string }) => tool.name)).toEqual([
        'create_tool',
        'list_capabilities',
        'list_archived_capabilities',
        'archive_capability',
        'restore_capability',
        'get_node_catalog',
        'get_node_spec',
        'resolve_node_handles',
        'list_connections',
        'list_database_connections',
        'list_credentials',
        'propose_connection',
        'list_tool_pins',
        'discover_mcp_tools',
        'pin_mcp_tool',
        'get_draft',
        'save_draft',
        'apply_graph_patch',
        'validate_tool',
        'test_tool',
        'get_execution_trace',
        'request_approval',
        'get_deployment_status',
        'publish_safe',
      ]);
      const created = await call('create_tool', { name: 'managed_tool', title: 'Managed tool' });
      const { capabilityId } = created.structuredContent;
      const schema = {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
        additionalProperties: false,
      } as const;
      const graph: GraphDefinition = {
        id: capabilityId,
        revision: 1,
        schemaVersion: 1,
        nodes: [
          {
            id: 'synthetic-input-name',
            type: 'tool-input',
            specVersion: 1,
            operation: 'arguments',
            config: { schema },
          },
          {
            id: 'out',
            type: 'tool-output',
            specVersion: 1,
            operation: 'result',
            config: { schema },
          },
        ],
        edges: [
          {
            id: 'wire',
            sourceNodeId: 'synthetic-input-name',
            sourceHandleId: 'argument:value',
            targetNodeId: 'out',
            targetHandleId: 'result:value',
          },
        ],
      };
      expect(await call('save_draft', { capabilityId, expectedRevision: 0, graph })).toMatchObject({
        structuredContent: { revision: 1 },
      });
      expect(await call('save_draft', { capabilityId, expectedRevision: 0, graph })).toMatchObject({
        isError: true,
      });
      expect(await call('validate_tool', { capabilityId, revision: 1 })).toMatchObject({
        structuredContent: { valid: true },
      });
      const tested = await call('test_tool', {
        capabilityId,
        revision: 1,
        arguments: { value: 'synthetic-private-input' },
      });
      expect(tested).toMatchObject({
        structuredContent: { success: true, traceId: expect.any(String) },
      });
      const traceArgs = { traceId: tested.structuredContent.traceId };
      const trace = await call('get_execution_trace', traceArgs);
      expect(trace.structuredContent.states).toEqual([
        { index: 0, status: 'completed' },
        { index: 1, status: 'completed' },
      ]);
      expect(JSON.stringify(trace)).not.toContain('synthetic-');
      const failed = await call('test_tool', {
        capabilityId,
        revision: 1,
        arguments: { value: { 'synthetic-private-key': 'synthetic-private-value' } },
      });
      expect(failed).toMatchObject({
        structuredContent: { success: false, traceId: expect.any(String) },
      });
      const failedTrace = await call('get_execution_trace', {
        traceId: failed.structuredContent.traceId,
      });
      expect(failedTrace.structuredContent).toMatchObject({
        success: false,
        errorCode: 'INVALID_ARGUMENTS',
      });
      expect(JSON.stringify(failedTrace)).not.toContain('synthetic-');
      expect(failedTrace.structuredContent).not.toHaveProperty('errorMessage');
      expect(
        await rpc(
          'tools/call',
          { name: 'get_execution_trace', arguments: traceArgs },
          await tokenFor('owner')
        )
      ).toMatchObject({ isError: true });

      const review = { capabilityId, revision: 1, name: 'managed_tool' };
      expect(await call('request_approval', review)).toMatchObject({
        structuredContent: { status: 'review-requested' },
      });
      expect(await deployments.getHead(owner, otherProject, capabilityId)).toBeUndefined();
      expect(await deployments.getHead(owner, projectId, capabilityId)).toMatchObject({
        reviewRequest: { requestedAt: expect.any(String) },
        pendingApproval: null,
        deploymentId: null,
      });
      expect(await call('deploy_project', review)).toMatchObject({ isError: true });
      expect(
        (
          await app.inject({
            method: 'POST',
            url:
              '/api/projects/' +
              projectId +
              '/capabilities/' +
              capabilityId +
              '/deployments/approvals',
            headers: {
              host: origin.host,
              authorization: 'Bearer ' + agentToken,
              origin: origin.origin,
            },
            payload: { revision: 1, name: 'managed_tool' },
          })
        ).statusCode
      ).toBe(401);
      expect(await call('save_draft', { capabilityId, expectedRevision: 1, graph })).toMatchObject({
        structuredContent: { revision: 2 },
      });
      expect(await call('request_approval', review)).toMatchObject({ isError: true });
      expect(await deployments.getHead(owner, projectId, capabilityId)).toMatchObject({
        reviewRequest: null,
        pendingApproval: null,
        deploymentId: null,
      });
    } finally {
      await app.close();
    }
  });
});

it('persists runtime connections and publishes a tested graph only with delegated owner authority', async () => {
  await withAuthoringSchema(async pool => {
    const repository = new AuthoringRepository(pool);
    const deployments = new DirectToolDeployments(pool, undefined, new Set(), true);
    const connections = new ProjectConnections(pool);
    const pins = new ExternalMcpPins(pool);
    const vault = new CredentialVault(
      pool,
      deriveRehearsalCredentialKeys('synthetic-fixture-secret-for-policy-tests')
    );
    const issuer = 'https://policy.example.test';
    const owner = await repository.ensureUser(issuer, 'owner');
    const editor = await repository.ensureUser(issuer, 'editor');
    const { id: projectId } = await repository.createProject(owner, 'Runtime connections');
    await repository.addEditor(owner, projectId, editor);
    const runtime = {
      connections,
      pins,
      externalMcp: new ExternalMcp(new Map(), vault, connections),
      studioOrigin: issuer,
      vault,
    };
    const management = new ManagementTools(repository, deployments, new Set(), runtime);
    const call = (name: string, args: object, userId = owner) =>
      management.invoke(name, args, { projectId, userId }, new AbortController().signal);
    const publicRead = {
      method: 'GET',
      url: 'https://example.test/resources/{id}?format=text',
      retry: 'never',
    } as const;
    expect(await connections.authorizeHttps(projectId, publicRead)).toBe(true);
    expect(
      await connections.updatePolicy(projectId, editor, {
        publicReadsEnabled: false,
        agentPublishEnabled: true,
      })
    ).toBe(false);
    expect(
      await connections.updatePolicy(projectId, owner, {
        publicReadsEnabled: false,
        agentPublishEnabled: false,
      })
    ).toBe(true);
    expect(await connections.authorizeHttps(projectId, publicRead)).toBe(false);
    expect(
      await connections.updatePolicy(projectId, owner, {
        publicReadsEnabled: true,
        agentPublishEnabled: false,
      })
    ).toBe(true);

    const proposed = await call(
      'propose_connection',
      {
        name: 'Write API',
        kind: 'https',
        url: publicRead.url,
        operations: ['PATCH'],
        requiresCredential: true,
      },
      editor
    );
    const { connection: proposal, approvalUrl } = proposed.structuredContent as {
      connection: ProjectConnection;
      approvalUrl: string;
    };
    expect(approvalUrl).toBe(`${issuer}/studio/projects/${projectId}#connection-${proposal.id}`);
    expect(proposal?.status).toBe('pending');
    const wrongCredential = await vault.create(owner, projectId, {
      kind: 'https-bearer',
      name: 'Wrong origin',
      origin: 'https://other.example.test',
      token: 'synthetic-secret',
    });
    const credential = await vault.create(owner, projectId, {
      kind: 'https-bearer',
      name: 'Correct origin',
      origin: 'https://example.test',
      token: 'synthetic-secret',
    });
    const resendCredential = await vault.create(owner, projectId, {
      kind: 'https-bearer',
      name: 'Resend sending key',
      origin: 'https://api.resend.com',
      token: 'synthetic-resend-secret',
    });
    const resendKeys = await call('list_credentials', { origin: 'https://api.resend.com' });
    expect(resendKeys.structuredContent).toEqual({
      credentials: [
        { id: resendCredential!.id, name: 'Resend sending key', origin: 'https://api.resend.com' },
      ],
      setupUrl: `${issuer}/studio/projects/${projectId}#credential-vault`,
      resendSetupUrl: `${issuer}/studio/projects/${projectId}#resend-credentials`,
    });
    expect(JSON.stringify(resendKeys)).not.toContain('synthetic-resend-secret');
    expect(await call('list_credentials', {}, editor)).toMatchObject({ isError: true });
    expect(
      await vault.resolveBearer(
        owner,
        projectId,
        resendCredential!.id,
        new URL('https://other.example.test')
      )
    ).toBeUndefined();
    expect(await vault.revoke(owner, projectId, resendCredential!.id)).toBe(true);
    expect(
      (await call('list_credentials', { origin: 'https://api.resend.com' })).structuredContent
    ).toMatchObject({ credentials: [] });
    const write = {
      ...publicRead,
      method: 'PATCH' as const,
      connectionId: proposal!.id,
      credentialId: credential!.id,
    };
    expect(await connections.authorizeHttps(projectId, write)).toBe(false);
    expect(
      await connections.approve(projectId, editor, proposal!.id, credential!.id)
    ).toBeUndefined();
    expect(
      await connections.approve(projectId, owner, proposal!.id, wrongCredential!.id)
    ).toBeUndefined();
    const control = buildControlApp({
      repository,
      deployments,
      projectConnections: connections,
      credentialVault: vault,
      dashboardOrigin: issuer,
      resolveSession: async cookie => (cookie === 'owner-session' ? { userId: owner } : null),
    });
    const connectionPath = `/api/projects/${projectId}/connections`;
    try {
      const approvalPath = `${connectionPath}/${proposal.id}/approve`;
      const payload = { credentialId: credential!.id };
      expect(
        (
          await control.inject({
            method: 'POST',
            url: approvalPath,
            headers: { cookie: 'owner-session', origin: 'https://untrusted.example.test' },
            payload,
          })
        ).statusCode
      ).toBe(403);
      const response = await control.inject({
        method: 'POST',
        url: approvalPath,
        headers: { cookie: 'owner-session', origin: issuer },
        payload,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ status: 'approved' });
      expect(
        (await control.inject({ url: connectionPath, headers: { cookie: 'owner-session' } })).json()
      ).toMatchObject({
        connections: [expect.objectContaining({ id: proposal.id, status: 'approved' })],
      });
    } finally {
      await control.close();
    }
    expect(
      (
        await call('resolve_node_handles', {
          node: {
            id: 'request',
            type: 'https-request',
            operation: 'request',
            specVersion: 1,
            config: write,
          },
        })
      ).structuredContent
    ).toMatchObject({
      inputs: expect.arrayContaining([
        expect.objectContaining({ id: 'parameter:id' }),
        expect.objectContaining({ id: 'body' }),
      ]),
    });
    expect(await connections.authorizeHttps(projectId, write)).toBe(true);
    expect(await connections.authorizeHttps(projectId, { ...write, method: 'POST' })).toBe(false);
    expect(JSON.stringify(await connections.settings(projectId, editor))).not.toContain(
      'synthetic-secret'
    );
    expect(await connections.revoke(projectId, editor, proposal!.id)).toBe(false);
    const protectedCapability = await repository.createCapability(
      owner,
      projectId,
      'protected_write',
      'Protected write'
    );
    const protectedId = protectedCapability!.id;
    const protectedGraph: GraphDefinition = {
      id: protectedId,
      revision: 1,
      schemaVersion: 1,
      nodes: [
        {
          id: 'input',
          type: 'tool-input',
          operation: 'arguments',
          specVersion: 1,
          config: {
            schema: {
              type: 'object',
              properties: { id: { type: 'string' }, body: { type: 'string' } },
              required: ['id', 'body'],
              additionalProperties: false,
            },
          },
        },
        {
          id: 'request',
          type: 'https-request',
          operation: 'request',
          specVersion: 1,
          config: write,
        },
        {
          id: 'output',
          type: 'tool-output',
          operation: 'result',
          specVersion: 1,
          config: {
            schema: {
              type: 'object',
              properties: { status: { type: 'integer' } },
              required: ['status'],
              additionalProperties: false,
            },
          },
        },
      ],
      edges: [
        {
          id: 'id',
          sourceNodeId: 'input',
          sourceHandleId: 'argument:id',
          targetNodeId: 'request',
          targetHandleId: 'parameter:id',
        },
        {
          id: 'body',
          sourceNodeId: 'input',
          sourceHandleId: 'argument:body',
          targetNodeId: 'request',
          targetHandleId: 'body',
        },
        {
          id: 'status',
          sourceNodeId: 'request',
          sourceHandleId: 'status',
          targetNodeId: 'output',
          targetHandleId: 'result:status',
        },
      ],
    };
    expect(
      (await repository.saveRevision(owner, projectId, protectedId, 0, protectedGraph)).status
    ).toBe('saved');
    const approval = await deployments.approve(owner, projectId, protectedId, 1, 'protected_write');
    const deployment = await deployments.publish(owner, projectId, protectedId, approval!.id, null);
    expect(deployment.status).toBe('activated');
    if (deployment.status !== 'activated') throw new Error('Protected deployment unavailable');
    const protectedScope = {
      projectId,
      memberId: editor,
      capabilityId: protectedId,
      deploymentId: deployment.deploymentId,
    };
    const destination = new URL('https://example.test/resources/one?format=text');
    const grants = new McpGrants(pool);
    expect(
      await vault.resolvePublishedConnectionBearer(
        protectedScope,
        proposal!.id,
        credential!.id,
        destination
      )
    ).toBeUndefined();
    await grants.setGrant(projectId, owner, editor, true, protectedId);
    expect(
      await vault.resolvePublishedConnectionBearer(
        protectedScope,
        proposal!.id,
        credential!.id,
        destination
      )
    ).toBe('synthetic-secret');
    expect(
      await vault.resolvePublishedConnectionBearer(
        protectedScope,
        proposal!.id,
        credential!.id,
        new URL('https://other.example.test/')
      )
    ).toBeUndefined();
    expect(await connections.revoke(projectId, owner, proposal!.id)).toBe(true);
    expect(await connections.authorizeHttps(projectId, write)).toBe(false);
    expect(
      await vault.resolvePublishedConnectionBearer(
        protectedScope,
        proposal!.id,
        credential!.id,
        destination
      )
    ).toBeUndefined();

    const catalog = await call('get_node_catalog', {});
    const example = (catalog.structuredContent as { example: GraphDefinition }).example;
    const created = await repository.createCapability(
      owner,
      projectId,
      'managed_add',
      'Managed addition'
    );
    const capabilityId = created!.id;
    const patch = await call('apply_graph_patch', {
      capabilityId,
      expectedRevision: 0,
      operations: [
        ...example.nodes.map(node => ({ op: 'upsert_node', node })),
        ...example.edges.map(edge => ({ op: 'upsert_edge', edge })),
        { op: 'set_position', nodeId: 'add', x: 280, y: 0 },
        { op: 'set_description', description: 'Calculate the sum of two numbers.' },
      ],
    });
    expect(patch.structuredContent).toMatchObject({ revision: 1 });
    const saved = await repository.getRevision(owner, projectId, capabilityId, 1);
    expect(saved?.graph).toMatchObject({
      edges: example.edges,
      description: 'Calculate the sum of two numbers.',
    });
    expect(
      (
        await call('apply_graph_patch', {
          capabilityId,
          expectedRevision: 0,
          operations: [{ op: 'set_description', description: 'Stale edit' }],
        })
      ).isError
    ).toBe(true);
    const mismatch = await call('test_tool', {
      capabilityId,
      revision: 1,
      arguments: { left: 3, right: 4 },
      expectedOutput: { sum: 12 },
    });
    expect(mismatch.structuredContent).toMatchObject({ success: false, assertion: 'mismatch' });
    const passing = await call('test_tool', {
      capabilityId,
      revision: 1,
      arguments: { left: 3, right: 4 },
      expectedOutput: { sum: 7 },
    });
    expect(passing.structuredContent).toMatchObject({ success: true, assertion: 'matched' });
    const publish = {
      capabilityId,
      revision: 1,
      name: 'managed_add',
      expectedDeploymentId: null,
      testTraceId: (passing.structuredContent as { traceId: string }).traceId,
    };
    expect((await call('publish_safe', publish)).isError).toBe(true);
    await grants.setGrant(projectId, owner, owner, true);
    await connections.updatePolicy(projectId, owner, {
      publicReadsEnabled: true,
      agentPublishEnabled: true,
    });
    expect(
      (
        await call('publish_safe', {
          ...publish,
          testTraceId: (mismatch.structuredContent as { traceId: string }).traceId,
        })
      ).isError
    ).toBe(true);
    const activated = await call('publish_safe', publish);
    expect(activated.structuredContent).toMatchObject({
      status: 'published',
      executionGranted: true,
    });
    expect(await grants.listExecution(projectId, owner)).toEqual([capabilityId]);
    expect(
      await connections.liveRun({
        projectId,
        memberId: owner,
        capabilityId,
        deploymentId: (activated.structuredContent as { deploymentId: string }).deploymentId,
      })
    ).toBe(true);
    await grants.setGrant(projectId, owner, owner, false, capabilityId);
    expect(
      await connections.liveRun({
        projectId,
        memberId: owner,
        capabilityId,
        deploymentId: (activated.structuredContent as { deploymentId: string }).deploymentId,
      })
    ).toBe(false);
  });
});
