'use client';

import { httpsMethods, nodeHandles, parseHttpsTarget } from '@orchera/contracts';
import type {
  GraphBinding,
  GraphDefinition,
  HttpsRequestConfig,
  LiteralValue,
  NodeHandle,
  NodeInstance,
  ObjectSchema,
} from '@orchera/contracts';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { canAddNode, canConnect, graphEdges, nodeLabels, validLiteral } from './model';
import type { DraftEdge, NodeCopy } from './model';

const fieldTypes = ['number', 'integer', 'string', 'boolean'] as const;
type Field = { name: string; type: (typeof fieldTypes)[number]; required: boolean };

function HttpsRequestFields({
  config,
  apply,
}: {
  config: HttpsRequestConfig;
  apply: (config: HttpsRequestConfig) => void;
}) {
  const [url, setUrl] = useState(config.url);
  const [method, setMethod] = useState(config.method);
  const [credentialId, setCredentialId] = useState(config.credentialId ?? '');
  const [error, setError] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const destination = url.trim();
    const credential = credentialId.trim();
    if (!parseHttpsTarget(destination)) {
      setError('Enter the approved HTTPS URL with a path and without a query or fragment.');
      return;
    }
    if (
      credential &&
      !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(credential)
    ) {
      setError('Enter a valid project credential ID.');
      return;
    }
    setError('');
    apply({
      url: destination,
      method,
      retry: 'never',
      ...(credential ? { credentialId: credential } : {}),
    });
  }

  return (
    <form className="grid gap-3" onSubmit={submit}>
      <label className="grid gap-1 text-xs text-muted">
        Method
        <select
          className="studio-field"
          value={method}
          onChange={event => setMethod(event.target.value === 'POST' ? 'POST' : 'GET')}
        >
          {httpsMethods.map(value => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Approved HTTPS URL
        <input
          className="studio-field font-mono"
          type="url"
          value={url}
          required
          maxLength={2048}
          onChange={event => setUrl(event.target.value)}
        />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Project credential ID (optional)
        <input
          className="studio-field font-mono"
          value={credentialId}
          maxLength={36}
          onChange={event => setCredentialId(event.target.value)}
        />
      </label>
      {credentialId.trim() && (
        <p className="text-xs text-muted">
          A credentialed request exposes only the response status.
        </p>
      )}
      {method === 'POST' && (
        <p className="text-xs text-muted">
          POST may change external data. Each run requires confirmation.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <button className="studio-button justify-self-start" type="submit">
        Apply request settings
      </button>
    </form>
  );
}

function SchemaFields({
  schema,
  apply,
}: {
  schema: ObjectSchema;
  apply: (schema: ObjectSchema) => void;
}) {
  const [fields, setFields] = useState<Field[]>(() =>
    Object.entries(schema.properties).map(([name, property]) => ({
      name,
      type: property.type,
      required: schema.required.includes(name),
    }))
  );
  const [error, setError] = useState('');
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
          Apply schema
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
}: {
  graph: GraphDefinition;
  node: NodeInstance;
  handle: NodeHandle;
  connect: (edge: Omit<DraftEdge, 'id'>) => void;
  clear: (handleId: string) => void;
  literal: (handleId: string, value: LiteralValue) => void;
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

  function applyConstant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const parsed: unknown = JSON.parse(value);
      if (!validLiteral(parsed, handle.type)) throw new Error();
      literal(handle.id, parsed as LiteralValue);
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
            Use constant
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

export function NodeInspector({
  graph,
  selected,
  select,
  update,
  remove,
  copy,
  duplicate,
  connect,
  clear,
  bind,
}: {
  graph: GraphDefinition;
  selected: NodeInstance | undefined;
  select: (id: string) => void;
  update: (node: NodeInstance) => void;
  remove: (id: string) => void;
  copy: (node: NodeCopy['node']) => void;
  duplicate: (node: NodeCopy['node']) => void;
  connect: (edge: Omit<DraftEdge, 'id'>) => void;
  clear: (node: string, port: string) => void;
  bind: (binding: GraphBinding) => void;
}) {
  return (
    <section
      className="min-w-0 border border-line bg-panel p-4 sm:p-5"
      aria-labelledby="node-inspector"
    >
      <h2 id="node-inspector" className="text-lg font-semibold tracking-tight">
        Node settings
      </h2>
      {!selected ? (
        <p className="mt-3 text-sm text-muted">Add a node to start editing.</p>
      ) : (
        <div key={selected.id} className="mt-4 space-y-4">
          <label className="grid gap-1 text-xs text-muted">
            Selected node
            <select
              className="studio-field"
              value={selected.id}
              onChange={event => select(event.target.value)}
            >
              {graph.nodes.map((node, index) => (
                <option key={node.id} value={node.id}>
                  {index + 1}. {nodeLabels[node.type]}
                </option>
              ))}
            </select>
          </label>
          {(selected.type === 'tool-input' || selected.type === 'tool-output') && (
            <SchemaFields
              key={JSON.stringify(selected.config.schema)}
              schema={selected.config.schema}
              apply={schema => update({ ...selected, config: { schema } })}
            />
          )}
          {selected.type === 'https-request' && (
            <HttpsRequestFields
              key={JSON.stringify(selected.config)}
              config={selected.config}
              apply={config => update({ ...selected, config })}
            />
          )}
          {selected.type === 'external-mcp' && (
            <form
              className="grid gap-3"
              onSubmit={event => {
                event.preventDefault();
                const value = new FormData(event.currentTarget).get('pinId');
                if (typeof value === 'string') update({ ...selected, config: { pinId: value } });
              }}
            >
              <label className="grid gap-1 text-xs text-muted">
                Project tool pin ID
                <input
                  key={selected.config.pinId}
                  name="pinId"
                  className="studio-field font-mono"
                  defaultValue={selected.config.pinId}
                  pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}"
                  title="Use the UUID returned when the project's external MCP tool was pinned."
                  required
                />
              </label>
              <button className="studio-button justify-self-start" type="submit">
                Apply tool pin
              </button>
            </form>
          )}
          {nodeHandles(selected).inputs.map(handle => (
            <InputSource
              key={handle.id}
              graph={graph}
              node={selected}
              handle={handle}
              connect={connect}
              clear={port => clear(selected.id, port)}
              literal={(targetHandleId, value) =>
                bind({
                  id: crypto.randomUUID(),
                  targetNodeId: selected.id,
                  targetHandleId,
                  source: { kind: 'literal', value },
                })
              }
            />
          ))}
          <div className="flex flex-wrap gap-2">
            {selected.type === 'arithmetic' && (
              <>
                <button className="studio-button" type="button" onClick={() => copy(selected)}>
                  Copy node
                </button>
                <button
                  className="studio-button"
                  type="button"
                  disabled={!canAddNode(graph, selected.type)}
                  onClick={() => duplicate(selected)}
                >
                  Duplicate node
                </button>
              </>
            )}
            <button
              className="studio-button hover:text-error"
              type="button"
              onClick={() => remove(selected.id)}
            >
              Remove node
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
