import { buildApp } from './app';
import { config } from './config';
import { closeDb } from './db';
import { runMigrations } from './db/migrate';
import { startWorker } from './worker';

async function main() {
  if (process.env.SKIP_MIGRATIONS !== 'true') await runMigrations();
  const app = await buildApp();
  const stopWorker = config.runWorkerInProcess ? startWorker((m, e) => app.log.error({ err: e }, m)) : null;
  await app.listen({ port: config.port, host: '0.0.0.0' });
  app.log.info(`AIEC Business OS listening on :${config.port}`);
  const shutdown = async () => {
    stopWorker?.();
    await app.close();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
