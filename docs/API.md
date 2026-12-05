# API reference

All endpoints are JSON over HTTPS under `/api`. This list is generated from the route files in `apps/api/src/routes/`; request bodies are validated by the zod schemas in `packages/shared/src/schemas.ts` (the single source of truth for field names, types and limits).

## Conventions

- **Authentication**: an httpOnly, `SameSite=Lax` session cookie set by `/api/auth/login` or `/api/auth/otp/verify`. No tokens are ever exposed to browser JavaScript.
- **CSRF**: every non-GET request must send `X-Requested-With: aiec`; requests without it are refused.
- **Money** is integer **paise** (₹1 = 100). **Rates** are integer **basis points** (1% = 100 bps). **Dates** are `YYYY-MM-DD`; timestamps are ISO-8601. Business dates use India Standard Time.
- **Optimistic concurrency**: updates carry the record `version` they were based on. A stale version returns `409 conflict`; nothing is overwritten.
- **Errors**: `{ "error": { "code", "message", "details": [{ "path", "message" }] } }` with codes `bad_request` (400), `unauthenticated` (401), `forbidden` (403), `not_found` (404), `conflict` (409), `rule_violation` (422), `rate_limited` (429).
- **Generic record API**: `GET /api/records/:object` supports `search`, `page`, `pageSize` (≤100), `sort`, `dir`, and filters `f.<field>=value | in:a,b | gte:x | lte:x | ne:x | null | notnull`. Results are always scoped to what the caller may see. `POST /api/records/:object/:id/transition` runs a workflow transition defined in `packages/shared/src/workflows.ts`; transitions marked *system* can only happen through their dedicated endpoint (e.g. payment verification), never directly.
- **Uploads**: `multipart/form-data`; text fields must come **before** the file part. Files are stored privately and served only through short-lived signed links (`GET /api/documents/:id/link`).

## Endpoints

### Auth (`routes/auth.ts`)

| Method | Path |
|---|---|
| POST | `/api/auth/login` |
| POST | `/api/auth/otp/request` |
| POST | `/api/auth/otp/verify` |
| POST | `/api/auth/password/forgot` |
| POST | `/api/auth/password/reset` |
| POST | `/api/auth/password/change` |
| POST | `/api/auth/logout` |
| GET | `/api/auth/me` |
| GET | `/api/health` |

### Core (`routes/core.ts`)

| Method | Path |
|---|---|
| GET | `/api/records/:object` |
| GET | `/api/records/:object/:id` |
| GET | `/api/records/:object/:id/related/:key` |
| POST | `/api/records/:object/:id/transition` |
| GET | `/api/records/:object/:id/timeline` |
| POST | `/api/records/:object/:id/activities` |
| GET | `/api/records/:object/:id/notes` |
| POST | `/api/records/:object/:id/notes` |
| GET | `/api/records/:object/:id/tasks` |
| GET | `/api/records/:object/:id/approvals` |
| GET | `/api/records/:object/:id/audit` |
| GET | `/api/records/:object/:id/documents` |
| POST | `/api/records/:object/:id/documents` |
| GET | `/api/documents/:id/link` |
| GET | `/api/documents/:id/download` |
| POST | `/api/documents/:id/review` |
| GET | `/api/search` |
| GET | `/api/tasks/mine` |
| POST | `/api/tasks` |
| PATCH | `/api/tasks/:id` |
| GET | `/api/approvals/pending` |
| POST | `/api/approvals/:id/decide` |
| GET | `/api/approvals/:id` |
| GET | `/api/notifications` |
| POST | `/api/notifications/read` |
| GET | `/api/meta` |
| GET | `/api/directory/users` |

### Crm (`routes/crm.ts`)

| Method | Path |
|---|---|
| POST | `/api/leads` |
| PATCH | `/api/leads/:id` |
| POST | `/api/leads/:id/assign` |
| POST | `/api/leads/:id/qualify` |
| POST | `/api/leads/:id/duplicate-review` |
| POST | `/api/leads/import` |
| GET | `/api/leads/export` |
| POST | `/api/accounts` |
| PATCH | `/api/accounts/:id` |
| POST | `/api/contacts` |
| PATCH | `/api/contacts/:id` |
| POST | `/api/sites` |
| PATCH | `/api/sites/:id` |
| GET | `/api/accounts/:id/overview` |
| POST | `/api/portal-users` |
| PATCH | `/api/opportunities/:id` |
| POST | `/api/surveys` |
| POST | `/api/surveys/:id/schedule` |
| PUT | `/api/surveys/:id/report` |
| GET | `/api/surveys/:id/full` |
| POST | `/api/surveys/:id/evidence` |
| POST | `/api/surveys/:id/submit` |
| POST | `/api/products` |
| PATCH | `/api/products/:id` |
| POST | `/api/quotations` |
| GET | `/api/quotations/:id/full` |
| PUT | `/api/quotations/:id/draft` |
| POST | `/api/quotations/:id/submit` |
| POST | `/api/quotations/:id/review` |
| POST | `/api/quotations/:id/request-changes` |
| POST | `/api/quotations/:id/send` |
| POST | `/api/quotations/:id/viewed` |
| POST | `/api/quotations/:id/revise` |
| POST | `/api/quotations/:id/decision` |
| GET | `/api/quotations/:id/preview.pdf` |

### Partners (`routes/partners.ts`)

| Method | Path |
|---|---|
| POST | `/api/partners` |
| PATCH | `/api/partners/:id` |
| GET | `/api/partners/:id/profile` |
| GET | `/api/partners/:id/users` |
| POST | `/api/partners/:id/users` |
| POST | `/api/partners/:id/documents` |
| POST | `/api/partner-documents/:id/review` |
| PUT | `/api/partners/:id/service-areas` |
| PUT | `/api/partners/:id/capabilities` |
| POST | `/api/partners/:id/approve` |
| POST | `/api/partners/:id/activate` |
| GET | `/api/partners/:id/eligibility` |
| GET | `/api/partners/:id/scorecard` |
| POST | `/api/partners/:id/tier` |
| GET | `/api/partner-tiers` |
| POST | `/api/partners/:id/agreements` |
| POST | `/api/partner-agreements/:id/status` |
| GET | `/api/opportunities/:id/eligible-partners` |
| POST | `/api/proposals/invite` |
| GET | `/api/proposals/:id/brief` |
| POST | `/api/proposals/:id/submit` |
| POST | `/api/proposals/:id/decline` |
| POST | `/api/proposals/:id/withdraw` |
| POST | `/api/proposals/:id/compliance` |
| POST | `/api/proposals/:id/share` |
| POST | `/api/proposals/:id/request-selection` |
| GET | `/api/opportunities/:id/proposals/compare` |

### Projects (`routes/projects.ts`)

| Method | Path |
|---|---|
| POST | `/api/projects` |
| GET | `/api/projects/:id/overview` |
| PATCH | `/api/milestones/:id` |
| POST | `/api/projects/:id/tasks` |
| PATCH | `/api/project-tasks/:id` |
| POST | `/api/projects/:id/resume` |
| POST | `/api/projects/:id/request-closure` |
| POST | `/api/materials` |
| PATCH | `/api/materials/:id` |
| POST | `/api/issues` |
| PATCH | `/api/issues/:id` |
| POST | `/api/change-requests` |
| POST | `/api/work-orders` |
| GET | `/api/work-orders/:id/detail` |
| POST | `/api/work-orders/:id/assign` |
| POST | `/api/work-orders/:id/accept` |
| PUT | `/api/work-orders/:id/progress` |
| POST | `/api/work-orders/:id/evidence` |
| POST | `/api/work-orders/:id/submit` |
| POST | `/api/work-orders/:id/review` |
| GET | `/api/inspection-templates` |
| POST | `/api/inspection-templates` |
| POST | `/api/inspections` |
| GET | `/api/inspections/:id/detail` |
| PUT | `/api/inspections/:id/results` |
| POST | `/api/inspections/:id/complete` |
| POST | `/api/inspections/:id/reinspect` |
| POST | `/api/defects/:id/assign` |
| GET | `/api/defects/:id/actions` |
| POST | `/api/defects/:id/actions` |
| POST | `/api/corrective-actions/:id/complete` |
| GET | `/api/projects/:id/handover` |
| PUT | `/api/projects/:id/handover` |
| POST | `/api/projects/:id/handover/accept` |

### Finance (`routes/finance.ts`)

| Method | Path |
|---|---|
| POST | `/api/invoices` |
| POST | `/api/invoices/:id/cancel` |
| POST | `/api/payments` |
| POST | `/api/payments/:id/verify` |
| POST | `/api/payments/:id/reconcile` |
| GET | `/api/payments/:id/allocations` |
| POST | `/api/refunds` |
| POST | `/api/refunds/:id/process` |
| GET | `/api/projects/:id/finance` |
| POST | `/api/commission-rules` |
| POST | `/api/commission-rules/:id/submit` |
| POST | `/api/commission-rules/:id/retire` |
| GET | `/api/projects/:id/commission` |
| POST | `/api/projects/:id/commission/recalculate` |
| POST | `/api/commission-adjustments` |
| POST | `/api/commission-statements` |
| GET | `/api/commission-statements/:id/detail` |
| POST | `/api/commission-statements/:id/submit` |
| POST | `/api/commission-statements/:id/dispute` |
| POST | `/api/commission-statements/:id/resolve` |
| POST | `/api/payouts` |
| POST | `/api/payouts/:id/paid` |
| POST | `/api/payouts/:id/reconcile` |

### Maintenance (`routes/maintenance.ts`)

| Method | Path |
|---|---|
| POST | `/api/assets` |
| GET | `/api/assets/:id/history` |
| POST | `/api/contracts` |
| POST | `/api/contracts/:id/renew` |
| POST | `/api/service-cases` |
| POST | `/api/service-cases/:id/assign` |
| POST | `/api/service-cases/:id/dispatch` |
| POST | `/api/service-cases/:id/resolve` |
| POST | `/api/service-cases/:id/close` |
| POST | `/api/visits/:id/assign` |
| POST | `/api/visits/:id/complete` |

### Insights (`routes/insights.ts`)

| Method | Path |
|---|---|
| GET | `/api/dashboard` |
| GET | `/api/reports` |
| GET | `/api/reports/:key` |
| GET | `/api/reports/:key/export.csv` |

### Sync (`routes/sync.ts`)

| Method | Path |
|---|---|
| GET | `/api/sync/pull` |
| POST | `/api/sync/push` |
| GET | `/api/sync/conflicts` |
| POST | `/api/sync/conflicts/:id/resolve` |

### Admin (`routes/admin.ts`)

| Method | Path |
|---|---|
| GET | `/api/admin/users` |
| POST | `/api/admin/users` |
| PATCH | `/api/admin/users/:id` |
| POST | `/api/admin/users/:id/unlock` |
| GET | `/api/admin/roles` |
| POST | `/api/admin/roles` |
| PUT | `/api/admin/roles/:id/permissions` |
| GET | `/api/admin/settings` |
| PUT | `/api/admin/settings/:key` |
| GET | `/api/admin/settings/:key/history` |
| GET | `/api/admin/picklists` |
| POST | `/api/admin/picklists` |
| GET | `/api/admin/workflow-rules` |
| PATCH | `/api/admin/workflow-rules/:id` |
| GET | `/api/admin/notification-templates` |
| POST | `/api/admin/notification-templates` |
| GET | `/api/admin/audit` |
| GET | `/api/admin/integrations` |
| GET | `/api/admin/system` |
| POST | `/api/admin/system/retry-failed-events` |

## Webhooks

- `POST /api/webhooks/payments` — HMAC-SHA256 signature in `x-aiec-signature` using `PAYMENT_GATEWAY_WEBHOOK_SECRET`. A gateway notification **never** confirms a payment by itself: it creates a payment in `pending_verification` for a finance manager to verify.
- `POST /api/webhooks/messaging/receipt` — delivery receipts for email/SMS/WhatsApp, signed with `MESSAGING_WEBHOOK_SECRET`.

Both are refused (`503`) when their secret is not configured.
