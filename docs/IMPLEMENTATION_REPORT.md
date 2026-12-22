# Implementation report

Status as of 5 December 2026. This report is factual: "verified" means a test or a manual check in the development environment exercised the behaviour, and what was *not* verified is listed explicitly.

## 1. What is built

### Platform

These are shared by every module:

- **Data:** PostgreSQL schema with 81 tables and four migrations.
- **Sign-in:** password, email OTP, password reset, lockout and rate limits.
- **Roles and permissions:** 13 roles and about 100 permissions, all editable in the UI.
- **Record isolation:** enforced on the server for partners, customers and own-records-only users.
- **Workflows:** 16 state machines with permission-gated transitions.
- **Approvals:** a multi-level engine with configurable routing and segregation of duties.
- **Audit:** an append-only trail, plus database triggers that protect financial and approval history.
- **Concurrency:** optimistic versioning on every mutable record.
- **Settings:** configurable and versioned (tax, thresholds, templates, SLAs, calendar, eligibility, commission, maintenance, routing).
- **Automation:** an outbox and worker with rule-based tasks, notifications and escalations, plus scheduled SLA, expiry and renewal checks.
- **Documents:** private storage with signed links and type and content checks.
- **Offline field sync:** with conflict detection and resolution.
- **Outputs:** PDF quotations, dashboards and 15 reports with CSV export.
- **Sample data:** a separated sample organisation and loader.

### Modules (API and web UI)

| Module | Capabilities |
|---|---|
| **Sales / CRM** | Leads (create, assign, duplicate detection and review, import with validate-then-commit, export, qualify into account, contact, site and opportunity); accounts, contacts and sites; customer portal access; opportunities; site surveys (schedule, offline-capable report, GPS photo evidence, attestation, independent review); product catalogue; quotation builder with live pricing preview, cost and margin for authorised roles only, approval exceptions, versioning, PDF, send, customer accept or reject in the portal, revise. |
| **Partner marketplace** | Partner onboarding, document submission and review, verification history, service areas, capabilities, tiers, agreements and partner users. Eligibility-filtered invitations, with customer identity withheld until selection. Proposals (submit, compliance review, decline, withdraw), comparison, and selection request with approval. |
| **Projects and installation** | Project creation from the accepted quotation and selected partner; milestones and tasks with delay reasons; work orders with technician assignment and acceptance, safety checklist, offline progress, required photo evidence (hash, GPS, time), submit and review with per-photo decisions; materials, issues and change or variation requests (approval). |
| **Quality and handover** | Inspection templates and scheduling, checklist results by the assigned inspector only, automatic defects on failure, corrective actions, reinspection, handover checklist, customer acceptance, and a closure checklist with approval chain. |
| **Finance** | Milestone payment schedules, invoices, payment recording and independent verification with allocation, bank reconciliation, refunds with approval and commission reversal. Gateway webhooks never auto-confirm a payment. |
| **Commission** | Rules (draft → approval → active → retired, immutable once active), ledger accruals from verified collections only, recalculation and manual adjustments as new entries, statements (submit, approve, dispute, resolve), payouts (paid, reconciled). |
| **Maintenance** | Asset register with automatic warranty and visit plan, AMC contracts and renewals, service cases with SLA timers (assign to partner, dispatch technician, resolve, customer confirm and rate, reopen), and preventive visits. |
| **Workspace** | Home dashboard per role (live KPIs with drill-down, charts), my tasks and role queues, approvals inbox and decision page, notifications, reports, field sync centre, profile and password change, global search. |
| **Administration** | Users (create, edit, disable, unlock), role permission matrix with reasons, business settings JSON editor (server-validated) with history, picklists, automation rules, notification templates, audit search, system health and integration status. |

## 2. How it was verified

| Check | Result |
|---|---|
| Shared package unit tests (pricing, money, workflows, schemas) | **30 / 30 pass** |
| API journey and security tests (vitest, real PostgreSQL): all six business journeys end to end by the owning roles, plus isolation, lockout, CSRF, concurrency, DB-level immutability, webhook signatures and bank-detail masking; demo mode (off by default, sample-only, session revocation, reset guard and cooldown) | **46 / 46 pass** |
| Browser smoke tests (Playwright, real API and DB, sample data): sign-in failure, lead creation with validation, admin denied to a sales rep, partner portal isolation, cost hidden from a sales rep, dashboard and reports, every admin section, sign-out, Marathi language switch | **9 / 9 pass** |
| TypeScript strict typecheck (API and web) and production builds | pass |
| Production bundle started with `NODE_ENV=production`: migrations, health, web app served | pass |
| Intermediate UI screenshots reviewed during the build: login, dashboard, lead list and record, validation, lead creation, qualify, opportunity, quotation builder, partner onboarding and profile, tasks, approvals, reports (run), sync, admin users, roles, settings, workflows, audit and system, profile, lead import | reviewed (stored locally in `screenshots/`, not committed) |
| Sample loader refuses a database holding a live organisation, and refuses production | verified |
| Public demo (Render free web service + Supabase free Postgres, `DEMO_MODE=true`, sample data only) checked on an iPhone-sized viewport: one-tap role sign-in, role switch, dashboards per role, admin reset that removes tester-created records | verified |
| Bug found by browser testing and fixed: *Sign out* left the user on the dashboard (React Query cache cleared before the session flag); now covered by an e2e test | fixed |
| Whole lifecycle driven in a phone-sized browser, one role at a time (sample data): lead → survey → quotation accepted → partner invitation, proposal, compliance review, comparison, two-person selection approval → project → work order (technician accepts, safety checklist, start, photo evidence with GPS, submit; PM approves) → material and final inspections → milestone invoice, payment recorded and verified by a second finance user → handover checklist, customer acceptance in the portal, project completed → elevator registered → customer reports an issue → partner accepts, dispatches, technician resolves → customer confirms and rates | verified |
| Bugs found by that run and fixed (each with a regression test where it is server-side): partner saw customer names through reference labels; requesters saw their own approvals; technicians could not act on their work orders (assignment flag missing); safety checklist only editable after *Start Work*, which requires it; re-assigning the same technician failed; customers were offered project tabs they cannot read; unknown record types returned 500; no way to register an elevator in the app; blank warranty rejected; *Raise invoice* offered twice; *Verify* offered to the person who recorded the payment; 34 form labels not linked to inputs | fixed |

| Marathi language switch (header and login page): about 1,250 interface strings — navigation, buttons, statuses, field names, forms, dashboards, messages. Remembered per device; `<html lang>` set to `mr-IN`. Untranslated text falls back to English; record data (names, notes) is never translated; amounts and dates keep the Indian English format | verified (e2e + phone screenshots) |

## 3. Limitations

These are the known limitations; read them before any production use:

0. **Marathi translation is machine-assisted.** Have a native Marathi speaker review the dictionary (`apps/web/src/i18n/mr-*.ts`) before customer-facing or contractual use. Server error messages and some long help texts are still English, and PDF quotations are English only.

1. **No external integration is configured or tested.**
   - Email, SMS, WhatsApp, payment gateway and accounting export are implemented as adapters with status reporting only.
   - They show *Not configured* until credentials are supplied and a real call succeeds.
   - Without SMTP, production users cannot receive OTP or reset codes.
2. **Not all UI flows were driven in a browser.** These were verified through the API tests only, not clicked through:
   - Survey report screens, work-order execution, inspections, finance and commission actions, service cases.
   - The customer portal screens.
   - Offline mode (airplane-mode) behaviour.
   - Mobile layouts. The app is responsive, but this was not tested on devices.
3. **Docker image not built.** The `Dockerfile` and `docker-compose.yml` were written but not built, because no Docker daemon was available.
4. **No compliance claims.** Inspection checklists, safety checklists, survey readiness and handover are **internal quality records**, not statutory lift-inspection certificates or licences. Partner "verification" records that AIEC staff reviewed the uploaded documents; it does not confirm them with issuing authorities. Default tax rates and approval thresholds are placeholders for authorised review.
5. **Security gaps.** See [SECURITY.md](SECURITY.md#known-gaps): no MFA beyond email OTP, no antivirus scanning, no field-level encryption for bank details, and per-process rate limits.
6. **Missing admin screens.**
   - Inspection templates and partner tiers are managed through the API and seed; they have no admin screen yet.
   - Holidays are edited through the business-calendar setting JSON.
7. **Settings editor.** Business settings are edited as JSON, validated by the server. Typed forms for each setting are not built.
8. **Bundle size.** The web bundle is about 1.1 MB (325 KB gzip) and not yet code-split.
9. **Single organisation per deployment** is the intended use. The schema carries `org_id` throughout, but multi-tenant sign-up and administration are not built.

## 4. Remaining work (suggested order)

1. Configure and test SMTP, then SMS/WhatsApp and the payment gateway, in a staging environment. Confirm each turns *Working* on the Integrations screen.
2. Browser-test the remaining flows: survey, work order offline, inspection, finance, commission, service and the customer portal. Then do device testing on Android phones for field users.
3. Build and scan the Docker image. Set up CI (typecheck, unit, API and e2e tests, dependency audit).
4. Have AIEC's tax, legal and operations owners review the settings defaults, quotation terms, checklists and approval routing.
5. Add typed settings forms, admin screens for inspection templates, tiers and holidays, and route-level code splitting.
6. Run a security review and penetration test. Add MFA for administrators and finance.
7. Migrate existing customer, partner and lead data using the import tools, starting with a trial run in a staging database.
