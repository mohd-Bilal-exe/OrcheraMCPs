'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { Capability, ProjectMcpMember } from './data';

type GrantChange =
  | { kind: 'management'; enabled: boolean }
  | { kind: 'execution'; enabled: boolean; capabilityId: string };

export function ProjectMcpGrants({
  projectId,
  members,
  capabilities,
  canInvite,
  canManageEditors,
}: {
  projectId: string;
  members: ProjectMcpMember[];
  capabilities: Capability[];
  canInvite: boolean;
  canManageEditors: boolean;
}) {
  const router = useRouter();
  const [copyStatus, setCopyStatus] = useState('');
  const [editorRequest, setEditorRequest] = useState(false);
  const [editorStatus, setEditorStatus] = useState('');

  async function changeEditor(userId: string, method: 'PUT' | 'DELETE') {
    setEditorRequest(true);
    setEditorStatus('');
    try {
      const response = await fetch(
        `/api/projects/${projectId}/editors/${encodeURIComponent(userId)}`,
        {
          method,
          signal: AbortSignal.timeout(10_000),
        }
      );
      if (!response.ok) throw new Error();
      router.refresh();
      setEditorStatus(method === 'PUT' ? 'Editor added.' : 'Editor and project grants removed.');
      return true;
    } catch {
      setEditorStatus(
        method === 'PUT'
          ? 'Couldn’t add this editor. Check their Orchera user ID.'
          : 'Couldn’t remove this editor.'
      );
      return false;
    } finally {
      setEditorRequest(false);
    }
  }

  async function addEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const userId = String(new FormData(form).get('userId')).trim();
    if (await changeEditor(userId, 'PUT')) form.reset();
  }

  async function copy(path: string) {
    try {
      await navigator.clipboard.writeText(new URL(path + projectId, window.location.origin).href);
      setCopyStatus('MCP URL copied.');
    } catch {
      setCopyStatus('Couldn’t copy the MCP URL.');
    }
  }
  return (
    <section className="mt-6 border border-line bg-panel p-5" aria-labelledby="mcp-grants-title">
      <h2 id="mcp-grants-title" className="text-lg font-semibold tracking-tight">
        MCP permissions
      </h2>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="studio-button" onClick={() => void copy('/mcp/projects/')}>
          Copy execution URL
        </button>
        <button
          type="button"
          className="studio-button"
          onClick={() => void copy('/mcp/management/projects/')}
        >
          Copy management URL
        </button>
        {copyStatus && (
          <span role="status" className="self-center text-sm text-muted">
            {copyStatus}
          </span>
        )}
      </div>
      {canInvite && <EditorInvitation projectId={projectId} />}
      {canManageEditors && (
        <form onSubmit={addEditor} className="mt-5 border-t border-line pt-4">
          <label htmlFor="existing-editor-id" className="block text-sm font-medium">
            Existing editor’s Orchera user ID
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              id="existing-editor-id"
              name="userId"
              required
              maxLength={36}
              className="min-w-0 border border-line bg-panel px-3 py-2 text-sm"
            />
            <button type="submit" className="studio-button" disabled={editorRequest}>
              Add editor
            </button>
          </div>
        </form>
      )}
      {members.map(member => (
        <MemberGrants
          key={member.userId}
          projectId={projectId}
          member={member}
          capabilities={capabilities}
          removeEditor={
            canManageEditors && member.role === 'editor'
              ? () => void changeEditor(member.userId, 'DELETE')
              : undefined
          }
          editorRequest={editorRequest}
        />
      ))}
      {editorStatus && (
        <p className="mt-3 text-sm text-muted" role="status">
          {editorStatus}
        </p>
      )}
    </section>
  );
}

function EditorInvitation({ projectId }: { projectId: string }) {
  const [pending, setPending] = useState(false);
  const [invitation, setInvitation] = useState('');
  const [message, setMessage] = useState('');

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setInvitation('');
    setMessage('');
    try {
      const email = new FormData(event.currentTarget).get('email');
      const response = await fetch(`/api/projects/${projectId}/editor-invitations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error();
      const { url } = await response.json();
      setInvitation(url);
    } catch {
      setMessage('Couldn’t create the invitation.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={issue} className="mt-5 border-t border-line pt-4">
      <label className="block text-sm font-medium" htmlFor="project-invite-email">
        New editor’s email
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          id="project-invite-email"
          name="email"
          type="email"
          required
          maxLength={254}
          className="min-w-0 border border-line bg-panel px-3 py-2 text-sm"
        />
        <button type="submit" className="studio-button" disabled={pending}>
          Create invitation
        </button>
      </div>
      {invitation && (
        <label className="mt-3 block text-sm">
          Send this one-hour link privately to the new editor.
          <input
            className="mt-2 block w-full border border-line bg-panel px-3 py-2 text-sm"
            value={invitation}
            readOnly
            onFocus={event => event.currentTarget.select()}
          />
        </label>
      )}
      <p className="mt-2 text-sm text-muted" role="status">
        {message}
      </p>
    </form>
  );
}

function MemberGrants({
  projectId,
  member,
  capabilities,
  removeEditor,
  editorRequest,
}: {
  projectId: string;
  member: ProjectMcpMember;
  capabilities: Capability[];
  removeEditor: (() => void) | undefined;
  editorRequest: boolean;
}) {
  const [management, setManagement] = useState(member.management);
  const [execution, setExecution] = useState(member.execution);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');

  async function update(change: GrantChange) {
    setPending(true);
    setMessage('');
    try {
      const response = await fetch(`/api/projects/${projectId}/mcp-grants/${member.userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        setMessage(
          response.status === 401
            ? 'Your session expired. Sign in to continue.'
            : 'Couldn’t update permissions.'
        );
        return;
      }
      if (change.kind === 'management') setManagement(change.enabled);
      else
        setExecution(current =>
          change.enabled
            ? [...current, change.capabilityId]
            : current.filter(id => id !== change.capabilityId)
        );
      setMessage('Permissions saved.');
    } catch {
      setMessage('Couldn’t confirm the change. Refresh to check permissions.');
    } finally {
      setPending(false);
    }
  }
  return (
    <details open={member.isSelf} className="mt-4 border-t border-line pt-4">
      <summary className="cursor-pointer text-sm font-semibold">
        {member.isSelf ? 'You' : (member.email ?? member.userId)}{' '}
        <span className="ml-2 font-normal text-muted">{member.role}</span>
      </summary>
      <fieldset disabled={pending} className="mt-3 grid gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={management}
            onChange={event => void update({ kind: 'management', enabled: event.target.checked })}
          />
          Draft management
        </label>
        {capabilities.map(capability => (
          <label key={capability.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={execution.includes(capability.id)}
              onChange={event =>
                void update({
                  kind: 'execution',
                  capabilityId: capability.id,
                  enabled: event.target.checked,
                })
              }
            />
            Run {capability.title}
          </label>
        ))}
      </fieldset>
      {message && (
        <p role="status" className="mt-2 text-sm text-muted">
          {message}
        </p>
      )}
      {removeEditor && (
        <button
          type="button"
          className="studio-button mt-3"
          disabled={pending || editorRequest}
          onClick={removeEditor}
        >
          Remove editor
        </button>
      )}
    </details>
  );
}
