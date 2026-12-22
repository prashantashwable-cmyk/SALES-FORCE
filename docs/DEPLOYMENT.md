# Deployment

## Requirements

- Node.js 22+, PostgreSQL 16, and about 1 GB of RAM for the API and worker.
- A persistent disk for `STORAGE_DIR` (uploaded documents and photos).
- A reverse proxy that terminates TLS (nginx, Caddy, or a cloud load balancer) in front of port 4000.

## Option A — Docker Compose

```bash
cp .env.example .env          # then edit: APP_SECRET, APP_BASE_URL, POSTGRES_PASSWORD, integrations
openssl rand -hex 32          # use the output for APP_SECRET
docker compose up -d --build  # db, api (runs migrations on start), worker
docker compose exec api node dist/cli/bootstrap.js   # once: needs BOOTSTRAP_ADMIN_EMAIL in .env
```

The `api` service serves both the API and the web app. The `worker` service processes automation events, SLA, expiry and renewal checks, and outgoing messages. The API runs with `RUN_WORKER_IN_PROCESS=false` in this setup.

> The Dockerfile and compose file are provided, but they have **not been built in the development environment** (no Docker daemon was available). Build and test them in your own environment before relying on them.

## Option B — Node directly

```bash
npm ci
npm run build                  # builds the web app, then bundles the API to apps/api/dist
cp -r apps/api/src/db/migrations apps/api/dist/migrations
export $(grep -v '^#' .env | xargs)   # or use your process manager's env config
node apps/api/dist/cli/migrate.js      # or let the server migrate on start
BOOTSTRAP_ADMIN_EMAIL=admin@yourco.in node apps/api/dist/cli/bootstrap.js
node apps/api/dist/server.js          # API + web on $PORT
node apps/api/dist/worker.js          # only if RUN_WORKER_IN_PROCESS=false
```

Run these under a process manager (systemd, pm2) with restart on failure. A production bundle of this build was started and checked (health endpoint and web app served) in development.

## First sign-in

The bootstrap step creates the organisation, roles, permissions, default settings, picklists, numbering sequences, inspection templates, partner tiers and automation rules, and adds one Super Admin.

- If you set `BOOTSTRAP_ADMIN_PASSWORD`, the admin signs in with it.
- Otherwise, a one-time password is generated and printed once to the console. Change it after first sign-in.

Then go to **Administration** to:
1. Review **Business settings**: tax, approval thresholds, approval routing, project templates, partner eligibility and SLAs. The defaults are starting points, not legal or commercial advice.
2. Create users and assign roles.
3. Load the product catalogue and inspection templates that match your products.
4. Configure SMTP, SMS and WhatsApp in the environment. Then check **Integrations**: a channel shows *Working* only after a real message succeeds.

## Separate environments

| Environment | Database | Data |
|---|---|---|
| Production | its own database | live records only, never sample data |
| Demo / training | e.g. `aiec_sample` | `npm run db:seed:sample`, which refuses any database that holds a live organisation |
| Automated tests | `aiec_test` (API) and `aiec_e2e` (browser) | rebuilt by the test runners, which refuse any other database name |

## Public demo (sample data only)

A demo instance is a separate database loaded with `db:seed:sample`, run with
`NODE_ENV=demo` (the sample loader refuses `production`) and `DEMO_MODE=true`.

- The login page lists each sample role; one tap signs in as that user. A *Switch role*
  button in the header changes role without signing out (the previous session is revoked).
- Only users of an organisation whose `dataMode` is `sample` are listed or accepted, so a
  live organisation in the same database can never be entered this way.
- The signed-in demo user has exactly that user's roles; every permission is still checked
  on the server. Each demo sign-in is written to the audit log (`auth.login_demo`).
- **Reset demo data** (Administration → System, needs `admin.system`): truncates every table
  and reloads the sample set, signing everyone out. Refused if the database holds any live
  organisation, rate-limited to once a minute. `DEMO_RESET_HOURS=24` does the same
  automatically once the sample data is a day old. Uploaded files on local disk are not
  removed by a reset (on Render they disappear at the next restart anyway).
- Not for production: the server refuses to start with `DEMO_MODE=true` and
  `NODE_ENV=production`. Demo instances also show one-time codes on screen because no
  messaging provider is configured, and the session cookie is not marked `Secure`.

Example start command (Render or similar):
`node apps/api/dist/cli/sample.js; node apps/api/dist/server.js` — the sample loader
refuses to run twice, so later restarts just start the server.

## Production checklist

- [ ] `NODE_ENV=production`, a unique random `APP_SECRET`, HTTPS-only `APP_BASE_URL`.
- [ ] Database user limited to the application database. Backups configured and a restore tested (see [BACKUP.md](BACKUP.md)).
- [ ] `STORAGE_DIR` on persistent, backed-up storage, **not** served by the web server.
- [ ] TLS at the proxy, HTTP redirected to HTTPS, proxy request body limit ≥ `MAX_UPLOAD_BYTES`.
- [ ] SMTP configured so OTP, password reset and notifications are delivered.
- [ ] Bootstrap variables removed from the environment after first run.
- [ ] Settings, tax rates, approval thresholds and contract terms reviewed by authorised business, tax and legal owners.
- [ ] Monitoring on `/api/health` and the Administration → System screen (failed events, message queue).
- [ ] Security review completed (see [SECURITY.md](SECURITY.md), "Known gaps").

## Upgrades

1. Back up the database and storage.
2. Deploy the new build. The API applies pending migrations on start; with `SKIP_MIGRATIONS=true`, run `dist/cli/migrate.js` as a release step instead.
3. Check Administration → System to confirm the migrations count and that there are no failed events.
