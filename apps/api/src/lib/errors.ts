export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Authentication required') => new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have permission to perform this action') => new AppError(403, 'forbidden', message);
export const notFound = (what = 'Record') => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (message: string, details?: unknown) => new AppError(409, 'conflict', message, details);
/** A business rule prevents the action (e.g. a gate is not satisfied). */
export const ruleViolation = (message: string, details?: unknown) => new AppError(422, 'rule_violation', message, details);

/** Map well-known Postgres errors to user-facing errors. */
export function fromPgError(e: any): AppError | null {
  const err = e?.cause?.code ? e.cause : e;
  if (!err || typeof err.code !== 'string') return null;
  if (err.code === '23505') return conflict(duplicateMessage(err.constraint), { constraint: err.constraint });
  if (err.code === '23503') return badRequest('A referenced record does not exist', { constraint: err.constraint });
  if (err.code === '23514') return ruleViolation('The data violates a business constraint', { constraint: err.constraint });
  if (err.code === '42501') return new AppError(403, 'immutable', err.message);
  if (err.code === '22P02') return badRequest('Invalid identifier or value');
  return null;
}

function duplicateMessage(constraint?: string) {
  if (!constraint) return 'Duplicate record';
  if (constraint.includes('payments_txn_ref')) return 'A payment with this transaction reference has already been recorded';
  if (constraint.includes('users_org_email')) return 'A user with this email already exists';
  if (constraint.includes('partner_proposals_opp_partner')) return 'This partner has already been invited for this opportunity';
  if (constraint.includes('approval_one_pending')) return 'An approval request is already pending for this record';
  if (constraint.includes('projects_quotation')) return 'A project already exists for this quotation';
  if (constraint.includes('installation_evidence_doc') || constraint.includes('survey_evidence_doc')) return 'This file is already attached as evidence';
  return `Duplicate record (${constraint})`;
}
