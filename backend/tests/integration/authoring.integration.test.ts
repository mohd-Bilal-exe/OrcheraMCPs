import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { GraphDefinition } from '@orchera/contracts';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import * as oidc from 'openid-client';
import pg from 'pg';
import { expect, it } from 'vitest';
import { buildDashboardApp, readDashboardConfig } from '../../src/apps/control-plane/dashboard.ts';
import { AuthoringRepository } from '../../src/modules/authoring/index.ts';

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
    for (const migration of ['20261129000100_authoring', '20261130000100_dashboard_sessions']) {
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
