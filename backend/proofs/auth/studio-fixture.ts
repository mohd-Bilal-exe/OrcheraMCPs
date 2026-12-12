import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { ProofConfig } from './config.ts';
import { stagingAddGraph, stagingAddName, stagingAddTitle } from './staging-add.ts';

export const previousIssuer = 'https://previous-issuer.example.test/';

export async function importRehearsalOwner(
  pool: Pool,
  identity: { userId: string; issuer: string; subject: string },
  projectId: string
) {
  const conn = await pool.connect();
  try {
    await conn.query('BEGIN');
    await conn.query('INSERT INTO "User" (id, issuer, subject) VALUES ($1, $2, $1::uuid::text)', [
      identity.userId,
      previousIssuer,
    ]);
    await conn.query('INSERT INTO "UserIdentity" (issuer, subject, "userId") VALUES ($1, $2, $3)', [
      identity.issuer,
      identity.subject,
      identity.userId,
    ]);
    await conn.query('INSERT INTO "Project" (id, name) VALUES ($1, $2)', [
      projectId,
      'Staged migration fixture',
    ]);
    await conn.query(
      'INSERT INTO "ProjectMembership" ("projectId", "userId", role) VALUES ($1, $2, $3)',
      [projectId, identity.userId, 'owner']
    );
    await conn.query('COMMIT');
  } catch (error) {
    await conn.query('ROLLBACK');
    throw error;
  } finally {
    conn.release();
  }
}

export async function publishRehearsalGraph(
  app: FastifyInstance,
  config: ProofConfig,
  projectId: string,
  cookie: string,
  name = stagingAddName
) {
  const headers = { host: config.origin.host, origin: config.origin.origin, cookie };
  const capabilityPath = `/api/projects/${projectId}/capabilities`;
  assert.equal(
    (await app.inject({ url: '/api/projects', headers: { host: headers.host } })).statusCode,
    401
  );
  const visible = await app.inject({ url: '/api/projects', headers });
  assert.equal(visible.statusCode, 200);
  assert.ok(visible.json().some((project: { id: string }) => project.id === projectId));
  const payload = { name, title: name === stagingAddName ? stagingAddTitle : name };
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: capabilityPath,
        headers: { ...headers, origin: 'https://foreign.example.test' },
        payload,
      })
    ).statusCode,
    403
  );
  const create = await app.inject({ method: 'POST', url: capabilityPath, headers, payload });
  assert.equal(create.statusCode, 201);
  const id: string = create.json().id;
  const revision = await app.inject({
    method: 'POST',
    url: `${capabilityPath}/${id}/revisions`,
    headers,
    payload: { expectedRevision: 0, graph: stagingAddGraph(id) },
  });
  assert.equal(revision.statusCode, 201, revision.body);
  const deploymentPath = `${capabilityPath}/${id}/deployments`;
  const approve = await app.inject({
    method: 'POST',
    url: deploymentPath + '/approvals',
    headers,
    payload: { revision: 1, name },
  });
  assert.equal(approve.statusCode, 201, approve.body);
  const publish = await app.inject({
    method: 'POST',
    url: deploymentPath,
    headers,
    payload: { approvalId: approve.json().id, expectedDeploymentId: null },
  });
  assert.equal(publish.statusCode, 200, publish.body);
  assert.equal(publish.json().status, 'activated');
  return id;
}
