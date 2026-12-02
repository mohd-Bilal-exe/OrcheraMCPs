import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { buildControlApp } from '../src/apps/control-plane/app.ts';

const origin = 'https://dashboard.example.test';
const userId = randomUUID();
const projectId = randomUUID();
const capabilityId = randomUUID();
const url = `/api/projects/${projectId}/capabilities/${capabilityId}/revisions`;
const headers = { cookie: 'session=valid', origin };

function setup(httpsTargets = new Set<string>()) {
  const repository = {
    archiveCapability: vi.fn(),
    createCapability: vi.fn(),
    createExternalCapability: vi.fn(),
    createProject: vi.fn(),
    getProjectRole: vi.fn(),
    getRevision: vi.fn(),
    listCapabilities: vi.fn(),
    listProjects: vi.fn(),
    saveRevision: vi.fn(),
    saveExternalRevision: vi.fn(),
    updateCapability: vi.fn(),
  };
  const app = buildControlApp({
    repository,
    dashboardOrigin: origin,
    httpsTargets,
    resolveSession: async cookie => (cookie === headers.cookie ? { userId } : null),
  });
  cleanup.push(() => app.close());
  return { app, repository };
}

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map(close => close()));
});

it('requires owner access, POST confirmation and exact approval on each saved outbound revision', async () => {
  const target = 'https://example.test/write';
  const { app, repository } = setup(new Set([`POST ${target}`]));
  const outbound = {
    id: 'write',
    type: 'https-request',
    operation: 'request',
    specVersion: 1,
    config: { url: target, method: 'POST', retry: 'never' },
  };
  repository.getRevision.mockResolvedValue({
    graph: { schemaVersion: 1, id: capabilityId, revision: 1, nodes: [outbound], edges: [] },
  });
  const run = (allowPost?: true) =>
    app.inject({
      method: 'POST',
      url: url + '/1/run',
      headers,
      payload: { arguments: {}, allowPost },
    });

  repository.getProjectRole.mockResolvedValue('editor');
  const denied = await run(true);
  expect(denied.statusCode).toBe(403);
  expect(denied.json()).toEqual({ error: 'PROJECT_OWNER_REQUIRED' });
  repository.getProjectRole.mockResolvedValue('owner');
  expect((await run()).json()).toMatchObject({ error: 'POST_CONFIRMATION_REQUIRED' });
  expect((await run(true)).json()).toMatchObject({ error: 'INVALID_GRAPH' });
  outbound.config.url += '/elsewhere';
  expect((await run(true)).json()).toMatchObject({ error: 'HTTPS_TARGET_NOT_APPROVED' });
});

it('requires the owner to confirm the saved Resend revision with an event ID and configured vault', async () => {
  const { app, repository } = setup();
  repository.getRevision.mockResolvedValue({ graph: { nodes: [{ type: 'resend-email' }] } });
  const run = (payload: object) =>
    app.inject({
      method: 'POST',
      url: url + '/1/run',
      headers,
      payload: { arguments: {}, ...payload },
    });

  repository.getProjectRole.mockResolvedValue('editor');
  expect((await run({ allowResend: true, resendEventId: 'event-1' })).statusCode).toBe(403);
  repository.getProjectRole.mockResolvedValue('owner');
  expect((await run({ resendEventId: 'event-1' })).json()).toMatchObject({
    error: 'RESEND_CONFIRMATION_REQUIRED',
  });
  expect((await run({ allowResend: true })).json()).toMatchObject({
    error: 'RESEND_CONFIRMATION_REQUIRED',
  });
  expect((await run({ allowResend: true, resendEventId: 'event-1' })).json()).toMatchObject({
    error: 'RESEND_VAULT_UNAVAILABLE',
  });
});

it('requires an active session and a matching origin for authoring mutations', async () => {
  const { app, repository } = setup();
  for (const cookie of ['session=expired', undefined]) {
    const response = await app.inject({
      method: 'GET',
      url: '/api/projects',
      headers: cookie ? { cookie } : {},
    });
    expect(response.statusCode).toBe(401);
    expect(response.headers['cache-control']).toBe('no-store');
  }
  for (const supplied of ['https://other.example.test', undefined]) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: supplied ? { ...headers, origin: supplied } : { cookie: headers.cookie },
      payload: { name: 'Project' },
    });
    expect(response.statusCode).toBe(403);
  }
  expect(repository.listProjects).not.toHaveBeenCalled();
  expect(repository.createProject).not.toHaveBeenCalled();
});

it('uses the session identity and scopes revision lookups to the path project', async () => {
  const { app, repository } = setup();
  const response = await app.inject({
    method: 'GET',
    url: url + '/1',
    headers: { ...headers, 'x-user-id': randomUUID() },
  });
  expect(response.statusCode).toBe(404);
  expect(repository.getRevision).toHaveBeenCalledWith(userId, projectId, capabilityId, 1);
});

it('validates and scopes drafts and reports optimistic concurrency conflicts', async () => {
  const { app, repository } = setup();
  repository.saveRevision.mockResolvedValue({ status: 'conflict' });
  const bad = await app.inject({ method: 'POST', url, headers, payload: { expectedRevision: -1 } });
  expect(bad.statusCode).toBe(400);
  expect(repository.saveRevision).not.toHaveBeenCalled();

  const graph = { schemaVersion: 1, id: 'untrusted-id', revision: 1, nodes: [], edges: [] };
  const conflict = await app.inject({
    method: 'POST',
    url,
    headers,
    payload: { expectedRevision: 0, graph },
  });
  expect(conflict.statusCode).toBe(409);
  expect(conflict.json()).toEqual({ error: 'REVISION_CONFLICT' });
  expect(repository.saveRevision).toHaveBeenCalledWith(userId, projectId, capabilityId, 0, {
    ...graph,
    id: capabilityId,
  });
});

it('runs only the specified saved draft for the scoped actor and reports structured validation', async () => {
  const { app, repository } = setup();
  const draftUrl = url + '/2/run';
  const attempt = (credentials = headers) =>
    app.inject({
      method: 'POST',
      url: draftUrl,
      headers: credentials,
      payload: { arguments: { value: 4 } },
    });
  expect((await attempt({ ...headers, cookie: 'invalid' })).statusCode).toBe(401);
  expect((await attempt({ ...headers, origin: 'https://untrusted.example.test' })).statusCode).toBe(
    403
  );
  expect(repository.getRevision).not.toHaveBeenCalled();
  expect((await attempt()).statusCode).toBe(404);
  expect(repository.getRevision).toHaveBeenCalledWith(userId, projectId, capabilityId, 2);

  const schema = {
    type: 'object',
    properties: { value: { type: 'number' } },
    required: ['value'],
    additionalProperties: false,
  };
  const graph = {
    schemaVersion: 1,
    id: capabilityId,
    revision: 2,
    positions: { input: { x: 56, y: 10 } },
    nodes: [
      {
        id: 'input',
        type: 'tool-input',
        specVersion: 1,
        operation: 'arguments',
        config: { schema },
      },
      {
        id: 'output',
        type: 'tool-output',
        specVersion: 1,
        operation: 'result',
        config: { schema },
      },
    ],
    edges: [
      {
        id: 'transfer',
        sourceNodeId: 'input',
        sourceHandleId: 'argument:value',
        targetNodeId: 'output',
        targetHandleId: 'result:value',
      },
    ],
  };
  repository.getRevision.mockResolvedValue({ graph });
  const run = await attempt();
  expect(run.statusCode).toBe(200);
  expect(run.json()).toEqual({
    success: true,
    output: { value: 4 },
    nodes: [
      { nodeId: 'input', status: 'completed' },
      { nodeId: 'output', status: 'completed' },
    ],
  });
  repository.getRevision.mockResolvedValue({ graph: { ...graph, edges: [] } });
  const invalid = await attempt();
  expect(invalid.statusCode).toBe(422);
  expect(invalid.json()).toMatchObject({ error: 'INVALID_GRAPH' });
});
