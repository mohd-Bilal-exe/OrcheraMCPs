import { performance } from 'node:perf_hooks';
import { graphEdges } from '../frontend/app/studio/editor/model.ts';

const count = 240;
const nodes = Array.from({ length: count }, (_, index) => ({
  id: String(index),
  type: 'arithmetic',
  operation: 'add',
  specVersion: 1,
  config: {},
}));
const edges = nodes.slice(1).map((node, index) => ({
  id: String(index),
  sourceNodeId: nodes[index].id,
  sourceHandleId: 'sum',
  targetNodeId: node.id,
  targetHandleId: 'left',
}));
const bindings = nodes.slice(1).map((node, index) => ({
  id: 'b' + index,
  targetNodeId: node.id,
  targetHandleId: 'right',
  source: { kind: 'literal', value: index },
}));
const graph = { id: 'baseline', revision: 1, schemaVersion: 1, nodes, edges, bindings };

function sample() {
  const iterations = 1000;
  const start = performance.now();
  for (let index = 0; index < iterations; index++) {
    if (graphEdges(graph).length !== edges.length) throw new Error('Unexpected edge projection');
  }
  return (performance.now() - start) / iterations;
}

for (let index = 0; index < 5; index++) sample();
const values = Array.from({ length: 21 }, sample).sort((left, right) => left - right);
console.log({
  nodes: count,
  edges: edges.length,
  bindings: bindings.length,
  samples: values.length,
  medianMs: values[10],
  p95Ms: values[19],
});
