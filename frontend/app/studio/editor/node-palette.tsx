'use client';

import { builtInNodeSpecs } from '@orchera/contracts';
import type { GraphDefinition, NodeInstance, NodeHandle } from '@orchera/contracts';
import { Plus } from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { canAddNode, compatibleNodeTypes, nodeLabels } from './model';

const specs = Object.values(builtInNodeSpecs).filter(spec => spec.type !== 'arithmetic');
const categories = [...new Set(specs.map(spec => spec.category))].map(name => ({
  name,
  types: specs.filter(spec => spec.category === name).map(spec => spec.type),
}));

export function NodePalette({
  graph,
  add,
  busy,
  source,
  dismiss,
}: {
  graph: GraphDefinition;
  add: (type: NodeInstance['type']) => void;
  busy: boolean;
  source?: NodeHandle | undefined;
  dismiss?: () => void;
}) {
  const resultsId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLowerCase();
  const compatible = source ? new Set(compatibleNodeTypes(graph, source)) : undefined;
  const visible = open || Boolean(source);
  const results = categories.map(({ name, types }) => ({
    name,
    types: types.filter(
      type =>
        (!compatible || compatible.has(type)) &&
        `${name} ${nodeLabels[type]} ${builtInNodeSpecs[type].name}`
          .toLowerCase()
          .includes(normalizedQuery)
    ),
  }));

  return (
    <div className="min-w-0">
      <button
        className="studio-button"
        type="button"
        aria-expanded={visible}
        aria-controls={resultsId}
        onClick={() => (source ? dismiss?.() : setOpen(!open))}
      >
        <Plus size={14} aria-hidden="true" /> {source ? 'Close compatible nodes' : 'Add node'}
      </button>
      <div
        id={resultsId}
        hidden={!visible}
        className="mt-2 space-y-3 border border-line bg-deep p-3"
      >
        {source && (
          <p className="text-xs text-muted">
            Compatible with {source.type}. Select a node, configure it, then wire the target handle.
          </p>
        )}
        <label className="grid gap-1 text-xs text-muted">
          Search nodes
          <input
            className="studio-field"
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </label>
        {results.map(({ name, types }) =>
          types.length ? (
            <div key={name} role="group" aria-label={name} className="space-y-1">
              <p className="text-xs text-muted">{name}</p>
              <div className="flex flex-wrap gap-2">
                {types.map(type => (
                  <button
                    key={type}
                    className="studio-button"
                    type="button"
                    disabled={busy || !canAddNode(graph, type)}
                    onClick={() => {
                      setOpen(false);
                      setQuery('');
                      add(type);
                    }}
                  >
                    {nodeLabels[type]}
                    {(type === 'tool-input' || type === 'tool-output' || type === 'resend-email') &&
                      graph.nodes.some(node => node.type === type) &&
                      ' (already added)'}
                  </button>
                ))}
              </div>
            </div>
          ) : null
        )}
        {results.every(({ types }) => !types.length) && (
          <p role="status" className="text-xs text-muted">
            No matching nodes.
          </p>
        )}
      </div>
    </div>
  );
}
