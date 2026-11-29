import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';

interface ProtectedProof {
  resource: URL;
  issuer: URL;
  scope: string;
  verify(token: string): Promise<'authorized' | 'invalid_token' | 'insufficient_scope'>;
}

export function createProofServer(protection?: ProtectedProof) {
  const metadataPath =
    protection && '/.well-known/oauth-protected-resource' + protection.resource.pathname;
  const metadataUrl = protection && new URL(metadataPath!, protection.resource.origin).href;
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

  async function serve(request: IncomingMessage, response: ServerResponse) {
    const host = request.headers.host;
    const origin = request.headers.origin;
    const port = request.socket.localPort;
    const validHost = protection
      ? host === protection.resource.host
      : host === `127.0.0.1:${port}` || host === `localhost:${port}`;
    if (
      !validHost ||
      (origin !== undefined && origin !== (protection?.resource.origin ?? `http://${host}`))
    ) {
      response.writeHead(403).end();
      return;
    }
    if (protection && request.url === metadataPath && request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          resource: protection.resource.href,
          authorization_servers: [protection.issuer.href],
          scopes_supported: [protection.scope],
          bearer_methods_supported: ['header'],
        })
      );
      return;
    }
    if (request.url !== '/mcp' || request.method === undefined) {
      response.writeHead(404).end();
      return;
    }
    if (protection) {
      const token = /^Bearer ([\w.-]+)$/i.exec(request.headers.authorization ?? '')?.[1];
      const status = token ? await protection.verify(token) : 'invalid_token';
      if (status !== 'authorized') {
        const parameters = [`resource_metadata="${metadataUrl}"`, `scope="${protection.scope}"`];
        if (token) parameters.push(`error="${status}"`);
        response
          .writeHead(status === 'insufficient_scope' ? 403 : 401, {
            'WWW-Authenticate': 'Bearer ' + parameters.join(', '),
          })
          .end();
        return;
      }
    }
    // The SDK models present method and URL fields as non-undefined.
    await handler(Object.assign(request, { method: request.method, url: request.url }), response);
  }

  return createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, (request, response) => {
    void serve(request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    });
  });
}
