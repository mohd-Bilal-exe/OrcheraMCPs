'use client';

import type { GraphDefinition } from '@orchera/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Capability } from '../data';

const autosaveDelay = 1000;

type Snapshot = { graph: GraphDefinition; revision: number };
type SaveState =
  | { kind: 'idle' | 'saving' | 'loading' }
  | { kind: 'error' | 'conflict'; message: string };

export function useDraftSave({
  graph,
  initialGraph,
  capability,
  projectId,
  running,
  replaceGraph,
}: {
  graph: GraphDefinition;
  initialGraph: GraphDefinition;
  capability: Capability;
  projectId: string;
  running: boolean;
  replaceGraph: (replacement: GraphDefinition) => void;
}) {
  const [saved, setSaved] = useState<Snapshot | undefined>(() =>
    capability.headRevision ? { graph: initialGraph, revision: capability.headRevision } : undefined
  );
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const [backup, setBackup] = useState<GraphDefinition>();
  const inFlight = useRef(false);
  const revision = saved?.revision ?? 0;
  const dirty = graph !== saved?.graph;
  const hasEdits = revision !== 0 || graph !== initialGraph || state.kind === 'saving';
  const capabilities = `/api/projects/${encodeURIComponent(projectId)}/capabilities`;
  const endpoint = `${capabilities}/${encodeURIComponent(capability.id)}/revisions`;

  const save = useCallback(async () => {
    if (!dirty || running || inFlight.current || state.kind === 'conflict') return;
    inFlight.current = true;
    setState({ kind: 'saving' });
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ graph, expectedRevision: revision }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 409) {
        setState({
          kind: 'conflict',
          message: 'A newer revision exists. Autosave is paused and your edits are still here.',
        });
        return;
      }
      if (response.status === 401) {
        setState({
          kind: 'error',
          message: 'Your session expired. Sign in again in another tab, then retry the save.',
        });
        return;
      }
      if (!response.ok) {
        setState({ kind: 'error', message: 'Couldn’t save the draft. Your edits are still here.' });
        return;
      }
      const snapshot = (await response.json()) as Snapshot;
      setSaved({ graph, revision: snapshot.revision });
      setState({ kind: 'idle' });
    } catch {
      setState({
        kind: 'error',
        message: 'Couldn’t confirm the save. Retry when the connection is available.',
      });
    } finally {
      inFlight.current = false;
    }
  }, [dirty, endpoint, graph, revision, running, state.kind]);

  useEffect(() => {
    if (!dirty || !hasEdits || running || state.kind !== 'idle') return;
    const timer = window.setTimeout(() => {
      void save();
    }, autosaveDelay);
    return () => window.clearTimeout(timer);
  }, [dirty, hasEdits, running, save, state.kind]);

  useEffect(() => {
    if (!dirty || !hasEdits) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    function guardStudioLinks(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      if (!(event.target instanceof Element) || !event.target.closest('a[data-studio-navigation]'))
        return;
      if (!window.confirm('Leave this draft with unsaved changes?')) event.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', guardStudioLinks, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', guardStudioLinks, true);
    };
  }, [dirty, hasEdits]);

  async function loadLatest() {
    if (state.kind !== 'conflict' || inFlight.current) return;
    inFlight.current = true;
    setState({ kind: 'loading' });
    try {
      const options = { cache: 'no-store', signal: AbortSignal.timeout(10_000) } as const;
      const list = await fetch(capabilities, options);
      if (!list.ok) throw new Error();
      const items = (await list.json()) as Capability[];
      const head = items.find(item => item.id === capability.id)?.headRevision;
      if (!head || head <= revision) throw new Error();
      const response = await fetch(`${endpoint}/${head}`, options);
      if (!response.ok) throw new Error();
      const latest = (await response.json()) as Snapshot;
      setBackup(graph);
      replaceGraph(latest.graph);
      setSaved(latest);
      setState({ kind: 'idle' });
    } catch {
      setState({
        kind: 'conflict',
        message: 'Couldn’t load the latest revision. Your edits are still here. Try again.',
      });
    } finally {
      inFlight.current = false;
    }
  }

  return { revision, dirty, state, endpoint, save, loadLatest, backup };
}
