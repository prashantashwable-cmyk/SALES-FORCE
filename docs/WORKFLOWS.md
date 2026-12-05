# Workflow configuration

Every business object with a lifecycle has a state machine in `packages/shared/src/workflows.ts`. The same definition is used by the API (which enforces it) and the web app (which only displays the transitions the server says are available to the current user). This file is generated from that definition.

- A transition is allowed only from the listed states, only for users holding one of the listed permissions, and only with the required inputs (`reason`, `comment`).
- *(system)* transitions cannot be triggered through the generic transition endpoint. They happen as a side effect of a dedicated, validated action — for example a payment becomes *verified* only through `POST /api/payments/:id/verify`, which also allocates it and accrues commission.
- Every transition writes an audit entry (old and new status, actor, reason) and a status-change activity on the record timeline. Dedicated business actions also emit workflow events (outbox table) that the automation rules react to.

## Configurable rules (no code change needed)

| What | Where |
|---|---|
| Tax rates, discount-before/after-tax | Business settings → Tax |
| Quotation approval thresholds (discount, margin, value, advance) | Business settings → Quotation approval thresholds |
| Approval chains (which roles approve which request type, in order) | Business settings → Approval routing |
| Project phases, closure requirements, safety checklist, required photos | Business settings → Project templates |
| Partner eligibility (required documents, coverage) | Business settings → Partner eligibility |
| Commission rates | Commission rules (draft → approval → active; never edited once active) |
| SLAs, reminders and escalations | Business settings → Service levels; Administration → Automation rules |
| Working days and holidays | Business settings → Business calendar |
| Picklists (lead sources, categories, lost reasons…) | Business settings → Picklists |
| Inspection checklists | Inspection templates |

## State machines

### lead

States: new → contacted → qualified → survey_required → survey_completed → quotation_in_progress → quotation_sent → negotiation → won → lost → on_hold

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Mark Contacted | new | contacted | lead.update_own, lead.update_all |  |
| Qualify & Convert | new, contacted | qualified | lead.update_own, lead.update_all |  |
| Survey Requested *(system)* | qualified, survey_completed, quotation_in_progress | survey_required | survey.request |  |
| Survey Completed *(system)* | survey_required | survey_completed | survey.review |  |
| Quotation Started *(system)* | qualified, survey_completed, survey_required | quotation_in_progress | quotation.create |  |
| Quotation Sent *(system)* | quotation_in_progress, negotiation, survey_completed, qualified | quotation_sent | quotation.send |  |
| Start Negotiation | quotation_sent | negotiation | lead.update_own, lead.update_all |  |
| Won *(system)* | quotation_sent, negotiation | won | quotation.record_decision |  |
| Mark Lost | new, contacted, qualified, survey_required, survey_completed, quotation_in_progress, quotation_sent, negotiation, on_hold | lost | lead.update_own, lead.update_all | reason |
| Put On Hold | new, contacted, qualified, survey_required, survey_completed, quotation_in_progress, quotation_sent, negotiation | on_hold | lead.update_own, lead.update_all | reason |
| Resume | on_hold | contacted | lead.update_own, lead.update_all |  |

### survey

States: scheduled → in_progress → submitted → under_review → approved → rejected → resurvey_required

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Start Survey | scheduled | in_progress | survey.perform |  |
| Submit Report *(system)* | in_progress | submitted | survey.perform |  |
| Begin Review | submitted | under_review | survey.review |  |
| Approve Survey | under_review | approved | survey.review | comment |
| Reject | under_review | rejected | survey.review | reason |
| Require Re-survey | under_review, submitted | resurvey_required | survey.review, survey.perform | reason |
| Reschedule | resurvey_required | scheduled | survey.schedule |  |

### quotation

States: draft → under_review → approval_pending → approved → sent → viewed → negotiation → accepted → rejected → expired → superseded

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Submit for Review *(system)* | draft | under_review | quotation.submit |  |
| Complete Review *(system)* | under_review | approved | quotation.review |  |
| Request Changes *(system)* | under_review, approval_pending | draft | quotation.review | reason |
| Send to Customer *(system)* | approved | sent | quotation.send |  |
| Viewed *(system)* | sent | viewed | portal.customer |  |
| Negotiation | sent, viewed | negotiation | quotation.send, quotation.record_decision |  |
| Record Acceptance *(system)* | sent, viewed, negotiation | accepted | quotation.record_decision, portal.customer |  |
| Record Rejection *(system)* | sent, viewed, negotiation | rejected | quotation.record_decision, portal.customer | reason |
| Expire *(system)* | draft, under_review, approval_pending, approved, sent, viewed, negotiation | expired | quotation.review |  |

### partner

States: application_submitted → document_review → verification_pending → more_info_required → approved → rejected → active → suspended

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Start Document Review | application_submitted | document_review | partner.onboard, partner.verify |  |
| Send for Verification | document_review | verification_pending | partner.onboard, partner.verify |  |
| Request More Information | document_review, verification_pending | more_info_required | partner.onboard, partner.verify | reason |
| Resubmit | more_info_required | document_review | partner.onboard, partner_portal.profile |  |
| Approve Verification *(system)* | verification_pending | approved | partner.verify | comment |
| Reject | document_review, verification_pending | rejected | partner.verify | reason |
| Activate *(system)* | approved | active | partner.verify |  |
| Suspend | active, approved | suspended | partner.suspend | reason |
| Reactivate *(system)* | suspended | active | partner.suspend | comment |

### partner_proposal

States: invited → declined → submitted → shortlisted → selection_pending → selected → unsuccessful → withdrawn → expired

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Decline Invitation *(system)* | invited | declined | partner_portal.proposals | reason |
| Submit Proposal *(system)* | invited | submitted | partner_portal.proposals |  |
| Shortlist | submitted | shortlisted | proposal.select |  |
| Mark Unsuccessful | submitted, shortlisted | unsuccessful | proposal.select | reason |
| Withdraw *(system)* | invited, submitted, shortlisted | withdrawn | partner_portal.proposals | reason |
| Request Selection Approval *(system)* | shortlisted, submitted | selection_pending | proposal.select |  |
| Selected *(system)* | selection_pending | selected | approvals.decide |  |
| Selection Rejected *(system)* | selection_pending | shortlisted | approvals.decide |  |
| Expire *(system)* | invited | expired | proposal.invite |  |

### project

States: draft → confirmed → planning → site_readiness → procurement → ready_for_installation → installation_in_progress → qa_pending → handover_pending → completed → closed → on_hold → cancelled

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Confirm Order | draft | confirmed | project.manage |  |
| Start Planning | confirmed | planning | project.manage |  |
| Site Readiness | planning | site_readiness | project.manage |  |
| Start Procurement | site_readiness | procurement | project.manage |  |
| Ready for Installation | procurement | ready_for_installation | project.manage |  |
| Start Installation | ready_for_installation | installation_in_progress | project.manage |  |
| Request QA | installation_in_progress | qa_pending | project.manage |  |
| QA Cleared → Handover | qa_pending | handover_pending | project.manage |  |
| Mark Completed | handover_pending | completed | project.manage |  |
| Close Project *(system)* | completed | closed | project.close |  |
| Put On Hold | confirmed, planning, site_readiness, procurement, ready_for_installation, installation_in_progress, qa_pending, handover_pending | on_hold | project.manage | reason |
| Resume *(system)* | on_hold | planning | project.manage |  |
| Cancel Project | draft, confirmed, planning, site_readiness, procurement, on_hold | cancelled | project.close | reason |

### work_order

States: not_started → assigned → in_progress → blocked → submitted_for_review → approved → rework_required → completed

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Start Work | assigned, rework_required | in_progress | workorder.execute |  |
| Report Blocker | in_progress | blocked | workorder.execute, workorder.manage | reason |
| Resume Work | blocked | in_progress | workorder.execute, workorder.manage |  |
| Submit for Review *(system)* | in_progress | submitted_for_review | workorder.execute |  |
| Approve *(system)* | submitted_for_review | approved | workorder.review |  |
| Request Rework *(system)* | submitted_for_review | rework_required | workorder.review | reason |
| Mark Completed | approved | completed | workorder.review, workorder.manage |  |

### inspection

States: scheduled → in_progress → passed → failed → cancelled

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Start Inspection | scheduled | in_progress | inspection.perform |  |
| Pass *(system)* | in_progress | passed | inspection.perform |  |
| Fail *(system)* | in_progress | failed | inspection.perform |  |
| Cancel | scheduled, in_progress | cancelled | inspection.schedule | reason |

### defect

States: open → assigned → correction_in_progress → submitted_for_reinspection → verified → rejected → closed

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Assign *(system)* | open | assigned | defect.manage |  |
| Start Correction | assigned, rejected | correction_in_progress | defect.manage, workorder.execute |  |
| Submit for Reinspection | correction_in_progress | submitted_for_reinspection | defect.manage, workorder.execute | comment |
| Verify Correction | submitted_for_reinspection | verified | inspection.perform | comment |
| Reject Correction | submitted_for_reinspection | rejected | inspection.perform | reason |
| Close | verified | closed | defect.manage, inspection.perform |  |

### payment_schedule

States: pending → due → partially_paid → paid → overdue → disputed → reversed

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Mark Disputed | due, partially_paid, overdue, paid | disputed | payment.verify | reason |
| Resolve Dispute *(system)* | disputed | due | payment.verify | comment |

### payment

States: pending_verification → verified → rejected → reversed

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Verify Payment *(system)* | pending_verification | verified | payment.verify |  |
| Reject Payment *(system)* | pending_verification | rejected | payment.verify | reason |
| Reverse *(system)* | verified | reversed | refund.approve | reason |

### commission_statement

States: draft → under_review → approved → payable → paid → disputed → cancelled

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Submit for Review *(system)* | draft | under_review | commission.review |  |
| Approved *(system)* | under_review | approved | approvals.decide |  |
| Make Payable *(system)* | approved | payable | commission.review |  |
| Mark Paid *(system)* | payable | paid | payout.manage |  |
| Dispute *(system)* | under_review, approved, payable | disputed | commission.review, partner_portal.finance | reason |
| Resolve Dispute *(system)* | disputed | under_review | commission.review | comment |
| Cancel Statement *(system)* | draft, under_review, disputed | cancelled | commission.review | reason |

### service_case

States: new → assigned → accepted → in_progress → waiting_for_parts → resolved → customer_confirmation → closed → reopened

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Assign *(system)* | new, reopened | assigned | service.assign |  |
| Accept | assigned | accepted | service.execute, service.assign |  |
| Start Work | accepted | in_progress | service.execute, service.assign |  |
| Waiting for Parts | in_progress | waiting_for_parts | service.execute, service.assign | reason |
| Parts Received | waiting_for_parts | in_progress | service.execute, service.assign |  |
| Resolve *(system)* | in_progress | resolved | service.execute, service.assign | comment |
| Request Customer Confirmation | resolved | customer_confirmation | service.assign, service.execute |  |
| Confirm & Close *(system)* | customer_confirmation, resolved | closed | portal.customer, service.assign |  |
| Reopen | customer_confirmation, resolved, closed | reopened | portal.customer, service.assign | reason |

### maintenance_contract

States: draft → active → expiring → expired → renewed → cancelled

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|
| Activate | draft | active | contract.manage |  |
| Mark Expiring *(system)* | active | expiring | contract.manage |  |
| Expire *(system)* | active, expiring | expired | contract.manage |  |
| Renewed *(system)* | active, expiring, expired | renewed | contract.manage |  |
| Cancel | draft, active, expiring | cancelled | contract.manage | reason |

### task

States: open → in_progress → done → cancelled

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|

### approval_request

States: pending → approved → rejected → cancelled

| Action | From | To | Permissions | Requires |
|---|---|---|---|---|

