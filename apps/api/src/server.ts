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
  let stopDemoReset: (() => void) | null = null;
  if (config.demoMode && config.demoResetHours > 0) {
    const { resetSampleData, sampleAgeHours } = await import('./seed/sample');
    const check = async () => {
      try {
        const age = await sampleAgeHours();
        if (age !== null && age >= config.demoResetHours) {
          app.log.warn(`Sample data is ${age.toFixed(1)} h old; reloading (DEMO_RESET_HOURS=${config.demoResetHours}).`);
          await resetSampleData();
        }
      } catch (e) { app.log.error({ err: e }, 'scheduled demo reset failed'); }
    };
    void check();
    const timer = setInterval(check, 15 * 60_000);
    stopDemoReset = () => clearInterval(timer);
  }
  app.log.info(`AIEC Business OS listening on :${config.port}`);
  const shutdown = async () => {
    stopWorker?.();
    stopDemoReset?.();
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
