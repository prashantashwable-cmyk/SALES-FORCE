/** Rebuild the dedicated end-to-end test database and load sample data into it. Never touches any other database. */
import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../src/db';
import { loadSample } from '../src/seed/sample';

const url = process.env.DATABASE_URL ?? '';
if (!/\/aiec_e2e(\?|$)/.test(url)) { console.error(`Refusing to reset a non-e2e database: ${url.replace(/:[^:@/]*@/, ':***@')}`); process.exit(1); }
const db = getDb();
await db.execute(sql`drop schema if exists public cascade`);
await db.execute(sql`drop schema if exists drizzle cascade`);
await db.execute(sql`create schema public`);
await loadSample();
await closeDb();
