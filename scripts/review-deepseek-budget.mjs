import fs from 'node:fs';
import { createGithubLedger, POLICY, POLICY_DIGEST, prepareBootstrapLedger, verifyBudgetStatus } from './lib/deepseek-budget.mjs';

// Public diagnostics are a finite vocabulary, never arbitrary exception text.
const PUBLIC_REASONS = new Set(['eligible_snapshot_only', 'deepseek_count_weekly_limit', 'deepseek_count_automatic_disabled',
  'deepseek_count_context_unverified', 'deepseek_count_clock_unknown', 'deepseek_count_store_unverified', ...[
  'balance_unavailable', 'billing_unknown', 'bootstrap_unproven',
  'clock_rollback', 'clock_unknown', 'contention', 'contract_hold', 'credentials_missing', 'currency_unknown',
  'history_changed', 'history_rollback', 'history_unproven', 'invalid_ledger', 'invalid_request',
  'key_mismatch', 'key_missing', 'ledger_full', 'model_changed', 'price_policy_unknown', 'price_review_required',
  'private_snapshot_unproven', 'private_store_hold', 'project_limit', 'provider_unknown', 'receipt_mismatch',
  'receipt_pending', 'receipt_unknown', 'request_changed', 'response_too_large', 'session_stopped',
  'store_unavailable', 'transport_unknown', 'uninitialized', 'unproven_write_parent',
  'write_uncertain', 'wrong_repository', 'status_unavailable'
].map(code => `deepseek_budget_${code}`)]);
const publicReason = reason => PUBLIC_REASONS.has(reason) ? reason : 'deepseek_budget_status_unavailable';

function reportPreflight(disposition, reason) {
  reason = publicReason(reason);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,
    `budget_eligible=${disposition === 'eligible'}\nbudget_disposition=${disposition}\nbudget_reason=${reason}\n`);
  const message = `DeepSeek budget preflight: ${disposition}; reason=${reason}; no provider call and no ledger write.`;
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
  console.log(message);
}

// Read-only by default. This CLI never initializes a ledger, changes a price
// review, reads a provider key, calls DeepSeek, or sends a generation request.
async function main() {
  const args = process.argv.slice(2);
  const env = process.env;
  if (env.DEEPSEEK_BUDGET_SELECTION !== undefined && !['weekly-count-v1', 'monthly'].includes(env.DEEPSEEK_BUDGET_SELECTION)) {
    throw new Error('deepseek_budget_invalid_request');
  }
  if (args[0]?.startsWith('--prepare-') && env.GITHUB_ACTIONS === 'true') throw new Error('deepseek_budget_private_snapshot_unproven');
  if (args.length === 1 && args[0] === '--plan') {
    console.log(JSON.stringify({ operation: 'offline_plan', providerCalls: 0, writes: 0,
      policy: POLICY, policyDigest: POLICY_DIGEST,
      requires: ['reviewed historical bootstrap', 'pinned genesis SHA', 'current reviewed price digest', 'CNY account verified at paid admission'],
      limitation: 'A snapshot is not a reservation; runtime reserves atomically before every paid request.' }, null, 2));
    return;
  }
  if (args.length === 4 && args[0] === '--prepare-bootstrap' && args[2] === '--approved-record-digest') {
    const prepared = JSON.parse(fs.readFileSync(args[1], 'utf8'));
    const ledger = prepareBootstrapLedger({ ...prepared, approvedRecordDigest: args[3] });
    console.log(JSON.stringify({ operation: 'offline_bootstrap_plan', providerCalls: 0, writes: 0, ledger }, null, 2));
    return;
  }
  const allowPausedMonthly = args.length === 2 && args[0] === '--require-eligible'
    && args[1] === '--allow-uninitialized-monthly-skip';
  const requireEligible = (args.length === 1 && args[0] === '--require-eligible') || allowPausedMonthly;
  if (args.length && !requireEligible) throw new Error('deepseek_budget_invalid_request');
  // ADR-0109: only this explicitly opted-in automatic Macro path can report the
  // known intentional pause. Do not catch budget errors and relabel them skips:
  // missing credentials, partial/malformed config, manual runs and every
  // failure after a ledger read retain the existing nonzero exit status.
  if (env.DEEPSEEK_BUDGET_SELECTION === 'weekly-count-v1') {
    const { createWeeklyCountGate } = await import('./lib/deepseek-weekly-count.mjs');
    const reason = await createWeeklyCountGate({ env }).status();
    reportPreflight(reason === 'eligible_snapshot_only' ? 'eligible' : 'expected_skip', reason);
    return;
  }
  if (allowPausedMonthly && env.GITHUB_ACTIONS === 'true'
    && env.GITHUB_REPOSITORY === 'ctmaomao/gfrr-auto-update-site'
    && env.GITHUB_EVENT_NAME === 'workflow_run' && env.GITHUB_REF === 'refs/heads/main'
    && env.GITHUB_WORKFLOW_REF === 'ctmaomao/gfrr-auto-update-site/.github/workflows/macro-risk-editorial-refresh.yml@refs/heads/main'
    && env.DEEPSEEK_BUDGET_SELECTION === 'monthly'
    && env.DEEPSEEK_BUDGET_CONSUMER === 'macro-editorial'
    && env.DEEPSEEK_BUDGET_GITHUB_TOKEN
    && !env.DEEPSEEK_BUDGET_GENESIS_SHA && !env.DEEPSEEK_BUDGET_PRICE_REVIEW_SHA256) {
    reportPreflight('expected_skip', 'deepseek_budget_uninitialized');
    return;
  }
  const result = await verifyBudgetStatus({
    store: createGithubLedger({ token: process.env.DEEPSEEK_BUDGET_GITHUB_TOKEN, genesisSha: process.env.DEEPSEEK_BUDGET_GENESIS_SHA }),
    approvedReviewDigest: process.env.DEEPSEEK_BUDGET_PRICE_REVIEW_SHA256
  });
  console.log(JSON.stringify({ admission: result.admission === 'eligible_snapshot_only' ? 'eligible_snapshot_only' : 'hold' }));
  if (requireEligible && result.admission !== 'eligible_snapshot_only') throw new Error(result.admission);
  reportPreflight(result.admission === 'eligible_snapshot_only' ? 'eligible' : 'hold', result.admission);
}

main().catch(error => {
  const safeCode = publicReason(error?.budgetCode || error?.message);
  reportPreflight('failure', safeCode);
  console.error(`DeepSeek budget HOLD: ${safeCode}; no provider call and no ledger write.`);
  process.exitCode = 1;
});
