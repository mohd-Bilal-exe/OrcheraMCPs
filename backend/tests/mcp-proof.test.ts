import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProofServer } from '../src/apps/mcp-proof/server.ts';

describe('MCP proof', () => {
  const server = createProofServer();
  let endpoint: URL;

  beforeAll(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing loopback port');
    endpoint = new URL(`http://127.0.0.1:${address.port}/mcp`);
  });

  afterAll(async () => {
    const closed = once(server, 'close');
    server.close();
    await closed;
  });

  it.each(['modern', 'legacy'] as const)(
    'lists and invokes echo over %s HTTP',
    async protocolEra => {
      const mode = protocolEra === 'legacy' ? 'legacy' : { pin: '2026-07-28' };
      const client = new Client(
        { name: 'orchera-proof-test', version: '0.0.0' },
        { versionNegotiation: { mode } }
      );
      try {
        await client.connect(new StreamableHTTPClientTransport(endpoint));
        const { tools } = await client.listTools();
        expect(tools.map(tool => tool.name)).toEqual(['echo']);
        const result = await client.callTool({
          name: 'echo',
          arguments: { message: 'orchera proof' },
        });
        expect(result).toMatchObject({
          content: [{ type: 'text', text: 'orchera proof' }],
          structuredContent: { message: 'orchera proof' },
        });
        const invalid = await client.callTool({
          name: 'echo',
          arguments: { message: 'x'.repeat(513) },
        });
        expect(invalid.isError).toBe(true);
      } finally {
        await client.close();
      }
    }
  );

  it('rejects a cross-origin request', async () => {
    const response = await fetch(endpoint, { headers: { origin: 'https://example.test' } });
    expect(response.status).toBe(403);
  });

  it('mounts MCP only at the exact endpoint', async () => {
    const response = await fetch(new URL('/other', endpoint));
    expect(response.status).toBe(404);
  });

  it('rejects an oversized HTTP request body', async () => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'x'.repeat(17 * 1024) }),
    });
    expect(response.status).toBe(413);
  });
});
