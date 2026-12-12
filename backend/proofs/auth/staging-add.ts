import type { GraphDefinition } from '@orchera/contracts';

export const stagingAddName = 'staging_add';
export const stagingAddTitle = 'Staging add';

export function stagingAddGraph(id: string): GraphDefinition {
  return {
    schemaVersion: 1,
    id,
    revision: 1,
    nodes: [
      {
        id: 'in',
        type: 'tool-input',
        operation: 'arguments',
        specVersion: 1,
        config: {
          schema: {
            type: 'object',
            properties: { left: { type: 'number' }, right: { type: 'number' } },
            required: ['left', 'right'],
            additionalProperties: false,
          },
        },
      },
      { id: 'add', type: 'arithmetic', operation: 'add', specVersion: 1, config: {} },
      {
        id: 'out',
        type: 'tool-output',
        operation: 'result',
        specVersion: 1,
        config: {
          schema: {
            type: 'object',
            properties: { sum: { type: 'number' } },
            required: ['sum'],
            additionalProperties: false,
          },
        },
      },
    ],
    edges: [
      ...['left', 'right'].map(side => ({
        id: side,
        sourceNodeId: 'in',
        sourceHandleId: `argument:${side}`,
        targetNodeId: 'add',
        targetHandleId: side,
      })),
      {
        id: 'sum',
        sourceNodeId: 'add',
        sourceHandleId: 'sum',
        targetNodeId: 'out',
        targetHandleId: 'result:sum',
      },
    ],
  };
}
