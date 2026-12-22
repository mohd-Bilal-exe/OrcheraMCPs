'use client';

import { StudioHelp } from './studio-help';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { Capability, CapabilityProfile } from './data';

export function ProjectProfiles({
  projectId,
  profiles,
  capabilities,
  canManage,
}: {
  projectId: string;
  profiles: CapabilityProfile[];
  capabilities: Capability[];
  canManage: boolean;
}) {
  return (
    <section className="mt-6 border border-line bg-panel p-5" aria-labelledby="profiles-title">
      <details>
        <summary className="cursor-pointer">Advanced connections · Capability profiles</summary>
        <h2 id="profiles-title" className="text-lg font-semibold tracking-tight">
          Capability profiles
          <StudioHelp topic="Profile URLs">
            Use a profile when a client should discover a smaller set of published tools. A profile
            also requires the caller’s individual run grants.
          </StudioHelp>
        </h2>
        <p className="mt-2 text-sm text-muted">
          Choose which published capabilities a profile exposes.
        </p>
        {profiles.map(profile => (
          <details key={profile.id} className="mt-4 border-t border-line pt-4">
            <summary className="cursor-pointer text-sm font-semibold">
              {profile.name}{' '}
              <span className="ml-2 font-normal text-muted">
                {profile.enabled ? 'Enabled' : 'Disabled'}
              </span>
            </summary>
            <ProfileUrl id={profile.id} />
            {canManage && (
              <ProfileForm projectId={projectId} profile={profile} capabilities={capabilities} />
            )}
          </details>
        ))}
        {canManage && (
          <details className="mt-4 border-t border-line pt-4">
            <summary className="cursor-pointer text-sm font-semibold">New profile</summary>
            <ProfileForm projectId={projectId} capabilities={capabilities} />
          </details>
        )}
        {!canManage && profiles.length === 0 && (
          <p className="mt-4 text-sm text-muted">No profiles yet.</p>
        )}
      </details>
    </section>
  );
}

function ProfileUrl({ id }: { id: string }) {
  const [message, setMessage] = useState('');
  const path = `/mcp/profiles/${id}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
      setMessage('MCP URL copied.');
    } catch {
      setMessage('Couldn’t copy the MCP URL.');
    }
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <code className="min-w-0 break-all text-xs text-muted">{path}</code>
      <button type="button" className="studio-button" onClick={() => void copy()}>
        Copy MCP URL
      </button>
      {message && (
        <span role="status" className="text-sm text-muted">
          {message}
        </span>
      )}
    </div>
  );
}

function ProfileForm({
  projectId,
  capabilities,
  profile,
}: {
  projectId: string;
  capabilities: Capability[];
  profile?: CapabilityProfile;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const url =
    `/api/projects/${encodeURIComponent(projectId)}/profiles` + (profile ? `/${profile.id}` : '');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get('name') ?? '').trim();
    if (!name) {
      setMessage('Enter a profile name.');
      return;
    }
    setPending(true);
    setMessage('');
    try {
      const response = await fetch(url, {
        method: profile ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          enabled: fields.has('enabled'),
          capabilityIds: fields.getAll('capability'),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        setMessage(
          response.status === 401
            ? 'Your session expired. Sign in to continue.'
            : 'Couldn’t save the profile. Check your selection and try again.'
        );
        return;
      }
      const saved = (await response.json()) as { synchronized: boolean };
      if (!profile) form.reset();
      setMessage(
        saved.synchronized ? 'Profile saved.' : 'Profile saved. OAuth synchronization is pending.'
      );
      router.refresh();
    } catch {
      setMessage('Couldn’t confirm the save. Refresh to check your profiles.');
    } finally {
      setPending(false);
    }
  }
  return (
    <form onSubmit={save} className="mt-4">
      <fieldset disabled={pending} className="grid max-w-xl gap-3">
        <label className="grid gap-2 text-sm">
          Profile name
          <input
            className="studio-field"
            name="name"
            defaultValue={profile?.name}
            maxLength={120}
            required
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="enabled" defaultChecked={profile?.enabled ?? true} />
          Enable profile MCP access
        </label>
        <fieldset className="grid max-h-48 gap-2 overflow-y-auto">
          <legend className="mb-2 text-sm font-medium">Capabilities</legend>
          {capabilities.map(capability => (
            <label key={capability.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="capability"
                value={capability.id}
                defaultChecked={profile?.capabilityIds.includes(capability.id)}
              />
              {capability.title}
            </label>
          ))}
        </fieldset>
        <button type="submit" className="studio-button w-fit">
          {pending ? 'Saving…' : 'Save profile'}
        </button>
      </fieldset>
      {message && (
        <p role="status" className="mt-2 text-sm text-muted">
          {message}
        </p>
      )}
    </form>
  );
}
