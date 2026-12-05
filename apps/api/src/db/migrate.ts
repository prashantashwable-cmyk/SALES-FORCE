import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { closeDb, getDb } from './index';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function runMigrations() {
  // In the bundled build migrations are copied next to dist/; in dev they live in src/db/migrations
  const candidates = [path.join(here, 'migrations'), path.join(here, 'db', 'migrations'), path.resolve(here, '../src/db/migrations')];
  const fs = await import('node:fs');
  const folder = candidates.find((c) => fs.existsSync(path.join(c, 'meta', '_journal.json')));
  if (!folder) throw new Error('Migrations folder not found');
  await migrate(getDb(), { migrationsFolder: folder });
}
