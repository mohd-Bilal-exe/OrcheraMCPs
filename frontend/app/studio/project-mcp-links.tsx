'use client';

import { StudioHelp } from './studio-help';
import { useState } from 'react';

export function ProjectMcpLinks({ projectId }: { projectId: string }) {
  const [copyStatus, setCopyStatus] = useState('');
  async function copy(path: string) {
    try {
      await navigator.clipboard.writeText(new URL(path + projectId, window.location.origin).href);
      setCopyStatus(
        path.includes('/management/') ? 'Authoring URL copied.' : 'Execution URL copied.'
      );
    } catch {
      setCopyStatus('Couldn’t copy the MCP URL.');
    }
  }
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <div className="border border-line p-4">
        <h3 className="font-semibold">
          Use capabilities
          <StudioHelp topic="Execution URL">
            Paste this URL into ChatGPT as an OAuth connection. Enable Run for each capability under
            the account used during sign-in.
          </StudioHelp>
        </h3>
        <p className="my-2 text-sm text-muted">
          Connect ChatGPT here to run published tools you have permission to use.
        </p>
        <button type="button" className="studio-button" onClick={() => void copy('/mcp/projects/')}>
          Copy URL to run tools
        </button>
      </div>
      <div className="border border-line p-4">
        <h3 className="font-semibold">
          Build capabilities
          <StudioHelp topic="Authoring URL">
            Add this as a separate OAuth connection. Enable Create and edit drafts via MCP for the
            author. A project owner reviews and publishes the saved revision.
          </StudioHelp>
        </h3>
        <p className="my-2 text-sm text-muted">
          Connect an agent here to design, validate and test drafts for owner review.
        </p>
        <button
          type="button"
          className="studio-button"
          onClick={() => void copy('/mcp/management/projects/')}
        >
          Copy URL to create drafts
        </button>
      </div>
      {copyStatus && (
        <span role="status" className="self-center text-sm text-muted">
          {copyStatus}
        </span>
      )}
    </div>
  );
}
