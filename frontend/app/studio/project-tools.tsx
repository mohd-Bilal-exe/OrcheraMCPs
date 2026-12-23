'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Collection } from './collection';
import { CreateItem } from './create-item';
import type { Capability } from './data';
import { ExternalMcpTools } from './external-mcp-tools';

export function ProjectTools({
  projectId,
  capabilities,
  upstreamUrls,
}: {
  projectId: string;
  capabilities: Capability[];
  upstreamUrls: string[] | undefined;
}) {
  const [pin, setPin] = useState('');
  const [archived, setArchived] = useState<Capability[]>([]);
  const [archiveStatus, setArchiveStatus] = useState('');
  const router = useRouter();
  const base = `/api/projects/${encodeURIComponent(projectId)}/capabilities`;
  async function loadArchived() {
    try {
      const response = await fetch(`${base}/archived`, { cache: 'no-store' });
      if (!response.ok) throw new Error();
      setArchived((await response.json()) as Capability[]);
      setArchiveStatus('');
    } catch {
      setArchiveStatus('Archived capabilities are available to the project owner.');
    }
  }
  async function restore(id: string) {
    if (
      !window.confirm(
        'Restore this capability as a draft? Publish it to expose it through MCP again.'
      )
    )
      return;
    const response = await fetch(`${base}/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    }).catch(() => undefined);
    if (!response?.ok) {
      setArchiveStatus('Could not restore capability.');
      return;
    }
    await loadArchived();
    router.refresh();
  }
  return (
    <>
      <div className="mt-7 grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(16rem,0.47fr)] xl:gap-8">
        <Collection kind="capabilities" items={capabilities} projectId={projectId} />
        <CreateItem projectId={projectId} toolPin={{ value: pin, set: setPin }} />
      </div>
      <details
        className="mt-4 border border-line bg-panel p-4"
        onToggle={event => {
          if (event.currentTarget.open) void loadArchived();
        }}
      >
        <summary className="cursor-pointer font-medium">Archived capabilities</summary>
        {archiveStatus && (
          <p role="status" className="mt-2 text-sm text-muted">
            {archiveStatus}
          </p>
        )}
        {archived.map(item => (
          <div
            key={item.id}
            className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3"
          >
            <span>{item.title}</span>
            <button type="button" className="studio-button" onClick={() => void restore(item.id)}>
              Restore
            </button>
          </div>
        ))}
      </details>
      {upstreamUrls && (
        <ExternalMcpTools
          projectId={projectId}
          urls={upstreamUrls}
          choosePin={id => {
            setPin(id);
            document.getElementById('capability-title')?.focus();
          }}
        />
      )}
    </>
  );
}
