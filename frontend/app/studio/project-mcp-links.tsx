'use client';

import { useState } from 'react';

export function ProjectMcpLinks({ projectId }: { projectId: string }) {
  const [copyStatus, setCopyStatus] = useState('');
  async function copy(path: string) {
    try {
      await navigator.clipboard.writeText(new URL(path + projectId, window.location.origin).href);
      setCopyStatus('MCP URL copied.');
    } catch {
      setCopyStatus('Couldn’t copy the MCP URL.');
    }
  }
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" className="studio-button" onClick={() => void copy('/mcp/projects/')}>
        Copy URL to run tools
      </button>
      <button
        type="button"
        className="studio-button"
        onClick={() => void copy('/mcp/management/projects/')}
      >
        Copy URL to create drafts
      </button>
      {copyStatus && (
        <span role="status" className="self-center text-sm text-muted">
          {copyStatus}
        </span>
      )}
    </div>
  );
}
