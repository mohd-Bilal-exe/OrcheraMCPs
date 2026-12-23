import type {
  ExecutionFailure,
  ExecutionNodeState,
  GraphArtifact,
  GraphExecutionResult,
  NodeHandle,
} from '@orchera/contracts';
import { executeNode, GraphExecutionError, validateArguments } from './handlers.ts';
import type { NodeExecutionContext, NodeValues } from './handlers.ts';
import { matchesHandleType } from '../../shared/graph-values.ts';

/** Server ceilings. Trusted callers may lower individual limits for an invocation. */
export const executionLimits = Object.freeze({
  maxNodes: 256,
  maxConcurrency: 8,
  maxDurationMs: 5_000,
  maxNodeDurationMs: 2_000,
  maxInputBytes: 64 * 1024,
  maxOutputBytes: 64 * 1024,
  maxNodeOutputBytes: 256 * 1024,
});

type ExecutionLimits = { -readonly [Key in keyof typeof executionLimits]: number };

export interface ExecutionOptions {
  readonly signal?: AbortSignal;
  readonly limits?: Partial<ExecutionLimits>;
  /** Trusted server handler dispatch. Draft definitions cannot supply handlers. */
  readonly dispatch?: (
    node: GraphArtifact['nodes'][number],
    inputs: NodeValues,
    context: NodeExecutionContext
  ) => NodeValues | Promise<NodeValues>;
}

function resolveLimits(overrides: ExecutionOptions['limits']): ExecutionLimits {
  const limits: ExecutionLimits = { ...executionLimits };
  for (const key of Object.keys(executionLimits) as (keyof ExecutionLimits)[]) {
    const value = overrides?.[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 1 || value > executionLimits[key]) {
      throw new RangeError(`Invalid graph execution limit ${key}`);
    }
    limits[key] = value;
  }
  return limits;
}

function jsonBytes(value: NodeValues): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function validatePorts(
  handles: readonly NodeHandle[],
  values: NodeValues,
  direction: 'input' | 'output'
) {
  for (const handle of handles) {
    if (!Object.hasOwn(values, handle.id) || values[handle.id] === undefined) {
      if (handle.required)
        throw new GraphExecutionError(`Required ${direction} ${handle.id} is missing`);
    } else if (!matchesHandleType(values[handle.id], handle.type)) {
      throw new GraphExecutionError(
        `${direction === 'input' ? 'Input' : 'Output'} ${handle.id} must be ${handle.type}`
      );
    }
  }
}

export async function executeGraphArtifact(
  artifact: GraphArtifact,
  args: unknown,
  options: ExecutionOptions = {}
): Promise<GraphExecutionResult> {
  const limits = resolveLimits(options.limits);
  const deadline = performance.now() + limits.maxDurationMs;
  const failure = (
    error: ExecutionFailure,
    nodes: readonly ExecutionNodeState[] = []
  ): GraphExecutionResult => ({ success: false, error, nodes });
  if (options.signal?.aborted)
    return failure({ code: 'CANCELLED', message: 'Execution cancelled' });
  if (artifact.nodes.length > limits.maxNodes) {
    return failure({ code: 'NODE_LIMIT', message: 'Graph exceeds the node limit' });
  }
  const { topology } = artifact;
  const entry = artifact.nodes[topology.entryIndex];
  const terminalIndex = topology.terminalIndices[0];
  if (
    artifact.schemaVersion !== 1 ||
    topology.schemaVersion !== 1 ||
    terminalIndex === undefined ||
    topology.terminalIndices.length !== 1 ||
    entry?.type !== 'tool-input' ||
    artifact.nodes[terminalIndex]?.type !== 'tool-output'
  ) {
    return failure({
      code: 'INVALID_ARTIFACT',
      message: 'Graph artifact has an invalid entry or terminal',
    });
  }

  let input: NodeValues;
  try {
    input = validateArguments(args, entry.config.schema);
  } catch (error) {
    return failure({
      code: 'INVALID_ARGUMENTS',
      message: error instanceof GraphExecutionError ? error.message : 'Invalid tool arguments',
    });
  }
  if (jsonBytes(input) > limits.maxInputBytes) {
    return failure({ code: 'INPUT_LIMIT', message: 'Tool arguments exceed the byte limit' });
  }

  const controller = new AbortController();
  const dispatch = options.dispatch ?? executeNode;
  const context = {
    arguments: input,
    signal: controller.signal,
    mathPrograms: artifact.mathPrograms,
  };
  const branchChoices = new Map<string, 'true' | 'false'>();
  const outputs: unknown[][] = [];
  const remaining = [...topology.dependencyCounts];
  const states: ExecutionNodeState['status'][] = artifact.nodes.map(() => 'pending');
  const ready = [topology.entryIndex];
  states[topology.entryIndex] = 'ready';

  return new Promise(resolve => {
    const timers = new Map<number, ReturnType<typeof setTimeout>>();
    let cursor = 0;
    let running = 0;
    let completed = 0;
    let settled = false;
    let result: NodeValues = {};

    function snapshot() {
      return artifact.nodes.map((node, index) => ({ nodeId: node.id, status: states[index]! }));
    }

    function finish(error?: ExecutionFailure, failedIndex?: number) {
      if (settled) return;
      settled = true;
      clearTimeout(invocationTimer);
      for (const timer of timers.values()) clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancel);
      if (error) {
        for (const [index, state] of states.entries()) {
          if (index === failedIndex) states[index] = 'failed';
          else if (state === 'running') states[index] = 'cancelled';
          else if (state === 'pending' || state === 'ready') states[index] = 'skipped';
        }
        controller.abort(error);
        resolve(failure(error, snapshot()));
      } else {
        resolve({ success: true, output: result, nodes: snapshot() });
      }
    }

    function cancel() {
      finish({ code: 'CANCELLED', message: 'Execution cancelled' });
    }

    function expire() {
      finish({ code: 'DEADLINE_EXCEEDED', message: 'Execution deadline exceeded' });
    }

    function release(index: number) {
      completed++;
      for (const dependent of topology.dependents[index]!) {
        remaining[dependent] = remaining[dependent]! - 1;
        if (remaining[dependent] === 0) {
          states[dependent] = 'ready';
          ready.push(dependent);
        }
      }
    }

    function start(index: number) {
      const node = artifact.nodes[index]!;
      const nodeDeadline = performance.now() + limits.maxNodeDurationMs;
      const expireNode = () =>
        finish(
          { code: 'DEADLINE_EXCEEDED', message: 'Node deadline exceeded', nodeId: node.id },
          index
        );
      timers.set(index, setTimeout(expireNode, limits.maxNodeDurationMs));
      states[index] = 'running';
      running++;

      void Promise.resolve()
        .then(() => {
          controller.signal.throwIfAborted();
          const inputs = new Map<string, unknown>();
          for (const transfer of artifact.transfers[index]!) {
            const value =
              transfer.kind === 'literal'
                ? transfer.value
                : outputs[transfer.nodeIndex]![transfer.sourceSlot];
            const handle = artifact.inputHandles[index]![transfer.targetSlot]!;
            if (value !== undefined) inputs.set(handle.id, value);
          }
          const values = Object.fromEntries(inputs);
          validatePorts(
            node.type === 'merge'
              ? artifact.inputHandles[index]!.filter(handle => Object.hasOwn(values, handle.id))
              : artifact.inputHandles[index]!,
            values,
            'input'
          );
          return dispatch(node, values, context);
        })
        .then(output => {
          if (settled) return;
          if (performance.now() >= deadline) return expire();
          if (performance.now() >= nodeDeadline) return expireNode();

          if (node.type === 'if-else') {
            const active = ['true', 'false'].filter(id => Object.hasOwn(output, id));
            if (active.length !== 1)
              throw new GraphExecutionError('If / Else requires exactly one active branch');
            validatePorts(
              artifact.outputHandles[index]!.filter(handle => handle.id === active[0]),
              output,
              'output'
            );
            branchChoices.set(node.id, active[0] as 'true' | 'false');
          } else validatePorts(artifact.outputHandles[index]!, output, 'output');
          if (node.type === 'tool-output') validateArguments(output, node.config.schema);

          const bytes = jsonBytes(output);
          if (
            bytes > limits.maxNodeOutputBytes ||
            (index === terminalIndex && bytes > limits.maxOutputBytes)
          ) {
            return finish(
              {
                code: 'OUTPUT_LIMIT',
                message: 'Node output exceeds the byte limit',
                nodeId: node.id,
              },
              index
            );
          }
          outputs[index] = artifact.outputHandles[index]!.map(handle =>
            Object.hasOwn(output, handle.id) ? output[handle.id] : undefined
          );
          if (index === terminalIndex) result = output;
          clearTimeout(timers.get(index));
          timers.delete(index);
          states[index] = 'completed';
          running--;
          release(index);
          pump();
        })
        .catch((error: unknown) => {
          finish(
            {
              code: 'NODE_FAILED',
              message:
                error instanceof GraphExecutionError ? error.message : 'Node execution failed',
              nodeId: node.id,
            },
            index
          );
        });
    }

    function pump() {
      if (settled) return;
      if (performance.now() >= deadline) return expire();
      if (completed === artifact.nodes.length) return finish();
      while (running < limits.maxConcurrency && cursor < ready.length) {
        const index = ready[cursor++]!;
        const node = artifact.nodes[index]!;
        const scope = artifact.branchScopes?.[node.id] ?? {};
        if (Object.entries(scope).some(([id, choice]) => branchChoices.get(id) !== choice)) {
          states[index] = 'skipped';
          outputs[index] = [];
          release(index);
        } else start(index);
      }
      if (completed === artifact.nodes.length) return finish();
      if (running === 0) {
        finish({ code: 'INVALID_ARTIFACT', message: 'Graph dependencies cannot be scheduled' });
      }
    }

    const invocationTimer = setTimeout(expire, Math.max(0, deadline - performance.now()));
    options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.signal?.aborted) cancel();
    else pump();
  });
}

/** Compatibility wrapper for draft callers that consume the output or a thrown error. */
export async function runDraftArtifact(
  artifact: GraphArtifact,
  args: unknown,
  signal?: AbortSignal
): Promise<NodeValues> {
  const result = await executeGraphArtifact(artifact, args, signal ? { signal } : {});
  if (result.success) return result.output;
  signal?.throwIfAborted();
  throw new GraphExecutionError(result.error.message);
}
