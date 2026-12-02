'use client';

import { builtInNodeSpecs } from '@orchera/contracts';
import type { GraphDefinition, NodeInstance } from '@orchera/contracts';
import { Plus } from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { canAddNode, nodeLabels } from './model';

const categories = [
  { name: 'Tool interface', types: ['tool-input', 'tool-output'] },
  { name: 'Computation', types: ['arithmetic'] },
  { name: 'Connectivity', types: ['https-request', 'external-mcp', 'resend-email'] },
] as const;

export function NodePalette({
  graph,
  add,
  busy,
}: {
  graph: GraphDefinition;
  add: (type: NodeInstance['type']) => void;
  busy: boolean;
}) {
  const resultsId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLowerCase();
  const results = categories.map(({ name, types }) => ({
    name,
    types: types.filter(type =>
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
        aria-expanded={open}
        aria-controls={resultsId}
        onClick={() => setOpen(!open)}
      >
        <Plus size={14} aria-hidden="true" /> Add node
      </button>
      <div id={resultsId} hidden={!open} className="mt-2 space-y-3 border border-line bg-deep p-3">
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
                    onClick={() => add(type)}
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
