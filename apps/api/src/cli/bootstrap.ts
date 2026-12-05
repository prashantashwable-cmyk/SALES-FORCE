import { closeDb } from '../db';
import { bootstrapFromEnv } from '../seed/bootstrap';

bootstrapFromEnv()
  .then(() => closeDb())
  .catch(async (e) => { console.error(e instanceof Error ? e.message : e); await closeDb(); process.exit(1); });
