import type { GraphDefinition, ObjectSchema } from '@orchera/contracts';
import { expect, it } from 'vitest';
import { compileGraph } from '../src/modules/graph-compiler/index.ts';
import { graphSchema } from '../src/modules/graph-compiler/graph.ts';
import { runGraphDraft } from '../src/modules/graph-draft/index.ts';

const schema = {
  type: 'object',
  properties: { value: { type: 'number' } },
  required: ['value'],
  additionalProperties: false,
} satisfies ObjectSchema;

const graph = {
  schemaVersion: 1,
  id: 'calculator',
  revision: 1,
  nodes: [
    { id: 'sum', type: 'arithmetic', specVersion: 1, operation: 'add', config: {} },
    { id: 'input', type: 'tool-input', specVersion: 1, operation: 'arguments', config: { schema } },
    { id: 'output', type: 'tool-output', specVersion: 1, operation: 'result', config: { schema } },
  ],
  edges: [
    {
      id: 'a',
      sourceNodeId: 'input',
      sourceHandleId: 'argument:value',
      targetNodeId: 'sum',
      targetHandleId: 'left',
    },
    {
      id: 'b',
      sourceNodeId: 'input',
      sourceHandleId: 'argument:value',
      targetNodeId: 'sum',
      targetHandleId: 'right',
    },
    {
      id: 'result',
      sourceNodeId: 'sum',
      sourceHandleId: 'sum',
      targetNodeId: 'output',
      targetHandleId: 'result:value',
    },
  ],
} satisfies GraphDefinition;

it('indexes validated addition nodes with deduplicated dependencies', () => {
  const artifact = compileGraph(graph);
  expect(artifact.topology.dependencyCounts).toEqual([0, 1, 1]);
  expect(artifact.nodes.map(node => node.id)).toEqual(['input', 'sum', 'output']);
});

it('round-trips Studio port metadata without changing compiled transfers or output', async () => {
  const edited = {
    ...graph,
    canvasPorts: {
      sum: { inputs: [{ id: 'left', label: 'First operand' }], outputs: [] },
      input: { inputs: [], outputs: [{ id: 'arguments', exposed: true }] },
    },
  };
  const saved = graphSchema.parse(JSON.parse(JSON.stringify(edited)));
  expect(saved.canvasPorts).toEqual(edited.canvasPorts);
  expect(compileGraph(saved)).toEqual(compileGraph(graph));
  await expect(runGraphDraft(saved, { value: 5 })).resolves.toEqual({ value: 10 });
});

it('rejects unsupported operations and invalid configuration', () => {
  const [add, ...rest] = graph.nodes;
  expect(() =>
    compileGraph({ ...graph, nodes: [{ ...add, operation: 'divide' }, ...rest] })
  ).toThrow('operation');
  expect(() =>
    compileGraph({ ...graph, nodes: [{ ...add, config: { scale: 2 } }, ...rest] })
  ).toThrow('config');
});

it('rejects unknown handles, incompatible types, and missing required inputs', () => {
  const [first, ...rest] = graph.edges;
  expect(() =>
    compileGraph({ ...graph, edges: [{ ...first, sourceHandleId: 'unknown' }, ...rest] })
  ).toThrow('unknown');
  expect(() =>
    compileGraph({ ...graph, edges: [{ ...first, sourceHandleId: 'arguments' }, ...rest] })
  ).toThrow('object to number');
  expect(() => compileGraph({ ...graph, edges: rest })).toThrow('missing required input left');
});

const boundGraph = {
  ...graph,
  edges: [],
  bindings: [
    {
      id: 'arg',
      targetNodeId: 'sum',
      targetHandleId: 'left',
      source: { kind: 'tool-argument', name: 'value' },
    },
    {
      id: 'literal',
      targetNodeId: 'sum',
      targetHandleId: 'right',
      source: { kind: 'literal', value: 2 },
    },
    {
      id: 'upstream',
      targetNodeId: 'output',
      targetHandleId: 'result:value',
      source: { kind: 'upstream', nodeId: 'sum', handleId: 'sum' },
    },
  ],
} satisfies GraphDefinition;

it('compiles bindings to indexed transfers and runs the draft', async () => {
  const artifact = compileGraph(boundGraph);
  expect(artifact.topology.dependencyCounts).toEqual([0, 1, 1]);
  expect(artifact.transfers).toEqual([
    [],
    [
      { kind: 'output', nodeIndex: 0, sourceSlot: 1, targetSlot: 0 },
      { kind: 'literal', value: 2, targetSlot: 1 },
    ],
    [{ kind: 'output', nodeIndex: 1, sourceSlot: 0, targetSlot: 0 }],
  ]);
  await expect(runGraphDraft(boundGraph, { value: 5 })).resolves.toEqual({ value: 7 });
  await expect(runGraphDraft(graph, { value: 5 })).resolves.toEqual({ value: 10 });
});

it('starts a literal-only node after tool input', async () => {
  const [argument, ...rest] = boundGraph.bindings;
  const literalGraph = {
    ...boundGraph,
    bindings: [{ ...argument, source: { kind: 'literal', value: 3 } }, ...rest],
  };
  expect(compileGraph(literalGraph).topology.dependencyCounts).toEqual([0, 1, 1]);
  await expect(runGraphDraft(literalGraph, { value: 8 })).resolves.toEqual({ value: 5 });
});

it('rejects implicit cycles and conflicting writers', () => {
  const [argument, literal, upstream] = boundGraph.bindings;
  expect(() =>
    compileGraph({
      ...boundGraph,
      bindings: [
        argument,
        { ...upstream, targetNodeId: 'sum', targetHandleId: 'right' },
        { ...upstream, id: 'final' },
      ],
    })
  ).toThrow('cycle');
  expect(() => compileGraph({ ...graph, bindings: [literal] })).toThrow('multiple sources');
});

it('rejects unknown arguments, incompatible literals and invalid invocation values', async () => {
  const [argument, literal, upstream] = boundGraph.bindings;
  expect(() =>
    compileGraph({
      ...boundGraph,
      bindings: [
        { ...argument, source: { kind: 'tool-argument', name: 'missing' } },
        literal,
        upstream,
      ],
    })
  ).toThrow('unknown output handle input.argument:missing');
  expect(() =>
    compileGraph({
      ...boundGraph,
      bindings: [argument, { ...literal, source: { kind: 'literal', value: '2' } }, upstream],
    })
  ).toThrow('number literal');
  await expect(runGraphDraft(boundGraph, {})).rejects.toThrow(
    'Missing required tool argument value'
  );
  await expect(runGraphDraft(boundGraph, { value: '5' })).rejects.toThrow('value must be number');
  await expect(runGraphDraft(graph, { value: Number.MAX_VALUE })).rejects.toThrow('non-finite sum');
});
