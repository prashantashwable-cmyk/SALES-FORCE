import { closeDb } from '../db';
import { loadSample } from '../seed/sample';

loadSample()
  .then(() => closeDb())
  .catch(async (e) => { console.error(e instanceof Error ? e.message : e); await closeDb(); process.exit(1); });
