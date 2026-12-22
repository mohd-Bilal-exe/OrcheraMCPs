'use client';

import { StudioHelp } from './studio-help';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function ProjectMcpAccess({
  projectId,
  enabled,
  canManage,
}: {
  projectId: string;
  enabled: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [syncPending, setSyncPending] = useState(false);
  const [desired, setDesired] = useState(enabled);

  async function update(next: boolean) {
    setMessage('');
    setPending(true);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/mcp-access`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 401) {
        router.refresh();
        setMessage('Your session expired. Sign in to continue.');
        return;
      }
      if (!response.ok) {
        setMessage('Couldn’t update MCP access.');
        return;
      }
      const result = (await response.json()) as { enabled: boolean; synchronized: boolean };
      setDesired(result.enabled);
      setSyncPending(!result.synchronized);
      setMessage(result.synchronized ? '' : 'Saved. OAuth synchronization is pending.');
      router.refresh();
    } catch {
      setMessage('Couldn’t confirm the change. Refresh this page to check MCP access.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-label="MCP access"
      className="mt-6 flex flex-wrap items-center justify-between gap-4 border border-line bg-panel p-5"
    >
      <div>
        <h2 className="text-sm font-semibold">
          MCP access
          <StudioHelp topic="Project access">
            Disabling access pauses MCP requests for this project. Individual account grants still
            apply when access is enabled.
          </StudioHelp>
        </h2>
        <p className="mt-1 text-sm text-muted">
          {desired ? 'Project MCP access is enabled.' : 'Project MCP access is disabled.'}
        </p>
        {message && (
          <p className="mt-2 text-sm text-muted" role="status">
            {message}
          </p>
        )}
      </div>
      {canManage && (
        <button
          type="button"
          className="studio-button"
          disabled={pending}
          onClick={() => void update(syncPending ? desired : !desired)}
        >
          {pending
            ? 'Saving…'
            : syncPending
              ? 'Retry synchronization'
              : desired
                ? 'Disable MCP access'
                : 'Enable MCP access'}
        </button>
      )}
    </section>
  );
}
