# Permission matrix

Generated from `packages/shared/src/permissions.ts` (the defaults loaded at bootstrap). Administrators can change role permissions in **Administration → Roles & permissions**; every change needs a reason and is audited. Permissions are enforced on the server for every request — hiding a button in the UI is never the control.

## Roles

| Key | Role | Kind |
|---|---|---|
| `super_admin` | Super Admin | internal |
| `executive` | Owner / Executive | internal |
| `sales_manager` | Sales Manager | internal |
| `sales_rep` | Sales Representative | internal |
| `surveyor` | Surveyor | internal |
| `estimator` | Estimation / Quotation Team | internal |
| `project_manager` | Project Manager | internal |
| `qa_inspector` | QA / QC Inspector | internal |
| `finance_manager` | Finance Manager | internal |
| `service_manager` | Service Manager | internal |
| `partner_admin` | Licensed Partner Company Admin | partner |
| `partner_technician` | Partner Technician / Installation Staff | partner |
| `customer` | Customer | customer |

## Default grants

✔ = granted by default.

### admin

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `admin.users` — Create, edit and disable users | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `admin.roles` — Configure roles and permissions | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `admin.settings` — Manage business settings and picklists | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `admin.workflows` — Configure workflow, SLA and escalation rules | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `admin.audit` — View audit logs | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |
| `admin.integrations` — Configure integrations | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `admin.import_export` — Bulk import and export data | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `admin.system` — View system health and backups | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |

### approvals

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `approvals.decide` — Decide approval requests routed to the user’s role | ✔ | ✔ | ✔ |  |  |  | ✔ |  | ✔ |  |  |  |  |

### dashboard

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `dashboard.executive` — View company-wide executive dashboard | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |

### reports

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `reports.sales` — Sales reports | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |
| `reports.partner` — Partner reports | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |
| `reports.project` — Project reports | ✔ | ✔ |  |  |  |  | ✔ |  |  |  |  |  |  |
| `reports.finance` — Finance reports | ✔ | ✔ |  |  |  |  |  |  | ✔ |  |  |  |  |
| `reports.maintenance` — Maintenance reports | ✔ | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |

### lead

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `lead.read_all` — View all leads | ✔ | ✔ | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `lead.read_own` — View own leads | ✔ |  |  | ✔ |  |  |  |  |  |  |  |  |  |
| `lead.create` — Create leads | ✔ |  | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `lead.update_own` — Update own leads | ✔ |  |  | ✔ |  |  |  |  |  |  |  |  |  |
| `lead.update_all` — Update any lead | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |
| `lead.assign` — Assign and reassign leads | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |
| `lead.import` — Import leads | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |
| `lead.export` — Export leads | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |

### account

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `account.read_all` — View all accounts and contacts | ✔ | ✔ | ✔ |  |  | ✔ | ✔ |  | ✔ | ✔ |  |  |  |
| `account.read_own` — View own accounts | ✔ |  |  | ✔ |  |  |  |  |  |  |  |  |  |
| `account.create` — Create accounts and contacts | ✔ |  | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `account.update` — Update accounts, contacts and sites | ✔ |  | ✔ | ✔ |  |  |  |  |  |  |  |  |  |

### opportunity

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `opportunity.read_all` — View all opportunities | ✔ | ✔ | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `opportunity.read_own` — View own opportunities | ✔ |  |  | ✔ |  |  |  |  |  |  |  |  |  |
| `opportunity.update` — Update opportunities | ✔ |  | ✔ | ✔ |  |  |  |  |  |  |  |  |  |

### activity

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `activity.create` — Log activities, notes and communication | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |  |  |

### survey

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `survey.read_all` — View all surveys | ✔ | ✔ | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `survey.read_assigned` — View assigned surveys | ✔ |  |  |  | ✔ |  |  |  |  |  |  |  |  |
| `survey.request` — Request a site survey | ✔ |  | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `survey.schedule` — Schedule surveys and assign surveyors | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |
| `survey.perform` — Record and submit assigned surveys |  |  |  |  | ✔ |  |  |  |  |  |  |  |  |
| `survey.review` — Review and approve surveys | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |

### catalog

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `catalog.read` — View product catalogue | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |
| `catalog.manage` — Manage product catalogue and pricing | ✔ |  |  |  |  | ✔ |  |  |  |  |  |  |  |

### quotation

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `quotation.read_all` — View all quotations | ✔ | ✔ | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `quotation.read_own` — View own quotations | ✔ |  |  | ✔ |  |  |  |  |  |  |  |  |  |
| `quotation.create` — Create quotations and revisions | ✔ |  | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `quotation.edit` — Edit draft quotations | ✔ |  | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `quotation.submit` — Submit quotations for review | ✔ |  | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `quotation.review` — Review submitted quotations | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |
| `quotation.send` — Send approved quotations to customers | ✔ |  | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `quotation.view_cost` — View internal cost and margin | ✔ | ✔ | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `quotation.record_decision` — Record customer acceptance or rejection | ✔ |  | ✔ | ✔ |  |  |  |  |  |  |  |  |  |

### partner

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `partner.read_all` — View partner directory and profiles | ✔ | ✔ | ✔ |  |  | ✔ | ✔ |  | ✔ | ✔ |  |  |  |
| `partner.onboard` — Onboard and edit partners | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `partner.verify` — Make partner verification decisions | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `partner.suspend` — Suspend and reactivate partners | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `partner.view_bank` — View partner bank information | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |
| `partner.manage_tiers` — Manage partner tiers | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| `partner.agreements` — Manage partner commercial agreements | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |

### proposal

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `proposal.invite` — Invite partners to submit proposals | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |
| `proposal.read_all` — View all partner proposals | ✔ | ✔ | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `proposal.select` — Shortlist and propose partner selection | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |

### partner_portal

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `partner_portal.profile` — Manage own partner profile and documents |  |  |  |  |  |  |  |  |  |  | ✔ |  |  |
| `partner_portal.users` — Manage own partner staff |  |  |  |  |  |  |  |  |  |  | ✔ |  |  |
| `partner_portal.proposals` — Respond to invitations and submit proposals |  |  |  |  |  |  |  |  |  |  | ✔ |  |  |
| `partner_portal.projects` — View assigned projects and work orders |  |  |  |  |  |  |  |  |  |  | ✔ | ✔ |  |
| `partner_portal.finance` — View own payouts and commission statements |  |  |  |  |  |  |  |  |  |  | ✔ |  |  |

### project

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `project.read_all` — View all projects | ✔ | ✔ | ✔ |  |  |  |  | ✔ | ✔ | ✔ |  |  |  |
| `project.read_own` — View managed projects | ✔ |  |  |  |  |  | ✔ |  |  |  |  |  |  |
| `project.create` — Create projects from accepted quotations | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |
| `project.manage` — Manage milestones, tasks and schedule | ✔ |  |  |  |  |  | ✔ |  |  |  |  |  |  |
| `project.close` — Approve project closure | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |
| `project.change_request` — Raise change requests and variations | ✔ |  |  |  |  |  | ✔ |  |  |  |  |  |  |

### workorder

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `workorder.read_all` — View all work orders | ✔ | ✔ |  |  |  |  | ✔ | ✔ |  |  |  |  |  |
| `workorder.manage` — Create and assign work orders | ✔ |  |  |  |  |  | ✔ |  |  |  |  |  |  |
| `workorder.execute` — Execute assigned work orders |  |  |  |  |  |  |  |  |  |  | ✔ | ✔ |  |
| `workorder.review` — Review submitted work orders | ✔ |  |  |  |  |  | ✔ |  |  |  |  |  |  |

### material

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `material.manage` — Manage material records | ✔ |  |  |  |  |  | ✔ |  |  |  |  |  |  |

### issue

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `issue.manage` — Raise and manage project issues | ✔ |  |  |  |  |  | ✔ |  |  |  | ✔ | ✔ |  |

### inspection

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `inspection.read_all` — View all inspections | ✔ | ✔ |  |  |  |  | ✔ | ✔ |  |  |  |  |  |
| `inspection.schedule` — Schedule inspections and manage templates | ✔ |  |  |  |  |  | ✔ |  |  |  |  |  |  |
| `inspection.perform` — Perform inspections and decide results | ✔ |  |  |  |  |  |  | ✔ |  |  |  |  |  |

### defect

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `defect.manage` — Manage defects and corrective actions | ✔ |  |  |  |  |  | ✔ | ✔ |  |  |  |  |  |

### handover

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `handover.manage` — Prepare handover records | ✔ |  |  |  |  |  | ✔ |  |  |  |  |  |  |

### finance

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `finance.read` — View finance data | ✔ | ✔ |  |  |  |  |  |  | ✔ |  |  |  |  |

### invoice

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `invoice.manage` — Create and issue invoices and payment schedules | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |

### payment

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `payment.record` — Record received payments | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |
| `payment.verify` — Verify or reject payments | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |
| `payment.reconcile` — Reconcile payments with bank records | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |

### refund

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `refund.request` — Request refunds and reversals | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |
| `refund.approve` — Approve refunds and reversals | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |

### commission

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `commission.read` — View commission ledger and statements | ✔ | ✔ |  |  |  |  |  |  | ✔ |  |  |  |  |
| `commission.rules` — Configure commission rules | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |
| `commission.review` — Generate and review commission statements | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |

### payout

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `payout.manage` — Record partner payouts and settlements | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |  |

### asset

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `asset.read_all` — View asset register | ✔ | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |
| `asset.manage` — Register and edit assets | ✔ |  |  |  |  |  |  |  |  | ✔ |  |  |  |

### contract

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `contract.read_all` — View maintenance contracts | ✔ | ✔ |  |  |  |  |  |  | ✔ | ✔ |  |  |  |
| `contract.manage` — Manage maintenance contracts and renewals | ✔ |  |  |  |  |  |  |  |  | ✔ |  |  |  |

### service

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `service.read_all` — View all service cases | ✔ | ✔ |  |  |  |  |  |  |  | ✔ |  |  |  |
| `service.create` — Create service requests | ✔ |  | ✔ | ✔ |  |  |  |  |  | ✔ |  |  | ✔ |
| `service.assign` — Assign service cases and schedule visits | ✔ |  |  |  |  |  |  |  |  | ✔ |  |  |  |
| `service.execute` — Work on assigned service cases |  |  |  |  |  |  |  |  |  |  | ✔ | ✔ |  |

### portal

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `portal.customer` — Customer self-service portal |  |  |  |  |  |  |  |  |  |  |  |  | ✔ |

### document

| Permission | `super_admin` | `executive` | `sales_manager` | `sales_rep` | `surveyor` | `estimator` | `project_manager` | `qa_inspector` | `finance_manager` | `service_manager` | `partner_admin` | `partner_technician` | `customer` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `document.upload` — Upload documents to visible records | ✔ |  | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |

## Record-level isolation (in addition to permissions)

- **Partner users** see only records linked to their own partner company (proposals, projects, work orders, statements, payouts). Customer identity is withheld from invited partners until they are selected.
- **Customers** see only their own accounts, quotations sent to them, their projects, payments, assets and service cases. Cost, margin and internal notes are stripped server-side.
- **Sales representatives** without `*.read_all` see only records they own.
- **Technicians** can act only on work orders and visits they are assigned to.
- Partner bank details require `partner.view_bank`.

