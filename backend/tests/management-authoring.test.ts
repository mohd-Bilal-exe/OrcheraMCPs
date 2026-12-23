import { expect, it, vi } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { GraphDefinition } from '@orchera/contracts';
import { builtInNodeSpecs, createGraphNode, nodeHandles } from '@orchera/contracts';
import { registerManagement } from '../src/apps/control-plane/management.ts';
import type { AuthoringRepository } from '../src/modules/authoring/index.ts';
import { ManagementTools } from '../src/modules/management/index.ts';
import { graphSchema } from '../src/modules/graph-compiler/index.ts';
import { readHttpsTargets } from '../src/modules/https-request/index.ts';
import { buildHealthApp } from '../src/shared/health-app.ts';
import { grantKey } from '../src/shared/mcp-authorization.ts';

it('authors, reads, validates and asserts a connected graph through authenticated Management MCP', async () => {
  const projectId = '028dec92-6d83-4c33-9b9a-524534ffec75';
  const capabilityId = 'cd7300d1-cc8e-4d3f-bc30-c900901ae231';
  const actorId = 'owner';
  const origin = new URL('https://management.example.test');
  const endpoint = new URL('/mcp/management/projects/' + projectId, origin);
  const capabilities = [
    { id: capabilityId, projectId, name: 'add_numbers', title: 'Add numbers', headRevision: 0 },
  ];
  const revisions = new Map<
    number,
    NonNullable<Awaited<ReturnType<AuthoringRepository['getRevision']>>>
  >();
  const repository = {
    listCapabilities: vi.fn(async () => capabilities),
    createCapability: vi.fn(async () => capabilities[0]),
    getRevision: vi.fn<AuthoringRepository['getRevision']>(async (actor, project, id, revision) =>
      actor === actorId && project === projectId && id === capabilityId
        ? revisions.get(revision)
        : undefined
    ),
    saveRevision: vi.fn<AuthoringRepository['saveRevision']>(
      async (actor, project, id, expected, graph) => {
        if (actor !== actorId || project !== projectId || id !== capabilityId)
          return { status: 'not-found' };
        if (expected !== revisions.size) return { status: 'conflict' };
        const revision = {
          projectId,
          capabilityId,
          createdBy: actorId,
          createdAt: new Date(),
          schemaVersion: 1,
          revision: expected + 1,
          graph: { ...graph, revision: expected + 1 },
          externalMcpPinId: null,
        };
        revisions.set(revision.revision, revision);
        capabilities[0]!.headRevision = revision.revision;
        return { status: 'saved', revision };
      }
    ),
  };
  const requestReview = vi.fn(async () => true);
  const app = buildHealthApp('control');
  const targets = readHttpsTargets('GET https://example.test/weather/{city}?format=3');
  registerManagement(app, {
    origin,
    issuer: 'https://issuer.example.test',
    allowed: new Set([grantKey(projectId, 'subject')]),
    resolveMember: async () => ({ id: actorId, role: 'owner' }),
    verify: async (token, audience) =>
      token === 'fixture' && audience === endpoint.href
        ? { subject: 'subject', hasScope: true }
        : undefined,
    tools: new ManagementTools(repository, { requestReview }, targets),
  });
  const client = new Client({ name: 'graph-author-fixture', version: '1.0.0' });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { authorization: 'Bearer fixture' } },
        fetch: async (url, init) => {
          const response = await app.inject({
            method: init?.method as 'POST' | 'GET' | 'DELETE',
            url: new URL(url).pathname,
            headers: { ...Object.fromEntries(new Headers(init?.headers)), host: origin.host },
            ...(typeof init?.body === 'string' ? { payload: init.body } : {}),
          });
          const headers = new Headers();
          for (const [name, value] of Object.entries(response.headers))
            if (typeof value === 'string') headers.set(name, value);
          return new Response(response.body || null, { status: response.statusCode, headers });
        },
      })
    );
    expect(client.getInstructions()).toContain('request.parameter:id');
    expect(client.getInstructions()).toContain('"targetHandleId":"result:sum"');
    const { tools } = await client.listTools();
    expect(tools.find(tool => tool.name === 'test_tool')?.inputSchema.properties).toHaveProperty(
      'expectedOutput'
    );
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      return result;
    };
    const catalog = await call('get_node_catalog');
    expect(catalog.structuredContent).toMatchObject({
      approvedPublicGetRequests: [
        {
          config: {
            method: 'GET',
            url: 'https://example.test/weather/{city}?format=3',
            retry: 'never',
          },
          inputs: [{ id: 'parameter:city', type: 'string', required: true }],
          outputs: expect.arrayContaining([
            expect.objectContaining({ id: 'body', type: 'string' }),
          ]),
        },
      ],
      nodes: expect.arrayContaining([
        expect.objectContaining({ type: 'arithmetic', operation: 'add' }),
      ]),
    });
    for (const spec of Object.values(builtInNodeSpecs)) {
      const node = createGraphNode(spec.type, 'candidate');
      expect(await call('get_node_spec', { type: spec.type })).toMatchObject({
        structuredContent: {
          spec: { type: spec.type, operation: spec.operation },
          nodeSchema: expect.any(Object),
        },
      });
      expect(await call('resolve_node_handles', { node })).toMatchObject({
        structuredContent: nodeHandles(node),
      });
    }
    const example = graphSchema.parse((catalog.structuredContent as { example: unknown }).example);
    expect(example.edges).toHaveLength(3);
    await call('create_tool', { name: 'add_numbers', title: 'Add numbers' });
    expect(
      await call('save_draft', {
        capabilityId,
        expectedRevision: 0,
        graph: { ...example, id: capabilityId },
      })
    ).toMatchObject({ structuredContent: { revision: 1 } });
    expect(await call('list_capabilities')).toMatchObject({
      structuredContent: { capabilities: [expect.objectContaining({ headRevision: 1 })] },
    });
    const saved = { capabilityId, revision: 1 };
    expect(await call('get_draft', saved)).toMatchObject({
      structuredContent: {
        graph: {
          id: capabilityId,
          nodes: example.nodes,
          edges: example.edges,
          positions: example.positions,
        },
      },
    });
    expect(await call('validate_tool', saved)).toMatchObject({
      structuredContent: {
        valid: true,
        unusedInputs: [],
        publishable: true,
        requiresOwnerTest: false,
      },
    });
    const args = { ...saved, arguments: { left: 3, right: 4 } };
    const mismatch = await call('test_tool', { ...args, expectedOutput: { sum: 12 } });
    expect(mismatch.structuredContent).toMatchObject({ success: false, assertion: 'mismatch' });
    const trace = await call('get_execution_trace', {
      traceId: (mismatch.structuredContent as { traceId: string }).traceId,
    });
    expect(trace.structuredContent).toMatchObject({
      success: false,
      assertion: 'mismatch',
      errorCode: 'EXPECTED_OUTPUT_MISMATCH',
    });
    expect(trace.structuredContent).not.toHaveProperty('output');
    expect(trace.structuredContent).not.toHaveProperty('expectedOutput');
    expect(
      await call('request_approval', {
        ...saved,
        name: 'add_numbers',
        testTraceId: (mismatch.structuredContent as { traceId: string }).traceId,
      })
    ).toMatchObject({ isError: true });
    expect(requestReview).not.toHaveBeenCalled();
    const match = await call('test_tool', { ...args, expectedOutput: { sum: 7 } });
    expect(match.structuredContent).toMatchObject({ success: true, assertion: 'matched' });
    expect(
      await call('test_tool', { ...args, expectedOutput: { sum: 7, extra: true } })
    ).toMatchObject({ structuredContent: { success: false } });
    expect(await call('test_tool', args)).toMatchObject({ structuredContent: { success: true } });
    expect(
      await call('request_approval', {
        ...saved,
        name: 'add_numbers',
        testTraceId: (match.structuredContent as { traceId: string }).traceId,
      })
    ).toMatchObject({
      structuredContent: { status: 'review-requested' },
    });
    const weather: GraphDefinition = {
      id: capabilityId,
      revision: 2,
      schemaVersion: 1,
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
          config: { method: 'GET', url: 'https://example.test/weather/Delhi', retry: 'never' },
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
          id: 'body',
          sourceNodeId: 'request',
          sourceHandleId: 'body',
          targetNodeId: 'output',
          targetHandleId: 'result:weather',
        },
      ],
    };
    expect(
      await call('save_draft', { capabilityId, expectedRevision: 1, graph: weather })
    ).toMatchObject({ structuredContent: { revision: 2 } });
    expect(await call('validate_tool', { capabilityId, revision: 2 })).toMatchObject({
      structuredContent: {
        valid: false,
        unusedInputs: ['city'],
        issues: [
          expect.objectContaining({
            code: 'unused-input',
            nodeId: 'input',
            handleId: 'argument:city',
          }),
        ],
        publishable: false,
        requiresOwnerTest: true,
      },
    });
    expect(await call('get_draft', { capabilityId, revision: 2 })).toMatchObject({
      structuredContent: {
        handles: expect.arrayContaining([
          expect.objectContaining({ nodeId: 'request', inputs: [] }),
        ]),
        issues: expect.arrayContaining([
          expect.objectContaining({ code: 'unused-input', handleId: 'argument:city' }),
        ]),
      },
    });
    expect(
      await call('test_tool', { capabilityId, revision: 2, arguments: { city: 'Delhi' } })
    ).toMatchObject({ isError: true });
    const corrected: GraphDefinition = {
      ...weather,
      nodes: weather.nodes.map(node =>
        node.type === 'https-request'
          ? {
              ...node,
              config: { ...node.config, url: 'https://example.test/weather/{city}?format=3' },
            }
          : node
      ),
      edges: [
        ...weather.edges,
        {
          id: 'city',
          sourceNodeId: 'input',
          sourceHandleId: 'argument:city',
          targetNodeId: 'request',
          targetHandleId: 'parameter:city',
        },
      ],
    };
    expect(
      await call('apply_graph_patch', {
        capabilityId,
        expectedRevision: 2,
        operations: [
          { op: 'upsert_node', node: corrected.nodes.find(node => node.type === 'https-request') },
          { op: 'upsert_edge', edge: corrected.edges.at(-1) },
          {
            op: 'set_canvas_ports',
            nodeId: 'request',
            ports: { inputs: [{ id: 'parameter:city', label: 'City' }], outputs: [] },
          },
        ],
      })
    ).toMatchObject({ structuredContent: { revision: 3 } });
    expect(await call('get_draft', { capabilityId, revision: 3 })).toMatchObject({
      structuredContent: {
        handles: expect.arrayContaining([
          expect.objectContaining({
            nodeId: 'request',
            inputs: [{ id: 'parameter:city', type: 'string', required: true }],
          }),
        ]),
        issues: [],
        graph: { canvasPorts: { request: { inputs: [{ id: 'parameter:city', label: 'City' }] } } },
      },
    });
    expect(await call('validate_tool', { capabilityId, revision: 3 })).toMatchObject({
      structuredContent: {
        valid: true,
        unusedInputs: [],
        publishable: true,
        requiresOwnerTest: true,
      },
    });
    expect(
      await call('test_tool', { capabilityId, revision: 3, arguments: { city: 'Delhi' } })
    ).toMatchObject({
      isError: true,
      structuredContent: { error: expect.stringContaining('owner-confirmed test') },
    });
    const unauthorized = await app.inject({
      method: 'POST',
      url: endpoint.pathname.replace(projectId, capabilityId),
      headers: {
        host: origin.host,
        authorization: 'Bearer fixture',
        accept: 'application/json, text/event-stream',
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_draft', arguments: saved },
      },
    });
    expect(unauthorized.statusCode).toBe(401);

    const structuredSchema = {
      type: 'object',
      properties: { data: { type: 'object' } },
      required: ['data'],
      additionalProperties: false,
    } as const;
    const structured: GraphDefinition = {
      id: capabilityId,
      revision: 3,
      schemaVersion: 1,
      nodes: [
        {
          id: 'input',
          type: 'tool-input',
          specVersion: 1,
          operation: 'arguments',
          config: { schema: structuredSchema },
        },
        {
          id: 'output',
          type: 'tool-output',
          specVersion: 1,
          operation: 'result',
          config: { schema: structuredSchema },
        },
      ],
      edges: [
        {
          id: 'data',
          sourceNodeId: 'input',
          sourceHandleId: 'argument:data',
          targetNodeId: 'output',
          targetHandleId: 'result:data',
        },
      ],
    };
    expect(
      await call('save_draft', { capabilityId, expectedRevision: 3, graph: structured })
    ).toMatchObject({ structuredContent: { revision: 4 } });
    const data = { entries: [{ id: 2, active: true }] };
    const nested = { capabilityId, revision: 4, arguments: { data } };
    expect(
      await call('test_tool', { ...nested, expectedOutput: { data }, returnOutput: true })
    ).toMatchObject({
      structuredContent: { success: true, assertion: 'matched', output: { data } },
    });
    expect(
      await call('test_tool', {
        ...nested,
        expectedOutput: { data: { entries: [{ id: 1, active: true }] } },
      })
    ).toMatchObject({ structuredContent: { success: false, assertion: 'mismatch' } });
  } finally {
    await client.close();
    await app.close();
  }
});
