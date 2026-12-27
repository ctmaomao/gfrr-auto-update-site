import { createHash } from 'node:crypto';

// ACLED credentials are allowed in exactly one workflow, bound to its reviewed bytes
// (LF-normalized). No substring-only exemptions; any workflow edit requires a new
// independent policy review and digest update. The one-use diagnostic exceptions of
// ADR-0051/0052/0054 were spent and removed on 2026-12-27.
// ADR-0055: only the separately reviewed weekly/initial automatic workflow.
// Its permanent pre-login claims and exact bounds cannot be transferred to any other workflow.
export const AUTO_WORKFLOW_PATH = '.github/workflows/acled-auto-update.yml';
export const AUTO_WORKFLOW_SHA256 = '205d1728a11ba7ed2bb859aea4031b77f033ea95b8005f66bca39b4863b59088';
// ADR-0056: exact Mon pair / Wed+Fri weekly-only cadence, not arbitrary schedules.
// The original digest remains an explicit rollback-compatible lower-frequency
// version at the SAME path; both use the SAME permanent Monday/initial claims.
// It grants no extra slot or caller. Any other bytes still need policy review.
export const SPLIT_AUTO_WORKFLOW_SHA256 = '5a281ebbe63b9f71105a56a698536f7abfac66d1f9c67b063f80749530b291d7';
export function isReviewedAcledAuthWorkflow(file, text) {
  if (file !== AUTO_WORKFLOW_PATH || typeof text !== 'string') return false;
  const digest = createHash('sha256').update(text.replace(/\r\n/gu, '\n')).digest('hex');
  return digest === AUTO_WORKFLOW_SHA256 || digest === SPLIT_AUTO_WORKFLOW_SHA256;
}
