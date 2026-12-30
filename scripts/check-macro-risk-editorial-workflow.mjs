import fs from 'node:fs';

function assert(condition, message) { if (!condition) throw new Error(message); }
function count(text, needle) { return text.split(needle).length - 1; }

const path = '.github/workflows/macro-risk-editorial-refresh.yml';
assert(fs.existsSync(path), 'Macro Risk Editorial Refresh workflow is missing');
const workflow = fs.readFileSync(path, 'utf8');

for (const marker of [
  'name: Macro Risk Editorial Refresh',
  'workflow_run:',
  'types: [completed]',
  'branches: [main]',
  '- Build Daily Radar Data',
  '- Refresh World Order Stress',
  '- Refresh Oil Directional Pressure',
  'node scripts/macro-risk/admit-editorial-refresh.mjs --reserve',
  'environment: external-ai-production-refresh',
  'npm run check:macro-risk-editorial-workflow',
  'npm run collect:macro-risk-editorial-news -- --allow-network',
  'npm run build:macro-risk-editorial-input -- --allow-expected-news-skip',
  'npm run run:macro-risk-editorial-deepseek -- --allow-network',
  'npm run review:macro-risk-editorial',
  'npm run project:macro-risk-editorial',
  'npm run write:macro-risk-editorial --',
  '--source-input manual-artifacts/macro-risk-editorial/editorial-input-latest.json',
  'GITHUB_SHA="$(git rev-parse HEAD)" npm run project:macro-risk-editorial',
  'npm run check:macro-risk-editorial-live -- --require-layer',
  'git add data/radar-data.json',
  'git push origin HEAD:main'
]) assert(workflow.includes(marker), `workflow missing ${marker}`);
assert(workflow.includes('id: build_input'), 'workflow must expose compact-input readiness');
// ADR-0032 replaces only cron/order enforcement; all existing provider, source,
// writer and cost assertions remain and now require durable budget admission.
assert(!/^  schedule:/m.test(workflow) && !workflow.includes('cron:'), 'upstream completion replaces the independent paid cron');
assert(count(workflow, "if: steps.admission.outputs.refresh_allowed == 'true' && steps.build_input.outputs.editorial_ready == 'true'") === 7, 'every provider/review/write step must require budget and editorial readiness');
assert(count(workflow, "editorial_ready == 'true' && steps.editorial_provider.outputs.draft_accepted == 'true'") === 6, 'a run without an accepted draft must not review, project, write or commit');
assert(workflow.includes("if: steps.admission.outputs.refresh_allowed == 'true' && steps.build_input.outputs.editorial_ready == 'false'") && workflow.includes('SKIPPED_NO_CREDIBLE_NEWS'), 'workflow must verify the admitted no-credible-news skip is side-effect free');
for (const name of ['Prepare transient artifact directory', 'Collect near-7-day macro news', 'Build compact editorial evidence pack']) {
  const step = workflow.split(`- name: ${name}`)[1]?.split('\n      - name:')[0];
  assert(step?.includes("if: steps.admission.outputs.refresh_allowed == 'true'"), `${name} requires budget admission`);
}
assert(workflow.indexOf('id: admission') < workflow.indexOf('- name: Collect near-7-day macro news'), 'reserve before any search/provider expense');
assert(workflow.includes('group: gfrr-main-writer-main') && workflow.includes('cancel-in-progress: false'), 'admission shares the serialized main writer lock');
assert(count(workflow, 'npm run run:macro-risk-editorial-deepseek -- --allow-network') === 1, 'workflow must call DeepSeek exactly once');
assert(workflow.includes('DEEPSEEK_API_KEY: ${{ secrets.DEEPSEEK_API_KEY }}'), 'workflow must inject DeepSeek key only at provider step');
assert(count(workflow, 'DEEPSEEK_API_KEY:') === 1, 'DeepSeek key must be scoped to one step');
assert(workflow.includes('acknowledge_cost') && workflow.includes('allow_network'), 'workflow dispatch must require network and cost acknowledgement');
assert(workflow.includes('changed_paths="$(git diff --name-only)"') && workflow.includes('if [ "$changed_paths" != "data/radar-data.json" ]'), 'workflow must protect the production write path');
assert(!fs.existsSync('.github/workflows/external-ai-production-refresh.yml'), 'legacy External AI Production Refresh workflow must be retired');
const pages = fs.readFileSync('.github/workflows/deploy-static-site-to-pages.yml', 'utf8');
assert(pages.includes('- Macro Risk Editorial Refresh'), 'Pages workflow must listen for macro editorial refresh completion');
assert(!pages.includes('- External AI Production Refresh'), 'Pages workflow must not listen for retired external AI refresh');

console.log('Macro risk editorial workflow PASS (upstream completion, durable day/input budget, source-quality skip before provider, fail-closed review/write, protected path, Pages trigger)');

const receiptUploads = workflow.split('\n      - name:').filter(step => step.includes('uses: actions/upload-artifact@'));
assert(receiptUploads.length === 1 && receiptUploads[0].includes("if: always() && steps.diagnostic_receipt.outcome == 'success'") && /path: manual-artifacts\/[a-z-]+\/safe-diagnostic-receipt\.json\n/u.test(receiptUploads[0]) && !/path: \||deepseek-output|deepseek-failure|editorial-input|news-discovery|production-projection|\*\*/u.test(receiptUploads[0]), 'ADR-0103 permits only the exact safe receipt artifact path');

// ADR-0109 adds a narrow pre-network intentional-pause class, not a bypass of
// any existing cost/content/writer assertion above. Independently review this
// additive contract together with the CLI and publication admission tests.
const preflight = workflow.split('- name: Check weekly DeepSeek allowance before discovery')[1]?.split('\n      - name:')[0];
const admission = workflow.split('- name: Admit one refresh for current upstream data')[1]?.split('\n      - name:')[0];
assert(preflight?.includes('id: budget_preflight') && preflight.includes('--require-eligible') && preflight.includes('DEEPSEEK_BUDGET_SELECTION: weekly-count-v1'), 'Macro must check the count-only weekly allowance');
assert(!/continue-on-error:/.test(workflow), 'Macro budget/provider/review/write failures cannot be masked');
assert(admission?.includes("if: steps.budget_preflight.outputs.budget_eligible == 'true'"), 'no day/input reservation before budget eligibility');
assert(workflow.includes('Verify weekly allowance no-op stayed side-effect free') && workflow.includes('test ! -e manual-artifacts/macro-risk-editorial'), 'expected budget skip must verify zero discovery/provider artifacts');
assert(workflow.includes('EDITORIAL_BUDGET_REASON: ${{ steps.budget_preflight.outputs.budget_reason }}'), 'safe receipt must retain budget disposition and reason');
