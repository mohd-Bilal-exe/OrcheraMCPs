import { databaseActions, databaseEngines, handleTypes } from '@orchera/contracts';
import { z } from 'zod';

export const identifier = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/)
  .refine(value => !['__proto__', 'prototype', 'constructor'].includes(value));
export const databaseQuerySchema = z.strictObject({
  connectionId: z.union([z.uuid(), z.literal('')]),
  action: z.enum(databaseActions),
  filters: z.record(identifier, z.json()),
  values: z.record(identifier, z.json()),
  columns: z.array(identifier).min(1).max(64).optional(),
  parameterTypes: z
    .record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), z.enum(handleTypes))
    .optional(),
  limit: z.int().min(1).max(100),
});
export const databaseConnectionInput = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    engine: z.enum(databaseEngines),
    table: identifier,
    operations: z
      .array(z.enum(databaseActions))
      .min(1)
      .max(4)
      .refine(items => new Set(items).size === items.length),
    columns: z.record(identifier, z.enum(handleTypes)),
    host: z.string().trim().max(253).optional(),
    port: z.int().min(1).max(65535).optional(),
    database: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/)
      .optional(),
    username: z.string().min(1).max(128).optional(),
    authSource: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/)
      .optional(),
    password: z.string().min(1).max(4096).optional(),
    sqliteFile: z.string().max(700_000).optional(),
  })
  .superRefine((input, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (!Object.keys(input.columns).length || Object.keys(input.columns).length > 64)
      fail('Declare 1–64 permitted columns.');
    if (input.authSource && input.engine !== 'mongodb')
      fail('Authentication database applies only to MongoDB.');
    if (input.engine === 'orchera' || input.engine === 'sqlite') {
      if (input.host || input.port || input.database || input.username || input.password)
        fail('Managed and uploaded databases do not use network credentials.');
      if (input.engine === 'sqlite' && !input.sqliteFile) fail('Upload a SQLite database file.');
      if (input.engine === 'orchera' && input.sqliteFile)
        fail('Managed tables do not accept uploaded files.');
    } else {
      if (!input.host || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/i.test(input.host))
        fail('Use a public database hostname.');
      if (!input.password || (input.engine !== 'libsql' && (!input.database || !input.username)))
        fail('Provide the connection credentials.');
      if (input.engine === 'libsql' && (input.port || input.username || input.database))
        fail('libSQL uses the HTTPS hostname and bearer token.');
      if (input.sqliteFile) fail('Uploaded files are only for SQLite.');
    }
  });
