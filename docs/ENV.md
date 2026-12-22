# Environment configuration

All configuration is through environment variables. `.env.example` lists every variable. Copy it to `.env` and never commit the real file. Secrets are read only by the server; the browser bundle contains none.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `NODE_ENV` | yes in prod | `development` | `production` enables secure cookies, hides development OTP codes and makes `DATABASE_URL`/`APP_SECRET` mandatory. |
| `PORT` | | `4000` | HTTP port (API + web app). |
| `APP_BASE_URL` | yes in prod | `http://localhost:5173` | Public URL used in links inside messages and PDFs. |
| `DATABASE_URL` | yes in prod | local dev DB | PostgreSQL connection string. |
| `DB_POOL_MAX` | | `10` | Connection pool size per process. |
| `APP_SECRET` | yes in prod | dev-only value | ≥32 random bytes (hex). Signs cookies and document download links. Rotating it signs everyone out and invalidates outstanding links. |
| `STORAGE_DIR` | | `./storage` | Private directory for uploaded files. It must be persistent, backed up and not web-served. |
| `MAX_UPLOAD_BYTES` | | `15728640` | Upload size limit. |
| `SESSION_TTL_HOURS` | | `12` | Session lifetime. |
| `RUN_WORKER_IN_PROCESS` | | `true` | Run the background worker inside the API. Set `false` when running `worker.js` separately. |
| `OUTBOX_INTERVAL_MS` | | `15000` | How often the worker processes automation events. |
| `SCHEDULER_INTERVAL_MS` | | `300000` | How often SLA, expiry and renewal checks run. |
| `SKIP_MIGRATIONS` | | `false` | `true` if migrations run as a separate release step. |
| `SMTP_URL`, `SMTP_FROM` | recommended | — | Email delivery for OTP, password reset and notifications. If unset, email is *not sent* and is logged as such. |
| `SMS_PROVIDER_URL`, `SMS_PROVIDER_TOKEN` | | — | Generic HTTP SMS gateway. |
| `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN` | | — | WhatsApp Business API endpoint. |
| `PAYMENT_GATEWAY_WEBHOOK_SECRET` | | — | HMAC secret for `/api/webhooks/payments`. The webhook is refused while this is unset. |
| `MESSAGING_WEBHOOK_SECRET` | | — | HMAC secret for `/api/webhooks/messaging/receipt`. |
| `BOOTSTRAP_ORG_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_PASSWORD` | first run only | — | Used once by `db:bootstrap`. Remove them afterwards. |
| `DEMO_MODE` | | `false` | `true` shows one-tap "sign in as a role" buttons on the login page and a *Switch role* control in the header. Only users of a sample-data organisation are listed or accepted; the server refuses to start if this is set with `NODE_ENV=production`. Each demo sign-in is audited as `auth.login_demo`. |
| `DEMO_RESET_HOURS` | | `0` | Demo mode only: reload the sample data once it is older than this many hours (checked at start-up and every 15 minutes). `0` disables. |
| `SAMPLE_PASSWORD` | | random | Password for the demo users created by `db:seed:sample` (separate database only). |

Test runners use their own databases: `aiec_test` for the API suite and `aiec_e2e` (or `E2E_DATABASE_URL`) for the browser suite. They refuse to reset any other database.

The web app needs no environment variables in production, because it is served by the API from the same origin. In development, Vite proxies `/api` to `API_URL` (default `http://localhost:4000`).
