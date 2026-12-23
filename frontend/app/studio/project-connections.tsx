'use client';

import { httpsMethods, resendApiOrigin } from '@orchera/contracts';
import type { ProjectConnection, ProjectConnectionSettings } from '@orchera/contracts';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { ProjectCredentialMetadata } from './data';
import { StudioHelp } from './studio-help';

export function ProjectConnectionsPanel({
  projectId,
  initial,
  initialCredentials,
}: {
  projectId: string;
  initial: ProjectConnectionSettings;
  initialCredentials: readonly ProjectCredentialMetadata[] | undefined;
}) {
  const endpoint = `/api/projects/${projectId}`;
  const router = useRouter();
  const [settings, setSettings] = useState(initial);
  const [credentials, setCredentials] = useState(initialCredentials ?? []);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [kind, setKind] = useState<'https' | 'external-mcp'>('https');
  const owner = settings.role === 'owner';
  async function send(path: string, method: string, body?: object) {
    const response = await fetch(endpoint + path, {
      method,
      ...(body
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Connection update failed.');
    return response.status === 204 ? undefined : await response.json();
  }
  async function reload() {
    const response = await fetch(endpoint + '/connections', {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error();
    setSettings((await response.json()) as ProjectConnectionSettings);
    if (owner) {
      const response = await fetch(endpoint + '/credentials', {
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) setCredentials((await response.json()) as ProjectCredentialMetadata[]);
    }
    router.refresh();
  }
  async function change(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await action();
      await reload();
      setMessage('Changes saved.');
    } catch {
      setMessage('Could not confirm the change. Check the inputs and refresh before retrying.');
    } finally {
      setBusy(false);
    }
  }
  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void change(async () => {
      await send('/connections', 'POST', {
        name: fields.get('name'),
        kind,
        url: fields.get('url'),
        operations: String(fields.get('operations'))
          .split(',')
          .map(value => value.trim())
          .filter(Boolean),
        requiresCredential: fields.has('credential'),
      });
      form.reset();
    });
  }
  function updatePolicy(field: 'publicReadsEnabled' | 'agentPublishEnabled', value: boolean) {
    void change(() =>
      send('/connections/policy', 'PATCH', {
        publicReadsEnabled: settings.publicReadsEnabled,
        agentPublishEnabled: settings.agentPublishEnabled,
        [field]: value,
      })
    );
  }
  function approve(connection: ProjectConnection, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void change(() =>
      send(`/connections/${connection.id}/approve`, 'POST', {
        credentialId: connection.requiresCredential ? fields.get('credentialId') : null,
      })
    );
  }
  function addCredential(
    event: FormEvent<HTMLFormElement>,
    connection?: ProjectConnection,
    presetOrigin?: string
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const input = {
      kind: 'https-bearer',
      name: String(fields.get('name') ?? connection?.name ?? '').trim(),
      origin: connection?.origin ?? presetOrigin ?? String(fields.get('origin')).trim(),
      token: String(fields.get('token')),
    };
    // Remove plaintext from the form immediately; the API only returns vault metadata.
    form.reset();
    void change(async () => {
      const credential = (await send('/credentials', 'POST', input)) as ProjectCredentialMetadata;
      if (connection)
        await send(`/connections/${connection.id}/approve`, 'POST', {
          credentialId: credential.id,
        });
    });
  }

  function credentialRows(items: readonly ProjectCredentialMetadata[]) {
    return items.map(item => (
      <div key={item.id} className="mt-3 border-t border-line pt-3 text-sm">
        <p>
          {item.name} · {item.origin}
        </p>
        <code className="break-all text-xs">{item.id}</code>
        <button
          type="button"
          className="studio-button mt-2 block"
          disabled={busy}
          onClick={() =>
            window.confirm(`Revoke credential ${item.name}?`) &&
            void change(() => send(`/credentials/${item.id}`, 'DELETE'))
          }
        >
          Revoke credential
        </button>
      </div>
    ));
  }

  return (
    <section
      id="project-connections"
      className="mt-6 border border-line bg-panel p-5"
      aria-labelledby="connections-title"
    >
      <h2 id="connections-title" className="text-lg font-semibold">
        Connections and execution policy
        <StudioHelp topic="Project connections">
          Public read requests can work immediately. Approve reusable connections for authenticated
          or privileged operations. Revoking a connection disables dependent published tools.
        </StudioHelp>
      </h2>
      {owner && (
        <fieldset disabled={busy} className="mt-3 grid gap-3 border-b border-line pb-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.publicReadsEnabled}
              onChange={event => updatePolicy('publicReadsEnabled', event.target.checked)}
            />{' '}
            Allow credential-free public HTTPS reads
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.agentPublishEnabled}
              onChange={event => updatePolicy('agentPublishEnabled', event.target.checked)}
            />{' '}
            Allow owner’s management agent to publish tested safe capabilities
          </label>
        </fieldset>
      )}
      <details className="mt-4">
        <summary className="cursor-pointer font-medium">Propose a connection</summary>
        <form onSubmit={propose} className="mt-3 grid gap-3">
          <label className="grid gap-1 text-sm">
            Connection name
            <input required name="name" className="studio-field" maxLength={120} />
          </label>
          <label className="grid gap-1 text-sm">
            Connection type
            <select
              className="studio-field"
              value={kind}
              onChange={event =>
                setKind(event.target.value === 'external-mcp' ? 'external-mcp' : 'https')
              }
            >
              <option value="https">HTTPS API</option>
              <option value="external-mcp">External MCP server</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            HTTPS destination or template
            <input
              name="url"
              required
              maxLength={2048}
              className="studio-field font-mono"
              placeholder={
                kind === 'https'
                  ? 'https://api.example.com/items/{id}'
                  : 'https://mcp.example.com/mcp'
              }
            />
          </label>
          <label className="grid gap-1 text-sm">
            {kind === 'https' ? 'Permitted methods' : 'Permitted upstream tool names'}
            <input
              name="operations"
              required
              className="studio-field"
              placeholder={kind === 'https' ? 'GET, POST' : 'list_items, create_item'}
            />
            {kind === 'https' && (
              <span className="text-xs text-muted">{httpsMethods.join(', ')}</span>
            )}
          </label>
          <label className="flex gap-2 text-sm">
            <input type="checkbox" name="credential" /> Requires a bearer credential
          </label>
          <button type="submit" className="studio-button justify-self-start" disabled={busy}>
            Create proposal
          </button>
        </form>
      </details>
      <div className="mt-4 grid gap-3">
        {settings.connections.map(connection => (
          <article
            key={connection.id}
            id={`connection-${connection.id}`}
            className="border border-line p-4 scroll-mt-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">{connection.name}</h3>
              <span
                className={`studio-meta ${connection.status === 'approved' ? 'text-accent' : 'text-muted'}`}
              >
                {connection.status}
              </span>
            </div>
            <p className="mt-2 break-all font-mono text-xs">
              {connection.operations.join(', ')} · {connection.url}
            </p>
            <p className="mt-1 break-all text-xs text-muted">Connection ID {connection.id}</p>
            {connection.credentialId && (
              <p className="mt-1 break-all text-xs text-muted">
                Credential reference {connection.credentialId}
              </p>
            )}
            {owner && connection.status === 'pending' && (
              <div className="mt-3 grid gap-3">
                <form
                  onSubmit={event => approve(connection, event)}
                  className="flex flex-wrap items-end gap-2"
                >
                  {connection.requiresCredential && (
                    <label className="grid gap-1 text-sm">
                      Existing credential
                      <select required name="credentialId" className="studio-field">
                        <option value="">Select credential</option>
                        {credentials
                          .filter(item => item.origin === connection.origin)
                          .map(item => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <button type="submit" disabled={busy} className="studio-action">
                    Approve connection
                  </button>
                </form>
                {connection.requiresCredential && (
                  <details>
                    <summary className="cursor-pointer text-sm">
                      Enter a new credential securely
                    </summary>
                    <form
                      onSubmit={event => addCredential(event, connection)}
                      className="mt-3 grid gap-2"
                    >
                      <p className="text-xs text-muted">
                        A bearer credential will be encrypted and scoped to {connection.origin}.
                      </p>
                      <label className="grid gap-1 text-sm">
                        Bearer token
                        <input
                          type="password"
                          autoComplete="off"
                          name="token"
                          required
                          maxLength={4096}
                          className="studio-field"
                        />
                      </label>
                      <button
                        type="submit"
                        className="studio-action justify-self-start"
                        disabled={busy}
                      >
                        Save credential and approve
                      </button>
                    </form>
                  </details>
                )}
              </div>
            )}
            {owner && connection.status !== 'revoked' && (
              <button
                type="button"
                className="studio-button mt-3"
                disabled={busy}
                onClick={() =>
                  window.confirm(`Revoke ${connection.name}?`) &&
                  void change(() => send(`/connections/${connection.id}/revoke`, 'POST'))
                }
              >
                Revoke connection
              </button>
            )}
          </article>
        ))}
        {!settings.connections.length && (
          <p className="text-sm text-muted">
            Public reads need no connection. Propose a connection when an operation requires owner
            approval.
          </p>
        )}
      </div>
      {owner && (
        <section id="resend-credentials" className="mt-4 scroll-mt-4 border-t border-line pt-3">
          <h3 className="font-medium">
            Resend API keys
            <StudioHelp topic="Resend API keys">
              Save a sending key here. The project vault encrypts it, and Resend Email nodes
              reference the saved key by ID.
            </StudioHelp>
          </h3>
          <form
            className="mt-3 grid gap-3"
            onSubmit={event => addCredential(event, undefined, resendApiOrigin)}
          >
            <label className="grid gap-1 text-sm">
              Credential name
              <input
                required
                name="name"
                defaultValue="Resend"
                maxLength={120}
                className="studio-field"
              />
            </label>
            <label className="grid gap-1 text-sm">
              Resend API key
              <input
                required
                type="password"
                name="token"
                maxLength={4096}
                autoComplete="off"
                className="studio-field"
              />
            </label>
            <button type="submit" className="studio-button justify-self-start" disabled={busy}>
              Save Resend key
            </button>
          </form>
          {credentialRows(credentials.filter(item => item.origin === resendApiOrigin))}
        </section>
      )}
      {owner && (
        <details id="credential-vault" className="mt-4 scroll-mt-4 border-t border-line pt-3">
          <summary className="cursor-pointer font-medium">Credential vault</summary>
          <form className="mt-3 grid gap-3" onSubmit={event => addCredential(event)}>
            <label className="grid gap-1 text-sm">
              Credential name
              <input required name="name" maxLength={120} className="studio-field" />
            </label>
            <label className="grid gap-1 text-sm">
              Credential HTTPS origin
              <input
                required
                name="origin"
                placeholder="https://api.example.com"
                className="studio-field"
              />
            </label>
            <label className="grid gap-1 text-sm">
              Bearer token
              <input
                required
                type="password"
                name="token"
                maxLength={4096}
                autoComplete="off"
                className="studio-field"
              />
            </label>
            <button className="studio-button justify-self-start" disabled={busy}>
              Save credential
            </button>
          </form>
          {credentialRows(credentials.filter(item => item.origin !== resendApiOrigin))}
        </details>
      )}
      {message && (
        <p role="status" className="mt-3 text-sm text-muted">
          {message}
        </p>
      )}
    </section>
  );
}
