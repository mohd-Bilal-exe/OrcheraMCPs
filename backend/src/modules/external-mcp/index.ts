import { createHash } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { fromJsonSchema, Tool } from '@modelcontextprotocol/client';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv';
import { parseHttpsTarget } from '@orchera/contracts';
import { z } from 'zod';
import type { CredentialVault } from '../credential-vault/index.ts';
import {
  pinnedHttpsRequest,
  readHttpsBody,
  resolvePublicAddress,
} from '../../shared/outbound-https.ts';
export { ExternalMcpPins } from './pins.ts';
import type { ToolPin } from './pins.ts';
import type { ProjectConnections } from '../project-connections/index.ts';

const targetUrl = z.string().refine(value => Boolean(parseHttpsTarget(value)), 'Invalid HTTPS URL');
const toolName = z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/);
const targetSchema = z.strictObject({
  projectId: z.uuid().transform(value => value.toLowerCase()),
  url: targetUrl,
  tools: z.array(toolName).min(1).max(32),
  credentialId: z
    .uuid()
    .transform(value => value.toLowerCase())
    .optional(),
});
export const discoveryInput = z.strictObject({ url: targetUrl });
export const toolPinInput = discoveryInput.extend({
  name: toolName,
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
});
export const pinnedTestInput = z.strictObject({
  arguments: z.record(z.string(), z.json()),
  confirm: z.literal(true),
});
export const toolTestInput = toolPinInput.extend(pinnedTestInput.shape);
type Target = {
  tools: ReadonlySet<string>;
  credentialId?: string | undefined;
  connectionId?: string | undefined;
};
export interface PublishedExternalAccess {
  liveCheck: () => Promise<boolean>;
  resolveBearer: (
    connectionId: string,
    credentialId: string,
    destination: URL
  ) => Promise<string | undefined>;
}

export function readExternalMcpTargets(value: string | undefined) {
  try {
    const config = z
      .array(targetSchema)
      .max(128)
      .parse(value?.trim() ? JSON.parse(value) : []);
    const approved = new Map<string, Target>();
    for (const { projectId, url, tools, credentialId } of config) {
      const key = `${projectId} ${url}`;
      if (approved.has(key)) throw new Error();
      approved.set(key, { tools: new Set(tools), credentialId });
    }
    return approved;
  } catch {
    throw new Error(
      'EXTERNAL_MCP_TARGETS must contain unique project and URL entries with approved tool names'
    );
  }
}

export class ExternalMcpError extends Error {
  readonly code:
    | 'TARGET_NOT_APPROVED'
    | 'TOOL_NOT_APPROVED'
    | 'SCHEMA_CHANGED'
    | 'CREDENTIAL_UNAVAILABLE'
    | 'INVALID_ARGUMENTS'
    | 'UPSTREAM_FAILED'
    | 'UPSTREAM_TIMEOUT'
    | 'BUSY';

  constructor(code: ExternalMcpError['code']) {
    super(code);
    this.code = code;
  }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, child]) => [key, canonical(child)])
  );
}

function pin(url: string, tool: Tool, credentialId?: string) {
  const description = tool.description ?? '';
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify(
        canonical({
          url,
          credentialId,
          name: tool.name,
          description,
          inputSchema: tool.inputSchema,
          outputSchema: tool.outputSchema,
          annotations: tool.annotations,
        })
      )
    )
    .digest('hex');
  return {
    name: tool.name,
    description,
    inputSchema: tool.inputSchema,
    ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
    fingerprint,
  };
}
export type ExternalToolSnapshot = ReturnType<typeof pin>;

const unsafeSchemaKeys = new Set([
  '$id',
  '$ref',
  '$dynamicRef',
  '$recursiveRef',
  '$anchor',
  '$dynamicAnchor',
  'pattern',
  'patternProperties',
  'format',
  'uniqueItems',
  '__proto__',
  'prototype',
  'constructor',
]);

function assertBoundedJson(value: unknown, schema = false, depth = 0, token?: string): void {
  if (depth > 24) throw new ExternalMcpError('UPSTREAM_FAILED');
  if (token && typeof value === 'string' && value.includes(token)) {
    throw new ExternalMcpError('UPSTREAM_FAILED');
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (schema && unsafeSchemaKeys.has(key)) throw new ExternalMcpError('UPSTREAM_FAILED');
      if (token && key.includes(token)) throw new ExternalMcpError('UPSTREAM_FAILED');
      assertBoundedJson(child, schema, depth + 1, token);
    }
  }
}

function assertSafeToolSchemas(payload: unknown) {
  if (typeof payload !== 'object' || !payload || !('result' in payload)) return;
  const { result } = payload;
  if (typeof result !== 'object' || !result || !('tools' in result) || !Array.isArray(result.tools))
    return;
  for (const tool of result.tools as unknown[]) {
    if (typeof tool !== 'object' || !tool) continue;
    if ('inputSchema' in tool) assertBoundedJson(tool.inputSchema, true);
    if ('outputSchema' in tool) assertBoundedJson(tool.outputSchema, true);
  }
}

function boundedFetch(
  endpoint: URL,
  address: string,
  deadline: AbortSignal,
  authorize?: () => Promise<string | undefined>
) {
  let posts = 0;
  let toolCallSent = false;
  let remainingBytes = 128 * 1024;
  return async (url: string | URL, init?: RequestInit) => {
    if (String(url) !== endpoint.href) throw new ExternalMcpError('TARGET_NOT_APPROVED');
    // This slice handles finite JSON exchanges and does not subscribe to a server stream.
    if (init?.method === 'GET' || init?.method === 'DELETE')
      return new Response(null, { status: 405 });
    if (
      init?.method !== 'POST' ||
      typeof init.body !== 'string' ||
      Buffer.byteLength(init.body) > 32 * 1024 ||
      ++posts > 12
    ) {
      throw new ExternalMcpError('UPSTREAM_FAILED');
    }
    const message = JSON.parse(init.body) as { method?: string };
    if (message.method === 'tools/call') {
      if (toolCallSent) throw new ExternalMcpError('UPSTREAM_FAILED');
      toolCallSent = true;
    }
    const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
    const sdkHeaders = new Headers(init.headers);
    const headers = new Headers({
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
    });
    const version = sdkHeaders.get('mcp-protocol-version');
    if (version) headers.set('mcp-protocol-version', version);
    const token = await authorize?.();
    if (token) headers.set('authorization', `Bearer ${token}`);
    return pinnedHttpsRequest(
      endpoint,
      address,
      'POST',
      signal,
      Object.fromEntries(headers),
      init.body,
      async response => {
        const status = response.statusCode ?? 0;
        if (status === 202 || status === 204) {
          response.destroy();
          return new Response(null, { status });
        }
        const contentType = response.headers['content-type'] ?? '';
        if (
          status !== 200 ||
          contentType.split(';')[0]?.trim().toLowerCase() !== 'application/json'
        ) {
          response.destroy();
          throw new ExternalMcpError('UPSTREAM_FAILED');
        }
        const body = await readHttpsBody(response, remainingBytes);
        remainingBytes -= body.length;
        const payload: unknown = JSON.parse(body.toString('utf8'));
        assertBoundedJson(payload, false, 0, token);
        if (message.method === 'tools/list') assertSafeToolSchemas(payload);
        if (response.headers['mcp-session-id'] !== undefined)
          throw new ExternalMcpError('UPSTREAM_FAILED');
        return new Response(Uint8Array.from(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    );
  };
}

export class ExternalMcp {
  private readonly targets: ReturnType<typeof readExternalMcpTargets>;
  private readonly vault: Pick<CredentialVault, 'resolveBearer'> | undefined;
  private active = 0;
  private readonly connections: ProjectConnections | undefined;

  constructor(
    targets: ReturnType<typeof readExternalMcpTargets>,
    vault?: Pick<CredentialVault, 'resolveBearer'>,
    connections?: ProjectConnections
  ) {
    this.targets = targets;
    this.vault = vault;
    this.connections = connections;
  }

  async listTargets(projectId: string) {
    const prefix = projectId.toLowerCase() + ' ';
    const legacy = [...this.targets.keys()]
      .filter(key => key.startsWith(prefix))
      .map(key => key.slice(prefix.length));
    if (!this.connections) return legacy.sort();
    const available = await this.connections.externalUrls(projectId);
    const legacyFallback = await Promise.all(
      legacy.map(async url =>
        (await this.connections!.externalKnown(projectId, url)) ? undefined : url
      )
    );
    return [...new Set([...available, ...legacyFallback.filter(url => url !== undefined)])].sort();
  }

  private async resolveTarget(projectId: string, url: string): Promise<Target | undefined> {
    const connection = await this.connections?.externalTarget(projectId, url);
    if (connection)
      return {
        tools: new Set(connection.operations),
        credentialId: connection.credentialId ?? undefined,
        connectionId: connection.id,
      };
    if (await this.connections?.externalKnown(projectId, url)) return;
    return this.targets.get(`${projectId.toLowerCase()} ${url}`);
  }

  discover(projectId: string, url: string, signal: AbortSignal, actor?: string) {
    return this.withClient(
      projectId,
      url,
      signal,
      async (client, target, deadline) => {
        const result = await client.listTools(undefined, { signal: deadline });
        return result.tools
          .filter(tool => target.tools.has(tool.name))
          .map(tool => pin(url, tool, target.credentialId));
      },
      actor
    );
  }

  pin(projectId: string, input: z.infer<typeof toolPinInput>, signal: AbortSignal, actor: string) {
    return this.withClient(
      projectId,
      input.url,
      signal,
      async (client, target, deadline, validator) => {
        const { snapshot, schema } = await this.checkedTool(client, target, input, deadline);
        validator.getValidator(schema);
        return { snapshot, credentialId: target.credentialId };
      },
      actor,
      input.name
    );
  }

  test(
    projectId: string,
    input: z.infer<typeof toolTestInput>,
    signal: AbortSignal,
    actor?: string,
    credentialId?: string | null,
    published?: PublishedExternalAccess
  ) {
    return this.withClient(
      projectId,
      input.url,
      signal,
      async (client, target, deadline, validator) => {
        const { schema } = await this.checkedTool(client, target, input, deadline);
        const validation = validator.getValidator(schema)(input.arguments);
        if (!validation.valid) throw new ExternalMcpError('INVALID_ARGUMENTS');
        const invoked = await client.callTool(
          { name: input.name, arguments: input.arguments },
          { signal: deadline }
        );
        if (invoked.isError) throw new ExternalMcpError('UPSTREAM_FAILED');
        if (target.credentialId) return { success: true as const };
        return {
          text: invoked.content.flatMap(item => (item.type === 'text' ? [item.text] : [])),
          ...(invoked.structuredContent ? { data: invoked.structuredContent } : {}),
        };
      },
      actor,
      input.name,
      credentialId,
      published
    );
  }

  testPinned(
    actor: string,
    projectId: string,
    pin: Pick<ToolPin, 'url' | 'snapshot' | 'credentialId'>,
    input: z.infer<typeof pinnedTestInput>,
    signal: AbortSignal,
    published?: PublishedExternalAccess
  ) {
    const { name, fingerprint } = pin.snapshot;
    return this.test(
      projectId,
      { ...input, url: pin.url, name, fingerprint },
      signal,
      actor,
      pin.credentialId,
      published
    );
  }

  isTargetApproved(projectId: string, url: string, name: string, credentialId: string | null) {
    if (this.connections)
      return this.resolveTarget(projectId, url).then(target =>
        Boolean(target && target.tools.has(name) && (target.credentialId ?? null) === credentialId)
      );
    const target = this.targets.get(`${projectId.toLowerCase()} ${url}`);
    return !!target && target.tools.has(name) && (target.credentialId ?? null) === credentialId;
  }

  private async checkedTool(
    client: Client,
    target: Target,
    input: z.infer<typeof toolPinInput>,
    signal: AbortSignal
  ) {
    const result = await client.listTools(undefined, { signal });
    const matches = result.tools.filter(tool => tool.name === input.name);
    const tool = matches[0];
    if (matches.length !== 1 || !tool) throw new ExternalMcpError('SCHEMA_CHANGED');
    const snapshot = pin(input.url, tool, target.credentialId);
    if (snapshot.fingerprint !== input.fingerprint) throw new ExternalMcpError('SCHEMA_CHANGED');
    // The MCP wire type permits any JSON keywords. Ajv validates the schema at compilation.
    const schema = tool.inputSchema as Parameters<typeof fromJsonSchema>[0];
    return { schema, snapshot };
  }

  private async withClient<T>(
    projectId: string,
    url: string,
    signal: AbortSignal,
    run: (
      client: Client,
      target: Target,
      deadline: AbortSignal,
      validator: AjvJsonSchemaValidator
    ) => Promise<T>,
    actor?: string,
    name?: string,
    credentialId?: string | null,
    published?: PublishedExternalAccess
  ) {
    const endpoint = parseHttpsTarget(url);
    const target = await this.resolveTarget(projectId, url);
    if (!endpoint || !target) throw new ExternalMcpError('TARGET_NOT_APPROVED');
    if (name && !target.tools.has(name)) throw new ExternalMcpError('TOOL_NOT_APPROVED');
    if (credentialId !== undefined && (target.credentialId ?? null) !== credentialId) {
      throw new ExternalMcpError('SCHEMA_CHANGED');
    }
    if (this.active >= 8) throw new ExternalMcpError('BUSY');
    this.active++;
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(5_000)]);
    const validator = new AjvJsonSchemaValidator();
    const client = new Client(
      { name: 'orchera-hub', version: '0.0.0' },
      {
        versionNegotiation: { mode: 'legacy' },
        jsonSchemaValidator: validator,
      }
    );
    try {
      const { credentialId } = target;
      const authorize =
        credentialId || this.connections || published
          ? async () => {
              deadline.throwIfAborted();
              const current = await this.resolveTarget(projectId, url);
              if (
                !current ||
                current.credentialId !== credentialId ||
                current.connectionId !== target.connectionId ||
                current.tools.size !== target.tools.size ||
                [...target.tools].some(tool => !current.tools.has(tool)) ||
                (published && !(await published.liveCheck()))
              )
                throw new ExternalMcpError('TARGET_NOT_APPROVED');
              if (!credentialId) return;
              const token =
                published && target.connectionId
                  ? await published.resolveBearer(target.connectionId, credentialId, endpoint)
                  : !published &&
                    actor &&
                    (await this.vault?.resolveBearer(actor, projectId, credentialId, endpoint));
              if (!token) throw new ExternalMcpError('CREDENTIAL_UNAVAILABLE');
              return token;
            }
          : undefined;
      const address = await resolvePublicAddress(endpoint.hostname, deadline);
      await client.connect(
        new StreamableHTTPClientTransport(endpoint, {
          fetch: boundedFetch(endpoint, address, deadline, authorize),
          reconnectionOptions: {
            maxRetries: 0,
            initialReconnectionDelay: 0,
            maxReconnectionDelay: 0,
            reconnectionDelayGrowFactor: 1,
          },
        })
      );
      return await run(client, target, deadline, validator);
    } catch (error) {
      if (deadline.aborted) throw new ExternalMcpError('UPSTREAM_TIMEOUT');
      if (error instanceof ExternalMcpError) throw error;
      throw new ExternalMcpError('UPSTREAM_FAILED');
    } finally {
      try {
        await client.close();
      } finally {
        this.active--;
      }
    }
  }
}
