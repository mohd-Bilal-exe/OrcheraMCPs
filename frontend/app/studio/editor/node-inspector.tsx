'use client';

import { StudioHelp } from '../studio-help';
import {
  httpsMethods,
  httpsRequestParameters,
  isResendMailbox,
  nodeHandles,
} from '@orchera/contracts';
import type {
  CanvasPort,
  GraphDefinition,
  HttpsRequestConfig,
  LiteralValue,
  NodeHandle,
  NodeInstance,
  ObjectSchema,
  ProjectConnection,
  ResendEmailConfig,
} from '@orchera/contracts';
import type { ProjectPinMetadata } from '../data';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  canConnect,
  connectedPorts,
  disconnect,
  graphEdges,
  isPrimaryPort,
  nodeLabels,
  portLabel,
  replaceNodes,
  savedCanvasPorts,
  setCanvasPorts,
  validLiteral,
} from './model';
import type { DraftEdge } from './model';

const fieldTypes = ['number', 'integer', 'string', 'boolean'] as const;
type Field = { name: string; type: (typeof fieldTypes)[number]; required: boolean };

function usePendingFields(pending: PendingFields, key: string, dirty: boolean) {
  useEffect(() => {
    pending(key, dirty);
    return () => pending(key, false);
  }, [pending, key, dirty]);
}

function HttpsRequestFields({
  config,
  apply,
  pending,
  connections,
}: {
  config: HttpsRequestConfig;
  apply: (config: HttpsRequestConfig) => void;
  pending: PendingFields;
  connections: readonly ProjectConnection[];
}) {
  const [url, setUrl] = useState(config.url);
  const [method, setMethod] = useState(config.method);
  const [credentialId, setCredentialId] = useState(config.credentialId ?? '');
  const [connectionId, setConnectionId] = useState(config.connectionId ?? '');
  const approved = connections.filter(item => item.kind === 'https' && item.status === 'approved');
  const selected = approved.find(item => item.id === connectionId);
  const [error, setError] = useState('');
  usePendingFields(
    pending,
    'request',
    url !== config.url ||
      method !== config.method ||
      credentialId !== (config.credentialId ?? '') ||
      connectionId !== (config.connectionId ?? '')
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const destination = url.trim();
    const credential = credentialId.trim();
    if (
      credential &&
      !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(credential)
    ) {
      setError('Enter a valid project credential ID.');
      return;
    }
    const next: HttpsRequestConfig = {
      url: destination,
      method,
      retry: 'never',
      ...(credential ? { credentialId: credential } : {}),
      ...(connectionId ? { connectionId } : {}),
    };
    if (!httpsRequestParameters(next)) {
      setError('Enter a canonical HTTPS URL with optional whole path or query value parameters.');
      return;
    }
    setError('');
    setUrl(destination);
    setCredentialId(credential);
    apply(next);
  }

  return (
    <form className="grid gap-3" onSubmit={submit}>
      <label className="grid gap-1 text-xs text-muted">
        Project connection
        <select
          className="studio-field"
          value={connectionId}
          onChange={event => {
            const id = event.target.value;
            const connection = approved.find(item => item.id === id);
            setConnectionId(id);
            setCredentialId(connection?.credentialId ?? '');
            if (connection) {
              setUrl(connection.url);
              const allowed = httpsMethods.filter(value => connection.operations.includes(value));
              if (!allowed.includes(method)) setMethod(allowed[0] ?? 'GET');
            }
          }}
        >
          <option value="">Public HTTPS request</option>
          {connectionId && !selected && (
            <option value={connectionId}>Unavailable connection</option>
          )}
          {approved.map(item => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Method
        <select
          className="studio-field"
          value={method}
          onChange={event => {
            const value = httpsMethods.find(item => item === event.target.value);
            if (value) setMethod(value);
          }}
        >
          {httpsMethods
            .filter(value => !selected || selected.operations.includes(value))
            .map(value => (
              <option key={value}>{value}</option>
            ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Approved HTTPS URL or template
        <input
          className="studio-field font-mono"
          type="text"
          inputMode="url"
          value={url}
          required
          readOnly={Boolean(selected)}
          maxLength={2048}
          onChange={event => setUrl(event.target.value)}
        />
      </label>
      <p className="text-xs text-muted">
        Use {'{parameter}'} in a whole path segment or query value, then connect the generated input
        port. Public reads follow project policy. Other requests require an approved project
        connection.
      </p>
      <label className="grid gap-1 text-xs text-muted">
        Project credential ID (optional)
        <input
          className="studio-field font-mono"
          value={credentialId}
          maxLength={36}
          readOnly={Boolean(selected)}
          onChange={event => setCredentialId(event.target.value)}
        />
      </label>
      {credentialId.trim() && (
        <p className="text-xs text-muted">
          A credentialed request exposes only the response status.
        </p>
      )}
      {method !== 'GET' && method !== 'HEAD' && (
        <p className="text-xs text-muted">
          This operation may change external data. Draft tests require owner confirmation.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <button className="studio-button justify-self-start" type="submit">
        Stage request settings
      </button>
    </form>
  );
}

function SchemaFields({
  schema,
  apply,
  pending,
}: {
  schema: ObjectSchema;
  apply: (schema: ObjectSchema) => void;
  pending: PendingFields;
}) {
  const [fields, setFields] = useState<Field[]>(() =>
    Object.entries(schema.properties).map(([name, property]) => ({
      name,
      type: property.type,
      required: schema.required.includes(name),
    }))
  );
  const [error, setError] = useState('');
  usePendingFields(
    pending,
    'schema',
    fields.length !== Object.keys(schema.properties).length ||
      fields.some(
        field =>
          !Object.hasOwn(schema.properties, field.name) ||
          schema.properties[field.name]?.type !== field.type ||
          schema.required.includes(field.name) !== field.required
      ) ||
      new Set(fields.map(field => field.name)).size !== fields.length
  );
  function update(index: number, patch: Partial<Field>) {
    setFields(previous =>
      previous.map((field, position) => (position === index ? { ...field, ...patch } : field))
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const names = fields.map(field => field.name);
    if (
      new Set(names).size !== names.length ||
      names.some(
        name =>
          !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
          ['__proto__', 'constructor', 'prototype'].includes(name)
      )
    ) {
      setError(
        'Use unique field names made of letters, digits or underscores, starting with a letter or underscore.'
      );
      return;
    }
    setError('');
    apply({
      type: 'object',
      properties: Object.fromEntries(fields.map(field => [field.name, { type: field.type }])),
      required: fields.filter(field => field.required).map(field => field.name),
      additionalProperties: false,
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-3">
      {fields.map((field, index) => (
        <div key={index} className="grid gap-2 border-b border-line pb-3">
          <label className="grid gap-1 text-xs text-muted">
            Field {index + 1} name
            <input
              required
              value={field.name}
              onChange={event => update(index, { name: event.target.value })}
              className="studio-field font-mono"
            />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Field {index + 1} type
            <select
              value={field.type}
              onChange={event => update(index, { type: event.target.value as Field['type'] })}
              className="studio-field"
            >
              {fieldTypes.map(type => (
                <option key={type}>{type}</option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={field.required}
                onChange={event => update(index, { required: event.target.checked })}
                className="accent-accent"
              />{' '}
              Required
            </label>
            <button
              className="text-xs text-muted hover:text-error"
              type="button"
              onClick={() =>
                setFields(previous => previous.filter((_value, position) => index !== position))
              }
            >
              Remove field
            </button>
          </div>
        </div>
      ))}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className="studio-button"
          type="button"
          onClick={() =>
            setFields(previous => [...previous, { name: '', type: 'number', required: true }])
          }
        >
          Add field
        </button>
        <button className="studio-button" type="submit">
          Stage schema
        </button>
      </div>
    </form>
  );
}

function InputSource({
  graph,
  node,
  handle,
  connect,
  clear,
  literal,
  pending,
}: {
  graph: GraphDefinition;
  node: NodeInstance;
  handle: NodeHandle;
  connect: (edge: Omit<DraftEdge, 'id'>) => void;
  clear: (handleId: string) => void;
  literal: (handleId: string, value: LiteralValue) => void;
  pending: PendingFields;
}) {
  const candidates = graph.nodes.flatMap((source, index) =>
    nodeHandles(source).outputs.flatMap(output => {
      const edge = {
        sourceNodeId: source.id,
        sourceHandleId: output.id,
        targetNodeId: node.id,
        targetHandleId: handle.id,
      };
      return canConnect(graph, edge)
        ? [{ edge, title: `${index + 1}. ${nodeLabels[source.type]} · ${output.id}` }]
        : [];
    })
  );
  const edge = graphEdges(graph).find(
    item => item.targetNodeId === node.id && item.targetHandleId === handle.id
  );
  const binding = graph.bindings?.find(
    item => item.targetNodeId === node.id && item.targetHandleId === handle.id
  );
  const active =
    edge &&
    candidates.findIndex(
      item =>
        item.edge.sourceNodeId === edge.sourceNodeId &&
        item.edge.sourceHandleId === edge.sourceHandleId
    );
  const constant = binding?.source.kind === 'literal' ? JSON.stringify(binding.source.value) : '';
  const [value, setValue] = useState(constant);
  const [error, setError] = useState('');
  usePendingFields(pending, `constant:${handle.id}`, value !== constant);

  function applyConstant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const parsed: unknown = JSON.parse(value);
      if (!validLiteral(parsed, handle.type)) throw new Error();
      literal(handle.id, parsed as LiteralValue);
      setValue(JSON.stringify(parsed));
      setError('');
    } catch {
      setError(`Enter a JSON ${handle.type}.`);
    }
  }

  return (
    <div className="space-y-2 border-t border-line pt-3">
      <label className="grid gap-1 text-xs text-muted">
        {handle.id.replace('result:', '')} source
        <select
          className="studio-field"
          value={active !== undefined && active >= 0 ? active : constant ? 'literal' : ''}
          onChange={event => {
            const option = event.target.value;
            if (option === 'literal') return;
            setValue('');
            setError('');
            if (!option) clear(handle.id);
            else {
              const candidate = candidates[Number(option)];
              if (candidate) connect(candidate.edge);
            }
          }}
        >
          <option value="">Unconnected</option>
          {constant && <option value="literal">Constant {constant}</option>}
          {candidates.map(({ edge: candidate, title }, index) => (
            <option
              key={JSON.stringify([candidate.sourceNodeId, candidate.sourceHandleId])}
              value={index}
            >
              {title}
            </option>
          ))}
        </select>
      </label>
      {handle.type !== 'object' && (
        <form onSubmit={applyConstant} className="space-y-2">
          <label className="grid gap-1 text-xs text-muted">
            {handle.id.replace('result:', '')} constant
            <input
              className="studio-field font-mono"
              value={value}
              onChange={event => setValue(event.target.value)}
              placeholder={
                handle.type === 'string' ? '"text"' : handle.type === 'boolean' ? 'true' : '0'
              }
            />
          </label>
          <button className="studio-button" type="submit" disabled={!value.trim()}>
            Stage constant
          </button>
          {error && (
            <p role="alert" className="text-xs text-error">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

type PendingFields = (key: string, dirty: boolean) => void;

export function NodeConfiguration({
  original,
  nodeId,
  apply,
  close,
  connections,
  pins,
}: {
  original: GraphDefinition;
  nodeId: string;
  apply: (graph: GraphDefinition) => void;
  close: () => void;
  connections: readonly ProjectConnection[];
  pins: readonly ProjectPinMetadata[];
}) {
  const [graph, setGraph] = useState(original);
  const [pendingFields, setPendingFields] = useState<ReadonlySet<string>>(() => new Set());
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const reportPending = useCallback<PendingFields>((key, dirty) => {
    setPendingFields(previous => {
      if (previous.has(key) === dirty) return previous;
      const next = new Set(previous);
      if (dirty) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const node = graph.nodes.find(item => item.id === nodeId);
  if (!node) return null;
  const handles = nodeHandles(node);
  const ports = savedCanvasPorts(graph, node.id);
  const connected = connectedPorts(graph).get(node.id);
  const targets = new Set(graph.edges.map(edge => edge.id));
  const bindings = new Set(graph.bindings?.map(binding => binding.id));
  const removals =
    original.edges.filter(edge => !targets.has(edge.id)).length +
    (original.bindings ?? []).filter(binding => !bindings.has(binding.id)).length;

  function update(next: NodeInstance) {
    setGraph(current =>
      replaceNodes(
        current,
        current.nodes.map(item => (item.id === next.id ? next : item))
      )
    );
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="node-configuration-title"
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto border border-line bg-panel text-foreground backdrop:bg-black/65"
      onCancel={event => {
        event.preventDefault();
        event.currentTarget.close();
        close();
      }}
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-panel px-5 py-4">
        <h2 id="node-configuration-title" className="text-lg font-semibold">
          Configure {nodeLabels[node.type]}
          <StudioHelp topic="Configure node">
            Apply changes to update this node in the editor. Cancel discards the modal edits.
          </StudioHelp>
        </h2>
        <button
          type="button"
          className="studio-button"
          onClick={() => {
            dialog.current?.close();
            close();
          }}
        >
          Cancel
        </button>
      </header>
      <div className="space-y-5 p-5">
        {(node.type === 'tool-input' || node.type === 'tool-output') && (
          <SchemaFields
            key={JSON.stringify(node.config.schema)}
            schema={node.config.schema}
            pending={reportPending}
            apply={schema => update({ ...node, config: { schema } })}
          />
        )}
        {node.type === 'https-request' && (
          <HttpsRequestFields
            key={JSON.stringify(node.config)}
            config={node.config}
            connections={connections}
            pending={reportPending}
            apply={config => update({ ...node, config })}
          />
        )}
        {node.type === 'external-mcp' && (
          <ToolPinFields
            key={node.config.pinId}
            pinId={node.config.pinId}
            pins={pins}
            pending={reportPending}
            apply={pinId => update({ ...node, config: { pinId } })}
          />
        )}
        {node.type === 'resend-email' && (
          <ResendFields
            key={JSON.stringify(node.config)}
            config={node.config}
            pending={reportPending}
            apply={config => update({ ...node, config })}
          />
        )}
        {handles.inputs.map(handle => (
          <InputSource
            key={`${handle.id}:${handle.type}`}
            graph={graph}
            node={node}
            handle={handle}
            pending={reportPending}
            connect={edge => {
              if (!canConnect(graph, edge)) return;
              const id = crypto.randomUUID();
              setGraph(current => {
                const next = disconnect(current, edge.targetNodeId, edge.targetHandleId);
                return { ...next, edges: [...next.edges, { ...edge, id }] };
              });
            }}
            clear={port => setGraph(current => disconnect(current, node.id, port))}
            literal={(targetHandleId, value) => {
              const id = crypto.randomUUID();
              setGraph(current => {
                const next = disconnect(current, node.id, targetHandleId);
                return {
                  ...next,
                  bindings: [
                    ...(next.bindings ?? []),
                    {
                      id,
                      targetNodeId: node.id,
                      targetHandleId,
                      source: { kind: 'literal', value },
                    },
                  ],
                };
              });
            }}
          />
        ))}
        <section
          aria-labelledby="node-port-exposure"
          className="space-y-3 border-t border-line pt-4"
        >
          <h3 id="node-port-exposure" className="font-semibold">
            Canvas ports
          </h3>
          {(['inputs', 'outputs'] as const).flatMap(direction =>
            handles[direction].map(handle => {
              const port = ports[direction].find(item => item.id === handle.id);
              const primary = isPrimaryPort(node, direction, handle.id);
              const linked = connected?.[direction].has(handle.id);
              const title = `${direction === 'inputs' ? 'Input' : 'Output'} ${portLabel(handle.id)}`;
              const modify = (patch: Partial<CanvasPort>) => {
                const next = { ...port, id: handle.id, ...patch };
                const remaining = ports[direction].filter(item => item.id !== handle.id);
                if (next.exposed || next.label?.trim()) remaining.push(next);
                setGraph(current =>
                  setCanvasPorts(current, node.id, { ...ports, [direction]: remaining })
                );
              };
              return (
                <div
                  key={`${direction}:${handle.id}`}
                  className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
                >
                  <label className="flex flex-wrap items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      checked={Boolean(primary || linked || port?.exposed)}
                      disabled={Boolean(primary || linked)}
                      onChange={event => modify({ exposed: event.target.checked })}
                    />
                    <span>
                      {title} · {handle.type}
                    </span>
                    {linked ? (
                      <span className="text-muted">Connected</span>
                    ) : (
                      primary && <span className="text-muted">Primary</span>
                    )}
                  </label>
                  <label className="grid gap-1 text-xs text-muted">
                    <span className="sr-only">{title} label</span>
                    <input
                      className="studio-field"
                      placeholder={portLabel(handle.id)}
                      maxLength={80}
                      value={port?.label ?? ''}
                      onChange={event => modify({ label: event.target.value })}
                      onBlur={event => {
                        const label = event.target.value.trim();
                        if (label !== event.target.value) modify({ label: label || undefined });
                      }}
                    />
                  </label>
                </div>
              );
            })
          )}
          {!handles.inputs.length && !handles.outputs.length && (
            <p className="text-sm text-muted">This node has no typed ports.</p>
          )}
        </section>
      </div>
      <footer className="sticky bottom-0 grid gap-2 border-t border-line bg-panel px-5 py-4">
        {pendingFields.size > 0 && (
          <p className="text-xs text-muted" role="status">
            Stage the settings or constants you changed to include them.
          </p>
        )}
        {removals > 0 && (
          <p className="text-sm text-error" role="status">
            This edit replaces or removes {removals} existing{' '}
            {removals === 1 ? 'connection or binding' : 'connections or bindings'}.
          </p>
        )}
        <button
          type="button"
          className="studio-action justify-self-end"
          disabled={graph === original || pendingFields.size > 0}
          onClick={() => {
            dialog.current?.close();
            apply(graph);
          }}
        >
          {removals > 0 ? 'Apply and confirm changes' : 'Apply changes'}
        </button>
      </footer>
    </dialog>
  );
}

function ToolPinFields({
  pinId,
  pending,
  apply,
  pins,
}: {
  pinId: string;
  pending: PendingFields;
  apply: (pinId: string) => void;
  pins: readonly ProjectPinMetadata[];
}) {
  const [value, setValue] = useState(pinId);
  usePendingFields(pending, 'pin', value !== pinId);
  return (
    <form
      className="grid gap-3"
      onSubmit={event => {
        event.preventDefault();
        apply(value);
      }}
    >
      <label className="grid gap-1 text-xs text-muted">
        Project tool pin ID
        <input
          className="studio-field font-mono"
          list="project-tool-pins"
          value={value}
          onChange={event => setValue(event.target.value)}
          pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}"
          title="Use the UUID returned when the project tool was pinned."
          required
        />
        <datalist id="project-tool-pins">
          {pins.map(pin => (
            <option key={pin.id} value={pin.id}>
              {pin.snapshot.name}
            </option>
          ))}
        </datalist>
      </label>
      <button className="studio-button justify-self-start" type="submit">
        Stage tool pin
      </button>
    </form>
  );
}

function ResendFields({
  config,
  pending,
  apply,
}: {
  config: ResendEmailConfig;
  pending: PendingFields;
  apply: (config: ResendEmailConfig) => void;
}) {
  const [sender, setSender] = useState(config.sender);
  const [recipients, setRecipients] = useState(config.recipients.join('\n'));
  const [credential, setCredential] = useState(config.credentialId);
  const [format, setFormat] = useState(config.format);
  const [error, setError] = useState('');
  usePendingFields(
    pending,
    'resend',
    sender !== config.sender ||
      recipients !== config.recipients.join('\n') ||
      credential !== config.credentialId ||
      format !== config.format
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = sender.trim();
    const list = recipients
      .split(/\r?\n/)
      .map(item => item.trim())
      .filter(Boolean);
    const credentialId = credential.trim();
    if (!isResendMailbox(address)) {
      setError('Enter a valid sender email address.');
      return;
    }
    if (
      !list.length ||
      list.length > 32 ||
      !list.every(isResendMailbox) ||
      new Set(list).size !== list.length
    ) {
      setError('Enter 1 to 32 unique recipient addresses, one per line.');
      return;
    }
    if (
      !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(credentialId)
    ) {
      setError('Enter the project credential ID for api.resend.com.');
      return;
    }
    setError('');
    setSender(address);
    setRecipients(list.join('\n'));
    setCredential(credentialId);
    apply({ sender: address, recipients: list, credentialId, format });
  }

  return (
    <form className="grid gap-3" onSubmit={submit}>
      <label className="grid gap-1 text-xs text-muted">
        Sender email
        <input
          className="studio-field"
          type="email"
          value={sender}
          maxLength={254}
          onChange={event => setSender(event.target.value)}
          required
        />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Recipient allowlist (one address per line)
        <textarea
          className="studio-field min-h-20 py-2"
          value={recipients}
          maxLength={8160}
          onChange={event => setRecipients(event.target.value)}
          required
        />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Project credential ID
        <input
          className="studio-field font-mono"
          value={credential}
          maxLength={36}
          onChange={event => setCredential(event.target.value)}
          required
        />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Content format
        <select
          className="studio-field"
          value={format}
          onChange={event => setFormat(event.target.value === 'html' ? 'html' : 'text')}
        >
          <option value="text">Plain text</option>
          <option value="html">HTML</option>
        </select>
      </label>
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <button className="studio-button justify-self-start" type="submit">
        Stage Resend settings
      </button>
    </form>
  );
}
