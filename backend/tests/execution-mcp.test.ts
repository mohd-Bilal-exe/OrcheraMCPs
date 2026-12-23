import { request as httpRequest } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { generateKeyPair, SignJWT } from 'jose';
import { expect, it, vi } from 'vitest';
import { buildExecutionApp } from '../src/apps/execution-plane/app.ts';
import {
  createExecutionVerifier,
  grantKey,
  readExecutionConfig,
} from '../src/apps/execution-plane/auth.ts';
import { publishedInvocations } from '../src/modules/published-invocation/index.ts';
import { compilePublishedGraph } from '../src/modules/deployments/index.ts';

it('advertises and invokes published capabilities carrying structured JSON arrays', async () => {
  const schema = {
    type: 'object',
    properties: { items: { type: 'array' } },
    required: ['items'],
    additionalProperties: false,
  };
  const artifact = compilePublishedGraph({
    id: capability,
    revision: 1,
    schemaVersion: 1,
    nodes: [
      {
        id: 'input',
        type: 'tool-input',
        operation: 'arguments',
        specVersion: 1,
        config: { schema },
      },
      {
        id: 'output',
        type: 'tool-output',
        operation: 'result',
        specVersion: 1,
        config: { schema },
      },
    ],
    edges: [
      {
        id: 'items',
        sourceNodeId: 'input',
        sourceHandleId: 'argument:items',
        targetNodeId: 'output',
        targetHandleId: 'result:items',
      },
    ],
  });
  const app = buildExecutionApp({
    origin,
    issuer,
    grants: new Map([[grantKey(project, 'member'), [capability]]]),
    verify: async () => ({ subject: 'member', hasScope: true }),
    deployments: {
      resolveProjectMember: async () => ({ id: 'member', role: 'owner' }),
      listGranted: async () => [
        { id: 'active', capabilityId: capability, name: 'roundtrip_json', artifact },
      ],
    },
    upstream: { isTargetApproved: () => false, testPinned: vi.fn() },
  });
  const rpc = (method: string, params?: object) =>
    app.inject({
      method: 'POST',
      url: endpoint.pathname,
      headers: {
        host: origin.host,
        authorization: 'Bearer fixture',
        accept: 'application/json, text/event-stream',
      },
      payload: { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) },
    });
  try {
    expect((await rpc('tools/list')).body).toContain('"items":{"type":"array","items":{}}');
    expect(
      (await rpc('tools/call', { name: 'roundtrip_json', arguments: { items: [{ id: 2 }] } })).body
    ).toContain('"structuredContent":{"items":[{"id":2}]}');
  } finally {
    await app.close();
  }
});

const project = '028dec92-6d83-4c33-9b9a-524534ffec75';
const other = '2ef9b71f-ddbc-40af-8c4e-6af6c7aee0df';
const capability = 'cd7300d1-cc8e-4d3f-bc30-c900901ae231';
const origin = new URL('https://execution.example.test/');
const issuer = 'https://issuer.example.test/';
const endpoint = new URL('/mcp/projects/' + project, origin);
const metadataPath = '/.well-known/oauth-protected-resource' + endpoint.pathname;
const credentialId = '8be8f64e-47ea-447c-bbd6-931af1cdad76';

it('protects MCP discovery and invocation with resource tokens, live membership, and tool grants', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const sign = (
    options: {
      aud?: string | string[];
      subject?: string;
      iss?: string;
      tokenScope?: string;
      exp?: string | number;
      nbf?: string;
    } = {}
  ) => {
    const jwt = new SignJWT({ scope: options.tokenScope ?? 'mcp:tools' })
      .setProtectedHeader({ alg: 'RS256' })
      .setAudience(options.aud ?? endpoint.href)
      .setSubject(options.subject ?? 'granted-subject')
      .setIssuer(options.iss ?? issuer)
      .setExpirationTime(options.exp ?? '2m');
    if (options.nbf) jwt.setNotBefore(options.nbf);
    return jwt.sign(privateKey);
  };
  const snapshot = {
    name: 'echo',
    description: 'Pinned echo tool',
    fingerprint: 'ab'.repeat(32),
    inputSchema: {
      type: 'object' as const,
      properties: { message: { type: 'string' } },
      required: ['message'],
    },
  };
  const pin = { id: 'pin', url: 'https://upstream.example.test/mcp', snapshot, credentialId: null };
  const active = {
    id: 'active',
    capabilityId: capability,
    name: 'export_echo',
    artifact: { schemaVersion: 1 as const, type: 'external-mcp' as const, revision: 1, pin },
  };
  const granted = vi.fn(
    async (_project: string, _capabilities: readonly string[], name?: string) =>
      name && name !== active.name ? [] : [active]
  );
  const resolveMember = vi.fn().mockResolvedValue({ id: 'verified-user', role: 'owner' });
  const hasIdentity = vi.fn().mockResolvedValue(true);
  const testPinned = vi.fn().mockResolvedValue({ text: ['synthetic echo'] });
  const isTargetApproved = vi.fn().mockReturnValue(true);
  const logs: string[] = [];
  const app = buildExecutionApp(
    {
      origin,
      issuer,
      grants: new Map([[grantKey(project, 'granted-subject'), [capability]]]),
      hasIdentity,
      verify: createExecutionVerifier(issuer, async () => publicKey),
      deployments: { listGranted: granted, resolveProjectMember: resolveMember },
      upstream: { isTargetApproved, testPinned },
    },
    { stream: { write: line => logs.push(line) } }
  );
  try {
    const metadata = await app.inject({ url: metadataPath, headers: { host: origin.host } });
    expect(metadata.json()).toMatchObject({
      resource: endpoint.href,
      scopes_supported: ['mcp:tools'],
    });
    const send = (token?: string, path = endpoint.pathname, requestOrigin?: string) =>
      app.inject({
        method: 'POST',
        url: path,
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        headers: {
          host: origin.host,
          accept: 'application/json, text/event-stream',
          ...(requestOrigin ? { origin: requestOrigin } : {}),
          ...(token ? { authorization: 'Bearer ' + token } : {}),
        },
      });
    const missing = await send();
    expect(missing.statusCode).toBe(401);
    expect(missing.headers['www-authenticate']).toContain(metadataPath);
    const transport = await app.inject({
      method: 'POST',
      url: endpoint.pathname,
      headers: { host: origin.host, 'content-type': 'application/octet-stream' },
      payload: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(transport.statusCode).toBe(415);
    expect(transport.headers['www-authenticate']).toBeUndefined();
    expect(logs.map(line => JSON.parse(line))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          msg: 'MCP transport rejected',
          reason: 'unsupported_media_type',
          statusCode: 415,
        }),
      ])
    );
    for (const token of [
      await sign({ aud: new URL('/mcp/projects/' + other, origin).href }),
      await sign({ aud: [endpoint.href, origin.href] }),
      await sign({ iss: 'https://wrong.example.test/' }),
      await sign({ exp: 1 }),
      await sign({ nbf: '1h' }),
    ])
      expect((await send(token)).statusCode).toBe(401);
    const token = await sign();
    expect((await send(token, '/mcp/projects/' + other)).statusCode).toBe(401);
    expect((await send(token, endpoint.pathname, 'https://wrong.example.test')).statusCode).toBe(
      403
    );
    const wrongScope = await send(await sign({ tokenScope: 'other:read' }));
    expect(wrongScope.statusCode).toBe(403);
    expect(wrongScope.headers['www-authenticate']).toContain('error="insufficient_scope"');
    const missingGrant = await send(await sign({ subject: 'ungranted' }));
    expect(missingGrant.statusCode).toBe(403);
    expect(missingGrant.headers['www-authenticate']).toBeUndefined();
    expect(missingGrant.body).toBe('');
    for (const [mapped, reason] of [
      [false, 'identity'],
      [true, 'membership'],
    ] as const) {
      resolveMember.mockResolvedValueOnce(undefined);
      hasIdentity.mockResolvedValueOnce(mapped);
      expect((await send(token)).statusCode).toBe(403);
      expect(logs.some(line => JSON.parse(line).reason === reason)).toBe(true);
    }
    const reasons = logs.map(line => JSON.parse(line).reason);
    expect(reasons).toEqual(
      expect.arrayContaining([
        'missing_token',
        'audience',
        'issuer',
        'invalid_token',
        'scope',
        'capability_grant',
      ])
    );
    expect(logs.join('')).not.toContain(token);
    expect(logs.join('')).not.toContain('granted-subject');
    expect(granted).not.toHaveBeenCalled();

    for (const mode of ['legacy', { pin: '2026-07-28' }] as const) {
      const client = new Client(
        { name: 'execution-check', version: '1.0.0' },
        { versionNegotiation: { mode } }
      );
      try {
        await client.connect(
          new StreamableHTTPClientTransport(endpoint, {
            requestInit: { headers: { authorization: 'Bearer ' + token } },
            fetch: async (url, init) => {
              const headers = Object.fromEntries(new Headers(init?.headers));
              const response = await app.inject({
                method: init?.method as 'POST' | 'GET' | 'DELETE',
                url: new URL(url).pathname,
                headers: { ...headers, host: origin.host },
                ...(typeof init?.body === 'string' ? { payload: init.body } : {}),
              });
              const outgoing = new Headers();
              for (const [name, value] of Object.entries(response.headers)) {
                if (typeof value === 'string') outgoing.set(name, value);
              }
              return new Response(response.body || null, {
                status: response.statusCode,
                headers: outgoing,
              });
            },
          })
        );
        expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['export_echo']);
        const denied = await client.callTool({ name: 'echo', arguments: { message: 'private' } });
        expect(denied.isError).toBe(true);
        const result = await client.callTool({
          name: 'export_echo',
          arguments: { message: 'test' },
        });
        expect(result.content).toEqual([{ type: 'text', text: 'synthetic echo' }]);
      } finally {
        await client.close();
      }
    }
    expect(granted).toHaveBeenCalledWith(project, [capability], 'export_echo');
    expect(testPinned).toHaveBeenCalledTimes(2);
    expect(testPinned).toHaveBeenCalledWith(
      'verified-user',
      project,
      pin,
      { arguments: { message: 'test' }, confirm: true },
      expect.any(AbortSignal)
    );
    const invocations = logs
      .map(line => JSON.parse(line))
      .filter(log => log.msg === 'Capability invocation completed');
    expect(invocations).toHaveLength(2);
    for (const log of invocations) {
      expect(log).toMatchObject({
        projectId: project,
        capabilityId: capability,
        deploymentId: 'active',
        revision: 1,
        durationMs: expect.any(Number),
        outcome: 'succeeded',
      });
      expect(JSON.stringify(log)).not.toContain('synthetic echo');
      expect(log).not.toHaveProperty('arguments');
    }
    isTargetApproved.mockReturnValue(false);
    const revokedTarget = await send(token);
    expect(revokedTarget.body).toContain('"tools":[]');
    resolveMember.mockResolvedValue(undefined);
    expect((await send(token)).statusCode).toBe(403);
  } finally {
    await app.close();
  }
});

it('skips dispatch when a published call is cancelled during active deployment resolution', async () => {
  const pending = Promise.withResolvers<void>();
  const controller = new AbortController();
  const testPinned = vi.fn();
  const listGranted = vi.fn(async () => {
    await pending.promise;
    return [
      {
        id: 'active',
        capabilityId: capability,
        name: 'external_echo',
        artifact: {
          type: 'external-mcp' as const,
          schemaVersion: 1 as const,
          revision: 1,
          pin: {
            id: 'pin',
            url: 'https://upstream.example.test/mcp',
            credentialId: null,
            snapshot: {
              name: 'echo',
              description: '',
              fingerprint: 'ab'.repeat(32),
              inputSchema: { type: 'object' as const },
            },
          },
        },
      },
    ];
  });
  const { invoke } = publishedInvocations(
    {
      deployments: { listGranted, resolveProjectMember: async () => undefined },
      upstream: { isTargetApproved: () => true, testPinned },
    },
    project,
    { id: 'member', role: 'owner' },
    [capability],
    [capability]
  );
  const log = { info: vi.fn() };
  const invocation = invoke('external_echo', {}, controller.signal, log);
  expect(listGranted).toHaveBeenCalledWith(project, [capability], 'external_echo');
  controller.abort();
  pending.resolve();
  expect(await invocation).toMatchObject({ isError: true });
  expect(testPinned).not.toHaveBeenCalled();
  expect(log.info).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: 'failed' }),
    expect.any(String)
  );
});

it('requires the live project vault credential before exposing a bearer-backed tool', async () => {
  const pin = {
    id: 'pin',
    url: 'https://upstream.example.test/mcp',
    credentialId,
    snapshot: {
      name: 'echo',
      description: 'Pinned schema',
      fingerprint: 'ab'.repeat(32),
      inputSchema: { type: 'object' as const },
    },
  };
  const tool = {
    id: 'deployment',
    capabilityId: capability,
    name: 'export_echo',
    artifact: { schemaVersion: 1 as const, type: 'external-mcp' as const, revision: 1, pin },
  };
  const resolveProjectMember = vi.fn().mockResolvedValue({ id: 'user', role: 'editor' });
  const list = vi.fn().mockResolvedValue([{ id: credentialId, origin: new URL(pin.url).origin }]);
  const testPinned = vi.fn().mockResolvedValue({ success: true });
  const app = buildExecutionApp({
    origin,
    issuer,
    grants: new Map([[grantKey(project, 'member'), [capability]]]),
    verify: async () => ({ subject: 'member', hasScope: true }),
    deployments: { resolveProjectMember, listGranted: async () => [tool] },
    upstream: { isTargetApproved: () => true, testPinned },
    vault: { list },
  });
  const post = (method: string, params?: object) =>
    app.inject({
      method: 'POST',
      url: endpoint.pathname,
      headers: {
        host: origin.host,
        authorization: 'Bearer synthetic',
        accept: 'application/json, text/event-stream',
      },
      payload: { id: 1, jsonrpc: '2.0', method, params },
    });
  try {
    expect((await post('tools/list')).body).toContain('"tools":[]');
    expect((await post('tools/call', { name: 'export_echo', arguments: {} })).body).toContain(
      '"isError":true'
    );
    expect(testPinned).not.toHaveBeenCalled();
    resolveProjectMember.mockResolvedValue({ id: 'user', role: 'owner' });
    expect((await post('tools/list')).body).toContain('"name":"export_echo"');
    expect((await post('tools/call', { name: 'export_echo', arguments: {} })).body).toContain(
      '"structuredContent":{"success":true}'
    );
    list.mockResolvedValue([]);
    expect((await post('tools/list')).body).toContain('"tools":[]');
    expect(testPinned).toHaveBeenCalledTimes(1);
  } finally {
    await app.close();
  }
});

it('starts with liveness settings only unless an execution resource is explicitly configured', () => {
  expect(readExecutionConfig({ DATABASE_URL: 'postgres://fixture' })).toBeUndefined();
  expect(() => readExecutionConfig({ EXECUTION_MCP_ORIGIN: origin.origin })).toThrow();
});

it('rejects oversized MCP requests and cancels a running call when its HTTP response disconnects', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const token = await new SignJWT({ scope: 'mcp:tools' })
    .setProtectedHeader({ alg: 'RS256' })
    .setAudience(endpoint.href)
    .setSubject('member')
    .setIssuer(issuer)
    .setExpirationTime('2m')
    .sign(privateKey);
  const entered = Promise.withResolvers<AbortSignal>();
  const stopped = Promise.withResolvers<void>();
  const cleanup = new AbortController();
  const testPinned = vi.fn<Parameters<typeof buildExecutionApp>[0]['upstream']['testPinned']>(
    async (_member, _project, _pin, _input, signal) => {
      const untilStopped = AbortSignal.any([signal, cleanup.signal]);
      entered.resolve(signal);
      if (!untilStopped.aborted) {
        await new Promise<void>(resolve =>
          untilStopped.addEventListener('abort', () => resolve(), { once: true })
        );
      }
      if (signal.aborted) stopped.resolve();
      throw untilStopped.reason;
    }
  );
  const app = buildExecutionApp({
    origin,
    issuer,
    grants: new Map([[grantKey(project, 'member'), [capability]]]),
    verify: createExecutionVerifier(issuer, async () => publicKey),
    deployments: {
      resolveProjectMember: async () => ({ id: 'user', role: 'owner' }),
      listGranted: async () => [
        {
          id: 'deployment',
          capabilityId: capability,
          name: 'external_echo',
          artifact: {
            type: 'external-mcp',
            schemaVersion: 1,
            revision: 1,
            pin: {
              id: 'pin',
              url: 'https://upstream.example.test/mcp',
              credentialId: null,
              snapshot: {
                name: 'echo',
                description: '',
                fingerprint: 'ab'.repeat(32),
                inputSchema: { type: 'object' },
              },
            },
          },
        },
      ],
    },
    upstream: { isTargetApproved: () => true, testPinned },
  });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const payload = (message: string) =>
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'external_echo', arguments: { message } },
    });
  const startRequest = (body: string) => {
    const client = httpRequest(new URL(endpoint.pathname, address), {
      method: 'POST',
      headers: {
        host: origin.host,
        authorization: 'Bearer ' + token,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    });
    return client.end(body);
  };
  const bounded = <T>(promise: Promise<T>, message: string) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(message)), 2000);
      void promise.then(value => {
        clearTimeout(timer);
        resolve(value);
      });
    });
  try {
    const rejected = startRequest(payload('x'.repeat(32 * 1024)));
    const status = await new Promise<number | undefined>((resolve, reject) => {
      rejected.once('error', reject);
      rejected.once('response', response => {
        response.resume();
        resolve(response.statusCode);
      });
    });
    expect(status).toBe(413);
    expect(testPinned).not.toHaveBeenCalled();

    const client = startRequest(payload('slow'));
    const returned = vi.fn();
    client.once('error', () => {}); // Expected when the client closes its own socket.
    client.once('response', returned);
    try {
      const signal = await bounded(entered.promise, 'The upstream call never started');
      expect(signal.aborted).toBe(false);
    } finally {
      client.destroy();
    }
    await bounded(stopped.promise, 'The upstream call did not see the response disconnect');
    expect(returned).not.toHaveBeenCalled();
  } finally {
    cleanup.abort();
    await app.close();
  }
});
