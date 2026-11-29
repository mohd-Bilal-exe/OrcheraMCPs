import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { createServer } from 'node:http';
import { z } from 'zod';

export function createProofServer() {
  const handler = toNodeHandler(
    createMcpHandler(() => {
      const server = new McpServer({ name: 'orchera-mcp-proof', version: '0.1.0' });
      server.registerTool(
        'echo',
        {
          title: 'Echo',
          description: 'Return the supplied synthetic message.',
          inputSchema: z.object({ message: z.string().min(1).max(512) }).strict(),
          outputSchema: z.object({ message: z.string() }).strict(),
          annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async ({ message }) => ({
          content: [{ type: 'text', text: message }],
          structuredContent: { message },
        })
      );
      return server;
    }),
    { maxRequestBodySize: 16 * 1024 }
  );

  return createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, (request, response) => {
    const host = request.headers.host;
    const origin = request.headers.origin;
    const port = request.socket.localPort;
    if (
      (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) ||
      (origin !== undefined && origin !== `http://${host}`)
    ) {
      response.writeHead(403).end();
      return;
    }
    if (request.url !== '/mcp' || request.method === undefined) {
      response.writeHead(404).end();
      return;
    }
    // The SDK models present method and URL fields as non-undefined.
    const mcpRequest = Object.assign(request, { method: request.method, url: request.url });
    void handler(mcpRequest, response).catch(() => {
      if (response.headersSent) {
        response.destroy();
      } else {
        response.writeHead(500).end();
      }
    });
  });
}
