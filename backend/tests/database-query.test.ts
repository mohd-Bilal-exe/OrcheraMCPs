import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { databaseParameters, resolveDatabaseValues } from '@orchera/contracts';
import type { DatabaseQueryConfig } from '@orchera/contracts';
import { expect, it } from 'vitest';
import { runSQLite, sqlQuery } from '../src/modules/database-query/adapters.ts';
import {
  databaseConnectionInput,
  databaseQuerySchema,
} from '../src/modules/database-query/schema.ts';

const config: DatabaseQueryConfig = {
  connectionId: '',
  action: 'select',
  filters: { id: '{{id}}' },
  values: {},
  limit: 5,
  parameterTypes: { id: 'integer' },
};

it('resolves typed database handles and keeps data separate from SQL', () => {
  expect(databaseParameters(config)).toEqual([
    { id: 'variable:id', type: 'integer', required: true },
  ]);
  expect(resolveDatabaseValues(config.filters, { 'variable:id': 2 })).toEqual({ id: 2 });
  const filters = { name: "x' OR 1=1 --" };
  expect(
    sqlQuery({ table: 'people', config, fields: ['id', 'name'], filters, values: {} }, 'postgresql')
  ).toEqual({
    sql: 'SELECT "id", "name" FROM "people" WHERE "name" = $1 LIMIT 5',
    args: [filters.name],
  });
  expect(
    databaseConnectionInput.safeParse({
      name: 'Invalid',
      engine: 'orchera',
      table: 'x; DROP TABLE t',
      operations: ['select'],
      columns: { id: 'integer' },
    }).success
  ).toBe(false);
  expect(databaseQuerySchema.safeParse({ ...config, limit: 1000 }).success).toBe(false);
});

it('persists SQLite file changes, binds values, and rolls back oversized writes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orchera-test-'));
  const path = join(directory, 'sample.db');
  try {
    const db = new DatabaseSync(path);
    db.exec(
      "CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO people VALUES (1,'one'), (2,'two');"
    );
    db.close();
    const original = await readFile(path);
    const fields = ['id', 'name'];
    const base = { table: 'people', fields, config, filters: {}, values: {} };
    const inserted = await runSQLite(original, {
      ...base,
      config: { ...config, action: 'insert' },
      values: { id: 3, name: "x' OR 1=1 --" },
    });
    expect(inserted.result.affected).toBe(1);
    const selected = await runSQLite(inserted.file, { ...base, filters: { id: 3 } });
    expect(selected.result.rows).toEqual([{ id: 3, name: "x' OR 1=1 --" }]);
    await expect(
      runSQLite(inserted.file, {
        ...base,
        config: { ...config, action: 'update', limit: 1 },
        values: { name: 'changed' },
      })
    ).rejects.toThrow('row limit');
    expect((await runSQLite(inserted.file, base)).result.rows).toHaveLength(3);
  } finally {
    await rm(path, { force: true });
    await rmdir(directory);
  }
});
