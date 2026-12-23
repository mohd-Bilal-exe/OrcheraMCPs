import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createConnection } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import { Client as PgClient } from 'pg';
import type { DatabaseEngine, DatabaseQueryConfig, JsonValue } from '@orchera/contracts';
import {
  pinnedHttpsRequest,
  readHttpsBody,
  resolvePublicAddress,
} from '../../shared/outbound-https.ts';

export interface QueryInput {
  table: string;
  config: DatabaseQueryConfig;
  fields: readonly string[];
  filters: Record<string, JsonValue>;
  values: Record<string, JsonValue>;
}
export interface QueryResult {
  rows: unknown[];
  affected: number;
}
type NetworkAccess = {
  engine: DatabaseEngine;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  authSource?: string | undefined;
};

export function sqlQuery(input: QueryInput, dialect: 'postgresql' | 'mysql' | 'sqlite') {
  const quote = (name: string) => (dialect === 'mysql' ? `\`${name}\`` : `"${name}"`);
  const args: (string | number | boolean | null)[] = [];
  function parameter(value: JsonValue) {
    args.push(value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
    return dialect === 'postgresql' ? `$${args.length}` : '?';
  }
  const { config, table, fields, filters, values } = input;
  const where = () =>
    Object.entries(filters)
      .map(([key, value]) =>
        value === null ? `${quote(key)} IS NULL` : `${quote(key)} = ${parameter(value)}`
      )
      .join(' AND ');
  const filter = () => (Object.keys(filters).length ? ` WHERE ${where()}` : '');
  let sql: string;
  if (config.action === 'select')
    sql = `SELECT ${fields.map(quote).join(', ')} FROM ${quote(table)}${filter()} LIMIT ${config.limit}`;
  else if (config.action === 'insert')
    sql = `INSERT INTO ${quote(table)} (${Object.keys(values).map(quote).join(', ')}) VALUES (${Object.values(values).map(parameter).join(', ')})`;
  else if (config.action === 'update')
    sql = `UPDATE ${quote(table)} SET ${Object.entries(values)
      .map(([key, value]) => `${quote(key)} = ${parameter(value)}`)
      .join(', ')}${filter()}`;
  else sql = `DELETE FROM ${quote(table)}${filter()}`;
  return { sql, args };
}

function bound(result: QueryResult, limit: number) {
  if (result.affected > limit) throw new Error('Write exceeds the approved row limit');
  return result;
}

export async function runSQLite(file: Buffer, input: QueryInput) {
  const directory = await mkdtemp(join(tmpdir(), 'orchera-sqlite-'));
  const path = join(directory, 'data.sqlite');
  try {
    if (!file.subarray(0, 16).equals(Buffer.from('SQLite format 3\0')))
      throw new Error('Invalid SQLite file');
    await writeFile(path, file, { mode: 0o600 });
    const db = new DatabaseSync(path, { allowExtension: false });
    try {
      db.exec('PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = ON;');
      const table = db
        .prepare('SELECT type,sql FROM sqlite_schema WHERE name = ? COLLATE BINARY')
        .get(input.table);
      if (
        table?.type !== 'table' ||
        typeof table.sql !== 'string' ||
        /CREATE\s+VIRTUAL/i.test(table.sql) ||
        input.table.startsWith('sqlite_')
      )
        throw new Error('Permitted SQLite table unavailable');
      const { sql, args } = sqlQuery(input, 'sqlite');
      const parameters: SQLInputValue[] = args.map(value =>
        typeof value === 'boolean' ? Number(value) : value
      );
      if (input.config.action === 'select')
        return { result: { rows: db.prepare(sql).all(...parameters), affected: 0 }, file };
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'trigger' LIMIT 1").get())
        throw new Error('SQLite writes with triggers are unsupported');
      db.exec('PRAGMA journal_mode = DELETE; BEGIN IMMEDIATE');
      let result: QueryResult;
      try {
        result = bound(
          { rows: [], affected: Number(db.prepare(sql).run(...parameters).changes) },
          input.config.limit
        );
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return { result, file: await readFile(path) };
    } finally {
      db.close();
    }
  } finally {
    const target = await realpath(directory);
    if (
      dirname(target) === (await realpath(tmpdir())) &&
      basename(target).startsWith('orchera-sqlite-')
    ) {
      await rm(target, { recursive: true, force: true });
    }
  }
}

export async function runNetwork(
  access: NetworkAccess,
  input: QueryInput,
  signal: AbortSignal
): Promise<QueryResult> {
  const address = await resolvePublicAddress(access.host, signal);
  const write = input.config.action !== 'select';
  if (access.engine === 'postgresql') {
    const connection = new PgClient({
      host: address,
      port: access.port,
      database: access.database,
      user: access.username,
      password: access.password,
      ssl: { servername: access.host, rejectUnauthorized: true },
      connectionTimeoutMillis: 1500,
      statement_timeout: 1500,
      lock_timeout: 1200,
      query_timeout: 1800,
    });
    const cancel = () => {
      void connection.end().catch(() => undefined);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await connection.connect();
      signal.throwIfAborted();
      const { sql, args } = sqlQuery(input, 'postgresql');
      if (write) await connection.query('BEGIN');
      try {
        const result = await connection.query(sql, args);
        const output = bound(
          { rows: write ? [] : result.rows, affected: write ? (result.rowCount ?? 0) : 0 },
          input.config.limit
        );
        if (write) {
          signal.throwIfAborted();
          await connection.query('COMMIT');
        }
        return output;
      } catch (error) {
        if (write) await connection.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      await connection.end().catch(() => undefined);
    }
  }
  if (access.engine === 'mysql') {
    const { default: mysql } = await import('mysql2/promise');
    const socket = createConnection({ host: address, port: access.port });
    const cancel = () => socket.destroy();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const connection = await mysql.createConnection({
        host: access.host,
        port: access.port,
        database: access.database,
        user: access.username,
        password: access.password,
        stream: socket,
        ssl: { rejectUnauthorized: true, verifyIdentity: true },
        connectTimeout: 1500,
        multipleStatements: false,
      });
      try {
        signal.throwIfAborted();
        if (write) {
          const [table] = await connection.query<import('mysql2').RowDataPacket[]>(
            'SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
            [access.database, input.table]
          );
          if (table[0]?.ENGINE !== 'InnoDB')
            throw new Error('Database writes require a transactional MySQL table');
        }
        if (write) await connection.beginTransaction();
        const { sql, args } = sqlQuery(input, 'mysql');
        try {
          const [rows] = await connection.execute({ sql, timeout: 1500 }, args);
          const result = bound(
            {
              rows: Array.isArray(rows) ? rows : [],
              affected: write && 'affectedRows' in rows ? Number(rows.affectedRows) : 0,
            },
            input.config.limit
          );
          if (write) {
            signal.throwIfAborted();
            await connection.commit();
          }
          return result;
        } catch (error) {
          if (write) await connection.rollback().catch(() => undefined);
          throw error;
        }
      } finally {
        await connection.end().catch(() => undefined);
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      socket.destroy();
    }
  }
  if (access.engine === 'mongodb') {
    const { MongoClient } = await import('mongodb');
    const client = new MongoClient(`mongodb://${access.host}:${access.port}`, {
      auth: { username: access.username, password: access.password },
      authSource: access.authSource ?? 'admin',
      tls: true,
      directConnection: true,
      serverSelectionTimeoutMS: 1500,
      connectTimeoutMS: 1500,
      socketTimeoutMS: 1800,
      retryReads: false,
      retryWrites: false,
      maxPoolSize: 1,
      autoSelectFamily: false,
      lookup: (_hostname, options, callback) => {
        if (typeof options === 'object' && options.all) callback(null, [{ address, family: 4 }]);
        else callback(null, address, 4);
      },
    });
    const cancel = () => {
      void client.close().catch(() => undefined);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await client.connect();
      signal.throwIfAborted();
      const collection = client.db(access.database).collection(input.table);
      const filter = Object.fromEntries(
        Object.entries(input.filters).map(([key, value]) => [key, { $eq: value }])
      );
      const projection = Object.fromEntries([['_id', 0], ...input.fields.map(key => [key, 1])]);
      if (!write)
        return {
          rows: await collection
            .find(filter, { projection, maxTimeMS: 1500, limit: input.config.limit, signal })
            .toArray(),
          affected: 0,
        };
      if (input.config.action === 'insert') {
        await collection.insertOne(input.values, { timeoutMS: 1500 });
        return { rows: [], affected: 1 };
      }
      if (input.config.action === 'update')
        return {
          rows: [],
          affected: (
            await collection.updateOne(filter, { $set: input.values }, { timeoutMS: 1500 })
          ).modifiedCount,
        };
      return {
        rows: [],
        affected: (await collection.deleteOne(filter, { timeoutMS: 1500 })).deletedCount,
      };
    } finally {
      signal.removeEventListener('abort', cancel);
      await client.close();
    }
  }
  if (access.engine === 'libsql') {
    const { createClient: libsqlClient } = await import('@libsql/client/http');
    const origin = `https://${access.host}`;
    const client = libsqlClient({
      url: origin,
      authToken: access.password,
      intMode: 'number',
      fetch: async (source: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(source, init);
        const url = new URL(request.url);
        if (url.origin !== origin || !['POST', 'GET'].includes(request.method))
          throw new Error('libSQL destination changed');
        const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
        if (body && body.length > 128 * 1024) throw new Error('libSQL request too large');
        return pinnedHttpsRequest(
          url,
          address,
          request.method as 'POST' | 'GET',
          signal,
          Object.fromEntries(request.headers.entries()),
          body,
          async response => {
            const status = response.statusCode ?? 500;
            if (status >= 300 && status < 400) {
              response.destroy();
              throw new Error('libSQL redirects are unsupported');
            }
            const bytes = await readHttpsBody(response, 256 * 1024);
            return new Response(new Uint8Array(bytes), {
              status,
              headers: Object.fromEntries(
                Object.entries(response.headers).filter(
                  (entry): entry is [string, string] => typeof entry[1] === 'string'
                )
              ),
            });
          }
        );
      },
    });
    try {
      const { sql, args } = sqlQuery(input, 'sqlite');
      const stmt = {
        sql,
        args: args.map(value => (typeof value === 'boolean' ? Number(value) : value)),
      };
      if (!write) return { rows: (await client.execute(stmt)).rows, affected: 0 };
      const tx = await client.transaction('write');
      try {
        const result = bound(
          { rows: [], affected: (await tx.execute(stmt)).rowsAffected },
          input.config.limit
        );
        signal.throwIfAborted();
        await tx.commit();
        return result;
      } catch (error) {
        await tx.rollback().catch(() => undefined);
        throw error;
      } finally {
        tx.close();
      }
    } finally {
      client.close();
    }
  }
  throw new Error('Unsupported network database');
}
