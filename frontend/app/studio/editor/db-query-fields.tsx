'use client';

import { databaseParameters, handleTypes } from '@orchera/contracts';
import type {
  DatabaseConnectionMetadata,
  DatabaseQueryConfig,
  HandleType,
  JsonValue,
} from '@orchera/contracts';
import { useEffect, useState } from 'react';

export function DatabaseQueryFields({
  projectId,
  config,
  apply,
  pending,
}: {
  projectId: string;
  config: DatabaseQueryConfig;
  apply: (config: DatabaseQueryConfig) => void;
  pending: (key: string, invalid: boolean) => void;
}) {
  const [connections, setConnections] = useState<DatabaseConnectionMetadata[]>([]);
  const [filters, setFilters] = useState(JSON.stringify(config.filters, null, 2));
  const [values, setValues] = useState(JSON.stringify(config.values, null, 2));
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    void fetch(`/api/projects/${encodeURIComponent(projectId)}/database-connections`, {
      cache: 'no-store',
    })
      .then(async response => {
        if (!response.ok) throw new Error('Unavailable');
        const data = (await response.json()) as DatabaseConnectionMetadata[];
        if (active) setConnections(data.filter(item => item.status === 'approved'));
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [projectId]);
  const selected = connections.find(item => item.id === config.connectionId);
  function updateFields(key: 'filters' | 'values', text: string) {
    (key === 'filters' ? setFilters : setValues)(text);
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error('Expected object');
      const fields = parsed as Record<string, JsonValue>;
      if (Object.keys(fields).some(name => !selected || !Object.hasOwn(selected.columns, name)))
        throw new Error('Unknown column');
      const next = { ...config, [key]: fields };
      const types = { ...config.parameterTypes };
      for (const [name, value] of Object.entries({ ...next.filters, ...next.values })) {
        const match =
          typeof value === 'string' ? /^\{\{([A-Za-z][A-Za-z0-9_]{0,63})\}\}$/.exec(value) : null;
        if (match && !types[match[1]!] && selected?.columns[name])
          types[match[1]!] = selected.columns[name]!;
      }
      pending('db-' + key, false);
      apply({ ...next, parameterTypes: types });
    } catch {
      pending('db-' + key, true);
    }
  }
  function resetFields(
    connection: DatabaseConnectionMetadata | undefined,
    action: DatabaseQueryConfig['action']
  ) {
    setFilters('{}');
    setValues('{}');
    pending('db-filters', false);
    pending('db-values', false);
    apply({
      connectionId: connection?.id ?? '',
      action,
      filters: {},
      values: {},
      limit: config.limit,
    });
  }
  return (
    <div className="grid gap-3">
      <label className="grid gap-1 text-xs text-muted">
        Approved database
        <select
          className="studio-field"
          value={config.connectionId}
          onChange={event => {
            const connection = connections.find(item => item.id === event.target.value);
            resetFields(connection, connection?.operations[0] ?? 'select');
          }}
        >
          <option value="">Select connection</option>
          {config.connectionId && !selected && (
            <option value={config.connectionId}>Connection unavailable</option>
          )}
          {connections.map(item => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.table}
            </option>
          ))}
        </select>
      </label>
      {unavailable && <p className="text-error text-xs">Could not load database connections.</p>}
      <a
        className="text-xs underline"
        href={`/studio/projects/${encodeURIComponent(projectId)}#database-connections`}
        target="_blank"
        rel="noreferrer"
      >
        Manage approved databases
      </a>
      {selected && (
        <>
          <p className="text-xs text-muted">
            {Object.entries(selected.columns)
              .map(([name, type]) => `${name}: ${type}`)
              .join(', ')}
          </p>
          <label className="grid gap-1 text-xs text-muted">
            Operation
            <select
              className="studio-field"
              value={config.action}
              onChange={event =>
                resetFields(selected, event.target.value as DatabaseQueryConfig['action'])
              }
            >
              {selected.operations.map(action => (
                <option key={action}>{action}</option>
              ))}
            </select>
          </label>
          {config.action !== 'insert' && (
            <label className="grid gap-1 text-xs text-muted">
              Equality filters (JSON)
              <textarea
                className="studio-field font-mono"
                value={filters}
                onChange={event => updateFields('filters', event.target.value)}
              />
            </label>
          )}
          {(config.action === 'insert' || config.action === 'update') && (
            <label className="grid gap-1 text-xs text-muted">
              Values (JSON)
              <textarea
                className="studio-field font-mono"
                value={values}
                onChange={event => updateFields('values', event.target.value)}
              />
            </label>
          )}
          <p className="text-xs text-muted">
            Use {'{{name}}'} in a JSON string to expose a typed graph input. Updates and deletes
            require filters.
          </p>
          {databaseParameters(config).map(parameter => {
            const name = parameter.id.slice('variable:'.length);
            return (
              <label key={name} className="grid gap-1 text-xs text-muted">
                {name} type
                <select
                  className="studio-field"
                  value={parameter.type}
                  onChange={event =>
                    apply({
                      ...config,
                      parameterTypes: {
                        ...config.parameterTypes,
                        [name]: event.target.value as HandleType,
                      },
                    })
                  }
                >
                  {handleTypes.map(type => (
                    <option key={type}>{type}</option>
                  ))}
                </select>
              </label>
            );
          })}
          {config.action === 'select' && (
            <fieldset>
              <legend className="text-xs text-muted">Return columns</legend>
              {Object.keys(selected.columns).map(name => (
                <label className="flex gap-2 items-center text-xs" key={name}>
                  <input
                    type="checkbox"
                    checked={(config.columns ?? Object.keys(selected.columns)).includes(name)}
                    onChange={event => {
                      const previous = config.columns ?? Object.keys(selected.columns);
                      const columns = event.target.checked
                        ? [...previous, name]
                        : previous.filter(item => item !== name);
                      if (columns.length) apply({ ...config, columns });
                    }}
                  />
                  {name}
                </label>
              ))}
            </fieldset>
          )}
          <label className="grid gap-1 text-xs text-muted">
            Maximum rows
            <input
              className="studio-field"
              type="number"
              min={1}
              max={100}
              value={config.limit}
              onChange={event => {
                const limit = Number(event.target.value);
                if (Number.isInteger(limit) && limit >= 1 && limit <= 100)
                  apply({ ...config, limit });
              }}
            />
          </label>
        </>
      )}
    </div>
  );
}
