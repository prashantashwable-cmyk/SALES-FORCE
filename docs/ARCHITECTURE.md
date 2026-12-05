# Architecture

AIEC Business OS is one web application covering CRM, the licensed-partner marketplace, project delivery, quality, finance, commission and maintenance. It is a TypeScript monorepo:

| Package | Purpose |
|---|---|
| `packages/shared` | Single source of truth shared by server and browser: zod input schemas, workflow state machines, permission catalogue and role defaults, setting schemas and defaults, pricing (`priceQuotation`) and INR formatting. |
| `apps/api` | Fastify 5 HTTP API, Drizzle ORM on PostgreSQL 16, background worker (outbox + scheduled checks), PDF generation, private document storage. Also serves the built web app. |
| `apps/web` | React 19 single-page app (Vite, Tailwind, TanStack Query, React Router, Recharts). Holds no secrets; talks only to `/api` with a session cookie. |

## System context

```mermaid
flowchart LR
  subgraph People
    INT[AIEC staff<br/>Super Admin, Executive, Sales, Survey,<br/>Estimation, PM, QA, Finance, Service]
    PAR[Licensed partner<br/>company admin & technicians]
    CUS[Customer<br/>building owner / society / business]
  end
  OS[(AIEC Business OS)]
  INT -->|browser| OS
  PAR -->|partner portal, offline field use| OS
  CUS -->|customer portal| OS
  OS -.->|optional, when configured| SMTP[Email SMTP]
  OS -.->|optional| SMS[SMS gateway]
  OS -.->|optional| WA[WhatsApp Business API]
  PG[Payment gateway] -.->|signed webhook: creates payment<br/>pending verification| OS
  OS -->|exports| ACC[Accounting / spreadsheets<br/>CSV reports]
```

External integrations are **off until configured**. Without them the system runs in manual mode: messages are logged as *not sent* and the Integrations screen says *Not configured*; nothing is claimed as delivered.

## Containers

```mermaid
flowchart TB
  B[Browser SPA<br/>apps/web] -- HTTPS, httpOnly session cookie,<br/>X-Requested-With: aiec --> API
  subgraph Server
    API[Fastify API<br/>auth · RBAC · validation · workflows<br/>approvals · audit · PDFs]
    W[Worker<br/>outbox events → automation rules<br/>SLA / expiry / renewal checks<br/>message delivery]
  end
  API --> DB[(PostgreSQL 16)]
  W --> DB
  API --> FS[(Private document storage<br/>STORAGE_DIR, never web-served)]
  W -.-> EXT[SMTP / SMS / WhatsApp]
```

The worker runs inside the API process by default (`RUN_WORKER_IN_PROCESS=true`) or as its own process (`npm run worker`; the docker-compose file does this).

## Request pipeline (API)

1. **Helmet** security headers, **rate limiting** (global, stricter on sign-in/OTP).
2. **CSRF guard**: non-GET requests need `X-Requested-With: aiec` (webhooks excepted; they are HMAC-signed).
3. **Session** lookup by hashed token → an `Actor` (user, kind, roles, permissions, partner and account links).
4. **Validation** with the shared zod schema → field-level error details.
5. **Service** inside one database transaction (`withTx`): permission check, record-visibility check (`getVisible`), business rules, optimistic version check, state transition, audit entry, timeline activity, outbox event.
6. **Response shaping**: confidential fields (cost, margin, bank details, internal notes, customer identity before partner selection) are removed according to the actor.

## Core building blocks

- **Object registry** (`apps/api/src/lib/registry.ts`): every business object declares its table, title, list columns, visibility scope per actor kind, related lists and editable fields. The generic list/record/related/timeline/documents endpoints use it, so scoping is implemented once.
- **Workflow engine** (`packages/shared/src/workflows.ts`, `apps/api/src/lib/transition.ts`): state machines with permission-gated, input-requiring transitions; *system* transitions only via dedicated endpoints. See [WORKFLOWS.md](WORKFLOWS.md).
- **Approval engine** (`apps/api/src/services/approvals.ts`): multi-level approval requests whose chains come from the *Approval routing* setting; decisions are append-only; the requester cannot approve their own request.
- **Commission ledger**: append-only accruals, reversals and adjustments computed from *verified* collections and the active, approved rule; full calculation snapshot stored on each entry.
- **Automation**: `workflow_rules` (event or schedule trigger → conditions → create task / notify / escalate), processed by the worker from the `workflow_events` outbox.
- **Offline field support**: surveyors and technicians save survey reports and work-order progress in IndexedDB with the record version they started from; `/api/sync/push` applies them only if the version is unchanged, otherwise records a conflict the user resolves (keep server / apply mine).
- **Settings**: tax, approval thresholds, quotation defaults, SLAs, calendar, project templates, partner eligibility, maintenance, commission, document expiry and approval routing are validated JSON settings with change history. Nothing commercial is hard-coded.

## End-to-end business flow

```mermaid
flowchart LR
  L[Lead] --> Q[Qualified:<br/>account, contact, site,<br/>opportunity]
  Q --> S[Site survey<br/>+ independent review]
  S --> QT[Quotation<br/>approval if thresholds crossed]
  QT -->|customer accepts in portal| P1[Invite eligible<br/>verified partners]
  P1 --> P2[Proposals → compliance →<br/>selection approval]
  P2 --> PR[Project]
  PR --> WO[Work orders<br/>safety + photo evidence]
  WO --> IN[Inspections → defects →<br/>corrective actions]
  IN --> H[Handover +<br/>customer acceptance]
  H --> PAY[Payments verified<br/>against bank]
  PAY --> C[Commission accrued →<br/>statement → payout]
  H --> CL[Closure checklist +<br/>approvals]
  CL --> M[Asset, warranty/AMC,<br/>service cases, visits]
```

## Data model

See [ERD.md](ERD.md). All money is integer paise, rates are basis points, every mutable business table has `version` (optimistic locking), `created_by/updated_by` and timestamps. Financial and approval history is protected by database triggers (see [SECURITY.md](SECURITY.md)).
