import 'node:process';

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v !== undefined && v !== '') return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable ${name}`);
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProd = nodeEnv === 'production';

export const config = {
  nodeEnv,
  isProd,
  isTest: nodeEnv === 'test',
  port: Number(env('PORT', '4000')),
  appBaseUrl: env('APP_BASE_URL', 'http://localhost:5173'),
  databaseUrl: env('DATABASE_URL', isProd ? undefined : 'postgres://aiec:aiec_dev_password@localhost:5432/aiec_dev'),
  appSecret: env('APP_SECRET', isProd ? undefined : 'dev-only-insecure-secret-change-me'),
  storageDir: env('STORAGE_DIR', './storage'),
  sessionTtlHours: Number(env('SESSION_TTL_HOURS', '12')),
  /** Demo mode: one-tap sign-in as sample-data users. Never allowed in production. */
  demoMode: process.env.DEMO_MODE === 'true',
  /** Demo mode only: reload the sample data once it is older than this many hours (0 = never). */
  demoResetHours: Number(process.env.DEMO_RESET_HOURS || 0),
  runWorkerInProcess: env('RUN_WORKER_IN_PROCESS', 'true') === 'true',
  maxUploadBytes: Number(env('MAX_UPLOAD_BYTES', String(15 * 1024 * 1024))),
  integrations: {
    smtpUrl: process.env.SMTP_URL || '',
    smtpFrom: process.env.SMTP_FROM || '',
    smsProviderUrl: process.env.SMS_PROVIDER_URL || '',
    smsProviderToken: process.env.SMS_PROVIDER_TOKEN || '',
    whatsappApiUrl: process.env.WHATSAPP_API_URL || '',
    whatsappApiToken: process.env.WHATSAPP_API_TOKEN || '',
    paymentWebhookSecret: process.env.PAYMENT_GATEWAY_WEBHOOK_SECRET || '',
  },
};

if (isProd && config.appSecret.length < 32) {
  throw new Error('APP_SECRET must be at least 32 characters in production');
}

if (isProd && config.demoMode) {
  throw new Error('DEMO_MODE cannot be enabled when NODE_ENV=production');
}
