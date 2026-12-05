# AIEC Business OS

AIEC Business OS is the integrated operating platform for **ALL INDIA ELEVATORS COMPANY (AIEC)**. It covers CRM, the licensed-partner marketplace, project delivery, installation quality, finance, partner commission and after-sales maintenance in one application.

Each business stage below is a workflow with an owner, a status, deadlines, evidence, history and a next action:

> Lead → Qualification → Site survey → Quotation → Licensed partner → Project → Installation → Quality approval → Payment → Commission → Maintenance

## Quick start (development)

Requirements:
- Node 22+
- PostgreSQL 16, with a role `aiec` / password `aiec_dev_password` and databases `aiec_dev` and `aiec_test`

```bash
npm install
cp .env.example .env                       # development defaults work as-is
npm run db:migrate --workspace @aiec/api
BOOTSTRAP_ADMIN_EMAIL=admin@aiec.local BOOTSTRAP_ADMIN_PASSWORD='Choose-A-Pass-2026' npm run db:bootstrap
npm run dev                                # API on :4000, web on :5173 (proxying /api)
```

Optional demo data must go in a **separate** database, which the loader enforces:

```bash
createdb -O aiec aiec_sample
DATABASE_URL=postgres://aiec:aiec_dev_password@localhost:5432/aiec_sample npm run db:seed:sample
```

## Tests

```bash
npm test                    # shared unit tests (30) + API business-journey and security tests (37), on aiec_test
npm run build && npm run test:e2e   # browser smoke tests (7), on a freshly rebuilt aiec_e2e database
```

## Documentation

| Document | Contents |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System context, containers, request pipeline, building blocks, end-to-end flow |
| [docs/ERD.md](docs/ERD.md) | Entity-relationship diagrams |
| [docs/PERMISSIONS.md](docs/PERMISSIONS.md) | Roles and the default permission matrix (generated) |
| [docs/WORKFLOWS.md](docs/WORKFLOWS.md) | State machines and configurable rules (generated) |
| [docs/API.md](docs/API.md) | API conventions and endpoint list |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Docker / Node deployment, environments, production checklist |
| [docs/ENV.md](docs/ENV.md) | Environment variables |
| [docs/BACKUP.md](docs/BACKUP.md) | Backup, restore and recovery targets |
| [docs/SECURITY.md](docs/SECURITY.md) | Security controls and known gaps |
| [docs/IMPLEMENTATION_REPORT.md](docs/IMPLEMENTATION_REPORT.md) | What is built, how it was verified, limitations and remaining work |

## Repository layout

```
packages/shared   schemas, workflows, permissions, settings, pricing (used by API and web)
apps/api          Fastify API, Drizzle schema + migrations, worker, seeds, tests
apps/web          React web app (internal users, partner portal, customer portal)
e2e               Playwright browser tests
docs              documentation
```
