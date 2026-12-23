import type { GraphDefinition, ObjectSchema } from '@orchera/contracts';
import {
  createGraphNode,
  diagnoseGraph,
  evaluateMathExpression,
  parseMathExpression,
  nodeHandles,
} from '@orchera/contracts';
import { expect, it } from 'vitest';
import { compileGraph } from '../src/modules/graph-compiler/index.ts';
import { graphSchema } from '../src/modules/graph-compiler/graph.ts';
import { inspectGraphDraft, runGraphDraft } from '../src/modules/graph-draft/index.ts';

it('renders a fixed message or a typed message template through Tool Output', async () => {
  const inputSchema = {
    type: 'object',
    properties: { name: { type: 'string' }, count: { type: 'integer' } },
    required: ['name', 'count'],
    additionalProperties: false,
  } as const;
  const outputSchema = {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
    additionalProperties: false,
  } as const;
  const node = {
    id: 'message',
    type: 'message',
    specVersion: 1,
    operation: 'format',
    config: {
      text: 'Hello {{name}}, you have {{count}} messages.',
      variableTypes: { count: 'integer' },
    },
  } as const;
  const graph: GraphDefinition = {
    id: 'message-tool',
    revision: 1,
    schemaVersion: 1,
    nodes: [
      {
        id: 'input',
        type: 'tool-input',
        specVersion: 1,
        operation: 'arguments',
        config: { schema: inputSchema },
      },
      node,
      {
        id: 'output',
        type: 'tool-output',
        specVersion: 1,
        operation: 'result',
        config: { schema: outputSchema },
      },
    ],
    edges: [
      {
        id: 'name',
        sourceNodeId: 'input',
        sourceHandleId: 'argument:name',
        targetNodeId: 'message',
        targetHandleId: 'variable:name',
      },
      {
        id: 'count',
        sourceNodeId: 'input',
        sourceHandleId: 'argument:count',
        targetNodeId: 'message',
        targetHandleId: 'variable:count',
      },
      {
        id: 'output',
        sourceNodeId: 'message',
        sourceHandleId: 'message',
        targetNodeId: 'output',
        targetHandleId: 'result:message',
      },
    ],
  };
  expect(nodeHandles(node).inputs).toEqual([
    { id: 'variable:name', type: 'string', required: true },
    { id: 'variable:count', type: 'integer', required: true },
  ]);
  expect(diagnoseGraph(graph)).toEqual([]);
  await expect(runGraphDraft(graph, { name: 'Ada', count: 3 })).resolves.toEqual({
    message: 'Hello Ada, you have 3 messages.',
  });
  const fixed: GraphDefinition = {
    ...graph,
    nodes: [
      {
        ...graph.nodes[0]!,
        config: { schema: { ...inputSchema, properties: {}, required: [] } },
      } as GraphDefinition['nodes'][number],
      { ...node, config: { text: 'Hello from Orchera' } },
      graph.nodes[2]!,
    ],
    edges: [graph.edges[2]!],
  };
  expect(diagnoseGraph(fixed)).toEqual([]);
  await expect(runGraphDraft(fixed, {})).resolves.toEqual({ message: 'Hello from Orchera' });
});

it('evaluates mathematical expressions with bounded BODMAS, powers and functions', () => {
  const calculate = (expression: string) =>
    evaluateMathExpression(parseMathExpression(expression), { 'variable:x': 3 });
  expect(calculate('2 + {{x}} * (4 + 1)')).toBe(17);
  expect(calculate('-2^2 + 2^3^2')).toBe(508);
  expect(calculate('max(sqrt(81), abs(-4)) + round(1.8) + 7 % 4')).toBe(14);
  expect(() => calculate('1 / 0')).toThrow('finite');
  expect(() => calculate('process.exit(0)')).toThrow();
});

it('executes only the selected branch and merges its result', async () => {
  const input = {
    ...createGraphNode('tool-input', 'input'),
    config: { schema },
  } as GraphDefinition['nodes'][number];
  const output = {
    ...createGraphNode('tool-output', 'output'),
    config: { schema },
  } as GraphDefinition['nodes'][number];
  const conditional: GraphDefinition = {
    id: 'branch',
    revision: 1,
    schemaVersion: 1,
    nodes: [
      input,
      createGraphNode('if-else', 'condition'),
      {
        ...createGraphNode('math-expression', 'yes'),
        config: { expression: '{{x}} * 2' },
      } as GraphDefinition['nodes'][number],
      {
        ...createGraphNode('math-expression', 'no'),
        config: { expression: '{{x}} + 1' },
      } as GraphDefinition['nodes'][number],
      createGraphNode('merge', 'merge'),
      output,
    ],
    edges: [
      ['input', 'argument:value', 'condition', 'left'],
      ['input', 'argument:value', 'condition', 'value'],
      ['condition', 'true', 'yes', 'variable:x'],
      ['condition', 'false', 'no', 'variable:x'],
      ['yes', 'result', 'merge', 'true'],
      ['no', 'result', 'merge', 'false'],
      ['merge', 'value', 'output', 'result:value'],
    ].map(([sourceNodeId, sourceHandleId, targetNodeId, targetHandleId], index) => ({
      id: `edge-${index}`,
      sourceNodeId: sourceNodeId!,
      sourceHandleId: sourceHandleId!,
      targetNodeId: targetNodeId!,
      targetHandleId: targetHandleId!,
    })),
    bindings: [
      {
        id: 'threshold',
        targetNodeId: 'condition',
        targetHandleId: 'right',
        source: { kind: 'literal', value: 10 },
      },
    ],
  };
  expect(diagnoseGraph(conditional)).toEqual([]);
  const yes = await inspectGraphDraft(conditional, { value: 12 });
  expect(yes).toMatchObject({ success: true, output: { value: 24 } });
  expect(yes.nodes).toContainEqual({ nodeId: 'no', status: 'skipped' });
  const no = await inspectGraphDraft(conditional, { value: 8 });
  expect(no).toMatchObject({ success: true, output: { value: 9 } });
  expect(no.nodes).toContainEqual({ nodeId: 'yes', status: 'skipped' });
  expect(() =>
    compileGraph({
      ...conditional,
      edges: conditional.edges.filter(edge => edge.targetHandleId !== 'false'),
    })
  ).toThrow();
});

const schema = {
  type: 'object',
  properties: { value: { type: 'number' } },
  required: ['value'],
  additionalProperties: false,
} satisfies ObjectSchema;

it('executes typed JSON selection and mapping with the same resolved handles as the editor', async () => {
  const dataSchema = {
    type: 'object',
    properties: { name: { type: 'string' }, items: { type: 'array' } },
    required: ['name', 'items'],
    additionalProperties: false,
  } as const;
  const jsonGraph: GraphDefinition = {
    schemaVersion: 1,
    id: 'json',
    revision: 1,
    nodes: [
      {
        id: 'input',
        type: 'tool-input',
        specVersion: 1,
        operation: 'arguments',
        config: { schema: { ...schema, properties: { value: { type: 'string' } } } },
      },
      {
        id: 'parse',
        type: 'json-parse',
        specVersion: 1,
        operation: 'parse',
        config: { resultType: 'object' },
      },
      {
        id: 'name',
        type: 'json-select',
        specVersion: 1,
        operation: 'select',
        config: { sourceType: 'object', path: '/items/0/name', resultType: 'string' },
      },
      {
        id: 'items',
        type: 'json-select',
        specVersion: 1,
        operation: 'select',
        config: { sourceType: 'object', path: '/items', resultType: 'array' },
      },
      {
        id: 'map',
        type: 'json-map',
        specVersion: 1,
        operation: 'map',
        config: { schema: dataSchema },
      },
      {
        id: 'output',
        type: 'tool-output',
        specVersion: 1,
        operation: 'result',
        config: { schema: { ...schema, properties: { value: { type: 'object' } } } },
      },
    ],
    edges: [
      ['input', 'argument:value', 'parse', 'text'],
      ['parse', 'value', 'name', 'source'],
      ['parse', 'value', 'items', 'source'],
      ['name', 'value', 'map', 'field:name'],
      ['items', 'value', 'map', 'field:items'],
      ['map', 'object', 'output', 'result:value'],
    ].map(([sourceNodeId, sourceHandleId, targetNodeId, targetHandleId], i) => ({
      id: `edge-${i}`,
      sourceNodeId: sourceNodeId!,
      sourceHandleId: sourceHandleId!,
      targetNodeId: targetNodeId!,
      targetHandleId: targetHandleId!,
    })),
  };
  expect(diagnoseGraph(jsonGraph)).toEqual([]);
  const items = [{ name: 'one' }, { name: 'two' }];
  await expect(runGraphDraft(jsonGraph, { value: JSON.stringify({ items }) })).resolves.toEqual({
    value: { name: 'one', items },
  });
  await expect(
    runGraphDraft(jsonGraph, { value: JSON.stringify({ items: [] }) })
  ).rejects.toThrow();
});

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

it('reports all missing required ports, unused arguments and orphan nodes in an incomplete draft', () => {
  const incomplete = { ...graph, edges: [] };
  expect(diagnoseGraph(incomplete)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'missing-input', nodeId: 'sum', handleId: 'left' }),
      expect.objectContaining({ code: 'missing-input', nodeId: 'sum', handleId: 'right' }),
      expect.objectContaining({
        code: 'missing-input',
        nodeId: 'output',
        handleId: 'result:value',
      }),
      expect.objectContaining({
        code: 'unused-input',
        nodeId: 'input',
        handleId: 'argument:value',
      }),
      expect.objectContaining({ code: 'orphan-node', nodeId: 'sum' }),
    ])
  );
  expect(() => compileGraph(incomplete)).toThrow();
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
    bindings: [{ ...argument!, source: { kind: 'literal', value: 3 } }, ...rest],
  };
  expect(() => compileGraph(literalGraph)).toThrow('Unused tool arguments: value');
  const noArguments: GraphDefinition = {
    ...boundGraph,
    bindings: [{ ...argument!, source: { kind: 'literal', value: 3 } }, ...rest],
    nodes: boundGraph.nodes.map(node =>
      node.type === 'tool-input'
        ? {
            ...node,
            config: {
              schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
            },
          }
        : node
    ),
  };
  expect(compileGraph(noArguments).topology.dependencyCounts).toEqual([0, 1, 1]);
  await expect(runGraphDraft(noArguments, {})).resolves.toEqual({ value: 5 });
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
