import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index';

export type Schema = typeof schema;

/** The Drizzle database handle used across the codebase. */
export type Database = NodePgDatabase<Schema>;

/** The handle passed to a `db.transaction(async (tx) => ...)` callback. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Either of the two: use for functions that must work inside or outside a transaction. */
export type DatabaseOrTransaction = Database | Transaction;

export interface CreateDatabaseOptions {
  /** `postgres://user:password@host:port/database` */
  url: string;
  /** Maximum pooled connections for this process. Default 10. */
  max?: number;
  /** Name shown in `pg_stat_activity`. */
  applicationName?: string;
  /** Called when an idle pooled connection fails (e.g. the server restarted). */
  onPoolError?: (error: Error) => void;
}

export interface DatabaseHandle {
  db: Database;
  pool: pg.Pool;
  /** Wait for in-flight queries, then close every connection. */
  close: () => Promise<void>;
}

/** Open a connection pool and wrap it with Drizzle. Call `close()` on shutdown. */
export function createDatabase(options: CreateDatabaseOptions): DatabaseHandle {
  const pool = new pg.Pool({
    connectionString: options.url,
    max: options.max ?? 10,
    application_name: options.applicationName ?? 'pk3d',
  });
  // Without a listener, an error on an idle client would crash the process.
  pool.on('error', (error) => {
    options.onPoolError?.(error);
  });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}
