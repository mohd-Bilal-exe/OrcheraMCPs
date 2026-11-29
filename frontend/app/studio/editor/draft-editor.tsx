'use client';

import type {
  ExecutionNodeState,
  GraphBinding,
  GraphDefinition,
  GraphExecutionResult,
  NodeInstance,
} from '@orchera/contracts';
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  FloppyDisk,
  Play,
  Plus,
} from '@phosphor-icons/react';
import { useEffect, useReducer, useState } from 'react';
import type { Capability } from '../data';
import { DraftCanvas } from './canvas';
import { canConnect, disconnect, nodeLabels, replaceNodes, toolSchema } from './model';
import type { DraftEdge } from './model';
import { NodeInspector } from './node-inspector';

type History = { present: GraphDefinition; past: GraphDefinition[]; future: GraphDefinition[] };
type Edit =
  | { kind: 'edit'; change: (graph: GraphDefinition) => GraphDefinition }
  | { kind: 'undo' | 'redo' };
const emptyStates: readonly ExecutionNodeState[] = [];

function historyReducer(state: History, action: Edit): History {
  if (action.kind === 'edit') {
    const present = action.change(state.present);
    return present === state.present
      ? state
      : { present, past: [...state.past.slice(-39), state.present], future: [] };
  }
  if (action.kind === 'undo') {
    const previous = state.past.at(-1);
    return previous
      ? {
          present: previous,
          past: state.past.slice(0, -1),
          future: [state.present, ...state.future],
        }
      : state;
  }
  const next = state.future[0];
  return next
    ? { present: next, past: [...state.past, state.present], future: state.future.slice(1) }
    : state;
}

function initialArguments(graph: GraphDefinition) {
  const input = graph.nodes.find(node => node.type === 'tool-input');
  const entries = Object.entries(input?.config.schema.properties ?? {}).map(([name, field]) => [
    name,
    field.type === 'string' ? '' : field.type === 'boolean' ? false : 0,
  ]);
  return JSON.stringify(Object.fromEntries(entries), null, 2);
}

export function DraftEditor({
  projectId,
  capability,
  initialGraph,
}: {
  projectId: string;
  capability: Capability;
  initialGraph: GraphDefinition;
}) {
  const [history, dispatch] = useReducer(historyReducer, {
    present: initialGraph,
    past: [],
    future: [],
  });
  const graph = history.present;
  const [saved, setSaved] = useState<GraphDefinition | undefined>(
    capability.headRevision ? initialGraph : undefined
  );
  const [revision, setRevision] = useState(capability.headRevision);
  const [selectedId, setSelectedId] = useState(initialGraph.nodes[0]?.id);
  const [busy, setBusy] = useState<'saving' | 'running'>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [args, setArgs] = useState(() => initialArguments(initialGraph));
  const [run, setRun] = useState<{ revision: number; result: GraphExecutionResult }>();
  const dirty = graph !== saved;
  const selected = graph.nodes.find(node => node.id === selectedId) ?? graph.nodes[0];
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/capabilities/${encodeURIComponent(capability.id)}/revisions`;

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function edit(change: (value: GraphDefinition) => GraphDefinition) {
    setNotice('');
    dispatch({ kind: 'edit', change });
  }

  function connect(edge: Omit<DraftEdge, 'id'>) {
    const id = crypto.randomUUID();
    edit(current => {
      if (!canConnect(current, edge)) return current;
      const next = disconnect(current, edge.targetNodeId, edge.targetHandleId);
      return { ...next, edges: [...next.edges, { ...edge, id }] };
    });
  }

  function bind(binding: GraphBinding) {
    edit(current => {
      const next = disconnect(current, binding.targetNodeId, binding.targetHandleId);
      return { ...next, bindings: [...(next.bindings ?? []), binding] };
    });
  }

  function add(type: NodeInstance['type']) {
    const common = { id: crypto.randomUUID(), specVersion: 1 as const };
    const node: NodeInstance =
      type === 'arithmetic'
        ? { ...common, type, operation: 'add', config: {} }
        : type === 'tool-input'
          ? { ...common, type, operation: 'arguments', config: { schema: toolSchema(['value']) } }
          : { ...common, type, operation: 'result', config: { schema: toolSchema(['result']) } };
    edit(current => ({ ...current, nodes: [...current.nodes, node] }));
    setSelectedId(node.id);
  }

  async function save() {
    setBusy('saving');
    setError('');
    setNotice('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ graph, expectedRevision: revision }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 409) {
        setConflict(true);
        setError(
          'A newer revision exists. Your changes are still here. Reload to open the latest revision.'
        );
        return;
      }
      if (response.status === 401) {
        setError('Your session expired. Sign in again before saving.');
        return;
      }
      if (!response.ok) {
        setError('Couldn’t save the draft. Verify the graph and try again.');
        return;
      }
      const result = (await response.json()) as { revision: number };
      setSaved(graph);
      setRevision(result.revision);
      setNotice(`Saved revision ${result.revision}.`);
    } catch {
      setError('Couldn’t confirm the save. Check the latest revision before retrying.');
    } finally {
      setBusy(undefined);
    }
  }

  async function execute() {
    setError('');
    setRun(undefined);
    let input: unknown;
    try {
      input = JSON.parse(args);
    } catch {
      setError('Test arguments must be valid JSON.');
      return;
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      setError('Test arguments must be a JSON object.');
      return;
    }
    setBusy('running');
    try {
      const response = await fetch(`${endpoint}/${revision}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ arguments: input }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 422) {
        const issue = (await response.json()) as { message: string };
        setError(issue.message);
        return;
      }
      if (response.status === 401) {
        setError('Your session expired. Sign in again before running a draft.');
        return;
      }
      if (!response.ok) {
        setError('Couldn’t run this revision. Try again.');
        return;
      }
      setRun({ revision, result: (await response.json()) as GraphExecutionResult });
    } catch {
      setError('The draft run couldn’t be confirmed.');
    } finally {
      setBusy(undefined);
    }
  }

  const states = !dirty && run?.revision === revision ? run.result.nodes : emptyStates;
  const labels = new Map(graph.nodes.map(node => [node.id, nodeLabels[node.type]]));

  return (
    <div className="min-w-0">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="min-w-0">
          <p className="studio-meta mb-2 break-all text-muted">{capability.name}</p>
          <h1 className="text-4xl font-semibold break-words tracking-[-0.055em] sm:text-5xl">
            {capability.title}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="studio-meta text-muted" role="status">
            {revision ? `Draft r${revision}` : 'New draft'}
            {dirty ? ' · Unsaved' : ''}
          </span>
          <button
            className="studio-action"
            type="button"
            onClick={save}
            disabled={Boolean(busy) || !dirty || conflict}
          >
            <FloppyDisk size={16} aria-hidden="true" />{' '}
            {busy === 'saving' ? 'Saving…' : 'Save draft'}
          </button>
        </div>
      </header>
      {notice && (
        <p role="status" className="mb-3 text-sm text-accent">
          {notice}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="mb-3 break-words border border-error/30 bg-panel p-3 text-sm text-error"
        >
          {error}
        </p>
      )}
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          <section className="min-w-0 border border-line bg-panel" aria-label="Graph editor">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="flex flex-wrap gap-2">
                {(['tool-input', 'arithmetic', 'tool-output'] as const)
                  .filter(
                    type => type === 'arithmetic' || !graph.nodes.some(node => node.type === type)
                  )
                  .map(type => (
                    <button
                      key={type}
                      type="button"
                      className="studio-button"
                      onClick={() => add(type)}
                      disabled={Boolean(busy) || graph.nodes.length >= 256}
                    >
                      <Plus size={14} aria-hidden="true" />{' '}
                      {type === 'arithmetic' ? 'Add arithmetic' : nodeLabels[type]}
                    </button>
                  ))}
              </div>
              <div className="flex gap-2">
                <button
                  className="studio-button"
                  type="button"
                  aria-label="Undo"
                  disabled={Boolean(busy) || !history.past.length}
                  onClick={() => dispatch({ kind: 'undo' })}
                >
                  <ArrowCounterClockwise size={16} aria-hidden="true" />
                </button>
                <button
                  className="studio-button"
                  type="button"
                  aria-label="Redo"
                  disabled={Boolean(busy) || !history.future.length}
                  onClick={() => dispatch({ kind: 'redo' })}
                >
                  <ArrowClockwise size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
            <DraftCanvas
              graph={graph}
              selected={selected?.id}
              states={states}
              busy={Boolean(busy)}
              select={setSelectedId}
              connect={connect}
              accepts={edge => canConnect(graph, edge)}
              move={(id, position) =>
                edit(current => ({
                  ...current,
                  positions: { ...current.positions, [id]: position },
                }))
              }
            />
          </section>
          <section
            className="border border-line bg-panel p-4 sm:p-5"
            aria-labelledby="draft-test-title"
          >
            <h2 id="draft-test-title" className="text-lg font-semibold tracking-tight">
              Draft test
            </h2>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <label className="grid gap-2 text-sm">
                  Test arguments (JSON)
                  <textarea
                    value={args}
                    onChange={event => setArgs(event.target.value)}
                    className="studio-field min-h-28 py-2 font-mono"
                    spellCheck={false}
                  />
                </label>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    className="studio-button"
                    type="button"
                    disabled={Boolean(busy) || dirty || !revision}
                    onClick={execute}
                  >
                    <Play size={16} aria-hidden="true" />{' '}
                    {busy === 'running' ? 'Running…' : 'Run saved draft'}
                  </button>
                  <button
                    className="studio-button"
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => setArgs(initialArguments(graph))}
                  >
                    Reset arguments
                  </button>
                </div>
                {dirty && (
                  <p className="mt-2 text-xs text-muted">
                    Save your changes before running a test.
                  </p>
                )}
              </div>
              <div className="min-w-0 border border-line bg-deep p-3" aria-live="polite">
                <h3 className="studio-meta text-muted">
                  {run ? `Result · r${run.revision}` : 'Result'}
                </h3>
                {run ? (
                  <>
                    <pre
                      className={`mt-2 whitespace-pre-wrap break-words font-mono text-xs ${run.result.success ? 'text-foreground' : 'text-error'}`}
                    >
                      {run.result.success
                        ? JSON.stringify(run.result.output, null, 2)
                        : run.result.error.message}
                    </pre>
                    {run.result.nodes.length > 0 && (
                      <ul className="mt-3 space-y-1 border-t border-line pt-2 font-mono text-xs text-muted">
                        {run.result.nodes.map(state => (
                          <li key={state.nodeId}>
                            {labels.get(state.nodeId) ?? state.nodeId} · {state.status}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <p className="mt-2 text-sm text-muted">
                    {busy === 'running'
                      ? 'Running the saved revision…'
                      : 'Run a saved draft to inspect its output and node states.'}
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>
        <fieldset disabled={Boolean(busy)} className="min-w-0">
          <NodeInspector
            graph={graph}
            selected={selected}
            select={setSelectedId}
            update={node =>
              edit(current =>
                replaceNodes(
                  current,
                  current.nodes.map(item => (item.id === node.id ? node : item))
                )
              )
            }
            remove={id =>
              edit(current =>
                replaceNodes(
                  current,
                  current.nodes.filter(node => node.id !== id)
                )
              )
            }
            connect={connect}
            clear={(node, port) => edit(current => disconnect(current, node, port))}
            bind={bind}
          />
        </fieldset>
      </div>
    </div>
  );
}
