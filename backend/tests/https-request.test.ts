import { EventEmitter } from 'node:events';
import type { RequestOptions } from 'node:https';
import { Readable } from 'node:stream';
import { beforeEach, expect, it, vi } from 'vitest';
import { executeHttpsRequest, readHttpsTargets } from '../src/modules/https-request/index.ts';
import { nodeHandles, parseHttpsTemplate } from '@orchera/contracts';
import type { GraphDefinition } from '@orchera/contracts';
import { compileProjectGraph, compilePublishedGraph } from '../src/modules/deployments/index.ts';
import { inspectGraphDraft } from '../src/modules/graph-draft/index.ts';
import { buildExecutionApp } from '../src/apps/execution-plane/app.ts';
import { grantKey } from '../src/apps/execution-plane/auth.ts';

const { lookup, request } = vi.hoisted(() => ({
  lookup: vi.fn(),
  request: vi.fn(),
}));

vi.mock('node:dns/promises', () => ({ lookup }));
vi.mock('node:https', () => ({ request }));

const target = 'https://example.test/write';
const approved = readHttpsTargets(`GET ${target}, POST ${target}`);
const get = { url: target, method: 'GET', retry: 'never' } as const;
const post = { ...get, method: 'POST' } as const;
const resolveBearer = vi.fn();
const end = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
});

function reply(statusCode: number, chunks: Buffer[], headers = {}) {
  const response = Object.assign(Readable.from(chunks), { statusCode, headers });
  request.mockImplementation((_options, receive) => {
    end.mockImplementation(() => receive(response));
    return Object.assign(new EventEmitter(), { end });
  });
  return response;
}

it('checks method and URL approval before DNS and rejects a mixed public and private answer', async () => {
  const signal = new AbortController().signal;
  await expect(
    executeHttpsRequest(post, 'write', signal, readHttpsTargets(`GET ${target}`), resolveBearer)
  ).rejects.toThrow('operator approval');
  expect(lookup).not.toHaveBeenCalled();
  lookup.mockResolvedValue([
    { address: '93.184.216.34', family: 4 },
    { address: '127.0.0.1', family: 4 },
  ]);
  await expect(
    executeHttpsRequest(get, undefined, signal, approved, resolveBearer)
  ).rejects.toThrow('public IPv4 addresses');
  expect(request).not.toHaveBeenCalled();
  expect(resolveBearer).not.toHaveBeenCalled();
});

it('uses the checked IP, retains the TLS hostname and returns bounded public response data', async () => {
  reply(200, [Buffer.from('hello')]);
  const signal = new AbortController().signal;
  await expect(
    executeHttpsRequest(get, undefined, signal, approved, resolveBearer)
  ).resolves.toEqual({ status: 200, body: 'hello' });
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      hostname: '93.184.216.34',
      servername: 'example.test',
      rejectUnauthorized: true,
      agent: false,
      signal,
      headers: expect.objectContaining({ Host: 'example.test' }),
    }),
    expect.any(Function)
  );
});

it('returns an explicitly typed public JSON response and rejects a different JSON shape', async () => {
  const signal = new AbortController().signal;
  const config = { ...get, responseType: 'array' } as const;
  const body = '[{"id":2}]';
  reply(200, [Buffer.from(body)]);
  await expect(
    executeHttpsRequest(config, undefined, signal, approved, resolveBearer)
  ).resolves.toEqual({ status: 200, body, json: [{ id: 2 }] });
  reply(200, [Buffer.from('{}')]);
  await expect(
    executeHttpsRequest(config, undefined, signal, approved, resolveBearer)
  ).rejects.toThrow();
});

it('serializes typed JSON request bodies and uses their resolved graph handle', async () => {
  const config = { ...post, bodyType: 'object' } as const;
  const body = { name: 'example' };
  const node = {
    id: 'request',
    specVersion: 1,
    type: 'https-request',
    operation: 'request',
    config,
  } as const;
  expect(nodeHandles(node).inputs).toContainEqual(
    expect.objectContaining({ id: 'body', type: 'object' })
  );
  reply(200, [Buffer.from('ok')]);
  await expect(
    executeHttpsRequest(config, body, new AbortController().signal, approved, resolveBearer)
  ).resolves.toEqual({ status: 200, body: 'ok' });
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
    }),
    expect.any(Function)
  );
  expect(end).toHaveBeenCalledWith(JSON.stringify(body));
});

it('joins credential resolution to the destination and drops the entire authenticated body', async () => {
  const token = 'synthetic-bearer';
  const response = reply(200, [Buffer.from(token)], { 'set-cookie': token });
  resolveBearer.mockResolvedValue(token);
  const config = { ...get, credentialId: 'credential' };
  await expect(
    executeHttpsRequest(config, undefined, new AbortController().signal, approved, resolveBearer)
  ).resolves.toEqual({ status: 200 });
  expect(resolveBearer).toHaveBeenCalledWith('credential', new URL(target));
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: `Bearer ${token}` }),
    }),
    expect.any(Function)
  );
  expect(response.destroyed).toBe(true);

  request.mockClear();
  resolveBearer.mockResolvedValue(undefined);
  await expect(
    executeHttpsRequest(config, undefined, new AbortController().signal, approved, resolveBearer)
  ).rejects.toThrow('credential is unavailable');
  expect(request).not.toHaveBeenCalled();
});

it('rejects oversize bodies and redirects without issuing a second request', async () => {
  const signal = new AbortController().signal;
  await expect(
    executeHttpsRequest(post, 'é'.repeat(16_385), signal, approved, resolveBearer)
  ).rejects.toThrow('byte limit');
  expect(request).not.toHaveBeenCalled();
  reply(307, [], { location: 'https://elsewhere.example.test/write' });
  await expect(executeHttpsRequest(post, 'write', signal, approved, resolveBearer)).rejects.toThrow(
    'HTTPS destination returned HTTP 307 (non-success status)'
  );
  expect(request).toHaveBeenCalledTimes(1);
  request.mockClear();
  const oversized = reply(200, [Buffer.alloc(24_000), Buffer.alloc(10_000)]);
  await expect(
    executeHttpsRequest(get, undefined, signal, approved, resolveBearer)
  ).rejects.toThrow('response exceeds');
  expect(oversized.destroyed).toBe(true);
});

it('makes one write attempt when the response is lost after the remote write', async () => {
  const writes: string[] = [];
  request.mockImplementation(() => {
    const socket = new EventEmitter();
    end.mockImplementation((body: string) => {
      writes.push(body);
      socket.emit('error', new Error('connection reset after write'));
    });
    return Object.assign(socket, { end });
  });
  await expect(
    executeHttpsRequest(post, 'one write', new AbortController().signal, approved, resolveBearer)
  ).rejects.toThrow('connection reset');
  expect(writes).toEqual(['one write']);
  expect(request).toHaveBeenCalledTimes(1);
});

it('stops waiting for DNS and aborts the active socket at the deadline', async () => {
  const dns = new AbortController();
  const lookupResult = Promise.withResolvers();
  lookup.mockReturnValueOnce(lookupResult.promise);
  const pending = executeHttpsRequest(get, undefined, dns.signal, approved, resolveBearer);
  dns.abort(new Error('DNS cancelled'));
  await expect(pending).rejects.toThrow('DNS cancelled');
  lookupResult.resolve([{ address: '93.184.216.34', family: 4 }]);
  await lookupResult.promise;
  expect(request).not.toHaveBeenCalled();

  request.mockImplementation((options: RequestOptions) => {
    const socket = new EventEmitter();
    options.signal?.addEventListener('abort', () =>
      socket.emit('error', new Error('socket aborted'))
    );
    return Object.assign(socket, { end });
  });
  await expect(
    executeHttpsRequest(get, undefined, AbortSignal.timeout(25), approved, resolveBearer)
  ).rejects.toThrow('socket aborted');
  expect(request).toHaveBeenCalledTimes(1);
});

const template = 'https://example.test/weather/{city}?format=3';
const cityConfig = { url: template, method: 'GET', retry: 'never' } as const;
const weather: GraphDefinition = {
  schemaVersion: 1,
  id: 'weather',
  revision: 1,
  nodes: [
    {
      id: 'input',
      type: 'tool-input',
      specVersion: 1,
      operation: 'arguments',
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
      specVersion: 1,
      operation: 'request',
      config: cityConfig,
    },
    {
      id: 'output',
      type: 'tool-output',
      specVersion: 1,
      operation: 'result',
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

it('requires typed parameter wiring and exact operator approval before graph publication', () => {
  const targets = readHttpsTargets(`GET ${template}`);
  expect(nodeHandles(weather.nodes[1]!).inputs).toEqual([
    { id: 'parameter:city', type: 'string', required: true },
  ]);
  expect(() => compilePublishedGraph(weather)).toThrow('operator-approved');
  expect(() =>
    compilePublishedGraph({ ...weather, edges: weather.edges.slice(1) }, targets)
  ).toThrow('missing required input parameter:city');
  expect(compilePublishedGraph(weather, targets).inputSchema.properties).toEqual({
    city: { type: 'string' },
  });
  expect(() => readHttpsTargets(`POST ${template}`)).toThrow();
  const credentialed = {
    ...weather,
    nodes: weather.nodes.map(node =>
      node.type === 'https-request'
        ? {
            ...node,
            config: { ...node.config, credentialId: 'c1e1e65f-67b8-4db0-a52d-2a9c9dc6f4e2' },
          }
        : node
    ),
  };
  expect(() => compilePublishedGraph(credentialed, targets)).toThrow();
});

it('resolves only approved parameter values and preserves the fixed query and destination', async () => {
  const targets = readHttpsTargets(`GET ${template}`);
  reply(200, [Buffer.from('fixture weather')]);
  const signal = new AbortController().signal;
  await expect(
    executeHttpsRequest(cityConfig, undefined, signal, targets, resolveBearer, {
      'parameter:city': 'São Paulo',
    })
  ).resolves.toEqual({ status: 200, body: 'fixture weather' });
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      path: '/weather/S%C3%A3o%20Paulo?format=3',
      servername: 'example.test',
      method: 'GET',
    }),
    expect.any(Function)
  );
  expect(resolveBearer).not.toHaveBeenCalled();
  request.mockClear();
  lookup.mockClear();
  for (const city of [
    '..',
    '../admin',
    '%2e%2e',
    'x/y',
    'x\\y',
    'https://elsewhere.test',
    'x?token=1',
    '',
  ]) {
    await expect(
      executeHttpsRequest(cityConfig, undefined, signal, targets, resolveBearer, {
        'parameter:city': city,
      })
    ).rejects.toThrow();
  }
  await expect(
    executeHttpsRequest(cityConfig, undefined, signal, new Set(), resolveBearer, {
      'parameter:city': 'Delhi',
    })
  ).rejects.toThrow('operator approval');
  expect(lookup).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  for (const invalid of [
    'https://{host}/weather',
    'https://example.test/{city}suffix',
    'https://example.test/weather?{key}=test',
    'https://example.test/weather?city=x{city}',
    'https://example.test/weather/{city}#fragment',
    'https://127.0.0.1/{city}',
  ])
    expect(parseHttpsTemplate(invalid)).toBeUndefined();
});

it('passes query arguments as encoded values without adding query keys', async () => {
  const url = 'https://example.test/weather?city={city}&format=3';
  reply(200, [Buffer.from('fixture')]);
  await executeHttpsRequest(
    { ...cityConfig, url },
    undefined,
    new AbortController().signal,
    readHttpsTargets('GET ' + url),
    resolveBearer,
    {
      'parameter:city': 'Delhi&format=other',
    }
  );
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      path: '/weather?city=Delhi%26format%3Dother&format=3',
    }),
    expect.any(Function)
  );
});

it.each(['legacy', 'project'] as const)(
  'runs different city inputs through draft and published MCP routes with %s policy and live grant checks',
  async policy => {
    const targets = new Set(readHttpsTargets('GET ' + template));
    const origin = new URL('https://execution.example.test');
    const projectId = '0d5669d5-74c4-4e9e-9420-3a4472624315';
    const capabilityId = 'cd7300d1-cc8e-4d3f-bc30-c900901ae231';
    const grants = new Map([[grantKey(projectId, 'member'), [capabilityId]]]);
    const connections = {
      authorizeHttps: async () => targets.size > 0,
      liveRun: async () => grants.size > 0,
      externalTarget: async () => undefined,
    };
    const published = {
      id: 'deployment',
      capabilityId,
      name: 'get_weather_by_city',
      artifact:
        policy === 'project'
          ? await compileProjectGraph(weather, projectId, connections, { findPins: async () => [] })
          : compilePublishedGraph(weather, targets),
    };
    const app = buildExecutionApp({
      origin,
      issuer: 'https://issuer.example.test',
      grants,
      verify: async () => ({ subject: 'member', hasScope: true }),
      deployments: {
        resolveProjectMember: async () => ({ id: 'member', role: 'owner' }),
        listGranted: async () => [published],
      },
      upstream: { isTargetApproved: () => false, testPinned: vi.fn() },
      ...(policy === 'project' ? { connections } : { httpsTargets: targets }),
    });
    const rpc = (method: string, params?: object) =>
      app.inject({
        method: 'POST',
        url: '/mcp/projects/' + projectId,
        headers: {
          host: origin.host,
          authorization: 'Bearer fixture',
          accept: 'application/json, text/event-stream',
        },
        payload: { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) },
      });
    try {
      reply(200, [Buffer.from('Delhi: sunny')]);
      expect(
        await inspectGraphDraft(weather, { city: 'Delhi' }, undefined, {
          https: {
            approvedTargets: policy === 'project' ? connections.authorizeHttps : targets,
            resolveBearer,
          },
        })
      ).toMatchObject({
        success: true,
        output: { weather: 'Delhi: sunny' },
      });
      expect((await rpc('tools/list')).body).toContain('get_weather_by_city');
      reply(200, [Buffer.from('Mumbai: rain')]);
      expect(
        (await rpc('tools/call', { name: published.name, arguments: { city: 'Mumbai' } })).body
      ).toContain('"structuredContent":{"weather":"Mumbai: rain"}');
      expect(request.mock.calls.map(([options]) => options.path)).toEqual([
        '/weather/Delhi?format=3',
        '/weather/Mumbai?format=3',
      ]);
      reply(403, [Buffer.from('private provider response')]);
      const failed = await rpc('tools/call', {
        name: published.name,
        arguments: { city: 'Delhi' },
      });
      expect(failed.body).toContain('The HTTPS provider returned HTTP 403.');
      expect(failed.body).toContain('"isError":true');
      expect(failed.body).not.toContain('private provider response');
      targets.clear();
      expect((await rpc('tools/list')).body).toContain('"tools":[]');
      expect(
        (await rpc('tools/call', { name: published.name, arguments: { city: 'Delhi' } })).body
      ).toContain('"isError":true');
      targets.add('GET ' + template);
      grants.clear();
      expect(
        (await rpc('tools/call', { name: published.name, arguments: { city: 'Delhi' } })).statusCode
      ).toBe(403);
      expect(request).toHaveBeenCalledTimes(3);
    } finally {
      await app.close();
    }
  }
);
