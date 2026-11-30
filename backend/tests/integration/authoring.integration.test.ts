import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { GraphDefinition } from '@orchera/contracts';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import * as oidc from 'openid-client';
import pg from 'pg';
import { expect, it } from 'vitest';
import { buildControlApp } from '../../src/apps/control-plane/app.ts';
import { buildDashboardApp, readDashboardConfig } from '../../src/apps/control-plane/dashboard.ts';
import { buildExecutionApp } from '../../src/apps/execution-plane/app.ts';
import { createExecutionVerifier, grantKey } from '../../src/apps/execution-plane/auth.ts';
import { AuthoringRepository } from '../../src/modules/authoring/index.ts';
import { CredentialVault, readCredentialKeys } from '../../src/modules/credential-vault/index.ts';
import { DirectToolDeployments } from '../../src/modules/deployments/index.ts';
import { ExternalMcpPins } from '../../src/modules/external-mcp/index.ts';

async function withAuthoringSchema(run: (pool: pg.Pool, databaseUrl: string) => Promise<void>) {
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
    ]) {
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
      deployments,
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
        message: expect.stringContaining('without outbound calls'),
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
      grants: new Map([[grantKey(projectId, 'owner'), [capability.id]]]),
      verify: createExecutionVerifier(issuer, async () => publicKey),
      deployments,
      upstream: {
        isTargetApproved: () => true,
        async testPinned(_actor, _project, pinned) {
          return { text: [pinned.snapshot.description] };
        },
      },
    });
    try {
      const response = await execution.inject({
        url: resource.pathname,
        method: 'POST',
        headers: {
          host: origin.host,
          authorization: 'Bearer ' + token,
          accept: 'application/json, text/event-stream',
        },
        payload: { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { name: 'echo_v2' } },
      });
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('"text":"New schema"');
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
