import type { GraphTopology } from '@orchera/contracts';
import { expect, it } from 'vitest';
import { compileTopology } from '../src/modules/graph-compiler/index.ts';

const graph = {
  schemaVersion: 1,
  nodeIds: ['right', 'output', 'input', 'left'],
  entryNodeId: 'input',
  terminalNodeIds: ['output'],
  edges: [
    { sourceNodeId: 'input', targetNodeId: 'left' },
    { sourceNodeId: 'input', targetNodeId: 'right' },
    { sourceNodeId: 'input', targetNodeId: 'right' },
    { sourceNodeId: 'left', targetNodeId: 'output' },
    { sourceNodeId: 'right', targetNodeId: 'output' },
  ],
} satisfies GraphTopology;

it('compiles a fan-out and fan-in into indexed dependencies', () => {
  expect(compileTopology(graph)).toEqual({
    schemaVersion: 1,
    nodeIds: ['input', 'left', 'right', 'output'],
    dependents: [[1, 2], [3], [3], []],
    dependencyCounts: [0, 1, 1, 2],
    entryIndex: 0,
    terminalIndices: [3],
  });
});

it('rejects a dependency cycle', () => {
  expect(() =>
    compileTopology({
      ...graph,
      edges: [...graph.edges, { sourceNodeId: 'right', targetNodeId: 'input' }],
    })
  ).toThrow('cycle');
});

it('rejects an unknown edge endpoint', () => {
  expect(() =>
    compileTopology({
      ...graph,
      edges: [...graph.edges, { sourceNodeId: 'input', targetNodeId: 'unknown' }],
    })
  ).toThrow('unknown node');
});

it('rejects a node outside the entry graph', () => {
  expect(() => compileTopology({ ...graph, nodeIds: [...graph.nodeIds, 'isolated'] })).toThrow(
    'reachable'
  );
});

it('rejects a reachable branch that cannot reach a terminal', () => {
  expect(() =>
    compileTopology({
      ...graph,
      nodeIds: [...graph.nodeIds, 'dead-end'],
      edges: [...graph.edges, { sourceNodeId: 'right', targetNodeId: 'dead-end' }],
    })
  ).toThrow('cannot reach a terminal');
});
