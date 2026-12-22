'use client';

import { StudioHelp } from '../studio-help';
import { useState, type FormEvent } from 'react';
import type { Capability, DeploymentRead } from '../data';
import { DeploymentPanel } from './deployment-panel';

export function ExternalDraft({
  capability,
  projectId,
  showMcpLinks,
  pinId,
  revision,
  deployment,
}: {
  capability: Capability;
  projectId: string;
  showMcpLinks: boolean;
  pinId: string;
  revision: number;
  deployment: DeploymentRead;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [output, setOutput] = useState('');
  const capabilityPath = `/api/projects/${encodeURIComponent(projectId)}/capabilities/${encodeURIComponent(capability.id)}`;

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError('');
    setOutput('');
    const text = String(new FormData(event.currentTarget).get('arguments'));
    let args: unknown;
    try {
      args = JSON.parse(text);
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error();
    } catch {
      setError('Enter a JSON object for the tool arguments.');
      return;
    }
    if (!window.confirm(`Call external tool pin ${pinId} for revision ${revision}?`)) return;
    setPending(true);
    try {
      const response = await fetch(`${capabilityPath}/revisions/${revision}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ arguments: args, allowExternalMcp: true }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        const result = (await response.json()) as { output: unknown };
        setOutput(JSON.stringify(result.output, null, 2));
      } else if (response.status === 409) {
        setError(
          'The upstream schema or credential changed. Check the configured credential or verify a new pin.'
        );
      } else if (response.status === 403) {
        setError('This call requires a project owner and an approved upstream tool.');
      } else {
        setError('The external tool test failed. Check the saved pin and tool arguments.');
      }
    } catch {
      setError('The draft run couldn’t be confirmed.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid max-w-2xl gap-5">
      <div>
        <h1 className="break-words text-3xl font-semibold tracking-tight">
          {capability.title}
          <StudioHelp topic="External capability">
            This draft references a pinned external tool. Testing sends the supplied arguments to
            that tool. Review the result before approving the revision.
          </StudioHelp>
        </h1>
        <p className="studio-meta mt-2 text-muted">Direct re-export draft · r{revision}</p>
      </div>
      <form
        className="grid gap-4 border border-line bg-panel p-5"
        onSubmit={run}
        aria-busy={pending}
      >
        <p className="text-sm text-muted">
          Tool pin <code className="break-all text-foreground">{pinId}</code>
        </p>
        <label className="grid gap-2 text-sm">
          Test arguments (JSON)
          <textarea
            name="arguments"
            className="studio-field min-h-28 py-2 font-mono"
            defaultValue="{}"
            spellCheck={false}
          />
        </label>
        <button type="submit" className="studio-action justify-self-start" disabled={pending}>
          {pending ? 'Running…' : 'Test saved revision'}
        </button>
        {error && (
          <p role="alert" className="text-sm text-error">
            {error}
          </p>
        )}
        <div aria-live="polite">
          {output && (
            <pre className="whitespace-pre-wrap break-words border border-line bg-deep p-3 text-xs">
              {output}
            </pre>
          )}
        </div>
      </form>
      <DeploymentPanel
        projectId={showMcpLinks ? projectId : undefined}
        key={`${capability.name}:${revision}`}
        draftName={capability.name}
        revision={revision}
        endpoint={capabilityPath + '/deployments'}
        initial={deployment}
      />
    </div>
  );
}
