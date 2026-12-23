'use client';

import { databaseActions, databaseEngines } from '@orchera/contracts';
import type { DatabaseConnectionMetadata, DatabaseEngine } from '@orchera/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { StudioHelp } from './studio-help';

export function DatabaseConnectionsPanel({
  projectId,
  owner,
}: {
  projectId: string;
  owner: boolean;
}) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/database-connections`;
  const [connections, setConnections] = useState<DatabaseConnectionMetadata[]>([]);
  const [engine, setEngine] = useState<DatabaseEngine>('orchera');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<{ id: string; rows: unknown[] }>();
  const load = useCallback(async () => {
    const response = await fetch(base, { cache: 'no-store' });
    if (response.ok) setConnections((await response.json()) as DatabaseConnectionMetadata[]);
  }, [base]);
  useEffect(() => {
    void load().catch(() => setMessage('Database connections are unavailable.'));
  }, [load]);
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget,
      fields = new FormData(form);
    setBusy(true);
    setMessage('');
    try {
      const columns = JSON.parse(String(fields.get('columns')));
      const input: Record<string, unknown> = {
        name: fields.get('name'),
        engine,
        table: fields.get('table'),
        operations: fields.getAll('operations'),
        columns,
      };
      if (engine === 'sqlite') {
        const file = fields.get('file');
        if (!(file instanceof File) || !file.size || file.size > 524288)
          throw new Error('Choose a SQLite file up to 512 KiB.');
        input.sqliteFile = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      } else if (engine !== 'orchera') {
        input.host = fields.get('host');
        input.password = fields.get('password');
        if (engine !== 'libsql') {
          input.username = fields.get('username');
          input.database = fields.get('database');
          if (engine === 'mongodb' && fields.get('authSource'))
            input.authSource = fields.get('authSource');
          if (fields.get('port')) input.port = Number(fields.get('port'));
        }
      }
      const secret = form.elements.namedItem('password');
      if (secret instanceof HTMLInputElement) secret.value = '';
      const response = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message ?? 'Database connection could not be created.');
      }
      form.reset();
      await load();
      setMessage('Approved database connection saved.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Database setup failed.');
    } finally {
      setBusy(false);
    }
  }
  async function action(id: string, kind: 'preview' | 'revoke') {
    if (
      kind === 'revoke' &&
      !window.confirm('Revoke this database connection? Dependent tools will become unavailable.')
    )
      return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(`${base}/${id}${kind === 'preview' ? '/preview' : ''}`, {
        method: kind === 'preview' ? 'POST' : 'DELETE',
      });
      if (!response.ok) throw new Error('Database operation failed or is unavailable.');
      if (kind === 'preview') setPreview({ id, rows: (await response.json()).rows });
      else {
        setPreview(undefined);
        await load();
        setMessage('Connection revoked.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Database operation failed.');
    } finally {
      setBusy(false);
    }
  }
  const external = engine !== 'orchera' && engine !== 'sqlite';
  return (
    <section id="database-connections" className="mt-6 border border-line bg-panel p-5">
      <h2 className="text-lg font-semibold">
        Databases{' '}
        <StudioHelp topic="Database connections">
          Create managed project data tables or approve scoped external connections. Stored
          connection credentials are encrypted and never sent to graph nodes.
        </StudioHelp>
      </h2>
      {owner && (
        <details className="mt-4">
          <summary className="cursor-pointer font-medium">Add database connection</summary>
          <form className="mt-3 grid gap-3" onSubmit={add}>
            <label className="grid gap-1 text-sm">
              Database engine
              <select
                className="studio-field"
                value={engine}
                onChange={event => setEngine(event.target.value as DatabaseEngine)}
              >
                {databaseEngines.map(item => (
                  <option key={item} value={item}>
                    {
                      {
                        orchera: 'Orchera managed table',
                        postgresql: 'PostgreSQL',
                        mysql: 'MySQL',
                        mongodb: 'MongoDB',
                        sqlite: 'Uploaded SQLite',
                        libsql: 'Remote libSQL / Turso',
                      }[item]
                    }
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Connection name
              <input className="studio-field" name="name" required maxLength={120} />
            </label>
            <label className="grid gap-1 text-sm">
              Table or collection
              <input
                className="studio-field font-mono"
                name="table"
                required
                pattern="[A-Za-z_][A-Za-z0-9_]{0,62}"
              />
            </label>
            <label className="grid gap-1 text-sm">
              Permitted columns and types
              <textarea
                className="studio-field font-mono min-h-20"
                name="columns"
                required
                defaultValue={'{"id":"string","name":"string"}'}
              />
            </label>
            <fieldset>
              <legend className="text-sm">Permitted operations</legend>
              <div className="flex flex-wrap gap-3 mt-2">
                {databaseActions.map(operation => (
                  <label className="text-sm flex items-center gap-1" key={operation}>
                    <input
                      type="checkbox"
                      name="operations"
                      value={operation}
                      defaultChecked={operation === 'select'}
                    />
                    {operation}
                  </label>
                ))}
              </div>
            </fieldset>
            {engine === 'sqlite' && (
              <label className="grid gap-1 text-sm">
                SQLite database file
                <input
                  name="file"
                  type="file"
                  accept=".sqlite,.sqlite3,.db"
                  required
                  className="studio-field"
                />
                <span className="text-xs text-muted">
                  Up to 512 KiB. Stored durably in the project database.
                </span>
              </label>
            )}
            {external && (
              <>
                <label className="grid gap-1 text-sm">
                  Public hostname
                  <input
                    name="host"
                    className="studio-field"
                    required
                    placeholder="db.example.com"
                  />
                </label>
                {engine !== 'libsql' && (
                  <>
                    <label className="grid gap-1 text-sm">
                      Port (optional)
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        name="port"
                        className="studio-field"
                      />
                    </label>
                    <label className="grid gap-1 text-sm">
                      Database
                      <input name="database" className="studio-field" required />
                    </label>
                    <label className="grid gap-1 text-sm">
                      Username
                      <input name="username" className="studio-field" required autoComplete="off" />
                    </label>
                    {engine === 'mongodb' && (
                      <label className="grid gap-1 text-sm">
                        Authentication database (optional)
                        <input name="authSource" className="studio-field" placeholder="admin" />
                      </label>
                    )}
                  </>
                )}
                <label className="grid gap-1 text-sm">
                  {engine === 'libsql' ? 'Authentication token' : 'Password'}
                  <input
                    className="studio-field"
                    type="password"
                    name="password"
                    required
                    maxLength={4096}
                    autoComplete="off"
                  />
                </label>
              </>
            )}
            <button className="studio-action justify-self-start" disabled={busy}>
              Save approved connection
            </button>
          </form>
        </details>
      )}
      {connections.map(connection => (
        <article key={connection.id} className="mt-4 border border-line p-3">
          <h3 className="font-medium">{connection.name}</h3>
          <p className="text-xs text-muted mt-1">
            {connection.engine} · {connection.table} · {connection.status} ·{' '}
            {connection.operations.join(', ')}
          </p>
          <p className="text-xs font-mono mt-2 break-all">
            {Object.entries(connection.columns)
              .map(([key, type]) => `${key}: ${type}`)
              .join(', ')}
          </p>
          {owner && connection.status === 'approved' && (
            <div className="flex gap-2 mt-3">
              {connection.operations.includes('select') && (
                <button
                  className="studio-button"
                  disabled={busy}
                  onClick={() => void action(connection.id, 'preview')}
                >
                  Preview rows
                </button>
              )}
              <button
                className="studio-button"
                disabled={busy}
                onClick={() => void action(connection.id, 'revoke')}
              >
                Revoke
              </button>
            </div>
          )}
          {preview?.id === connection.id && (
            <pre className="mt-3 break-all whitespace-pre-wrap text-xs font-mono">
              {JSON.stringify(preview.rows, null, 2)}
            </pre>
          )}
        </article>
      ))}
      {message && (
        <p role="status" className="mt-3 text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
