'use client';

import type { ResendGrantMember } from '@orchera/contracts';
import { useState } from 'react';

export function ResendAccess({ endpoint }: { endpoint: string }) {
  const [members, setMembers] = useState<ResendGrantMember[]>();
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const selected = members?.find(member => member.memberId === selectedId) ?? members?.[0];

  async function load() {
    const response = await fetch(endpoint, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error();
    const { members } = (await response.json()) as { members: ResendGrantMember[] };
    setMembers(members);
  }

  async function update(member?: ResendGrantMember) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (member) {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ memberId: member.memberId, enabled: !member.enabled }),
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error();
      }
      await load();
      if (member) setNotice(member.enabled ? 'Resend access revoked.' : 'Resend access granted.');
    } catch {
      setMembers(undefined);
      setError(
        member
          ? 'Couldn’t confirm the access change. Reload access before trying again.'
          : 'Couldn’t load access. Check your project permissions and vault configuration.'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <details
      className="min-w-0 border-t border-line pt-4"
      onToggle={event => {
        if (event.currentTarget.open) void update();
      }}
    >
      <summary className="cursor-pointer font-semibold focus-visible:outline-2 focus-visible:outline-accent">
        Resend invocation access
      </summary>
      <div className="mt-3 grid gap-3" aria-busy={busy}>
        {selected && (
          <>
            <label className="grid max-w-xl gap-2 text-sm">
              Project member
              <select
                className="studio-field font-mono"
                value={selected.memberId}
                disabled={busy}
                onChange={event => {
                  setSelectedId(event.target.value);
                  setNotice('');
                }}
              >
                {members?.map(member => (
                  <option key={member.memberId} value={member.memberId}>
                    {member.self ? `You (${member.role})` : `${member.role} · ${member.memberId}`}
                  </option>
                ))}
              </select>
            </label>
            {!selected.self && (
              <p className="break-all font-mono text-xs text-muted">{selected.memberId}</p>
            )}
            <p className="text-sm text-muted">
              {selected.enabled ? 'Access granted' : 'Access required'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                className="studio-button"
                type="button"
                disabled={busy}
                onClick={() => void update(selected)}
              >
                {selected.enabled ? 'Revoke Resend access' : 'Grant Resend access'}
              </button>
              <button
                className="studio-button"
                type="button"
                disabled={busy}
                onClick={() => void update()}
              >
                Refresh access
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="text-sm text-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="text-sm text-accent" role="status">
            {notice}
          </p>
        )}
        {busy && !members && (
          <p className="text-sm text-muted" role="status">
            Loading access…
          </p>
        )}
        {!busy && error && (
          <button className="studio-button" type="button" onClick={() => void update()}>
            Reload access
          </button>
        )}
      </div>
    </details>
  );
}
