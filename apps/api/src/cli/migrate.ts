import { closeDb } from '../db';
import { runMigrations } from '../db/migrate';

runMigrations()
  .then(async () => { console.log('Migrations applied'); await closeDb(); })
  .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
