import { pathToFileURL } from 'node:url';
import { processOutbox } from './integrations/messaging';
import { runScheduledJobs, withSchedulerLock } from './workflow/scheduler';
import { closeDb } from './db';

const OUTBOX_MS = Number(process.env.OUTBOX_INTERVAL_MS ?? 15_000);
const SCHEDULER_MS = Number(process.env.SCHEDULER_INTERVAL_MS ?? 5 * 60_000);

/** Background loops: outbound message delivery and time-based workflow checks. */
export function startWorker(log: (msg: string, extra?: unknown) => void = console.log) {
  let stopped = false;
  let outboxBusy = false;
  let schedBusy = false;
  const outbox = setInterval(async () => {
    if (outboxBusy || stopped) return;
    outboxBusy = true;
    try { await processOutbox(); } catch (e) { log('outbox error', e); } finally { outboxBusy = false; }
  }, OUTBOX_MS);
  const sched = async () => {
    if (schedBusy || stopped) return;
    schedBusy = true;
    try {
      const r = await withSchedulerLock(() => runScheduledJobs());
      if (r) {
        const errors = Object.entries(r).filter(([, v]) => typeof v === 'string');
        if (errors.length) log('scheduler job errors', Object.fromEntries(errors));
      }
    } catch (e) { log('scheduler error', e); } finally { schedBusy = false; }
  };
  const schedTimer = setInterval(sched, SCHEDULER_MS);
  setTimeout(sched, 5_000);
  return () => { stopped = true; clearInterval(outbox); clearInterval(schedTimer); };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const stop = startWorker();
  console.log('AIEC worker started');
  const shutdown = async () => { stop(); await closeDb(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
