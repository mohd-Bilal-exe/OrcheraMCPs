import { expect, it } from 'vitest';
import { copyNode, pasteNode, replaceNodes, starterGraph } from './model';

it('copies incoming edges and constants with fresh IDs and leaves downstream wiring in place', () => {
  const starter = starterGraph('draft');
  const node = starter.nodes.find(item => item.type === 'arithmetic')!;
  const graph = {
    ...starter,
    edges: starter.edges.filter(edge => edge.id !== 'right'),
    bindings: [
      {
        id: 'right-constant',
        targetNodeId: node.id,
        targetHandleId: 'right',
        source: { kind: 'literal', value: 8 },
      } as const,
    ],
  };

  const pasted = pasteNode(graph, copyNode(graph, node), 'copy');

  expect(pasted.nodes).toEqual([...graph.nodes, { ...node, id: 'copy' }]);
  expect(pasted.edges).toEqual([
    ...graph.edges,
    { ...graph.edges[0], id: 'copy-edge-0', targetNodeId: 'copy' },
  ]);
  expect(pasted.bindings).toEqual([
    ...graph.bindings,
    { ...graph.bindings[0], id: 'copy-binding-0', targetNodeId: 'copy' },
  ]);
});

it('drops incoming connections whose sources no longer exist when a node is pasted', () => {
  const graph = starterGraph('draft');
  const node = graph.nodes.find(item => item.type === 'arithmetic')!;
  const copy = copyNode(graph, node);
  const withoutInput = replaceNodes(
    graph,
    graph.nodes.filter(item => item.type !== 'tool-input')
  );

  const pasted = pasteNode(withoutInput, copy, 'copy');

  expect(pasted.nodes.at(-1)).toEqual({ ...node, id: 'copy' });
  expect(pasted.edges).toEqual(withoutInput.edges);
});
