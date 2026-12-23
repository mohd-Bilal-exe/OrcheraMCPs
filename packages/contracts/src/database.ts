import type { HandleType, JsonValue } from './graph.js';
import { variableNames } from './math-expression.js';

export const databaseEngines = [
  'orchera',
  'postgresql',
  'mysql',
  'mongodb',
  'sqlite',
  'libsql',
] as const;
export type DatabaseEngine = (typeof databaseEngines)[number];
export const databaseActions = ['select', 'insert', 'update', 'delete'] as const;
export type DatabaseAction = (typeof databaseActions)[number];
export interface DatabaseConnectionMetadata {
  readonly id: string;
  readonly name: string;
  readonly engine: DatabaseEngine;
  readonly table: string;
  readonly operations: readonly DatabaseAction[];
  readonly columns: Readonly<Record<string, HandleType>>;
  readonly status: 'approved' | 'revoked';
}
export interface DatabaseQueryConfig {
  readonly connectionId: string;
  readonly action: DatabaseAction;
  readonly filters: Readonly<Record<string, JsonValue>>;
  readonly values: Readonly<Record<string, JsonValue>>;
  readonly columns?: readonly string[] | undefined;
  readonly parameterTypes?: Readonly<Record<string, HandleType>> | undefined;
  readonly limit: number;
}
export function databaseParameters(config: DatabaseQueryConfig) {
  const names = new Set<string>();
  function visit(value: JsonValue) {
    if (typeof value === 'string') for (const name of variableNames(value)) names.add(name);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  }
  Object.values(config.filters).forEach(visit);
  Object.values(config.values).forEach(visit);
  return [...names].map(name => ({
    id: `variable:${name}`,
    type: config.parameterTypes?.[name] ?? ('string' as const),
    required: true,
  }));
}

export function resolveDatabaseValues(
  values: Readonly<Record<string, JsonValue>>,
  inputs: Readonly<Record<string, unknown>>
) {
  function resolve(value: JsonValue): JsonValue {
    if (typeof value === 'string') {
      const exact = /^\{\{([A-Za-z][A-Za-z0-9_]{0,63})\}\}$/.exec(value);
      if (exact) {
        if (!Object.hasOwn(inputs, `variable:${exact[1]}`))
          throw new Error('Missing database parameter');
        return inputs[`variable:${exact[1]}`] as JsonValue;
      }
      return value.replaceAll(/\{\{([A-Za-z][A-Za-z0-9_]{0,63})\}\}/g, (_, name: string) => {
        const input = inputs[`variable:${name}`];
        if (typeof input !== 'string' && typeof input !== 'boolean' && typeof input !== 'number')
          throw new Error('Inline database variable must be scalar');
        return String(input);
      });
    }
    if (Array.isArray(value)) return value.map(resolve);
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, resolve(field)]));
    return value;
  }
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, resolve(value)]));
}
