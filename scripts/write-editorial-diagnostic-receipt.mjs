import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { safeProviderDiagnostics } from './lib/editorial-safe-diagnostics.mjs';

const PREFIXES = { macro: 'manual-artifacts/macro-risk-editorial', bubble: 'manual-artifacts/bubble-watch-weekly-editorial' };
const FILES = { news: 'news-discovery-latest.json', input: 'editorial-input-latest.json', output: 'deepseek-output-latest.json', failure: 'deepseek-failure-latest.json', projection: 'production-projection-latest.json' };
const OUTCOMES = new Set(['success', 'failure', 'cancelled', 'skipped']);
const MAX_BYTES = 2 * 1024 * 1024;
// The runner's own classification of a failed provider step. A failure that
// never got a judged provider response (timeout, transport, a gate refusal or
// a gate rejecting the response) leaves providerDiagnostics empty for Macro.
// Bubble leaves it empty for timeout and a gate rejecting the response, and
// attaches the same fixed transport marker for a transport error and a gate
// refusal. Either way this field is what tells the four apart. Provider
// categories are a fixed list. Gate refusals are
// named by the gates' own constants (fail() in deepseek-budget.mjs and
// deepseek-weekly-count.mjs, several dozen of them), so instead of a copied
// list the shape the runner's classifier already trusts is accepted: lowercase
// ASCII letters and underscores, bounded. Neither can carry draft text.
const PROVIDER_FAILURE_CATEGORIES = new Set(['provider_timeout', 'provider_unavailable', 'provider_transport_error', 'provider_response_envelope_invalid',
  'provider_completion_invalid', 'provider_output_truncated', 'provider_output_contract_invalid', 'invalid_provider_json', 'provider_unknown_error']);
const GATE_FAILURE_CODE = /^deepseek_(?:budget|count)_[a-z_]{1,48}$/u;
const safeFailureCategory = value => typeof value === 'string' && (PROVIDER_FAILURE_CATEGORIES.has(value) || GATE_FAILURE_CODE.test(value)) ? value : 'other';

function safeDirectory(root, relative) {
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if (fs.existsSync(current) && (!fs.lstatSync(current).isDirectory() || fs.lstatSync(current).isSymbolicLink())) throw new Error('unsafe_receipt_directory');
  }
  return current;
}
function inspect(file) {
  if (!fs.existsSync(file)) return { metadata: { state: 'missing', bytes: null, sha256: null }, parsed: null };
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) return { metadata: { state: 'not_read', bytes: null, sha256: null }, parsed: null };
  const bytes = fs.readFileSync(file);
  let parsed = null;
  try { parsed = JSON.parse(bytes.toString('utf8')); } catch { /* No parse errors or input text leave the process. */ }
  return { metadata: { state: 'present', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }, parsed };
}
export function buildEditorialDiagnosticReceipt({ consumer, root = process.cwd(), outcomes = {}, budget = {}, budgetSelection = null }) {
  if (!Object.hasOwn(PREFIXES, consumer)) throw new Error('unknown_editorial_consumer');
  const directory = safeDirectory(root, PREFIXES[consumer]);
  const files = { ...FILES, review: consumer === 'macro' ? 'review-latest.json' : 'quality-review-latest.json' };
  const inspected = Object.fromEntries(Object.entries(files).map(([key, name]) => [key, inspect(path.join(directory, name))]));
  const states = Object.fromEntries(['provider', 'review', 'writer', 'save'].map(key => [key, OUTCOMES.has(outcomes[key]) ? outcomes[key] : 'unknown']));
  const review = inspected.review.parsed;
  const privateClaim = consumer === 'bubble' && budgetSelection === 'editorial-bubble-receipt-20261112-v1';
  const expectedReasons = budgetSelection === 'weekly-count-v1'
    ? ['deepseek_count_weekly_limit', 'deepseek_count_automatic_disabled']
    : consumer === 'macro' ? ['deepseek_budget_uninitialized'] : [];
  return {
    schemaVersion: 'editorial-safe-diagnostic-receipt-v1', consumer,
    rawTextRetained: false, replayPossibleFromReceipt: false,
    // This is a step receipt, not verification of remote save or live deployment.
    repositorySaveVerified: false, livePublicationVerified: false,
    stepOutcomes: states,
    budgetPreflight: {
      outcome: OUTCOMES.has(budget.outcome) ? budget.outcome : 'unknown',
      disposition: ['eligible', 'hold', 'failure', 'expected_skip'].includes(budget.disposition) ? budget.disposition : 'unknown',
      reason: ['eligible_snapshot_only', 'deepseek_budget_uninitialized', 'deepseek_count_weekly_limit', 'deepseek_count_automatic_disabled',
        'deepseek_count_context_unverified', 'deepseek_count_clock_unknown', 'deepseek_count_store_unverified'
      ].includes(budget.reason) ? budget.reason : 'unknown',
      skipVerification: OUTCOMES.has(budget.skipVerification) ? budget.skipVerification : 'unknown',
      // Unknown/missing/failure receipts never assert an intentional skip.
      expectedSkip: budget.outcome === 'success'
        && budget.disposition === 'expected_skip' && expectedReasons.includes(budget.reason)
        && budget.skipVerification === 'success' && Object.values(inspected).every(file => file.metadata.state === 'missing')
        && Object.values(states).every(value => value === 'skipped')
    },
    files: Object.fromEntries(Object.entries(inspected).map(([key, value]) => [key, privateClaim
      ? { state: value.metadata.state, bytes: null, sha256: null } : value.metadata])),
    qualityReview: {
      status: ['pass', 'warn', 'fail'].includes(review?.status) ? review.status : 'unknown',
      blockerCount: Array.isArray(review?.blockers) ? Math.min(review.blockers.length, 1000) : null,
      warningCount: Array.isArray(review?.warnings) ? Math.min(review.warnings.length, 1000) : null
    },
    // Booleans only: whether the one bounded rewrite request was sent to the
    // provider, and whether it came back to be judged. A rewrite the weekly gate
    // refused was never sent, so both stay false.
    repair: privateClaim ? null : { attempted: inspected.failure.parsed?.requestDiagnostics?.repair?.attempted === true,
      completed: inspected.failure.parsed?.requestDiagnostics?.repair?.completed === true },
    providerDiagnostics: privateClaim ? null : safeProviderDiagnostics(inspected.failure.parsed?.requestDiagnostics?.response, null),
    // null when no failure file was read or its content is not an object
    // (files.failure.state says whether one was present); 'other' for anything
    // outside the two forms above, which includes a JSON array.
    failureCategory: privateClaim || !inspected.failure.parsed || typeof inspected.failure.parsed !== 'object' ? null
      : safeFailureCategory(inspected.failure.parsed.failureClassification?.category)
  };
}
function main() {
  if (process.argv.length !== 4 || process.argv[2] !== '--consumer') throw new Error('invalid_receipt_arguments');
  const consumer = process.argv[3];
  const outcomes = Object.fromEntries(['provider', 'review', 'writer', 'save'].map(key => [key, process.env[`EDITORIAL_${key.toUpperCase()}_OUTCOME`]]));
  const budget = Object.fromEntries(['outcome', 'disposition', 'reason'].map(key => [key, process.env[`EDITORIAL_BUDGET_${key.toUpperCase()}`]]));
  budget.skipVerification = process.env.EDITORIAL_BUDGET_SKIP_VERIFICATION;
  const receipt = buildEditorialDiagnosticReceipt({ consumer, outcomes, budget, budgetSelection: process.env.DEEPSEEK_BUDGET_SELECTION });
  const directory = safeDirectory(process.cwd(), PREFIXES[consumer]);
  fs.mkdirSync(directory, { recursive: true });
  const destination = path.join(directory, 'safe-diagnostic-receipt.json');
  if (fs.existsSync(destination) && (!fs.lstatSync(destination).isFile() || fs.lstatSync(destination).isSymbolicLink())) throw new Error('unsafe_receipt_destination');
  fs.writeFileSync(destination, `${JSON.stringify(receipt, null, 2)}\n`);
  console.log('Editorial diagnostic receipt written; no raw text retained.');
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { main(); } catch { console.error('Editorial diagnostic receipt failed; no raw artifact upload authorized.'); process.exitCode = 1; }
}
