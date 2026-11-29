import { compileGraph } from '../graph-compiler/index.ts';
import { executeGraphArtifact, GraphExecutionError } from '../graph-runtime/index.ts';

export async function inspectGraphDraft(graph: unknown, args: unknown, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return executeGraphArtifact(compileGraph(graph), args, signal ? { signal } : {});
}

export async function runGraphDraft(graph: unknown, args: unknown, signal?: AbortSignal) {
  const result = await inspectGraphDraft(graph, args, signal);
  if (result.success) return result.output;
  signal?.throwIfAborted();
  throw new GraphExecutionError(result.error.message);
}
