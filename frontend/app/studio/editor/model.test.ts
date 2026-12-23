import { expect, it } from 'vitest';
import {
  nodeHandles,
  urlFields,
  requestUrl,
  resolveHttpsRequestUrl,
  createGraphNode,
} from '@orchera/contracts';
import type { GraphDefinition } from '@orchera/contracts';
import {
  canConnect,
  compatibleNodeTypes,
  copyNode,
  graphEdges,
  emptyStarterGraph,
  nextNodePosition,
  isPrimaryPort,
  pasteNode,
  portLabel,
  replaceNodes,
  starterGraph,
} from './model';

it('starts with only input and output and finds an uncrowded position for the next node', () => {
  const graph = emptyStarterGraph('new');
  expect(graph.nodes.map(node => node.type)).toEqual(['tool-input', 'tool-output']);
  expect(nextNodePosition(graph)).toEqual({ x: 245, y: 0 });
  expect(graph.edges).toEqual([]);
});

it('allows a number to wire into an unfinished HTTPS path parameter and status to the output', () => {
  const graph = emptyStarterGraph('new');
  const request = createGraphNode('https-request', 'request');
  const withRequest = { ...graph, nodes: [...graph.nodes, request] };
  expect(nodeHandles(request).inputs).toEqual([
    { id: 'parameter:value', type: 'number', required: true },
  ]);
  expect(
    canConnect(withRequest, {
      sourceNodeId: 'input',
      sourceHandleId: 'argument:value',
      targetNodeId: 'request',
      targetHandleId: 'parameter:value',
    })
  ).toBe(true);
  expect(
    canConnect(withRequest, {
      sourceNodeId: 'request',
      sourceHandleId: 'status',
      targetNodeId: 'output',
      targetHandleId: 'result:result',
    })
  ).toBe(true);
  expect(
    canConnect(withRequest, {
      sourceNodeId: 'request',
      sourceHandleId: 'body',
      targetNodeId: 'output',
      targetHandleId: 'result:result',
    })
  ).toBe(false);
  expect(urlFields('').path).toEqual([{ mode: 'input', value: 'value' }]);
});

it('turns a fixed HTTPS path into a configured typed graph input without changing its destination', () => {
  const fields = urlFields('https://example.test/Lucknow?format=3');
  fields.path[0] = { mode: 'input', value: 'city' };
  const url = requestUrl(fields);
  expect(url).toBe('https://example.test/{city}?format=3');
  const node = {
    id: 'request',
    specVersion: 1,
    type: 'https-request',
    operation: 'request',
    config: { method: 'GET', url: url!, retry: 'never' },
  } as const;
  expect(nodeHandles(node).inputs).toEqual([
    { id: 'parameter:city', type: 'string', required: true },
  ]);
  expect(isPrimaryPort(node, 'outputs', 'body')).toBe(true);
  expect(
    compatibleNodeTypes(starterGraph('draft', true), { id: 'city', type: 'string', required: true })
  ).toEqual(expect.arrayContaining(['https-request', 'json-parse', 'json-map']));
  expect(requestUrl({ ...fields, origin: 'https://example.test/path' })).toBeUndefined();
});

it('resolves double-brace HTTPS variables with scalar types and safe URL encoding', () => {
  const config = {
    method: 'GET',
    url: 'https://example.test/posts/{{id}}?city={{city}}',
    retry: 'never',
    parameterTypes: { id: 'integer' },
  } as const;
  expect(
    nodeHandles({
      id: 'request',
      type: 'https-request',
      specVersion: 1,
      operation: 'request',
      config,
    }).inputs
  ).toEqual([
    { id: 'parameter:id', type: 'integer', required: true },
    { id: 'parameter:city', type: 'string', required: true },
  ]);
  expect(
    resolveHttpsRequestUrl(config, { 'parameter:id': 2, 'parameter:city': 'New York' })?.href
  ).toBe('https://example.test/posts/2?city=New%20York');
  expect(
    resolveHttpsRequestUrl(config, { 'parameter:id': '2', 'parameter:city': 'New York' })
  ).toBeUndefined();
});

it('copies incoming edges and constants with fresh IDs and leaves downstream wiring in place', () => {
  const starter = starterGraph('draft', true);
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
  const graph = starterGraph('draft', true);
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

it('keeps a management-authored city wire visible and removes it when its template parameter is changed', () => {
  const graph: GraphDefinition = {
    id: 'weather',
    revision: 1,
    schemaVersion: 1,
    nodes: [
      {
        id: 'input',
        type: 'tool-input',
        operation: 'arguments',
        specVersion: 1,
        config: {
          schema: {
            type: 'object',
            properties: { city: { type: 'string' } },
            required: ['city'],
            additionalProperties: false,
          },
        },
      },
      {
        id: 'request',
        type: 'https-request',
        operation: 'request',
        specVersion: 1,
        config: { method: 'GET', url: 'https://example.test/{city}?format=3', retry: 'never' },
      },
      {
        id: 'output',
        type: 'tool-output',
        operation: 'result',
        specVersion: 1,
        config: {
          schema: {
            type: 'object',
            properties: { weather: { type: 'string' } },
            required: ['weather'],
            additionalProperties: false,
          },
        },
      },
    ],
    edges: [
      {
        id: 'city',
        sourceNodeId: 'input',
        sourceHandleId: 'argument:city',
        targetNodeId: 'request',
        targetHandleId: 'parameter:city',
      },
      {
        id: 'weather',
        sourceNodeId: 'request',
        sourceHandleId: 'body',
        targetNodeId: 'output',
        targetHandleId: 'result:weather',
      },
    ],
  };
  const request = graph.nodes[1]!;
  expect(nodeHandles(request).inputs).toEqual([
    { id: 'parameter:city', type: 'string', required: true },
  ]);
  expect(isPrimaryPort(request, 'inputs', 'parameter:city')).toBe(true);
  expect(portLabel('parameter:city')).toBe('city');
  expect(graphEdges(graph)).toEqual(graph.edges);
  expect(canConnect(graph, graph.edges[0]!)).toBe(true);
  const edited = replaceNodes(
    graph,
    graph.nodes.map(node =>
      node.type === 'https-request'
        ? {
            ...node,
            config: { ...node.config, url: 'https://example.test/Delhi' },
          }
        : node
    )
  );
  expect(nodeHandles(edited.nodes[1]!).inputs).toEqual([]);
  expect(graphEdges(edited)).toEqual([graph.edges[1]]);
  expect(canConnect(edited, graph.edges[0]!)).toBe(false);
});
