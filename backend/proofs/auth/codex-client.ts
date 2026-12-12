import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export const codexClientId = 'https://chatgpt.com/oauth/codex/client.json';

export async function invokeWithCodex(
  binary: string,
  resource: string,
  completeAuthorization: (url: URL) => Promise<void>
) {
  const directory = await mkdtemp(join(tmpdir(), 'orchera-codex-oauth-'));
  try {
    await writeFile(
      join(directory, 'config.toml'),
      `mcp_oauth_credentials_store = "file"\ncheck_for_update_on_startup = false\n[mcp_servers.orchera]\nurl = ${JSON.stringify(resource)}\n`
    );
    const child = spawn(binary, ['app-server', '--listen', 'stdio://'], {
      cwd: directory,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        CODEX_HOME: directory,
        OPENAI_BASE_URL: new URL('/v1', resource).href,
      },
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      signal: AbortSignal.timeout(45_000),
    });
    const exited = once(child, 'close');
    // Drain the child lifecycle even if an RPC call fails or reaches the timeout.
    void exited.catch(() => {});
    const output = createInterface({ input: child.stdout });
    const lines = output[Symbol.asyncIterator]();
    type Message = {
      id?: number;
      method?: string;
      params?: { loginId?: string; success?: boolean };
      error?: { code?: number };
      result?: unknown;
    };
    let id = 0;
    async function receive(predicate: (message: Message) => boolean) {
      for (;;) {
        const line = await lines.next();
        if (line.done) throw new Error('Codex app-server closed during the OAuth exercise');
        const message = JSON.parse(line.value) as Message;
        if (predicate(message)) return message;
      }
    }
    async function request<T>(method: string, params: unknown) {
      const requestId = ++id;
      child.stdin.write(`${JSON.stringify({ id: requestId, method, params })}\n`);
      const reply = await receive(message => message.id === requestId);
      if (reply.error) throw new Error(`Codex ${method} returned RPC error ${reply.error.code}`);
      return reply.result as T;
    }
    try {
      await request('initialize', {
        clientInfo: { name: 'orchera_auth_proof', version: '1.0.0' },
        capabilities: { experimentalApi: true },
      });
      child.stdin.write('{"method":"initialized"}\n');
      const login = await request<{ authorizationUrl: string; loginId: string }>(
        'mcpServer/oauth/login',
        { name: 'orchera' }
      );
      await completeAuthorization(new URL(login.authorizationUrl));
      const completed = await receive(
        message =>
          message.method === 'mcpServer/oauthLogin/completed' &&
          message.params?.loginId === login.loginId
      );
      assert.equal(completed.params?.success, true, 'Codex did not complete OAuth');
      const { thread } = await request<{ thread: { id: string } }>('thread/start', {
        cwd: directory,
        ephemeral: true,
      });
      const status = await request<{ data: { name: string; tools: Record<string, unknown> }[] }>(
        'mcpServerStatus/list',
        { serverName: 'orchera', threadId: thread.id, detail: 'toolsAndAuthOnly' }
      );
      assert.ok(status.data.some(server => server.name === 'orchera' && server.tools.staging_add));
      const result = await request<{ structuredContent?: unknown; isError?: boolean }>(
        'mcpServer/tool/call',
        {
          threadId: thread.id,
          server: 'orchera',
          tool: 'staging_add',
          arguments: { left: 4, right: 2 },
        }
      );
      assert.notEqual(result.isError, true);
      assert.deepEqual(result.structuredContent, { sum: 6 });
    } finally {
      output.close();
      if (child.exitCode === null) child.kill();
      await exited.catch(() => {});
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
