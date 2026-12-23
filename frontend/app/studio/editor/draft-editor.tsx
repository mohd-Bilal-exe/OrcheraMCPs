'use client';

import { createGraphNode, isPublicHttpsRead, diagnoseGraph } from '@orchera/contracts';
import { StudioHelp } from '../studio-help';
import type {
  ExecutionNodeState,
  GraphDefinition,
  GraphExecutionResult,
  NodeInstance,
  NodeHandle,
  ProjectConnection,
} from '@orchera/contracts';
import { ArrowCounterClockwise, ArrowClockwise, FloppyDisk, Play } from '@phosphor-icons/react';
import { useCallback, useMemo, useReducer, useRef, useState } from 'react';
import type { Capability, DeploymentRead, ProjectPinMetadata } from '../data';
import { DraftCanvas } from './canvas';
import { DeploymentPanel } from './deployment-panel';
import {
  canAddNode,
  canConnect,
  copyNode,
  disconnect,
  graphEdges,
  nodeLabels,
  nextNodePosition,
  pasteNode,
  replaceNodes,
  starterGraph,
} from './model';
import type { DraftEdge, NodeCopy } from './model';
import { NodeConfiguration } from './node-inspector';
import { NodePalette } from './node-palette';
import { useDraftSave } from './use-draft-save';

type History = { present: GraphDefinition; past: GraphDefinition[]; future: GraphDefinition[] };
type Edit =
  | { kind: 'edit'; change: (graph: GraphDefinition) => GraphDefinition }
  | { kind: 'load'; graph: GraphDefinition }
  | { kind: 'undo' | 'redo' };
const emptyStates: readonly ExecutionNodeState[] = [];

function historyReducer(state: History, action: Edit): History {
  if (action.kind === 'load') return { present: action.graph, past: [], future: [] };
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
    field.type === 'string'
      ? ''
      : field.type === 'boolean'
        ? false
        : field.type === 'object'
          ? {}
          : field.type === 'array'
            ? []
            : 0,
  ]);
  return JSON.stringify(Object.fromEntries(entries), null, 2);
}

export function DraftEditor({
  projectId,
  showMcpLinks,
  capability,
  initialGraph,
  deployment,
  connections,
  pins,
}: {
  projectId: string;
  showMcpLinks: boolean;
  capability: Capability;
  initialGraph: GraphDefinition;
  deployment?: DeploymentRead | undefined;
  connections: readonly ProjectConnection[];
  pins: readonly ProjectPinMetadata[];
}) {
  const [history, dispatch] = useReducer(historyReducer, {
    present: initialGraph,
    past: [],
    future: [],
  });
  const graph = history.present;
  const issues = useMemo(() => diagnoseGraph(graph), [graph]);
  const [suggestion, setSuggestion] = useState<{
    source: NodeHandle;
    position: { x: number; y: number };
  }>();
  const [selectedId, setSelectedId] = useState(initialGraph.nodes[0]?.id);
  const [clipboard, setClipboard] = useState<NodeCopy>();
  const [clipboardStatus, setClipboardStatus] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [configuringId, setConfiguringId] = useState<string>();
  const configurationTrigger = useRef<HTMLButtonElement>(null);
  const [args, setArgs] = useState(() => initialArguments(initialGraph));
  const [advancedArgs, setAdvancedArgs] = useState(false);
  const [structuredText, setStructuredText] = useState<Record<string, string>>({});
  const [invalidStructured, setInvalidStructured] = useState<ReadonlySet<string>>(() => new Set());
  const [draftEventId, setDraftEventId] = useState('');
  const [run, setRun] = useState<{ revision: number; result: GraphExecutionResult }>();
  const selected = graph.nodes.find(node => node.id === selectedId) ?? graph.nodes[0];
  const { revision, dirty, state, endpoint, save, loadLatest, backup } = useDraftSave({
    graph,
    initialGraph,
    capability,
    projectId,
    running,
    replaceGraph(replacement) {
      dispatch({ kind: 'load', graph: replacement });
      setSelectedId(replacement.nodes[0]?.id);
      setArgs(initialArguments(replacement));
      setStructuredText({});
      setInvalidStructured(new Set());
      setDraftEventId('');
      setRun(undefined);
      setError('');
      setConfiguringId(undefined);
      setSuggestion(undefined);
    },
  });
  const saving = state.kind === 'saving';
  const recovering = state.kind === 'loading';
  const conflict = state.kind === 'conflict';
  const busy = running || recovering;
  const editorBusy = busy || Boolean(configuringId);
  const saveMessage =
    'message' in state
      ? state.message
      : recovering
        ? 'Loading the latest saved revision…'
        : undefined;

  function edit(change: (value: GraphDefinition) => GraphDefinition) {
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
  function removeConnection(id: string) {
    if (editorBusy) return;
    edit(current => ({
      ...current,
      edges: current.edges.filter(edge => edge.id !== id),
      bindings: (current.bindings ?? []).filter(binding => binding.id !== id),
    }));
  }

  function removeNode(id: string) {
    if (editorBusy) return;
    const linked =
      graphEdges(graph).some(edge => edge.sourceNodeId === id || edge.targetNodeId === id) ||
      graph.bindings?.some(binding => binding.targetNodeId === id);
    if (linked && !window.confirm('Remove this node and its connected wires and bindings?')) return;
    edit(current =>
      replaceNodes(
        current,
        current.nodes.filter(node => node.id !== id)
      )
    );
    if (selectedId === id) setSelectedId(undefined);
  }

  const configure = useCallback((id: string, trigger: HTMLButtonElement) => {
    configurationTrigger.current = trigger;
    setSelectedId(id);
    setConfiguringId(id);
  }, []);

  function closeConfiguration() {
    setConfiguringId(undefined);
    const trigger = configurationTrigger.current;
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  }

  function add(type: NodeInstance['type']) {
    if (editorBusy || !canAddNode(graph, type)) return;
    const node = createGraphNode(type, crypto.randomUUID());
    const position = suggestion?.position ?? nextNodePosition(graph);
    edit(current =>
      canAddNode(current, type)
        ? {
            ...current,
            nodes: [...current.nodes, node],
            positions: {
              ...current.positions,
              [node.id]: {
                x: Math.max(-100_000, Math.min(100_000, position.x)),
                y: Math.max(-100_000, Math.min(100_000, position.y)),
              },
            },
          }
        : current
    );
    setSuggestion(undefined);
    setSelectedId(node.id);
    configurationTrigger.current = null;
    setConfiguringId(node.id);
  }

  function insertCopy(copy: NodeCopy) {
    if (editorBusy || !canAddNode(graph, copy.node.type)) return;
    const id = crypto.randomUUID();
    edit(current => pasteNode(current, copy, id));
    setSelectedId(id);
  }

  function downloadGraph(snapshot: GraphDefinition) {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' })
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `${capability.name}-unsaved.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function execute() {
    setError('');
    setRun(undefined);
    if (issues.length || configuringId) {
      setError('Resolve the graph issues and apply node changes before running a test.');
      return;
    }
    let input: unknown;
    try {
      input = JSON.parse(args);
      if (!advancedArgs && input && typeof input === 'object' && !Array.isArray(input)) {
        const defaults = JSON.parse(initialArguments(graph)) as Record<string, unknown>;
        const values = input as Record<string, unknown>;
        input = Object.fromEntries(
          Object.entries(defaults).map(([key, value]) => [
            key,
            Object.hasOwn(values, key) ? values[key] : value,
          ])
        );
      }
    } catch {
      setError('Test arguments must be valid JSON.');
      return;
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      setError('Test arguments must be a JSON object.');
      return;
    }
    const postTargets = graph.nodes.flatMap(node =>
      node.type === 'https-request' && node.config.method !== 'GET' && node.config.method !== 'HEAD'
        ? [node.config]
        : []
    );
    const externalPins = graph.nodes.flatMap(node =>
      node.type === 'external-mcp' ? [node.config.pinId] : []
    );
    const outboundCalls = [
      ...graph.nodes.flatMap(node =>
        node.type === 'https-request' && !isPublicHttpsRead(node.config)
          ? [`${node.config.method} ${node.config.url}`]
          : []
      ),
      ...externalPins.map(id => `External MCP tool pin ${id}`),
      ...(resendNode ? [`Resend email from ${resendNode.config.sender}`] : []),
    ];
    const resendEvent = draftEventId.trim();
    if (resendNode && !/^[A-Za-z0-9._-]{1,128}$/.test(resendEvent)) {
      setError(
        'Enter a Resend event ID with up to 128 letters, digits, periods, underscores or hyphens.'
      );
      return;
    }
    if (
      outboundCalls.length &&
      !window.confirm(
        `Run revision ${revision} with these outbound calls? They may change external data.\n\n${outboundCalls.join('\n')}`
      )
    )
      return;
    setRunning(true);
    try {
      const response = await fetch(`${endpoint}/${revision}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          arguments: input,
          ...(postTargets.length ? { allowPost: true } : {}),
          ...(externalPins.length ? { allowExternalMcp: true } : {}),
          ...(resendNode ? { allowResend: true, resendEventId: resendEvent } : {}),
        }),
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
      if (response.status === 403) {
        setError('A project owner must run drafts that contain outbound calls.');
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
      setRunning(false);
    }
  }

  const states = !dirty && run?.revision === revision ? run.result.nodes : emptyStates;
  const resendNode = graph.nodes.find(node => node.type === 'resend-email');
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
          <span className="studio-meta text-muted" role="status" aria-atomic="true">
            {revision ? `Draft r${revision}` : 'New draft'} ·{' '}
            {saving ? 'Saving' : dirty ? 'Unsaved' : 'Saved'}
          </span>
          <button
            className="studio-action"
            type="button"
            onClick={save}
            disabled={editorBusy || saving || !dirty || conflict}
          >
            <FloppyDisk size={16} aria-hidden="true" />{' '}
            {saving ? 'Saving…' : state.kind === 'error' ? 'Retry save' : 'Save draft'}
          </button>
          <StudioHelp topic="Save draft">
            Saving creates a revision you can test. Existing published tools keep running their
            published revision until you approve and publish an update.
          </StudioHelp>
        </div>
      </header>
      <label className="mb-4 grid gap-1 text-sm text-muted">
        Capability description for agents
        <textarea
          className="studio-field min-h-16 py-2"
          maxLength={512}
          disabled={editorBusy}
          value={graph.description ?? ''}
          onChange={event => {
            const description = event.target.value;
            edit(current => ({
              ...current,
              description: description.trim() ? description : undefined,
            }));
          }}
          placeholder="Describe when an agent should use this capability and what it returns."
        />
      </label>
      {revision === 0 && (
        <p className="mb-4 text-sm text-muted">Save your first draft to review and publish it.</p>
      )}
      {revision > 0 && (
        <DeploymentPanel
          projectId={showMcpLinks ? projectId : undefined}
          key={revision}
          endpoint={endpoint.replace(/\/revisions$/, '/deployments')}
          draftName={capability.name}
          revision={revision}
          initial={revision === capability.headRevision ? deployment : undefined}
          draftBusy={dirty || saving || editorBusy}
          draftInvalid={issues.length > 0}
          resend={resendNode?.config}
          httpsRequests={graph.nodes
            .filter(node => node.type === 'https-request')
            .map(node => node.config)}
        />
      )}
      {saveMessage && (
        <div className="mb-3 space-y-3 border border-error/30 bg-panel p-3 text-sm">
          <p role={recovering ? 'status' : 'alert'} className="text-error">
            {saveMessage}
          </p>
          <div className="flex flex-wrap gap-2">
            {(conflict || recovering) && (
              <button
                type="button"
                className="studio-button"
                disabled={recovering}
                onClick={loadLatest}
              >
                Load latest and keep a backup
              </button>
            )}
            <button type="button" className="studio-button" onClick={() => downloadGraph(graph)}>
              Download unsaved graph
            </button>
          </div>
        </div>
      )}
      {backup && (
        <div className="mb-3 flex flex-wrap items-center gap-2 border border-line bg-panel p-3 text-sm">
          <p role="status" className="text-muted">
            The previous edits are backed up in this tab.
          </p>
          <button type="button" className="studio-button" onClick={() => downloadGraph(backup)}>
            Download backup
          </button>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="mb-3 break-words border border-error/30 bg-panel p-3 text-sm text-error"
        >
          {error}
        </p>
      )}
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-4">
          <section className="min-w-0 border border-line bg-panel" aria-label="Graph editor">
            <div className="flex flex-wrap items-start justify-between gap-2 p-3">
              <NodePalette
                graph={graph}
                busy={editorBusy}
                add={add}
                source={suggestion?.source}
                dismiss={() => setSuggestion(undefined)}
              />
              {graph.nodes.length === 2 && graph.edges.length === 0 && revision === 0 && (
                <button
                  type="button"
                  className="studio-button"
                  onClick={() => {
                    const sample = starterGraph(graph.id);
                    edit(() => sample);
                    setArgs(initialArguments(sample));
                    setSelectedId(sample.nodes[0]?.id);
                  }}
                >
                  Load addition example
                </button>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  className="studio-button"
                  type="button"
                  disabled={editorBusy || !clipboard || !canAddNode(graph, clipboard.node.type)}
                  onClick={() => {
                    if (clipboard) insertCopy(clipboard);
                  }}
                >
                  Paste node
                </button>
                <button
                  className="studio-button"
                  type="button"
                  aria-label="Undo"
                  disabled={editorBusy || !history.past.length}
                  onClick={() => dispatch({ kind: 'undo' })}
                >
                  <ArrowCounterClockwise size={16} aria-hidden="true" />
                </button>
                <button
                  className="studio-button"
                  type="button"
                  aria-label="Redo"
                  disabled={editorBusy || !history.future.length}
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
              busy={editorBusy}
              select={id => {
                if (!configuringId) setSelectedId(id);
              }}
              configure={configure}
              connect={connect}
              accepts={edge => canConnect(graph, edge)}
              issues={issues}
              suggest={(source, position) => setSuggestion({ source, position })}
              removeConnection={removeConnection}
              removeNode={removeNode}
              move={(id, position) =>
                edit(current => ({
                  ...current,
                  positions: { ...current.positions, [id]: position },
                }))
              }
            />
          </section>
          {issues.length > 0 && (
            <section className="border border-error/40 bg-panel p-4" aria-label="Graph validation">
              <h2 className="font-semibold text-error">
                {issues.length} graph {issues.length === 1 ? 'issue' : 'issues'}
              </h2>
              <p className="mt-1 text-sm text-muted">
                Save your incomplete draft as you work. Resolve these issues before testing or
                publishing.
              </p>
              <ul className="mt-3 grid gap-2 text-sm">
                {issues.map((issue, index) => (
                  <li
                    key={index}
                    className="flex flex-wrap items-start gap-2 border-t border-line pt-2"
                  >
                    {issue.nodeId && labels.has(issue.nodeId) && (
                      <button
                        type="button"
                        disabled={editorBusy}
                        className="text-left font-medium text-accent"
                        onClick={event => configure(issue.nodeId!, event.currentTarget)}
                      >
                        {labels.get(issue.nodeId)}
                      </button>
                    )}
                    <span className="break-words text-error">{issue.message}</span>
                    {issue.connectionId && (
                      <button
                        type="button"
                        disabled={editorBusy}
                        className="text-xs underline"
                        onClick={() => removeConnection(issue.connectionId!)}
                      >
                        Remove wire or binding
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section
            className="border border-line bg-panel p-4 sm:p-5"
            aria-labelledby="draft-test-title"
          >
            <h2 id="draft-test-title" className="text-lg font-semibold tracking-tight">
              Draft test
              <StudioHelp topic="Test a draft">
                Save your edits first. Enter JSON arguments, run the saved revision and compare its
                result with the expected output.
              </StudioHelp>
            </h2>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">Test arguments</span>
                  <button
                    type="button"
                    className="studio-button"
                    onClick={() => {
                      setStructuredText({});
                      setInvalidStructured(new Set());
                      setAdvancedArgs(value => !value);
                    }}
                  >
                    {advancedArgs ? 'Use typed fields' : 'Advanced JSON'}
                  </button>
                </div>
                {!advancedArgs &&
                  (() => {
                    const schema = graph.nodes.find(node => node.type === 'tool-input')?.config
                      .schema;
                    let values: Record<string, unknown> = {};
                    try {
                      const parsed = JSON.parse(args);
                      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
                        values = parsed;
                    } catch {
                      return (
                        <p className="text-error text-xs">Correct the JSON in Advanced JSON.</p>
                      );
                    }
                    const fields = Object.entries(schema?.properties ?? {});
                    function update(name: string, value: unknown) {
                      const next = Object.fromEntries(
                        fields
                          .filter(([key]) => Object.hasOwn(values, key))
                          .map(([key]) => [key, values[key]])
                      );
                      setArgs(JSON.stringify({ ...next, [name]: value }, null, 2));
                    }
                    return fields.length ? (
                      <div className="grid gap-2">
                        {fields.map(([name, field]) => (
                          <label className="grid gap-1 text-xs text-muted" key={name}>
                            {name} · {field.type}
                            {schema?.required.includes(name) ? ' · required' : ''}
                            {field.type === 'boolean' ? (
                              <select
                                className="studio-field"
                                value={String(values[name] ?? false)}
                                onChange={event => update(name, event.target.value === 'true')}
                              >
                                <option value="true">True</option>
                                <option value="false">False</option>
                              </select>
                            ) : field.type === 'object' || field.type === 'array' ? (
                              <>
                                <textarea
                                  className="studio-field font-mono"
                                  value={
                                    structuredText[name] ??
                                    JSON.stringify(
                                      values[name] ?? (field.type === 'object' ? {} : []),
                                      null,
                                      2
                                    )
                                  }
                                  aria-invalid={invalidStructured.has(name)}
                                  onChange={event => {
                                    const text = event.target.value;
                                    setStructuredText(previous => ({ ...previous, [name]: text }));
                                    let invalid = false;
                                    try {
                                      const parsed: unknown = JSON.parse(text);
                                      if (
                                        field.type === 'array'
                                          ? !Array.isArray(parsed)
                                          : !parsed ||
                                            typeof parsed !== 'object' ||
                                            Array.isArray(parsed)
                                      )
                                        throw new Error('Incorrect type');
                                      update(name, parsed);
                                    } catch {
                                      invalid = true;
                                    }
                                    setInvalidStructured(previous => {
                                      const next = new Set(previous);
                                      if (invalid) next.add(name);
                                      else next.delete(name);
                                      return next;
                                    });
                                  }}
                                />
                                {invalidStructured.has(name) && (
                                  <span className="text-error">Enter valid JSON {field.type}.</span>
                                )}
                              </>
                            ) : (
                              <input
                                className="studio-field"
                                type={
                                  field.type === 'number' || field.type === 'integer'
                                    ? 'number'
                                    : 'text'
                                }
                                value={String(values[name] ?? (field.type === 'string' ? '' : 0))}
                                step={field.type === 'integer' ? 1 : 'any'}
                                onChange={event =>
                                  update(
                                    name,
                                    field.type === 'string'
                                      ? event.target.value
                                      : event.target.value === ''
                                        ? null
                                        : Number(event.target.value)
                                  )
                                }
                              />
                            )}
                          </label>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-muted">This capability has no input arguments.</p>
                    );
                  })()}
                {advancedArgs && (
                  <label className="grid gap-2 text-sm">
                    Test arguments (JSON)
                    <textarea
                      value={args}
                      onChange={event => setArgs(event.target.value)}
                      className="studio-field min-h-28 py-2 font-mono"
                      spellCheck={false}
                    />
                  </label>
                )}
                {resendNode && (
                  <label className="mt-3 grid gap-2 text-sm">
                    Resend event ID
                    <input
                      className="studio-field font-mono"
                      value={draftEventId}
                      onChange={event => setDraftEventId(event.target.value)}
                      maxLength={128}
                    />
                    <span className="text-xs text-muted">
                      If the send outcome is unknown, reuse this ID and the same arguments within 24
                      hours.
                    </span>
                  </label>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    className="studio-button"
                    type="button"
                    disabled={
                      editorBusy ||
                      saving ||
                      dirty ||
                      !revision ||
                      conflict ||
                      issues.length > 0 ||
                      (!advancedArgs && invalidStructured.size > 0)
                    }
                    onClick={execute}
                  >
                    <Play size={16} aria-hidden="true" /> {running ? 'Running…' : 'Run saved draft'}
                  </button>
                  <button
                    className="studio-button"
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      setArgs(initialArguments(graph));
                      setStructuredText({});
                      setInvalidStructured(new Set());
                    }}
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
                    {running
                      ? 'Running the saved revision…'
                      : 'Run a saved draft to inspect its output and node states.'}
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>
        <aside className="min-w-0 self-start">
          {configuringId ? (
            <NodeConfiguration
              key={configuringId}
              original={graph}
              nodeId={configuringId}
              projectId={projectId}
              connections={connections}
              pins={pins}
              close={closeConfiguration}
              apply={staged => {
                edit(current => (current === graph ? staged : current));
                if (graph.nodes.find(node => node.id === configuringId)?.type === 'tool-input') {
                  setStructuredText({});
                  setInvalidStructured(new Set());
                }
                closeConfiguration();
              }}
            />
          ) : (
            <fieldset
              disabled={busy}
              className="min-w-0 self-start border border-line bg-panel p-4 sm:p-5"
            >
              <legend className="sr-only">
                Node settings
                <StudioHelp topic="Node settings">
                  Select a graph node to edit its operation settings and ports. Save the draft after
                  applying changes.
                </StudioHelp>
              </legend>
              <h2 className="text-lg font-semibold tracking-tight">Node settings</h2>
              {selected ? (
                <div className="mt-4 grid gap-3">
                  <label className="grid gap-1 text-xs text-muted">
                    Selected node
                    <select
                      className="studio-field"
                      value={selected.id}
                      onChange={event => setSelectedId(event.target.value)}
                    >
                      {graph.nodes.map((node, index) => (
                        <option key={node.id} value={node.id}>
                          {index + 1}. {nodeLabels[node.type]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="studio-button"
                      onClick={event => configure(selected.id, event.currentTarget)}
                    >
                      Configure node
                    </button>
                    {canAddNode(graph, selected.type) && (
                      <>
                        <button
                          type="button"
                          className="studio-button"
                          onClick={() => {
                            setClipboard(copyNode(graph, selected));
                            setClipboardStatus(
                              `${nodeLabels[selected.type]} copied. Use Paste node on the canvas.`
                            );
                          }}
                        >
                          Copy node
                        </button>
                        <button
                          type="button"
                          className="studio-button"
                          disabled={!canAddNode(graph, selected.type)}
                          onClick={() => insertCopy(copyNode(graph, selected))}
                        >
                          Duplicate node
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="studio-button hover:text-error"
                      onClick={() => removeNode(selected.id)}
                    >
                      Remove node
                    </button>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-sm text-muted">Add a node to start editing.</p>
              )}
              <span className="sr-only" role="status">
                {clipboardStatus}
              </span>
            </fieldset>
          )}
        </aside>
      </div>
    </div>
  );
}
