-- Integrity controls enforced in the database, independent of application code.
-- (TRUNCATE is unaffected so test suites can reset; it requires table ownership.)

-- 1. Append-only history tables: no UPDATE or DELETE ever.
CREATE OR REPLACE FUNCTION aiec_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only: % is not permitted', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint
CREATE TRIGGER approval_decisions_append_only BEFORE UPDATE OR DELETE ON approval_decisions FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint
CREATE TRIGGER partner_verifications_append_only BEFORE UPDATE OR DELETE ON partner_verifications FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint
CREATE TRIGGER settings_history_append_only BEFORE UPDATE OR DELETE ON settings_history FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint
CREATE TRIGGER payment_allocations_append_only BEFORE UPDATE OR DELETE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint
CREATE TRIGGER payment_reconciliations_append_only BEFORE UPDATE OR DELETE ON payment_reconciliations FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint

-- 2. Commission ledger: financial columns are immutable; rows are never deleted.
CREATE OR REPLACE FUNCTION aiec_commission_ledger_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Commission ledger entries cannot be deleted; post a reversal instead' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
     OR NEW.basis_amount IS DISTINCT FROM OLD.basis_amount OR NEW.rate_bps IS DISTINCT FROM OLD.rate_bps
     OR NEW.calc_snapshot IS DISTINCT FROM OLD.calc_snapshot OR NEW.entry_type IS DISTINCT FROM OLD.entry_type
     OR NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.partner_id IS DISTINCT FROM OLD.partner_id
     OR NEW.rule_id IS DISTINCT FROM OLD.rule_id OR NEW.trigger_type IS DISTINCT FROM OLD.trigger_type
     OR NEW.trigger_id IS DISTINCT FROM OLD.trigger_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Commission ledger amounts are immutable; post an adjustment instead' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER commission_ledger_guard BEFORE UPDATE OR DELETE ON commission_ledger FOR EACH ROW EXECUTE FUNCTION aiec_commission_ledger_guard();
--> statement-breakpoint

-- 3. Payments: never deleted; posted facts (amount, reference, project, date, method) immutable.
CREATE OR REPLACE FUNCTION aiec_payments_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payments cannot be deleted; record a reversal instead' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.transaction_ref IS DISTINCT FROM OLD.transaction_ref
     OR NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.payment_date IS DISTINCT FROM OLD.payment_date
     OR NEW.method IS DISTINCT FROM OLD.method OR NEW.reversal_of_id IS DISTINCT FROM OLD.reversal_of_id
     OR NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'Posted payment details are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('rejected', 'reversed') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Payment in final status % cannot change status', OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payments_guard BEFORE UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION aiec_payments_guard();
--> statement-breakpoint
ALTER TABLE payments ADD CONSTRAINT payments_amount_sign_chk CHECK ((reversal_of_id IS NULL AND amount > 0) OR (reversal_of_id IS NOT NULL AND amount < 0));
--> statement-breakpoint
CREATE TRIGGER refunds_no_delete BEFORE DELETE ON refunds FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint
CREATE TRIGGER invoices_no_delete BEFORE DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint
CREATE TRIGGER partner_payouts_no_delete BEFORE DELETE ON partner_payouts FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint
CREATE TRIGGER commission_statements_no_delete BEFORE DELETE ON commission_statements FOR EACH ROW EXECUTE FUNCTION aiec_block_mutation();
--> statement-breakpoint

-- 4. Active commission rules cannot have their terms edited (retire and create a new rule).
CREATE OR REPLACE FUNCTION aiec_commission_rule_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Only draft commission rules can be deleted' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' AND (
       NEW.type IS DISTINCT FROM OLD.type OR NEW.basis IS DISTINCT FROM OLD.basis OR NEW.rate_bps IS DISTINCT FROM OLD.rate_bps
    OR NEW.fixed_amount IS DISTINCT FROM OLD.fixed_amount OR NEW.milestone_rates IS DISTINCT FROM OLD.milestone_rates
    OR NEW.basis_excludes_tax IS DISTINCT FROM OLD.basis_excludes_tax OR NEW.tax_rate_bps IS DISTINCT FROM OLD.tax_rate_bps
    OR NEW.partner_id IS DISTINCT FROM OLD.partner_id OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.effective_from IS DISTINCT FROM OLD.effective_from OR NEW.fixed_trigger IS DISTINCT FROM OLD.fixed_trigger) THEN
    RAISE EXCEPTION 'Terms of an active or retired commission rule are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'retired' AND NEW.status <> 'retired' THEN
    RAISE EXCEPTION 'A retired commission rule cannot be reactivated' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER commission_rules_guard BEFORE UPDATE OR DELETE ON commission_rules FOR EACH ROW EXECUTE FUNCTION aiec_commission_rule_guard();
--> statement-breakpoint

-- 5. Quotation versions are locked once submitted: commercial content and items become immutable.
CREATE OR REPLACE FUNCTION aiec_quotation_version_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Quotation versions cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.locked_at IS NOT NULL AND (
       NEW.specs IS DISTINCT FROM OLD.specs OR NEW.terms IS DISTINCT FROM OLD.terms
    OR NEW.payment_schedule IS DISTINCT FROM OLD.payment_schedule OR NEW.header_discount IS DISTINCT FROM OLD.header_discount
    OR NEW.subtotal IS DISTINCT FROM OLD.subtotal OR NEW.tax_total IS DISTINCT FROM OLD.tax_total
    OR NEW.grand_total IS DISTINCT FROM OLD.grand_total OR NEW.cost_total IS DISTINCT FROM OLD.cost_total
    OR NEW.discount_mode IS DISTINCT FROM OLD.discount_mode OR NEW.locked_at IS DISTINCT FROM OLD.locked_at) THEN
    RAISE EXCEPTION 'Quotation version % is locked; create a revision instead', OLD.version_no USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER quotation_versions_guard BEFORE UPDATE OR DELETE ON quotation_versions FOR EACH ROW EXECUTE FUNCTION aiec_quotation_version_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION aiec_quotation_items_guard() RETURNS trigger AS $$
DECLARE locked timestamptz;
BEGIN
  SELECT locked_at INTO locked FROM quotation_versions WHERE id = COALESCE(NEW.version_id, OLD.version_id);
  IF locked IS NOT NULL THEN
    RAISE EXCEPTION 'Items of a locked quotation version cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER quotation_items_guard BEFORE INSERT OR UPDATE OR DELETE ON quotation_items FOR EACH ROW EXECUTE FUNCTION aiec_quotation_items_guard();
--> statement-breakpoint

-- 6. Evidence cannot be silently re-pointed to another record.
CREATE OR REPLACE FUNCTION aiec_evidence_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Evidence records cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.work_order_id IS DISTINCT FROM OLD.work_order_id
     OR NEW.document_id IS DISTINCT FROM OLD.document_id OR NEW.sha256 IS DISTINCT FROM OLD.sha256 THEN
    RAISE EXCEPTION 'Evidence cannot be moved to another record' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER installation_evidence_guard BEFORE UPDATE OR DELETE ON installation_evidence FOR EACH ROW EXECUTE FUNCTION aiec_evidence_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION aiec_document_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.record_type IS DISTINCT FROM OLD.record_type OR NEW.record_id IS DISTINCT FROM OLD.record_id
     OR NEW.storage_key IS DISTINCT FROM OLD.storage_key OR NEW.sha256 IS DISTINCT FROM OLD.sha256 THEN
    RAISE EXCEPTION 'A document cannot be moved to another record or have its file replaced; upload a new version' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER documents_guard BEFORE UPDATE ON documents FOR EACH ROW EXECUTE FUNCTION aiec_document_guard();
--> statement-breakpoint

-- 7. Convenience view: quotation approval history (approval_requests/decisions filtered to quotations).
CREATE VIEW quotation_approvals AS
SELECT d.id, r.record_id AS quotation_id, r.id AS approval_request_id, r.number AS approval_number,
       r.reasons, d.level, d.role, d.decision, d.comment, d.decided_by, d.decided_at
FROM approval_requests r JOIN approval_decisions d ON d.approval_request_id = r.id
WHERE r.record_type = 'quotation';
--> statement-breakpoint

-- 8. Helpful sanity checks.
ALTER TABLE payment_schedules ADD CONSTRAINT payment_schedules_amount_chk CHECK (amount_due >= 0 AND percentage_bps BETWEEN 0 AND 10000);
--> statement-breakpoint
ALTER TABLE quotation_items ADD CONSTRAINT quotation_items_qty_chk CHECK (qty >= 0 AND unit_price >= 0 AND line_discount >= 0);
--> statement-breakpoint
ALTER TABLE leads ADD CONSTRAINT leads_lost_reason_chk CHECK (status <> 'lost' OR (lost_reason IS NOT NULL AND length(trim(lost_reason)) > 0));
--> statement-breakpoint
ALTER TABLE project_tasks ADD CONSTRAINT project_tasks_criteria_chk CHECK (length(trim(completion_criteria)) > 0);
--> statement-breakpoint
ALTER TABLE work_orders ADD CONSTRAINT work_orders_criteria_chk CHECK (length(trim(completion_criteria)) > 0);
