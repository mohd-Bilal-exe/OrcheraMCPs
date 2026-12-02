import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { McpServer } from '@modelcontextprotocol/server';
import { EventEmitter, once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import type { RequestOptions } from 'node:https';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildControlApp } from '../src/apps/control-plane/app.ts';
import { ExternalMcp, readExternalMcpTargets } from '../src/modules/external-mcp/index.ts';

const { request, lookup } = vi.hoisted(() => ({ request: vi.fn(), lookup: vi.fn() }));
vi.mock('node:https', () => ({ request }));
vi.mock('node:dns/promises', () => ({ lookup }));

const project = '028dec92-6d83-4c33-9b9a-524534ffec75';
const other = '2ef9b71f-ddbc-40af-8c4e-6af6c7aee0df';
const url = 'https://tools.example.test/mcp';
const origin = 'https://dashboard.example.test';
const targets = readExternalMcpTargets(
  JSON.stringify([{ projectId: project, url, tools: ['echo'] }])
);
const echo = {
  name: 'echo',
  description: 'Echo synthetic text',
  inputSchema: {
    type: 'object',
    properties: { message: { type: 'string', maxLength: 32 } },
    required: ['message'],
    additionalProperties: false,
  },
};
const cleanup: (() => Promise<void>)[] = [];

it('resolves an origin-bound bearer for every exchange and rejects reflected plaintext', async () => {
  const provider = upstream();
  const credentialId = '8be8f64e-47ea-447c-bbd6-931af1cdad76';
  const token = 'synthetic-upstream-credential';
  const authenticated = readExternalMcpTargets(
    JSON.stringify([{ projectId: project, url, tools: ['echo'], credentialId }])
  );
  const resolveBearer = vi.fn().mockResolvedValue(token);
  const hub = new ExternalMcp(authenticated, { resolveBearer });
  const signal = new AbortController().signal;
  const [tool] = await hub.discover(project, url, signal, 'owner');
  expect(resolveBearer).toHaveBeenCalledWith('owner', project, credentialId, new URL(url));
  expect(resolveBearer.mock.calls.length).toBe(provider.headers.length);
  expect(
    provider.headers.every(
      headers => (headers as Record<string, string>).authorization === `Bearer ${token}`
    )
  ).toBe(true);
  const input = { url, name: 'echo', fingerprint: tool!.fingerprint };
  await expect(hub.pin(project, input, signal, 'owner')).resolves.toEqual({
    snapshot: tool,
    credentialId,
  });
  await expect(
    hub.test(
      project,
      { ...input, confirm: true, arguments: { message: 'synthetic test' } },
      signal,
      'owner'
    )
  ).resolves.toEqual({ success: true });
  provider.change([{ ...echo, description: token }]);
  await expect(hub.discover(project, url, signal, 'owner')).rejects.toMatchObject({
    code: 'UPSTREAM_FAILED',
  });

  request.mockClear();
  resolveBearer.mockResolvedValue(undefined);
  await expect(hub.discover(project, url, signal, 'owner')).rejects.toMatchObject({
    code: 'CREDENTIAL_UNAVAILABLE',
  });
  expect(request).not.toHaveBeenCalled();
});

beforeEach(() => {
  vi.resetAllMocks();
  lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
});

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map(close => close()));
});

function upstream() {
  let tools = [echo, { ...echo, name: 'hidden' }];
  let finishCall = true;
  const calls: string[] = [];
  const headers: RequestOptions['headers'][] = [];
  request.mockImplementation((options: RequestOptions, receive) => {
    headers.push(options.headers);
    const socket = new EventEmitter();
    return Object.assign(socket, {
      end(body: string) {
        const message = JSON.parse(body) as {
          id?: number;
          method: string;
          params?: { protocolVersion?: string; arguments?: { message: string } };
        };
        const respond = (statusCode: number, value?: unknown) =>
          receive(
            Object.assign(Readable.from(value ? [Buffer.from(JSON.stringify(value))] : []), {
              statusCode,
              headers: { 'content-type': 'application/json' },
            })
          );
        const result = (value: unknown) =>
          respond(200, { jsonrpc: '2.0', id: message.id, result: value });
        switch (message.method) {
          case 'initialize':
            result({
              protocolVersion: message.params?.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: 'synthetic-upstream', version: '1.0.0' },
            });
            break;
          case 'notifications/initialized':
            respond(202);
            break;
          case 'tools/list':
            result({ tools });
            break;
          case 'tools/call': {
            const text = message.params?.arguments?.message ?? '';
            calls.push(text);
            if (finishCall) result({ content: [{ type: 'text', text }] });
            else socket.emit('error', new Error('synthetic upstream dropped the response'));
            break;
          }
          default:
            throw Error(`Unexpected MCP method ${message.method}`);
        }
      },
    });
  });
  return {
    calls,
    headers,
    change: (value: (typeof echo)[]) => {
      tools = value;
    },
    dropCall: () => {
      finishCall = false;
    },
  };
}

it('discovers only approved tools and uses the checked schema for a single test invocation', async () => {
  const provider = upstream();
  const hub = new ExternalMcp(targets);
  const signal = new AbortController().signal;
  const [tool] = await hub.discover(project, url, signal);
  expect(tool).toMatchObject({
    name: 'echo',
    inputSchema: echo.inputSchema,
    fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  const input = {
    url,
    name: 'echo',
    fingerprint: tool!.fingerprint,
    confirm: true,
    arguments: { message: 'hello' },
  } as const;
  await expect(hub.test(project, { ...input, name: 'hidden' }, signal)).rejects.toMatchObject({
    code: 'TOOL_NOT_APPROVED',
  });
  await expect(
    hub.test(project, { ...input, arguments: { message: 4 } }, signal)
  ).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
  expect(provider.calls).toEqual([]);
  await expect(hub.test(project, input, signal)).resolves.toEqual({ text: ['hello'] });
  expect(provider.calls).toEqual(['hello']);
  expect(
    provider.headers.every(header => !Object.keys(header ?? {}).includes('authorization'))
  ).toBe(true);
  expect(request.mock.calls[0]?.[0]).toMatchObject({
    hostname: '93.184.216.34',
    servername: 'tools.example.test',
  });

  provider.change([{ ...echo, inputSchema: { ...echo.inputSchema, required: [] } }]);
  await expect(hub.test(project, input, signal)).rejects.toMatchObject({ code: 'SCHEMA_CHANGED' });
  expect(provider.calls).toEqual(['hello']);

  provider.change([echo]);
  provider.dropCall();
  await expect(hub.test(project, input, signal)).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
  expect(provider.calls).toEqual(['hello', 'hello']);
});

it('checks dashboard sessions, origin, owner role and project-specific approval before outbound traffic', async () => {
  upstream();
  const getProjectRole = vi.fn();
  const app = buildControlApp({
    dashboardOrigin: origin,
    repository: {
      getProjectRole,
      archiveCapability: vi.fn(),
      createCapability: vi.fn(),
      createExternalCapability: vi.fn(),
      createProject: vi.fn(),
      getRevision: vi.fn(),
      listCapabilities: vi.fn(),
      listProjects: vi.fn(),
      saveRevision: vi.fn(),
      saveExternalRevision: vi.fn(),
      updateCapability: vi.fn(),
    },
    resolveSession: async cookie => (cookie ? { userId: 'owner' } : null),
    externalMcp: new ExternalMcp(targets),
    externalMcpPins: { save: vi.fn(), get: vi.fn(), getMany: vi.fn() },
  });
  cleanup.push(() => app.close());
  const send = (projectId: string, headers: Record<string, string>) =>
    app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/external-mcp/discover`,
      headers,
      payload: { url },
    });
  expect((await send(project, { origin })).statusCode).toBe(401);
  expect((await send(project, { cookie: 'session=test' })).statusCode).toBe(403);
  getProjectRole.mockResolvedValueOnce('editor');
  const headers = { origin, cookie: 'session=test', authorization: 'Bearer synthetic-inbound' };
  expect((await send(project, headers)).json()).toEqual({ error: 'PROJECT_OWNER_REQUIRED' });
  const listTargets = (projectId: string, headers: Record<string, string>) =>
    app.inject({ url: `/api/projects/${projectId}/external-mcp/targets`, headers });
  expect((await listTargets(project, {})).statusCode).toBe(401);
  getProjectRole.mockResolvedValueOnce('editor');
  expect((await listTargets(project, headers)).statusCode).toBe(403);
  getProjectRole.mockResolvedValueOnce(null);
  expect((await send(other, headers)).statusCode).toBe(404);
  getProjectRole.mockResolvedValue('owner');
  expect((await listTargets(project, headers)).json()).toEqual({ urls: [url] });
  expect((await listTargets(other, headers)).json()).toEqual({ urls: [] });
  expect((await send(other, headers)).json()).toEqual({ error: 'TARGET_NOT_APPROVED' });
  expect(lookup).not.toHaveBeenCalled();
  const response = await send(project, headers);
  expect(response.statusCode).toBe(200);
  expect(response.json().tools).toHaveLength(1);
  const unconfirmed = await app.inject({
    method: 'POST',
    url: `/api/projects/${project}/external-mcp/test`,
    headers,
    payload: {
      url,
      name: 'echo',
      fingerprint: response.json().tools[0].fingerprint,
      arguments: {},
    },
  });
  expect(unconfirmed.statusCode).toBe(400);
  for (const [options] of request.mock.calls) {
    expect(options.headers).not.toHaveProperty('authorization');
    expect(options.headers).not.toHaveProperty('cookie');
  }
});

it('discovers and calls a tool over real HTTP exchanges with a stateless SDK server', async () => {
  let runs = 0;
  const upstreamServer = createServer((incoming, outgoing) => {
    const transport = new NodeStreamableHTTPServerTransport({ enableJsonResponse: true });
    const server = new McpServer({ name: 'hub-fixture', version: '1.0.0' });
    server.registerTool(
      'echo',
      {
        inputSchema: z.object({ message: z.string() }).strict(),
        outputSchema: z.object({ message: z.string() }).strict(),
      },
      ({ message }) => {
        runs++;
        return { content: [{ type: 'text', text: message }], structuredContent: { message } };
      }
    );
    outgoing.once('close', () => void server.close());
    void server
      .connect(transport)
      .then(() => transport.handleRequest(incoming, outgoing))
      .catch(() => outgoing.destroy());
  });
  upstreamServer.listen(0, '127.0.0.1');
  await once(upstreamServer, 'listening');
  cleanup.push(async () => {
    const closed = once(upstreamServer, 'close');
    upstreamServer.close();
    await closed;
  });
  const address = upstreamServer.address();
  if (!address || typeof address === 'string') throw new Error('Expected a fixture port');
  request.mockImplementation((options: RequestOptions, receive) =>
    httpRequest(
      {
        method: options.method,
        path: options.path,
        signal: options.signal,
        headers: options.headers,
        hostname: '127.0.0.1',
        port: address.port,
      },
      receive
    )
  );

  const hub = new ExternalMcp(targets);
  const signal = new AbortController().signal;
  const [tool] = await hub.discover(project, url, signal);
  await expect(
    hub.test(
      project,
      {
        url,
        name: 'echo',
        fingerprint: tool!.fingerprint,
        confirm: true,
        arguments: { message: 'SDK round trip' },
      },
      signal
    )
  ).resolves.toEqual({ text: ['SDK round trip'], data: { message: 'SDK round trip' } });
  expect(runs).toBe(1);
});

it('rejects private DNS answers, redirects and upstream schema references', async () => {
  const hub = new ExternalMcp(targets);
  const signal = new AbortController().signal;
  await expect(hub.discover(project, url + '/another', signal)).rejects.toMatchObject({
    code: 'TARGET_NOT_APPROVED',
  });
  expect(lookup).not.toHaveBeenCalled();
  lookup.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }]);
  await expect(hub.discover(project, url, signal)).rejects.toMatchObject({
    code: 'UPSTREAM_FAILED',
  });
  expect(request).not.toHaveBeenCalled();

  request.mockImplementation((_options, receive) =>
    Object.assign(new EventEmitter(), {
      end: () =>
        receive(
          Object.assign(Readable.from([]), {
            statusCode: 307,
            headers: { location: url + '/another' },
          })
        ),
    })
  );
  await expect(hub.discover(project, url, signal)).rejects.toMatchObject({
    code: 'UPSTREAM_FAILED',
  });
  expect(request).toHaveBeenCalledTimes(1);

  const provider = upstream();
  const unsafe = {
    ...echo,
    inputSchema: { ...echo.inputSchema, $ref: 'https://schema.example.test/private' },
  };
  provider.change([unsafe]);
  await expect(hub.discover(project, url, signal)).rejects.toMatchObject({
    code: 'UPSTREAM_FAILED',
  });
  expect(provider.calls).toEqual([]);
});

it('pins verified metadata and uses the stored pin for direct and composed draft tests', async () => {
  const provider = upstream();
  const hub = new ExternalMcp(targets);
  const pinId = '8be8f64e-47ea-447c-bbd6-931af1cdad76';
  const incoming = { message: { type: 'string' } };
  const outgoing = { receipt: { type: 'string' } };
  const toolNode = (id: string, type: 'tool-input' | 'tool-output', properties: object) => ({
    id,
    type,
    specVersion: 1,
    operation: type === 'tool-input' ? 'arguments' : 'result',
    config: {
      schema: {
        type: 'object',
        properties,
        required: Object.keys(properties),
        additionalProperties: false,
      },
    },
  });
  const graph = {
    schemaVersion: 1,
    id: 'external-mcp-graph',
    revision: 1,
    nodes: [
      toolNode('input', 'tool-input', incoming),
      { id: 'mcp', type: 'external-mcp', specVersion: 1, operation: 'call', config: { pinId } },
      toolNode('output', 'tool-output', outgoing),
    ],
    edges: [
      {
        id: 'input-edge',
        sourceNodeId: 'input',
        sourceHandleId: 'arguments',
        targetNodeId: 'mcp',
        targetHandleId: 'arguments',
      },
      {
        id: 'output-edge',
        sourceNodeId: 'mcp',
        sourceHandleId: 'result',
        targetNodeId: 'output',
        targetHandleId: 'result:receipt',
      },
    ],
  };
  const get = vi.fn();
  const getMany = vi.fn();
  const save = vi.fn((_actor, _project, target, snapshot) => {
    const row = { id: pinId, url: target, snapshot, credentialId: null, createdAt: new Date() };
    get.mockResolvedValue(row);
    getMany.mockResolvedValue([row]);
    return Promise.resolve(row);
  });
  const app = buildControlApp({
    dashboardOrigin: origin,
    externalMcp: hub,
    externalMcpPins: { save, get, getMany },
    resolveSession: async () => ({ userId: 'owner' }),
    repository: {
      getProjectRole: vi.fn().mockResolvedValue('owner'),
      getRevision: vi.fn().mockResolvedValue({ graph }),
      archiveCapability: vi.fn(),
      createCapability: vi.fn(),
      createExternalCapability: vi.fn(),
      createProject: vi.fn(),
      listCapabilities: vi.fn(),
      listProjects: vi.fn(),
      saveRevision: vi.fn(),
      saveExternalRevision: vi.fn(),
      updateCapability: vi.fn(),
    },
  });
  cleanup.push(() => app.close());
  const base = `/api/projects/${project}/external-mcp`;
  const send = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { origin },
    });
  const [discovered] = await hub.discover(project, url, new AbortController().signal);
  expect(
    (await send(base + '/pins', { url, name: 'echo', fingerprint: 'ab'.repeat(32) })).statusCode
  ).toBe(409);
  expect(save).not.toHaveBeenCalled();
  const created = await send(base + '/pins', {
    url,
    name: 'echo',
    fingerprint: discovered!.fingerprint,
  });
  expect(created.statusCode).toBe(200);
  expect(created.json()).toMatchObject({ id: pinId, snapshot: discovered });
  const args = { message: 'pinned' };
  const direct = await send(base + '/pins/' + pinId + '/test', { arguments: args, confirm: true });
  expect(direct.json()).toEqual({ text: ['pinned'] });
  const run = `/api/projects/${project}/capabilities/${other}/revisions/1/run`;
  expect((await send(run, { arguments: args })).json()).toMatchObject({
    error: 'EXTERNAL_MCP_CONFIRMATION_REQUIRED',
  });
  const composed = await send(run, { arguments: args, allowExternalMcp: true });
  expect(composed.json()).toMatchObject({
    success: true,
    output: { receipt: JSON.stringify({ text: ['pinned'] }) },
  });
  expect(provider.calls).toEqual(['pinned', 'pinned']);
  expect(getMany).toHaveBeenCalledWith('owner', project, [pinId]);
  const directId = 'cd7300d1-cc8e-4d3f-bc30-c900901ae231';
  const createExternalCapability = vi.fn().mockResolvedValue({ id: directId, headRevision: 1 });
  const role = vi.fn().mockResolvedValue('owner');
  const authoring = buildControlApp({
    repository: {
      createExternalCapability,
      getProjectRole: role,
      getRevision: vi.fn().mockResolvedValue({ graph: null, externalMcpPinId: pinId }),
      archiveCapability: vi.fn(),
      createCapability: vi.fn(),
      createProject: vi.fn(),
      listCapabilities: vi.fn(),
      listProjects: vi.fn(),
      saveRevision: vi.fn(),
      saveExternalRevision: vi.fn(),
      updateCapability: vi.fn(),
    },
    dashboardOrigin: origin,
    resolveSession: async () => ({ userId: 'owner' }),
    externalMcp: hub,
    externalMcpPins: { save, get, getMany },
  });
  cleanup.push(() => authoring.close());
  const path = `/api/projects/${project}/capabilities`;
  const post = (url: string, payload: object) =>
    authoring.inject({ method: 'POST', url, payload, headers: { origin } });
  const createdDraft = await post(path, { title: 'Echo', name: 'public_echo', pinId });
  expect(createdDraft.statusCode).toBe(201);
  expect(createExternalCapability).toHaveBeenCalledWith(
    'owner',
    project,
    'public_echo',
    'Echo',
    pinId
  );
  const runDirect = path + '/' + directId + '/revisions/1/run';
  expect((await post(runDirect, { arguments: args })).statusCode).toBe(422);
  role.mockResolvedValueOnce('editor');
  expect((await post(runDirect, { arguments: args, allowExternalMcp: true })).statusCode).toBe(403);
  expect((await post(runDirect, { arguments: args, allowExternalMcp: true })).json()).toMatchObject(
    { success: true, output: { text: ['pinned'] }, nodes: [] }
  );
  expect(provider.calls).toEqual(['pinned', 'pinned', 'pinned']);
});
