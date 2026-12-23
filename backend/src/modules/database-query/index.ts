import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { matchesGraphValue, resolveDatabaseValues } from '@orchera/contracts';
import type {
  DatabaseConnectionMetadata,
  DatabaseQueryConfig,
  JsonValue,
} from '@orchera/contracts';
import type { CredentialKeys, PublishedResendScope } from '../credential-vault/index.ts';
import type { CredentialIdentity, EncryptedCredential } from '../credential-vault/keys.ts';
import { ProjectConnections } from '../project-connections/index.ts';
import { GraphExecutionError } from '../graph-runtime/index.ts';
import { databaseConnectionInput, databaseQuerySchema } from './schema.ts';
import { runNetwork, runSQLite } from './adapters.ts';
import type { QueryInput, QueryResult } from './adapters.ts';
import type { z } from 'zod';
export { databaseConnectionInput, databaseQuerySchema } from './schema.ts';

type Connection = DatabaseConnectionMetadata & {
  projectId: string;
  host: string | null;
  port: number | null;
  database: string | null;
  keyVersion: string | null;
  nonce: Buffer | null;
  ciphertext: Buffer | null;
  tag: Buffer | null;
  sqliteFile: Buffer | null;
};
const metadata = '"id", "name", "engine", "table", "operations", "columns", "status"';
const member = 'SELECT 1 FROM "ProjectMembership" WHERE "projectId"=$1 AND "userId"=$2';
const owner = member + " AND role='owner'";
const defaultPorts = {
  postgresql: 5432,
  mysql: 3306,
  mongodb: 27017,
  libsql: 443,
  orchera: 0,
  sqlite: 0,
};
function identity(
  row: Pick<Connection, 'projectId' | 'id' | 'engine' | 'host' | 'port' | 'database'>
): CredentialIdentity {
  return {
    projectId: row.projectId,
    id: row.id,
    kind: 'database-connection',
    origin: `${row.engine}://${row.host ?? ''}:${row.port ?? ''}/${row.database ?? ''}`,
  };
}
function allowed(connection: DatabaseConnectionMetadata, config: DatabaseQueryConfig) {
  if (connection.status !== 'approved' || !connection.operations.includes(config.action))
    return false;
  if (['update', 'delete'].includes(config.action) && !Object.keys(config.filters).length)
    return false;
  if (['insert', 'update'].includes(config.action) && !Object.keys(config.values).length)
    return false;
  if (
    (config.action === 'insert' && Object.keys(config.filters).length) ||
    (['select', 'delete'].includes(config.action) && Object.keys(config.values).length)
  )
    return false;
  return [
    ...Object.keys(config.filters),
    ...Object.keys(config.values),
    ...(config.columns ?? []),
  ].every(name => Object.hasOwn(connection.columns, name));
}

export class DatabaseConnections {
  private readonly pool: Pool;
  private readonly keys: CredentialKeys | undefined;
  constructor(pool: Pool, keys?: CredentialKeys) {
    this.pool = pool;
    this.keys = keys;
  }
  async list(projectId: string, actorId: string) {
    const result = await this.pool.query<DatabaseConnectionMetadata>(
      `SELECT ${metadata} FROM "DatabaseConnection" WHERE "projectId"=$1 AND EXISTS (${member}) ORDER BY name,id`,
      [projectId, actorId]
    );
    return result.rows;
  }
  async create(projectId: string, actorId: string, raw: z.input<typeof databaseConnectionInput>) {
    const input = databaseConnectionInput.parse(raw);
    const row = {
      projectId: projectId.toLowerCase(),
      id: randomUUID(),
      engine: input.engine,
      host: input.host?.toLowerCase() ?? null,
      port: input.host ? (input.port ?? defaultPorts[input.engine]) : null,
      database: input.database ?? null,
    };
    let encrypted: EncryptedCredential | undefined;
    if (input.host) {
      if (!this.keys) throw new GraphExecutionError('Credential vault unavailable');
      const password = Buffer.from(
        JSON.stringify({
          username: input.username ?? '',
          password: input.password,
          authSource: input.authSource,
        }),
        'utf8'
      );
      try {
        encrypted = this.keys.encrypt(identity(row), password);
      } finally {
        password.fill(0);
      }
    }
    const sqliteFile = input.sqliteFile ? Buffer.from(input.sqliteFile, 'base64') : null;
    if (sqliteFile) {
      if (
        sqliteFile.length > 524288 ||
        !sqliteFile.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))
      )
        throw new GraphExecutionError('Invalid or oversized SQLite database');
      // Verify only the declared table and columns, without modifying the upload.
      await runSQLite(sqliteFile, {
        table: input.table,
        config: { connectionId: row.id, action: 'select', filters: {}, values: {}, limit: 1 },
        fields: Object.keys(input.columns),
        filters: {},
        values: {},
      }).catch(() => {
        throw new GraphExecutionError('SQLite file or declared table is invalid');
      });
    }
    const { rows } = await this.pool.query<DatabaseConnectionMetadata>(
      `INSERT INTO "DatabaseConnection" ("projectId",id,name,engine,"table",operations,columns,host,port,"database","keyVersion",nonce,ciphertext,tag,"sqliteFile")
      SELECT $1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16 WHERE EXISTS (${owner} FOR SHARE) RETURNING ${metadata}`,
      [
        row.projectId,
        actorId,
        row.id,
        input.name,
        row.engine,
        input.table,
        input.operations,
        JSON.stringify(input.columns),
        row.host,
        row.port,
        row.database,
        encrypted?.keyVersion ?? null,
        encrypted?.nonce ?? null,
        encrypted?.ciphertext ?? null,
        encrypted?.tag ?? null,
        sqliteFile,
      ]
    );
    return rows[0];
  }
  async revoke(projectId: string, actorId: string, id: string) {
    return (
      (
        await this.pool.query(
          `UPDATE "DatabaseConnection" SET status='revoked' WHERE "projectId"=$1 AND id=$3 AND EXISTS (${owner} FOR SHARE)`,
          [projectId, actorId, id]
        )
      ).rowCount === 1
    );
  }
  static async authorize(
    database: Pick<Pool, 'query'>,
    projectId: string,
    config: DatabaseQueryConfig
  ) {
    if (!config.connectionId) return false;
    const { rows } = await database.query<DatabaseConnectionMetadata>(
      `SELECT ${metadata} FROM "DatabaseConnection" WHERE "projectId"=$1 AND id=$2`,
      [projectId, config.connectionId]
    );
    return Boolean(rows[0] && allowed(rows[0], config));
  }
  authorize(projectId: string, config: DatabaseQueryConfig) {
    return DatabaseConnections.authorize(this.pool, projectId, config);
  }
  async execute(
    projectId: string,
    actorId: string,
    raw: DatabaseQueryConfig,
    inputs: Readonly<Record<string, unknown>>,
    signal: AbortSignal,
    scope?: PublishedResendScope
  ): Promise<QueryResult> {
    signal.throwIfAborted();
    const config = databaseQuerySchema.parse(raw);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "SET LOCAL lock_timeout = '1500ms'; SET LOCAL statement_timeout = '1800ms'"
      );
      const { rows } = await client.query<Connection>(
        `SELECT * FROM "DatabaseConnection" WHERE "projectId"=$1 AND id=$3 AND EXISTS (${member}) FOR UPDATE`,
        [projectId, actorId, config.connectionId]
      );
      const connection = rows[0];
      if (
        !connection ||
        !allowed(connection, config) ||
        (scope &&
          (scope.projectId !== projectId ||
            scope.memberId !== actorId ||
            !(await new ProjectConnections(client).liveRun(scope))))
      )
        throw new GraphExecutionError('Database connection or operation unavailable');
      const filters = resolveDatabaseValues(config.filters, inputs),
        values = resolveDatabaseValues(config.values, inputs);
      for (const [name, value] of [...Object.entries(filters), ...Object.entries(values)]) {
        const type = connection.columns[name]!;
        if (value !== null && !matchesGraphValue(value, type))
          throw new GraphExecutionError(`Database field ${name} requires ${type}`);
      }
      const query: QueryInput = {
        table: connection.table,
        config,
        fields: config.columns ?? Object.keys(connection.columns),
        filters,
        values,
      };
      signal.throwIfAborted();
      let result: QueryResult;
      if (connection.engine === 'orchera') result = await this.managed(client, connection, query);
      else if (connection.engine === 'sqlite') {
        if (!connection.sqliteFile) throw new GraphExecutionError('SQLite file unavailable');
        const response = await runSQLite(connection.sqliteFile, query);
        if (config.action !== 'select') {
          if (response.file.length > 524288)
            throw new GraphExecutionError('SQLite storage limit exceeded');
          await client.query(
            'UPDATE "DatabaseConnection" SET "sqliteFile"=$3 WHERE "projectId"=$1 AND id=$2',
            [projectId, connection.id, response.file]
          );
        }
        result = response.result;
      } else {
        if (
          !this.keys ||
          !connection.host ||
          !connection.port ||
          !connection.keyVersion ||
          !connection.nonce ||
          !connection.ciphertext ||
          !connection.tag
        )
          throw new GraphExecutionError('Database credential unavailable');
        const decrypted = this.keys.decrypt(identity(connection), {
          keyVersion: connection.keyVersion,
          nonce: connection.nonce,
          ciphertext: connection.ciphertext,
          tag: connection.tag,
        });
        try {
          const credentials = JSON.parse(decrypted.toString('utf8')) as {
            username: string;
            password: string;
            authSource?: string;
          };
          result = await runNetwork(
            {
              engine: connection.engine,
              host: connection.host,
              port: connection.port,
              database: connection.database ?? '',
              username: credentials.username,
              password: credentials.password,
              authSource: credentials.authSource,
            },
            query,
            signal
          );
        } finally {
          decrypted.fill(0);
        }
      }
      signal.throwIfAborted();
      // Re-encode driver-specific BSON, dates, buffers and other structured values as JSON.
      const encoded = JSON.stringify(result.rows, (_, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value
      );
      if (Buffer.byteLength(encoded) > 256 * 1024)
        throw new GraphExecutionError('Database result exceeds the byte limit');
      await client.query('COMMIT');
      return { rows: JSON.parse(encoded) as unknown[], affected: result.affected };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof GraphExecutionError) throw error;
      throw new GraphExecutionError('Database query failed or write outcome is unknown');
    } finally {
      client.release();
    }
  }
  private async managed(
    client: PoolClient,
    connection: Connection,
    input: QueryInput
  ): Promise<QueryResult> {
    const base = [connection.projectId, connection.id];
    if (input.config.action === 'insert') {
      const count = await client.query<{ count: string }>(
        'SELECT COUNT(*) FROM "DatabaseRecord" WHERE "projectId"=$1 AND "connectionId"=$2',
        base
      );
      if (Number(count.rows[0]?.count) >= 10000)
        throw new GraphExecutionError('Managed table row limit exceeded');
      const data = JSON.stringify(input.values);
      if (Buffer.byteLength(data) > 65536)
        throw new GraphExecutionError('Managed record byte limit exceeded');
      await client.query(
        'INSERT INTO "DatabaseRecord" ("projectId","connectionId",id,data) VALUES ($1,$2,$3,$4)',
        [...base, randomUUID(), data]
      );
      return { rows: [], affected: 1 };
    }
    const where =
      '"projectId"=$1 AND "connectionId"=$2 AND NOT EXISTS (SELECT 1 FROM jsonb_each($3::jsonb) f WHERE data->f.key IS DISTINCT FROM f.value)';
    const params = [...base, JSON.stringify(input.filters), input.config.limit];
    if (input.config.action === 'select') {
      const { rows } = await client.query<{ data: Record<string, JsonValue> }>(
        `SELECT data FROM "DatabaseRecord" WHERE ${where} ORDER BY id LIMIT $4`,
        params
      );
      return {
        rows: rows.map(row =>
          Object.fromEntries(
            input.fields
              .filter(key => Object.hasOwn(row.data, key))
              .map(key => [key, row.data[key]])
          )
        ),
        affected: 0,
      };
    }
    const candidates = `SELECT id FROM "DatabaseRecord" WHERE ${where} ORDER BY id LIMIT $4`;
    if (input.config.action === 'delete')
      return {
        rows: [],
        affected:
          (
            await client.query(
              `DELETE FROM "DatabaseRecord" WHERE "projectId"=$1 AND "connectionId"=$2 AND id IN (${candidates})`,
              params
            )
          ).rowCount ?? 0,
      };
    const { rows, rowCount } = await client.query<{ size: number }>(
      `UPDATE "DatabaseRecord" SET data=data || $5::jsonb WHERE "projectId"=$1 AND "connectionId"=$2 AND id IN (${candidates}) RETURNING octet_length(data::text) as size`,
      [...params, JSON.stringify(input.values)]
    );
    if (rows.some(row => row.size > 65536))
      throw new GraphExecutionError('Managed record byte limit exceeded');
    return { rows: [], affected: rowCount ?? 0 };
  }
}
