import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema';
import { config } from '../config';

// BIGINT (money in paise, counters) → JS number. Safe up to 9e15 paise.
pg.types.setTypeParser(20, (v) => Number.parseInt(v, 10));

export type Schema = typeof schema;
export type DB = NodePgDatabase<Schema>;
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
export type Executor = DB | Tx;

let pool: pg.Pool | null = null;
let dbInstance: DB | null = null;

export function getPool(url = config.databaseUrl): pg.Pool {
  if (!pool) pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX ?? 10) });
  return pool;
}

export function getDb(): DB {
  if (!dbInstance) dbInstance = drizzle(getPool(), { schema });
  return dbInstance;
}

export async function closeDb() {
  if (pool) await pool.end();
  pool = null;
  dbInstance = null;
}

export { schema };
