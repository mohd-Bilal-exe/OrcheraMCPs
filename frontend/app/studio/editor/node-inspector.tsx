'use client';

import {
  handleTypes,
  urlFields,
  requestUrl,
  httpsBodyMethods,
  httpsMethods,
  httpsRequestParameters,
  httpsInputParameters,
  httpsParameterType,
  nodeHandles,
  isResendMailbox,
  resendApiOrigin,
  parseMathExpression,
  variableNames,
} from '@orchera/contracts';
import type {
  CanvasPort,
  GraphDefinition,
  HandleType,
  HttpsRequestConfig,
  LiteralValue,
  NodeHandle,
  NodeInstance,
  ObjectSchema,
  ProjectConnection,
  RequestFields,
  RequestValue,
  ResendEmailConfig,
} from '@orchera/contracts';
import type { ProjectCredentialMetadata, ProjectPinMetadata } from '../data';
import { useEffect, useCallback, useRef, useState } from 'react';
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
import { StudioHelp } from '../studio-help';
import { DatabaseQueryFields } from './db-query-fields';

type PendingFields = (key: string, invalid: boolean) => void;
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const validName = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
  !['__proto__', 'constructor', 'prototype'].includes(name);

function TypeSelect({
  value,
  change,
  types = handleTypes,
}: {
  value: HandleType;
  change: (type: HandleType) => void;
  types?: readonly HandleType[];
}) {
  return (
    <select
      className="studio-field"
      value={value}
      onChange={event => change(event.target.value as HandleType)}
    >
      {types.map(type => (
        <option key={type}>{type}</option>
      ))}
    </select>
  );
}

type SchemaField = { name: string; type: HandleType; required: boolean };
function SchemaFields({
  schema,
  apply,
  pending,
}: {
  schema: ObjectSchema;
  apply: (schema: ObjectSchema) => void;
  pending: PendingFields;
}) {
  const [fields, setFields] = useState<SchemaField[]>(() =>
    Object.entries(schema.properties).map(([name, property]) => ({
      name,
      type: property.type,
      required: schema.required.includes(name),
    }))
  );
  const [error, setError] = useState('');
  function change(next: SchemaField[]) {
    setFields(next);
    const names = next.map(field => field.name);
    const invalid = names.some(name => !validName(name)) || new Set(names).size !== names.length;
    pending('schema', invalid);
    setError(invalid ? 'Use unique field names containing letters, digits and underscores.' : '');
    if (!invalid)
      apply({
        type: 'object',
        properties: Object.fromEntries(next.map(field => [field.name, { type: field.type }])),
        required: next.filter(field => field.required).map(field => field.name),
        additionalProperties: false,
      });
  }
  function update(index: number, patch: Partial<SchemaField>) {
    change(fields.map((field, position) => (position === index ? { ...field, ...patch } : field)));
  }
  return (
    <div className="grid gap-3">
      {fields.map((field, index) => (
        <div key={index} className="grid gap-2 border-b border-line pb-3">
          <label className="grid gap-1 text-xs text-muted">
            Field name
            <input
              value={field.name}
              onChange={event => update(index, { name: event.target.value })}
              className="studio-field font-mono"
            />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Type
            <TypeSelect value={field.type} change={type => update(index, { type })} />
          </label>
          <div className="flex justify-between gap-2">
            <label className="flex gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={field.required}
                onChange={event => update(index, { required: event.target.checked })}
              />
              Required
            </label>
            <button
              type="button"
              className="text-xs text-muted hover:text-error"
              onClick={() => change(fields.filter((_, position) => position !== index))}
            >
              Remove field
            </button>
          </div>
        </div>
      ))}
      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}
      <button
        type="button"
        className="studio-button justify-self-start"
        onClick={() => {
          let index = fields.length + 1;
          while (fields.some(field => field.name === `field_${index}`)) index++;
          change([...fields, { name: `field_${index}`, type: 'string', required: true }]);
        }}
      >
        Add field
      </button>
    </div>
  );
}

function ValueEditor({
  field,
  change,
  disabled,
}: {
  field: RequestValue;
  change: (value: RequestValue) => void;
  disabled: boolean;
}) {
  return (
    <div className="grid gap-1">
      <select
        aria-label="Value source"
        disabled={disabled}
        className="studio-field"
        value={field.mode}
        onChange={event =>
          change({ mode: event.target.value === 'input' ? 'input' : 'fixed', value: field.value })
        }
      >
        <option value="fixed">Fixed value</option>
        <option value="input">Graph input</option>
      </select>
      <input
        aria-label={field.mode === 'input' ? 'Handle name' : 'Fixed value'}
        className="studio-field font-mono"
        readOnly={disabled}
        value={field.value}
        maxLength={512}
        onChange={event => {
          const value = event.target.value;
          const token = /^\{\{([A-Za-z][A-Za-z0-9_-]{0,63})\}\}$/.exec(value);
          change(token ? { mode: 'input', value: token[1]! } : { ...field, value });
        }}
        placeholder={field.mode === 'input' ? 'city' : 'value'}
      />
      {field.mode === 'input' && <span className="text-xs text-muted">Input handle · string</span>}
    </div>
  );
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
  const [fields, setFields] = useState(() => urlFields(config.url));
  const [error, setError] = useState('');
  const approved = connections.filter(item => item.kind === 'https' && item.status === 'approved');
  const selected = approved.find(item => item.id === config.connectionId);
  function applyUrl(url: string) {
    apply({
      ...config,
      url,
      ...(!config.url
        ? {
            parameterTypes: {
              value: httpsParameterType(config, 'value'),
              ...config.parameterTypes,
            },
          }
        : {}),
    });
  }
  function updateFields(next: RequestFields) {
    setFields(next);
    const url = requestUrl(next);
    pending('request', url === undefined);
    setError(
      url === undefined
        ? 'Enter a valid fixed HTTPS origin, path and query values. Graph input names must begin with a letter.'
        : ''
    );
    if (url !== undefined) applyUrl(url);
  }
  return (
    <div className="grid gap-3">
      <label className="grid gap-1 text-xs text-muted">
        Project connection
        <select
          className="studio-field"
          value={config.connectionId ?? ''}
          onChange={event => {
            const connection = approved.find(item => item.id === event.target.value);
            const allowed = httpsMethods.filter(method => connection?.operations.includes(method));
            const url = connection?.url ?? config.url;
            setFields(urlFields(url));
            setError('');
            pending('request', false);
            const method =
              connection && !allowed.includes(config.method)
                ? (allowed[0] ?? 'GET')
                : config.method;
            const next: HttpsRequestConfig = {
              url,
              method,
              retry: 'never',
              ...(config.bodyType && httpsBodyMethods.includes(method)
                ? { bodyType: config.bodyType }
                : {}),
              ...(connection ? { connectionId: connection.id } : {}),
              ...(connection?.credentialId
                ? { credentialId: connection.credentialId }
                : config.responseType && method !== 'HEAD'
                  ? { responseType: config.responseType }
                  : {}),
            };
            apply(next);
          }}
        >
          <option value="">Public HTTPS request</option>
          {config.connectionId && !selected && (
            <option value={config.connectionId}>Unavailable connection</option>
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
          value={config.method}
          onChange={event => {
            const method = httpsMethods.find(item => item === event.target.value);
            if (method)
              apply({
                ...config,
                method,
                bodyType: httpsBodyMethods.includes(method) ? config.bodyType : undefined,
                responseType: method === 'HEAD' ? undefined : config.responseType,
              });
          }}
        >
          {httpsMethods
            .filter(method => !selected || selected.operations.includes(method))
            .map(method => (
              <option key={method}>{method}</option>
            ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted">
        HTTPS origin (or paste an existing URL)
        <input
          className="studio-field font-mono"
          value={fields.origin}
          placeholder="https://api.example.com"
          readOnly={Boolean(selected)}
          onChange={event => {
            const value = event.target.value;
            const imported = urlFields(value);
            if (
              imported.origin &&
              httpsRequestParameters({ method: 'GET', url: value, retry: 'never' }) !== undefined
            ) {
              setFields(imported);
              setError('');
              pending('request', false);
              applyUrl(value);
            } else updateFields({ ...fields, origin: value });
          }}
        />
      </label>
      <section className="grid gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold">Path segments</h3>
          <button
            type="button"
            className="text-xs text-accent"
            disabled={Boolean(selected)}
            onClick={() =>
              updateFields({ ...fields, path: [...fields.path, { mode: 'fixed', value: '' }] })
            }
          >
            + Add segment
          </button>
        </div>
        {fields.path.map((field, index) => (
          <div className="grid gap-1 border border-line p-2" key={index}>
            <div className="flex justify-between text-xs text-muted">
              <span>Segment {index + 1}</span>
              <button
                type="button"
                disabled={Boolean(selected)}
                onClick={() =>
                  updateFields({ ...fields, path: fields.path.filter((_, i) => i !== index) })
                }
              >
                Remove
              </button>
            </div>
            <ValueEditor
              field={field}
              disabled={Boolean(selected)}
              change={value =>
                updateFields({
                  ...fields,
                  path: fields.path.map((part, i) => (i === index ? value : part)),
                })
              }
            />
          </div>
        ))}
      </section>
      <section className="grid gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold">Query parameters</h3>
          <button
            type="button"
            className="text-xs text-accent"
            disabled={Boolean(selected)}
            onClick={() =>
              updateFields({
                ...fields,
                query: [...fields.query, { key: 'parameter', mode: 'fixed', value: '' }],
              })
            }
          >
            + Add parameter
          </button>
        </div>
        {fields.query.map((field, index) => (
          <div key={index} className="grid gap-1 border border-line p-2">
            <label className="grid gap-1 text-xs text-muted">
              Query key
              <input
                className="studio-field font-mono"
                value={field.key}
                readOnly={Boolean(selected)}
                onChange={event =>
                  updateFields({
                    ...fields,
                    query: fields.query.map((part, i) =>
                      i === index ? { ...part, key: event.target.value } : part
                    ),
                  })
                }
              />
            </label>
            <ValueEditor
              field={field}
              disabled={Boolean(selected)}
              change={value =>
                updateFields({
                  ...fields,
                  query: fields.query.map((part, i) =>
                    i === index ? { ...part, ...value } : part
                  ),
                })
              }
            />
            <button
              type="button"
              disabled={Boolean(selected)}
              className="justify-self-end text-xs text-muted"
              onClick={() =>
                updateFields({ ...fields, query: fields.query.filter((_, i) => i !== index) })
              }
            >
              Remove
            </button>
          </div>
        ))}
      </section>
      <div className="grid gap-1 text-xs text-muted">
        <span>Request preview</span>
        <code className="break-all border border-line bg-deep p-2">
          {selected ? config.url : (requestUrl(fields) ?? 'Invalid destination')}
        </code>
      </div>
      {httpsInputParameters(config).map(({ name }) => (
        <label className="grid gap-1 text-xs text-muted" key={name}>
          Input type for {name}
          <TypeSelect
            types={['string', 'number', 'integer', 'boolean']}
            value={httpsParameterType(config, name)}
            change={type =>
              apply({
                ...config,
                parameterTypes: {
                  ...config.parameterTypes,
                  [name]: type as 'string' | 'number' | 'integer' | 'boolean',
                },
              })
            }
          />
        </label>
      ))}
      {httpsBodyMethods.includes(config.method) && (
        <label className="grid gap-1 text-xs text-muted">
          Request body type
          <select
            className="studio-field"
            value={config.bodyType ?? ''}
            onChange={event =>
              apply({
                ...config,
                bodyType:
                  event.target.value === 'object' || event.target.value === 'array'
                    ? event.target.value
                    : undefined,
              })
            }
          >
            <option value="">Raw text</option>
            <option value="object">JSON object</option>
            <option value="array">JSON array</option>
          </select>
        </label>
      )}
      {config.credentialId || config.method === 'HEAD' ? (
        <p className="text-xs text-muted">This request exposes response status only.</p>
      ) : (
        <label className="grid gap-1 text-xs text-muted">
          Response output
          <select
            className="studio-field"
            value={config.responseType ?? ''}
            onChange={event =>
              apply({
                ...config,
                responseType:
                  event.target.value === 'object' || event.target.value === 'array'
                    ? event.target.value
                    : undefined,
              })
            }
          >
            <option value="">Status and raw text</option>
            <option value="object">Status, raw text and JSON object</option>
            <option value="array">Status, raw text and JSON array</option>
          </select>
        </label>
      )}
      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}
    </div>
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
  clear: () => void;
  literal: (value: LiteralValue) => void;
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
        ? [{ edge, title: `${index + 1}. ${nodeLabels[source.type]} · ${portLabel(output.id)}` }]
        : [];
    })
  );
  const edge = graphEdges(graph).find(
    item => item.targetNodeId === node.id && item.targetHandleId === handle.id
  );
  const binding = graph.bindings?.find(
    item => item.targetNodeId === node.id && item.targetHandleId === handle.id
  );
  const initialLiteral = binding?.source.kind === 'literal';
  const [fixed, setFixed] = useState(initialLiteral);
  const [value, setValue] = useState(
    binding?.source.kind === 'literal'
      ? handle.type === 'string'
        ? String(binding.source.value)
        : JSON.stringify(binding.source.value)
      : ''
  );
  const [error, setError] = useState('');
  const key = `constant:${handle.id}`;
  useEffect(() => () => pending(key, false), [key, pending]);
  const active = edge
    ? candidates.findIndex(
        item =>
          item.edge.sourceNodeId === edge.sourceNodeId &&
          item.edge.sourceHandleId === edge.sourceHandleId
      )
    : -1;
  function changeValue(text: string) {
    setValue(text);
    try {
      const parsed: unknown = handle.type === 'string' ? text : JSON.parse(text);
      if (!validLiteral(parsed, handle.type)) throw new Error();
      literal(parsed as LiteralValue);
      pending(key, false);
      setError('');
    } catch {
      pending(key, true);
      setError(`Enter a JSON ${handle.type} value.`);
    }
  }
  return (
    <div className="grid gap-2 border-t border-line pt-3">
      <label className="grid gap-1 text-xs text-muted">
        {portLabel(handle.id)} · {handle.type} {handle.required ? '· required' : ''}
        <select
          className="studio-field"
          value={fixed ? 'literal' : active >= 0 ? String(active) : ''}
          onChange={event => {
            const option = event.target.value;
            setFixed(option === 'literal');
            setError('');
            pending(key, false);
            if (option === 'literal') {
              clear();
              changeValue(
                value ||
                  (handle.type === 'string'
                    ? ''
                    : handle.type === 'object'
                      ? '{}'
                      : handle.type === 'array'
                        ? '[]'
                        : handle.type === 'boolean'
                          ? 'false'
                          : '0')
              );
            } else {
              setValue('');
              if (option && candidates[Number(option)]) connect(candidates[Number(option)]!.edge);
              else clear();
            }
          }}
        >
          <option value="">Unconnected</option>
          <option value="literal">Fixed value</option>
          {candidates.map(({ edge, title }, index) => (
            <option key={`${edge.sourceNodeId}:${edge.sourceHandleId}`} value={index}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {fixed && (
        <textarea
          className="studio-field min-h-14 font-mono"
          aria-label={`${portLabel(handle.id)} fixed value`}
          value={value}
          onChange={event => changeValue(event.target.value)}
        />
      )}
      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}
    </div>
  );
}
function ToolPinFields({
  pinId,
  pins,
  apply,
  pending,
}: {
  pinId: string;
  pins: readonly ProjectPinMetadata[];
  apply: (value: string) => void;
  pending: PendingFields;
}) {
  const [value, setValue] = useState(pinId);
  return (
    <label className="grid gap-1 text-xs text-muted">
      Project tool pin
      <input
        className="studio-field font-mono"
        list="project-tool-pins"
        value={value}
        onChange={event => {
          const next = event.target.value;
          setValue(next);
          const valid = !next || uuidPattern.test(next);
          pending('pin', !valid);
          if (valid) apply(next);
        }}
      />
      <datalist id="project-tool-pins">
        {pins.map(pin => (
          <option key={pin.id} value={pin.id}>
            {pin.snapshot.name}
          </option>
        ))}
      </datalist>
    </label>
  );
}
function ResendFields({
  config,
  apply,
  pending,
  projectId,
}: {
  config: ResendEmailConfig;
  apply: (config: ResendEmailConfig) => void;
  pending: PendingFields;
  projectId: string;
}) {
  const [sender, setSender] = useState(config.sender);
  const [recipients, setRecipients] = useState(config.recipients.join('\n'));
  const [credential, setCredential] = useState(config.credentialId);
  const [keys, setKeys] = useState<readonly ProjectCredentialMetadata[]>();
  const [loadingKeys, setLoadingKeys] = useState(true);
  const loadKeys = useCallback(async () => {
    setLoadingKeys(true);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/credentials`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error('Credentials unavailable');
      const metadata = (await response.json()) as ProjectCredentialMetadata[];
      setKeys(metadata.filter(item => item.origin === resendApiOrigin));
    } catch {
      setKeys(undefined);
    } finally {
      setLoadingKeys(false);
    }
  }, [projectId]);
  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);
  function update(address: string, list: string, key: string, format: ResendEmailConfig['format']) {
    setSender(address);
    setRecipients(list);
    setCredential(key);
    const recipientsList = list
      .split(/\r?\n/)
      .map(value => value.trim())
      .filter(Boolean);
    const valid =
      (!address || isResendMailbox(address)) &&
      (!key || uuidPattern.test(key)) &&
      recipientsList.length <= 32 &&
      new Set(recipientsList).size === recipientsList.length &&
      recipientsList.every(isResendMailbox);
    pending('resend', !valid);
    if (valid) apply({ sender: address, recipients: recipientsList, credentialId: key, format });
  }
  return (
    <div className="grid gap-3">
      <label className="grid gap-1 text-xs text-muted">
        Sender email
        <input
          className="studio-field"
          value={sender}
          onChange={event => update(event.target.value, recipients, credential, config.format)}
        />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Recipient allowlist (one per line)
        <textarea
          className="studio-field min-h-20"
          value={recipients}
          onChange={event => update(sender, event.target.value, credential, config.format)}
        />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Resend API key
        {keys ? (
          <select
            className="studio-field"
            value={credential}
            onChange={event => update(sender, recipients, event.target.value, config.format)}
          >
            <option value="">Select saved key</option>
            {credential && !keys.some(key => key.id === credential) && (
              <option value={credential}>Unavailable key ({credential})</option>
            )}
            {keys.map(key => (
              <option key={key.id} value={key.id}>
                {key.name}
              </option>
            ))}
          </select>
        ) : (
          <input
            aria-label="Project credential ID"
            className="studio-field font-mono"
            value={credential}
            disabled={loadingKeys}
            placeholder="Credential UUID"
            onChange={event => update(sender, recipients, event.target.value, config.format)}
          />
        )}
      </label>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <a
          href={`/studio/projects/${encodeURIComponent(projectId)}#resend-credentials`}
          target="_blank"
          rel="noreferrer"
          className="text-accent underline"
        >
          Manage encrypted Resend keys
        </a>
        <button
          type="button"
          className="studio-button"
          disabled={loadingKeys}
          onClick={() => void loadKeys()}
        >
          {loadingKeys ? 'Loading keys…' : 'Refresh keys'}
        </button>
      </div>
      <label className="grid gap-1 text-xs text-muted">
        Content format
        <select
          className="studio-field"
          value={config.format}
          onChange={event =>
            update(sender, recipients, credential, event.target.value === 'html' ? 'html' : 'text')
          }
        >
          <option value="text">Plain text</option>
          <option value="html">HTML</option>
        </select>
      </label>
    </div>
  );
}

export function NodeConfiguration({
  original,
  nodeId,
  projectId,
  apply,
  close,
  connections,
  pins,
}: {
  original: GraphDefinition;
  nodeId: string;
  projectId: string;
  apply: (graph: GraphDefinition) => void;
  close: () => void;
  connections: readonly ProjectConnection[];
  pins: readonly ProjectPinMetadata[];
}) {
  const [node, setNode] = useState(() => original.nodes.find(item => item.id === nodeId)!);
  const inspector = useRef<HTMLElement>(null);
  useEffect(() => {
    inspector.current?.focus({ preventScroll: true });
  }, []);
  const [draft, setDraft] = useState(original);
  const [pendingFields, setPendingFields] = useState<ReadonlySet<string>>(() => new Set());
  const pending = useCallback<PendingFields>(
    (key, invalid) =>
      setPendingFields(previous => {
        if (previous.has(key) === invalid) return previous;
        const next = new Set(previous);
        if (invalid) next.add(key);
        else next.delete(key);
        return next;
      }),
    []
  );
  const graph = replaceNodes(
    draft,
    draft.nodes.map(item => (item.id === nodeId ? node : item))
  );
  const handles = nodeHandles(node);
  const ports = savedCanvasPorts(graph, nodeId);
  const linked = connectedPorts(graph).get(nodeId);
  const targets = new Set(graph.edges.map(edge => edge.id));
  const bindings = new Set(graph.bindings?.map(binding => binding.id));
  const removals =
    original.edges.filter(edge => !targets.has(edge.id)).length +
    (original.bindings ?? []).filter(binding => !bindings.has(binding.id)).length;
  const changed = node !== original.nodes.find(item => item.id === nodeId) || draft !== original;
  return (
    <section
      ref={inspector}
      tabIndex={-1}
      aria-labelledby="node-configuration-title"
      className="min-w-0 border border-line bg-panel xl:max-h-[78dvh] xl:overflow-y-auto"
      onKeyDown={event => {
        if (event.key === 'Escape' && !inspector.current?.querySelector(':popover-open')) {
          event.preventDefault();
          close();
        }
      }}
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-panel px-4 py-3">
        <h2 id="node-configuration-title" className="font-semibold">
          Configure {nodeLabels[node.type]}
          <StudioHelp topic="Configure node">
            Inputs and ports preview as you edit. Apply saves the settings as a single undoable
            change.
          </StudioHelp>
        </h2>
        <button type="button" className="studio-button" onClick={close}>
          Cancel
        </button>
      </header>
      <div className="space-y-4 p-4">
        {(node.type === 'tool-input' ||
          node.type === 'tool-output' ||
          node.type === 'json-map') && (
          <SchemaFields
            schema={node.config.schema}
            pending={pending}
            apply={schema => setNode({ ...node, config: { schema } })}
          />
        )}
        {node.type === 'https-request' && (
          <HttpsRequestFields
            config={node.config}
            pending={pending}
            connections={connections}
            apply={config => setNode({ ...node, config })}
          />
        )}
        {node.type === 'external-mcp' && (
          <ToolPinFields
            pinId={node.config.pinId}
            pending={pending}
            pins={pins}
            apply={pinId => setNode({ ...node, config: { pinId } })}
          />
        )}
        {node.type === 'resend-email' && (
          <ResendFields
            config={node.config}
            pending={pending}
            projectId={projectId}
            apply={config => setNode({ ...node, config })}
          />
        )}
        {node.type === 'math-expression' && (
          <div className="grid gap-3">
            <label className="grid gap-1 text-xs text-muted">
              Expression{' '}
              <textarea
                className="studio-field font-mono"
                value={node.config.expression}
                maxLength={2048}
                onChange={event => {
                  const expression = event.target.value;
                  try {
                    parseMathExpression(expression);
                    pending('math', false);
                  } catch {
                    pending('math', true);
                  }
                  setNode({ ...node, config: { ...node.config, expression } });
                }}
              />
            </label>
            <p className="text-xs text-muted">
              Use {'{{name}}'} to create a numeric input. Supports +, −, *, /, ^, %, sqrt, round,
              abs, min and max.
            </p>
            {variableNames(node.config.expression).map(name => (
              <label key={name} className="grid gap-1 text-xs text-muted">
                {name} type
                <TypeSelect
                  types={['number', 'integer']}
                  value={node.config.variableTypes?.[name] ?? 'number'}
                  change={type =>
                    setNode({
                      ...node,
                      config: {
                        ...node.config,
                        variableTypes: {
                          ...node.config.variableTypes,
                          [name]: type as 'number' | 'integer',
                        },
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
        )}
        {node.type === 'message' && (
          <div className="grid gap-3">
            <label className="grid gap-1 text-xs text-muted">
              Message text
              <textarea
                className="studio-field min-h-24"
                maxLength={4096}
                value={node.config.text}
                onChange={event =>
                  setNode({ ...node, config: { ...node.config, text: event.target.value } })
                }
              />
            </label>
            <p className="text-xs text-muted">
              Enter a fixed message or use {'{{name}}'} to expose a typed input. The message output
              is text.
            </p>
            {variableNames(node.config.text).map(name => (
              <label key={name} className="grid gap-1 text-xs text-muted">
                {name} type
                <TypeSelect
                  value={
                    (node.config.variableTypes && Object.hasOwn(node.config.variableTypes, name)
                      ? node.config.variableTypes[name]
                      : undefined) ?? 'string'
                  }
                  change={type =>
                    setNode({
                      ...node,
                      config: {
                        ...node.config,
                        variableTypes: { ...node.config.variableTypes, [name]: type },
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
        )}
        {node.type === 'if-else' && (
          <div className="grid gap-3">
            <label className="grid gap-1 text-xs text-muted">
              Comparison type
              <TypeSelect
                types={['number', 'integer', 'string', 'boolean']}
                value={node.config.comparisonType}
                change={type =>
                  setNode({
                    ...node,
                    config: {
                      ...node.config,
                      comparisonType: type as 'number' | 'integer' | 'string' | 'boolean',
                      ...(type === 'boolean' ? { operator: 'equal' as const } : {}),
                    },
                  })
                }
              />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              Comparison
              <select
                className="studio-field"
                value={node.config.operator}
                onChange={event =>
                  setNode({
                    ...node,
                    config: {
                      ...node.config,
                      operator: event.target.value as typeof node.config.operator,
                    },
                  })
                }
              >
                {(node.config.comparisonType === 'boolean'
                  ? ['equal', 'not-equal']
                  : [
                      'equal',
                      'not-equal',
                      'greater-than',
                      'greater-or-equal',
                      'less-than',
                      'less-or-equal',
                    ]
                ).map(operator => (
                  <option key={operator}>{operator}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs text-muted">
              Branch value type
              <TypeSelect
                value={node.config.valueType}
                change={valueType => setNode({ ...node, config: { ...node.config, valueType } })}
              />
            </label>
            <p className="text-xs text-muted">
              Only the selected branch receives the value. Join the two paths using Merge.
            </p>
          </div>
        )}
        {node.type === 'merge' && (
          <label className="grid gap-1 text-xs text-muted">
            Merged value type
            <TypeSelect
              value={node.config.valueType}
              change={valueType => setNode({ ...node, config: { valueType } })}
            />
          </label>
        )}
        {node.type === 'db-query' && (
          <DatabaseQueryFields
            projectId={projectId}
            config={node.config}
            pending={pending}
            apply={config => setNode({ ...node, config })}
          />
        )}
        {node.type === 'json-parse' && (
          <label className="grid gap-1 text-xs text-muted">
            Result type
            <TypeSelect
              types={['object', 'array']}
              value={node.config.resultType}
              change={type =>
                setNode({ ...node, config: { resultType: type as 'object' | 'array' } })
              }
            />
          </label>
        )}
        {node.type === 'json-select' && (
          <div className="grid gap-3">
            <label className="grid gap-1 text-xs text-muted">
              Source type
              <TypeSelect
                types={['object', 'array']}
                value={node.config.sourceType}
                change={type =>
                  setNode({
                    ...node,
                    config: { ...node.config, sourceType: type as 'object' | 'array' },
                  })
                }
              />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              JSON Pointer
              <input
                className="studio-field font-mono"
                value={node.config.path}
                maxLength={1024}
                onChange={event => {
                  const path = event.target.value;
                  pending('json-path', !/^(?:\/(?:[^~/]|~[01])*)*$/.test(path));
                  setNode({ ...node, config: { ...node.config, path } });
                }}
                placeholder="/items/0/name"
              />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              Expected field type
              <TypeSelect
                value={node.config.resultType}
                change={resultType => setNode({ ...node, config: { ...node.config, resultType } })}
              />
            </label>
          </div>
        )}
        <div className="grid gap-2 border-t border-line pt-3">
          <h3 className="font-semibold text-sm">Input sources</h3>
          {handles.inputs.map(handle => (
            <InputSource
              key={`${handle.id}:${handle.type}`}
              graph={graph}
              node={node}
              handle={handle}
              pending={pending}
              connect={edge => {
                if (!canConnect(graph, edge)) return;
                setDraft(current => {
                  const next = disconnect(current, nodeId, edge.targetHandleId);
                  return { ...next, edges: [...next.edges, { ...edge, id: crypto.randomUUID() }] };
                });
              }}
              clear={() => setDraft(current => disconnect(current, nodeId, handle.id))}
              literal={value =>
                setDraft(current => {
                  const next = disconnect(current, nodeId, handle.id);
                  return {
                    ...next,
                    bindings: [
                      ...(next.bindings ?? []),
                      {
                        id: crypto.randomUUID(),
                        targetNodeId: nodeId,
                        targetHandleId: handle.id,
                        source: { kind: 'literal', value },
                      },
                    ],
                  };
                })
              }
            />
          ))}
          {!handles.inputs.length && <p className="text-xs text-muted">No graph inputs yet.</p>}
        </div>
        <div className="grid gap-3 border-t border-line pt-3">
          <h3 className="font-semibold text-sm">Handle preview</h3>
          {(['inputs', 'outputs'] as const).flatMap(direction =>
            handles[direction].map(handle => {
              const saved = ports[direction].find(item => item.id === handle.id);
              const primary = isPrimaryPort(node, direction, handle.id);
              const connected = linked?.[direction].has(handle.id);
              function modify(patch: Partial<CanvasPort>) {
                const next = { ...saved, id: handle.id, ...patch };
                const remaining = ports[direction].filter(item => item.id !== handle.id);
                if (next.exposed || next.label) remaining.push(next);
                setDraft(current =>
                  setCanvasPorts(current, nodeId, { ...ports, [direction]: remaining })
                );
              }
              return (
                <div
                  key={`${direction}:${handle.id}`}
                  className="grid gap-1 border border-line p-2"
                >
                  <label className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      disabled={primary || connected}
                      checked={Boolean(primary || connected || saved?.exposed)}
                      onChange={event => modify({ exposed: event.target.checked })}
                    />
                    <span>
                      {direction === 'inputs' ? 'Input' : 'Output'} · {handle.type} ·{' '}
                      {portLabel(handle.id)}
                    </span>
                  </label>
                  <input
                    className="studio-field"
                    aria-label={`${handle.id} label`}
                    defaultValue={saved?.label ?? ''}
                    placeholder="Custom label"
                    maxLength={80}
                    onBlur={event => modify({ label: event.target.value.trim() || undefined })}
                  />
                </div>
              );
            })
          )}
        </div>
      </div>
      <footer className="sticky bottom-0 grid gap-2 border-t border-line bg-panel p-4">
        {pendingFields.size > 0 && (
          <p role="alert" className="text-xs text-error">
            Fix invalid settings to apply changes.
          </p>
        )}
        {removals > 0 && (
          <p role="status" className="text-xs text-error">
            Applying removes or replaces {removals} existing connections or bindings.
          </p>
        )}
        <button
          type="button"
          className="studio-action"
          disabled={pendingFields.size > 0}
          onClick={() => apply(changed ? graph : original)}
        >
          {removals ? 'Apply and confirm changes' : 'Apply changes'}
        </button>
      </footer>
    </section>
  );
}
