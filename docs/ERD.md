# Entity-relationship diagram

The schema lives in `apps/api/src/db/schema/*.ts` (Drizzle) and the SQL migrations in `apps/api/src/db/migrations/`. There are 81 tables. The diagrams show the main business entities and their links. Supporting tables are listed at the end.

Common columns, not repeated below:
- `id` (uuid) and `org_id`.
- `created_at`, `created_by`, `updated_at`, `updated_by`.
- `version`, used for optimistic locking.
- `deleted_at`, on soft-deletable master data only. Financial rows are never deleted.

## Sales

```mermaid
erDiagram
  LEADS ||--o| OPPORTUNITIES : "qualifies into"
  ACCOUNTS ||--o{ CONTACTS : has
  ACCOUNTS ||--o{ SITES : has
  ACCOUNTS ||--o{ OPPORTUNITIES : has
  SITES ||--o{ OPPORTUNITIES : "for"
  OPPORTUNITIES ||--o{ SURVEYS : requests
  SURVEYS ||--o{ SURVEY_MEASUREMENTS : records
  SURVEYS ||--o{ SURVEY_EVIDENCE : "photos (GPS, time)"
  OPPORTUNITIES ||--o{ QUOTATIONS : has
  QUOTATIONS ||--|{ QUOTATION_VERSIONS : "immutable versions"
  QUOTATION_VERSIONS ||--|{ QUOTATION_ITEMS : lines
  PRODUCT_CATALOG ||--o{ QUOTATION_ITEMS : "priced from"
  LEADS { text number; text status; uuid owner_id; uuid possible_duplicate_of; bigint estimated_budget }
  OPPORTUNITIES { text number; text stage; uuid accepted_quotation_id; uuid selected_partner_id }
  QUOTATIONS { text number; text status; int current_version_no }
  QUOTATION_VERSIONS { int version_no; bigint grand_total; bigint cost_total; int margin_bps; jsonb payment_schedule }
```

## Partners

```mermaid
erDiagram
  PARTNERS ||--o{ PARTNER_DOCUMENTS : submits
  PARTNERS ||--o{ PARTNER_VERIFICATIONS : "append-only review log"
  PARTNERS ||--o{ PARTNER_SERVICE_AREAS : covers
  PARTNERS ||--o{ PARTNER_CAPABILITIES : "can install / maintain"
  PARTNERS ||--o{ PARTNER_USER_ASSIGNMENTS : "admin / technician users"
  PARTNERS ||--o{ PARTNER_AGREEMENTS : signs
  PARTNER_TIERS ||--o{ PARTNERS : ranks
  OPPORTUNITIES ||--o{ PARTNER_PROPOSALS : invites
  PARTNERS ||--o{ PARTNER_PROPOSALS : submits
  PARTNERS { text status; text gstin; text bank_account_number "restricted" }
  PARTNER_DOCUMENTS { text doc_type; date expires_on; text status; uuid document_id }
  PARTNER_PROPOSALS { text status; bigint amount; int installation_weeks; int warranty_months; timestamptz response_due_at }
```

## Delivery and quality

```mermaid
erDiagram
  OPPORTUNITIES ||--o| PROJECTS : "becomes"
  PARTNERS ||--o{ PROJECTS : delivers
  PROJECTS ||--|{ PROJECT_MILESTONES : phases
  PROJECTS ||--o{ PROJECT_TASKS : tasks
  PROJECTS ||--o{ WORK_ORDERS : "work orders"
  WORK_ORDERS ||--o{ WORK_ORDER_ASSIGNMENTS : technicians
  WORK_ORDERS ||--o{ INSTALLATION_EVIDENCE : "photos (hash, GPS)"
  PROJECTS ||--o{ MATERIAL_RECORDS : materials
  PROJECTS ||--o{ PROJECT_ISSUES : issues
  PROJECTS ||--o{ CHANGE_REQUESTS : variations
  INSPECTION_TEMPLATES ||--o{ INSPECTIONS : checklist
  PROJECTS ||--o{ INSPECTIONS : inspected
  INSPECTIONS ||--|{ INSPECTION_ITEMS : results
  INSPECTIONS ||--o{ DEFECTS : raises
  DEFECTS ||--o{ CORRECTIVE_ACTIONS : fixes
  PROJECTS ||--o| HANDOVER_RECORDS : handover
  PROJECTS { text number; text status; bigint contract_value; uuid partner_id; uuid commission_rule_id }
  WORK_ORDERS { text status; jsonb safety_checklist; jsonb checklist_state; jsonb required_evidence; int progress_pct }
```

## Finance and commission

```mermaid
erDiagram
  PROJECTS ||--|{ PAYMENT_SCHEDULES : milestones
  PAYMENT_SCHEDULES ||--o{ INVOICES : billed
  PROJECTS ||--o{ PAYMENTS : receives
  PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : "append-only"
  PAYMENT_SCHEDULES ||--o{ PAYMENT_ALLOCATIONS : settles
  PAYMENTS ||--o{ PAYMENT_RECONCILIATIONS : "bank match (append-only)"
  PAYMENTS ||--o{ REFUNDS : refunded
  COMMISSION_RULES ||--o{ COMMISSION_LEDGER : applies
  PROJECTS ||--o{ COMMISSION_LEDGER : accrues
  PARTNERS ||--o{ COMMISSION_STATEMENTS : periodic
  COMMISSION_STATEMENTS ||--o{ COMMISSION_LEDGER : groups
  COMMISSION_STATEMENTS ||--o{ PARTNER_PAYOUTS : settled
  PAYMENTS { bigint amount; text status "pending_verification → verified"; text transaction_ref; uuid verified_by }
  COMMISSION_LEDGER { text entry_type "accrual | reversal | adjustment"; bigint basis_amount; int rate_bps; bigint amount; jsonb calc_snapshot }
  COMMISSION_RULES { text status "draft → active → retired"; text type; int rate_bps; date effective_from }
```

## Maintenance

```mermaid
erDiagram
  PROJECTS ||--o{ ASSETS : "installed elevators"
  ASSETS ||--o{ MAINTENANCE_CONTRACTS : "warranty / AMC"
  MAINTENANCE_CONTRACTS ||--o{ SERVICE_VISITS : "preventive plan"
  MAINTENANCE_CONTRACTS ||--o{ MAINTENANCE_RENEWALS : renewals
  ASSETS ||--o{ SERVICE_CASES : breakdowns
  SERVICE_CASES ||--o{ SERVICE_VISITS : "breakdown visits"
  SERVICE_CASES ||--o{ SERVICE_WORK_ORDERS : "follow-up work"
  PARTNERS ||--o{ SERVICE_CASES : assigned
  SERVICE_CASES { text priority; text status; timestamptz target_response_at; timestamptz target_resolution_at; bool sla_breached; int customer_rating }
```

## Platform tables

Supporting tables, grouped by purpose:

- **Organisation:** `organizations`, which has a `data_mode` of `live` or `sample`.
- **Users and access:** `users`, `roles`, `permissions`, `role_permissions`, `user_role_assignments`.
- **Sign-in:** `sessions` and `auth_tokens`. Tokens are stored hashed.
- **Configuration:** `settings`, `settings_history` (append-only), `picklist_values`, `numbering_sequences` and `holidays`.
- **Work and communication:** `activities`, `notes`, `tasks`, `communication_logs`, `notifications` and `notification_templates`.
- **Documents:** `documents`. The files themselves are kept in private storage.
- **Approvals:** `approval_requests` and `approval_decisions` (append-only).
- **Audit:** `audit_logs` (append-only).
- **Automation:** `workflow_rules` and `workflow_events`, which acts as the outbox.
- **Integrations:** `integration_logs` and `integration_settings`.
- **Offline sync:** `sync_operations`, which also records conflicts.
