# Security

This describes controls implemented in the code. It is not a certification. Before production use, have it reviewed by a qualified security assessor and complete the deployment checklist in [DEPLOYMENT.md](DEPLOYMENT.md).

## Authentication

- Passwords are hashed with **scrypt** (per-user salt) and never logged. A password must be at least 10 characters and contain both letters and digits.
- **Account lockout**: 5 failed sign-ins lock the account for 15 minutes. Administrators can unlock it, and every unlock is audited.
- **Rate limiting** applies everywhere (600 requests/minute per client) and more strictly to sign-in, OTP and password-reset endpoints (10/minute).
- **Sign-in options**: password, email OTP, and password reset by one-time token. Tokens and OTPs are stored hashed and expire.
- **Development OTP codes**: outside production, OTP codes are returned in the API response (`devCode`) so the app can be used without email. In production they are only delivered over a configured channel. Without a configured channel, codes cannot reach the user. The response stays neutral ("if the account exists…") so it doesn't reveal which emails have accounts, the failed delivery is recorded in the communication log, and the Integrations screen shows the channel as *Not configured*. Configure email before going live.
- **Sessions**: a random token kept in an `httpOnly`, `SameSite=Lax` cookie, which is `Secure` in production. The server stores only its hash. Sessions expire after `SESSION_TTL_HOURS`. Disabling a user or changing their password ends that user's sessions.

## Authorisation

- **Permissions** are checked on the server for every action (`requirePerm`). The UI only hides what the server would refuse anyway. See [PERMISSIONS.md](PERMISSIONS.md).
- **Record visibility** is enforced centrally (`getVisible`, `listRecords` scoping) for every actor kind:
  - **Partners** see only their own company's work. Invited partners do not see customer identity until they are selected.
  - **Customers** see only their own accounts and records.
  - **Sales representatives** see only the records they own, unless they hold a `read_all` permission.
  - **Technicians** see only work assigned to them.
- **Field-level confidentiality**:
  - Cost and margin are removed for roles without cost permission and for customers.
  - Partner bank details require `partner.view_bank`.
  - Internal notes are never shown to partners or customers.
- **Segregation of duties**:
  - Nobody can decide an approval they requested.
  - Surveyors cannot review their own surveys.
  - A payment is recorded by one person and verified by another with `payment.verify`.
  - Payout reconciliation is independent of payment.
- **Workflow integrity**: status changes go only through allowed transitions. Financial *system* transitions (payment verified, statement approved, and so on) can only happen through their validated endpoints.

## Data integrity

- **Optimistic concurrency** (`version`) on every mutable record. A stale update returns 409; no update is silently lost.
- **Append-only history**, enforced by PostgreSQL triggers in migration `0001_integrity_controls.sql`, so it holds even against direct SQL from the application role:
  - **No update or delete:** `audit_logs`, `approval_decisions`, `partner_verifications`, `settings_history`, `payment_allocations` and `payment_reconciliations`.
  - **`commission_ledger`:** amounts, rule, trigger and creation fields cannot change, and rows cannot be deleted.
  - **`payments`:** amount, project and reference cannot change after recording, and payments cannot be deleted.
  - **`commission_rules`:** rates and terms are frozen once active, and rules cannot be deleted.
  - **No delete:** `refunds`, `invoices`, `partner_payouts` and `commission_statements`.
- **Quotation versions** are locked once submitted. A revision creates a new version.
- **Sample data** lives in a separate organisation (`data_mode = 'sample'`) and must be loaded into a separate database. The loader refuses production and any database that holds a live organisation, and the UI shows a permanent banner.

## Web and transport

- `@fastify/helmet` security headers, including a restrictive Content-Security-Policy, `frame-ancestors 'none'` and `nosniff`.
- **CSRF**: state-changing requests need the `X-Requested-With: aiec` header in addition to the `SameSite` cookie.
- The frontend bundle contains **no secrets**. All integration credentials stay on the server (environment variables).
- TLS must be terminated by a reverse proxy in front of the app (see DEPLOYMENT).

## Files

- **Storage**: uploads go to `STORAGE_DIR`, which must not be web-served. They are downloaded only through **signed, short-lived links** (HMAC with `APP_SECRET`) after a visibility check.
- **Upload checks**: size is limited by `MAX_UPLOAD_BYTES`. The declared type must be on an allow-list, and the file's content must match it (magic-byte check).
- **Evidence photos**: a SHA-256 hash is stored and reuse of the same photo is flagged to reviewers. GPS and capture time are recorded when the device provides them.

## Integrations

- **Webhooks** (payments, messaging receipts) require an HMAC-SHA256 signature compared in constant time, and are refused while unconfigured.
- **Gateway payments**: a gateway notification only creates a payment *pending verification*. It never marks money as received.
- **Integration status**: the Integrations screen shows *Not configured*, *Configured, not yet used*, *Working* or *Failing*, based on actual call logs. Nothing is reported as working without a successful call.

## Auditing

Every create, update, transition, approval decision, settings or permission change, sign-in event, unlock and conflict resolution is written to `audit_logs`. Each entry records the actor, IP address, before and after values, and reason. **Administration → Audit log** searches it.

## Known gaps

These are not yet implemented:

- No multi-factor authentication for internal users beyond email OTP.
- No antivirus scanning of uploaded files.
- No field-level encryption at rest for bank details. Rely on disk or database encryption.
- No automated dependency-vulnerability scanning in CI.
- Rate limits are per process. Use the reverse proxy for distributed limits when scaling out.
