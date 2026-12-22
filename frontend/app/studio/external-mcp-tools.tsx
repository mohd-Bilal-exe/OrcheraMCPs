'use client';

import { StudioHelp } from './studio-help';
import { useState, type FormEvent } from 'react';

interface DiscoveredTool {
  name: string;
  description: string;
  fingerprint: string;
  inputSchema: unknown;
  outputSchema?: unknown;
}

const errorMessages: Readonly<Record<string, string>> = {
  PROJECT_OWNER_REQUIRED: 'Only a project owner can manage external tools.',
  TARGET_NOT_APPROVED: 'This server is no longer approved for the project.',
  TOOL_NOT_APPROVED: 'This tool is no longer approved for the project.',
  SCHEMA_CHANGED: 'The tool changed. Discover it again to review the current schema.',
  CREDENTIAL_UNAVAILABLE: 'The server credential is unavailable. Check its configuration.',
  INVALID_ARGUMENTS: 'The arguments do not match the tool’s input schema.',
  BUSY: 'External tools are busy. Try again in a moment.',
  UPSTREAM_TIMEOUT: 'The external server took too long to respond.',
};

async function post<T>(path: string, body: object, callingTool = false): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401) throw new Error('Your session expired. Sign in to continue.');
  if (!response.ok) {
    if (callingTool && response.status >= 500) {
      throw new Error(
        'The call outcome couldn’t be confirmed. Check the external server before retrying.'
      );
    }
    const failure: { error?: string } | null = await response.json().catch(() => null);
    const code = failure?.error ?? '';
    throw new Error(
      Object.hasOwn(errorMessages, code)
        ? errorMessages[code]
        : 'The external tool request failed. Check the approved server and try again.'
    );
  }
  return response.json() as Promise<T>;
}

export function ExternalMcpTools({
  projectId,
  urls,
  choosePin,
}: {
  projectId: string;
  urls: string[];
  choosePin: (id: string) => void;
}) {
  const [url, setUrl] = useState('');
  const [discovered, setDiscovered] = useState<DiscoveredTool[] | null>(null);
  const [selected, setSelected] = useState('');
  const [pinId, setPinId] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'discover' | 'pin' | 'test' | null>(null);
  const tool = discovered?.find(item => item.fingerprint === selected);
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/external-mcp`;
  const activeUrl = urls.includes(url) ? url : '';

  function resetSelection(fingerprint = '') {
    setSelected(fingerprint);
    setPinId('');
    setResult('');
    setError('');
  }

  async function run(
    action: NonNullable<typeof pending>,
    operation: () => Promise<void>,
    fallback: string
  ) {
    if (pending) return;
    setPending(action);
    setError('');
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error && cause.name === 'Error' ? cause.message : fallback);
    } finally {
      setPending(null);
    }
  }

  async function discover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeUrl || pending) return;
    setDiscovered(null);
    resetSelection();
    await run(
      'discover',
      async () => {
        const { tools } = await post<{ tools: DiscoveredTool[] }>(endpoint + '/discover', {
          url: activeUrl,
        });
        const counts = new Map<string, number>();
        for (const item of tools) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
        const unique = tools.filter(item => counts.get(item.name) === 1);
        setDiscovered(unique);
        setSelected(unique[0]?.fingerprint ?? '');
        if (unique.length !== tools.length) setError('Tools with duplicate names are unavailable.');
      },
      'Discovery couldn’t be confirmed. Try again.'
    );
  }

  const selection =
    tool && activeUrl
      ? { url: activeUrl, name: tool.name, fingerprint: tool.fingerprint }
      : undefined;

  function pin() {
    if (!selection) return;
    void run(
      'pin',
      async () => {
        const saved = await post<{ id: string }>(endpoint + '/pins', selection);
        setPinId(saved.id);
      },
      'Pin creation couldn’t be confirmed. Rediscover the tool before retrying.'
    );
  }

  function test(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection || pending) return;
    setResult('');
    let args: unknown;
    try {
      args = JSON.parse(String(new FormData(event.currentTarget).get('arguments')));
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error();
    } catch {
      setError('Enter a JSON object for the tool arguments.');
      return;
    }
    if (
      !window.confirm(
        `Call ${selection.name} on ${selection.url}? The external tool may make changes.`
      )
    )
      return;
    void run(
      'test',
      async () => {
        const output = await post<unknown>(
          endpoint + '/test',
          { ...selection, arguments: args, confirm: true },
          true
        );
        setResult(JSON.stringify(output, null, 2));
      },
      'The call outcome couldn’t be confirmed. Check the external server before retrying.'
    );
  }

  return (
    <section
      className="mt-9 min-w-0 border-t border-line pt-6"
      aria-labelledby="external-tools-title"
    >
      <h2 id="external-tools-title" className="text-xl font-semibold tracking-tight">
        <StudioHelp topic="External tools">
          Connect an approved upstream MCP server and select a tool to use in this project.
        </StudioHelp>
        External MCP tools
      </h2>
      {urls.length === 0 ? (
        <p className="mt-2 text-sm text-muted">
          Approve an external MCP server for this project to discover its tools.
        </p>
      ) : (
        <div className="mt-4 grid gap-4" aria-busy={Boolean(pending)}>
          <form onSubmit={discover} className="flex flex-wrap items-end gap-3">
            <label className="grid min-w-0 flex-[1_1_19rem] max-w-xl gap-2 text-sm">
              Approved server
              <select
                className="studio-field font-mono"
                value={activeUrl}
                disabled={Boolean(pending)}
                required
                onChange={event => {
                  setUrl(event.target.value);
                  setDiscovered(null);
                  resetSelection();
                }}
              >
                <option value="">Choose a server</option>
                {urls.map(item => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <button
              className="studio-button"
              type="submit"
              disabled={!activeUrl || Boolean(pending)}
            >
              {pending === 'discover' ? 'Discovering…' : 'Discover tools'}
            </button>
          </form>
          {activeUrl && discovered?.length === 0 && (
            <p role="status" className="text-sm text-muted">
              The server returned no approved tools with unique names.
            </p>
          )}
          {tool && selection && (
            <div className="grid min-w-0 border border-line bg-panel lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="grid min-w-0 content-start gap-3 p-4 sm:p-5">
                <label className="grid min-w-0 gap-2 text-sm">
                  External tool
                  <select
                    className="studio-field font-mono"
                    value={selected}
                    disabled={Boolean(pending)}
                    onChange={event => resetSelection(event.target.value)}
                  >
                    {discovered?.map(item => (
                      <option key={item.fingerprint} value={item.fingerprint}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                {tool.description && (
                  <p className="whitespace-pre-wrap break-words text-sm text-muted">
                    {tool.description}
                  </p>
                )}
                <ToolSchema title="Input schema" value={tool.inputSchema} />
                {tool.outputSchema !== undefined && (
                  <ToolSchema title="Output schema" value={tool.outputSchema} />
                )}
                <button
                  type="button"
                  className="studio-button"
                  disabled={Boolean(pending) || Boolean(pinId)}
                  onClick={pin}
                >
                  {pending === 'pin' ? 'Pinning…' : pinId ? 'Tool pinned' : 'Pin tool'}
                </button>
                {pinId && (
                  <div className="grid gap-2 text-sm">
                    <p role="status">
                      Pin ID <code className="break-all font-mono">{pinId}</code>
                    </p>
                    <button
                      type="button"
                      className="studio-button"
                      onClick={() => choosePin(pinId)}
                    >
                      Use for direct re-export
                    </button>
                  </div>
                )}
              </div>
              <form
                key={tool.fingerprint}
                onSubmit={test}
                className="grid min-w-0 content-start gap-3 border-t border-line p-4 sm:p-5 lg:border-l lg:border-t-0"
              >
                <label className="grid min-w-0 gap-2 text-sm">
                  Test arguments (JSON)
                  <textarea
                    name="arguments"
                    defaultValue="{}"
                    className="studio-field min-h-28 py-2 font-mono"
                    spellCheck={false}
                    disabled={Boolean(pending)}
                  />
                </label>
                <button className="studio-action" type="submit" disabled={Boolean(pending)}>
                  {pending === 'test' ? 'Testing…' : 'Test external tool'}
                </button>
                {result && (
                  <div role="status" className="min-w-0">
                    <p className="mb-2 text-sm">Test result</p>
                    <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words border border-line bg-deep p-3 text-xs">
                      {result}
                    </pre>
                  </div>
                )}
              </form>
            </div>
          )}
          {error && (
            <p className="text-sm text-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function ToolSchema({ title, value }: { title: string; value: unknown }) {
  return (
    <details className="min-w-0 border-t border-line pt-2 text-sm">
      <summary className="cursor-pointer focus-visible:outline-2 focus-visible:outline-accent">
        {title}
      </summary>
      <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words border border-line bg-deep p-3 text-xs">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}
