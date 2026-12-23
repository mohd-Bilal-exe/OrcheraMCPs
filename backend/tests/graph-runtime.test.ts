import type { GraphDefinition, ObjectSchema } from '@orchera/contracts';
import { expect, it } from 'vitest';
import { compileGraph } from '../src/modules/graph-compiler/index.ts';
import { executeGraphArtifact } from '../src/modules/graph-runtime/index.ts';
import { executeNode } from '../src/modules/graph-runtime/handlers.ts';

const schema = {
  type: 'object',
  properties: { value: { type: 'number' } },
  required: ['value'],
  additionalProperties: false,
} satisfies ObjectSchema;

const graph = {
  schemaVersion: 1,
  id: 'fan-out',
  revision: 1,
  nodes: [
    { id: 'input', type: 'tool-input', specVersion: 1, operation: 'arguments', config: { schema } },
    ...['left', 'right', 'combine'].map(
      id =>
        ({
          id,
          type: 'arithmetic',
          specVersion: 1,
          operation: 'add',
          config: {},
        }) as const
    ),
    { id: 'output', type: 'tool-output', specVersion: 1, operation: 'result', config: { schema } },
  ],
  edges: [],
  bindings: [
    ...['left', 'right'].flatMap((nodeId, index) => [
      {
        id: `${nodeId}-arg`,
        targetNodeId: nodeId,
        targetHandleId: 'left',
        source: { kind: 'tool-argument', name: 'value' },
      } as const,
      {
        id: `${nodeId}-literal`,
        targetNodeId: nodeId,
        targetHandleId: 'right',
        source: { kind: 'literal', value: index + 1 },
      } as const,
      {
        id: `${nodeId}-combine`,
        targetNodeId: 'combine',
        targetHandleId: nodeId,
        source: { kind: 'upstream', nodeId, handleId: 'sum' },
      } as const,
    ]),
    {
      id: 'output',
      targetNodeId: 'output',
      targetHandleId: 'result:value',
      source: { kind: 'upstream', nodeId: 'combine', handleId: 'sum' },
    },
  ],
} satisfies GraphDefinition;

it('runs ready siblings concurrently, waits for both, and returns deterministic output', async () => {
  const artifact = compileGraph(graph);
  for (const first of ['left', 'right'] as const) {
    const remaining = first === 'left' ? 'right' : 'left';
    const gates = { left: Promise.withResolvers<void>(), right: Promise.withResolvers<void>() };
    const started = new Set<string>();
    const bothStarted = Promise.withResolvers<void>();
    const execution = executeGraphArtifact(
      artifact,
      { value: 3 },
      {
        limits: { maxConcurrency: 2 },
        async dispatch(node, inputs, context) {
          started.add(node.id);
          if (started.has('left') && started.has('right')) bothStarted.resolve();
          if (node.id === 'left' || node.id === 'right') await gates[node.id].promise;
          return executeNode(node, inputs, context);
        },
      }
    );
    await bothStarted.promise;
    gates[first].resolve();
    await Promise.resolve();
    expect(started.has('combine')).toBe(false);
    gates[remaining].resolve();
    await expect(execution).resolves.toMatchObject({
      success: true,
      output: { value: 9 },
      nodes: artifact.nodes.map(node => ({ nodeId: node.id, status: 'completed' })),
    });
  }
});

it('enforces the concurrency ceiling for asynchronous handlers', async () => {
  let active = 0;
  let peak = 0;
  const result = await executeGraphArtifact(
    compileGraph(graph),
    { value: 3 },
    {
      limits: { maxConcurrency: 1 },
      async dispatch(node, inputs, context) {
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active--;
        return executeNode(node, inputs, context);
      },
    }
  );
  expect(result.success).toBe(true);
  expect(peak).toBe(1);
});

it('propagates cancellation and skips dependent work', async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers<AbortSignal>();
  const execution = executeGraphArtifact(
    compileGraph(graph),
    { value: 3 },
    {
      signal: controller.signal,
      limits: { maxConcurrency: 1 },
      dispatch(node, inputs, context) {
        if (node.id !== 'left') return executeNode(node, inputs, context);
        started.resolve(context.signal);
        return new Promise((_resolve, reject) =>
          context.signal.addEventListener('abort', () => reject(context.signal.reason), {
            once: true,
          })
        );
      },
    }
  );
  const handlerSignal = await started.promise;
  controller.abort();
  expect(handlerSignal.aborted).toBe(true);
  await expect(execution).resolves.toMatchObject({
    success: false,
    error: { code: 'CANCELLED' },
    nodes: expect.arrayContaining([
      { nodeId: 'left', status: 'cancelled' },
      { nodeId: 'combine', status: 'skipped' },
    ]),
  });
});

it('enforces invocation and node deadlines even when handlers have not settled', async () => {
  const artifact = compileGraph(graph);
  const blocked = Promise.withResolvers<Record<string, unknown>>();
  const dispatch = () => blocked.promise;
  await expect(
    executeGraphArtifact(
      artifact,
      { value: 3 },
      {
        limits: { maxDurationMs: 20 },
        dispatch,
      }
    )
  ).resolves.toMatchObject({
    success: false,
    error: { code: 'DEADLINE_EXCEEDED', message: 'Execution deadline exceeded' },
  });
  await expect(
    executeGraphArtifact(
      artifact,
      { value: 3 },
      {
        limits: { maxNodeDurationMs: 20 },
        dispatch,
      }
    )
  ).resolves.toMatchObject({
    success: false,
    error: { code: 'DEADLINE_EXCEEDED', nodeId: 'input' },
  });
  blocked.resolve({});
});

it('enforces node count and serialized byte limits', async () => {
  const artifact = compileGraph(graph);
  const args = { value: 3 };
  for (const [limits, code] of [
    [{ maxNodes: 4 }, 'NODE_LIMIT'],
    [{ maxInputBytes: 2 }, 'INPUT_LIMIT'],
    [{ maxOutputBytes: 2 }, 'OUTPUT_LIMIT'],
    [{ maxNodeOutputBytes: 2 }, 'OUTPUT_LIMIT'],
  ] as const) {
    await expect(executeGraphArtifact(artifact, args, { limits })).resolves.toMatchObject({
      success: false,
      error: { code },
    });
  }
  await expect(executeGraphArtifact(artifact, args, { limits: { maxNodes: 257 } })).rejects.toThrow(
    'maxNodes'
  );
});

it('fails a node with malformed or missing typed output before dispatching dependent work', async () => {
  for (const [badOutput, message] of [
    [{ sum: 'not a number' }, 'Output sum must be number'],
    [{}, 'Required output sum is missing'],
  ] as const) {
    const started = new Set<string>();
    const result = await executeGraphArtifact(
      compileGraph(graph),
      { value: 3 },
      {
        dispatch(node, inputs, context) {
          started.add(node.id);
          return node.id === 'left' ? badOutput : executeNode(node, inputs, context);
        },
      }
    );
    expect(result).toMatchObject({
      success: false,
      error: { code: 'NODE_FAILED', nodeId: 'left', message },
    });
    expect(started.has('combine')).toBe(false);
  }
});
