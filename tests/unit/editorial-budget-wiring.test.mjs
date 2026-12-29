import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { ofrEditorialFixture } from '../fixtures/macro-editorial-ofr.mjs';
import { validateEditorialInput } from '../../scripts/macro-risk/editorial-contract.mjs';
import { validateWeeklyEditorialInput } from '../../scripts/bubble-watch/weekly-editorial-contract.mjs';

const text = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(text(path));
const workflow = name => text(`.github/workflows/${name}.yml`).replaceAll('\r\n', '\n');
const key = 'SYNTHETIC_PRIVATE_KEY';
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:DEEPSEEK|TAVILY|BRAVE|GITHUB_|EXTERNAL_AI)/u.test(name)));

// Every child replaces fetch before importing its entry point. An unexpected
// request is counted and fails locally; no fixture can reach a real provider.
function offlineChild(source, env = {}) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', `
    let networkCalls = 0;
    globalThis.fetch = async () => { networkCalls++; throw new Error('NETWORK_FORBIDDEN'); };
    process.on('exit', () => console.log('NETWORK_CALLS=' + networkCalls));
    ${source}
  `], { encoding: 'utf8', timeout: 15_000, env: { ...cleanEnv(), ...env } });
}

function assertZeroNetwork(result, expectedExit = 0) {
  assert.equal(result.error, undefined);
  assert.equal(result.status, expectedExit, result.stderr + result.stdout);
  assert.match(result.stdout, /NETWORK_CALLS=0\n$/u);
  assert.ok(!(result.stdout + result.stderr).includes(key), 'credentials must not reach diagnostics');
}

function macroInput() {
  // The production input migrated to OFR v2. Keep fixture clocks coherent instead
  // of combining current repository data with a fixed legacy discovery date.
  return ofrEditorialFixture().input;
}

test('both real editorial entry points default to the shared gate and make zero requests without budget configuration', () => {
  for (const [module, method, input, validate] of [
    ['macro-risk/editorial-provider', 'requestEditorial', macroInput(), validateEditorialInput],
    ['bubble-watch/weekly-editorial-provider', 'requestWeeklyEditorial', json('docs/fixtures/bubble-watch-weekly-editorial/sample-input-v1.json'), validateWeeklyEditorialInput]
  ]) {
    const validation = validate(input);
    assert.equal(validation.ok, true, JSON.stringify(validation.errors));
    const result = offlineChild(`
      const { ${method} } = await import('./scripts/${module}.mjs');
      try { await ${method}({ input: ${JSON.stringify(input)}, apiKey: process.env.DEEPSEEK_API_KEY });
        throw new Error('UNEXPECTED_ADMISSION');
      } catch (error) {
        if (!/^deepseek_budget_/u.test(error.budgetCode || '')) throw error;
        console.log(error.budgetCode);
      }
    `, { DEEPSEEK_API_KEY: key });
    assertZeroNetwork(result);
  }
});

test('real article search collectors cannot use supplied keys without free-only admission', () => {
  for (const module of ['macro-risk/collect-editorial-news', 'bubble-watch/collect-weekly-editorial-news']) {
    const result = offlineChild(`
      const assert = (await import('node:assert/strict')).default;
      const { collectProvider } = await import('./scripts/${module}.mjs');
      for (const provider of ['tavily', 'brave']) {
        const result = await collectProvider(provider, [process.env.TAVILY_API_KEY]);
        assert.equal(result.status.status, 'error');
        assert.equal(result.status.successCount, 0);
        assert.equal(result.rows.length, 0);
        assert.equal(result.status.queryRuns.length, 6);
        for (const row of result.status.queryRuns) {
          assert.equal(row.status, 'error');
          assert.match(row.error, provider === 'tavily' ? /^tavily_budget_/u : /^brave_provider_binding_unverified$/u);
        }
      }
    `, { TAVILY_API_KEY: key });
    assertZeroNetwork(result);
  }
});

test('both budget plans are offline and status commands fail closed with no credentials; the Brave tool has no ledger mode', () => {
  // The Brave project ledger was removed on 2026-12-06: its review tool only prints key
  // fingerprints offline, and refuses every other invocation without any network use.
  for (const args of [['--plan'], [], ['--initialize'], ['--activate', '--grant-file', 'x']]) {
    const result = offlineChild(`
      process.argv = [process.execPath, 'scripts/review-brave-budget.mjs', ...${JSON.stringify(args)}];
      await import('./scripts/review-brave-budget.mjs');
    `);
    assertZeroNetwork(result, 1);
    assert.match(result.stderr, /brave_budget_arguments_invalid/u);
  }
  for (const provider of ['deepseek', 'tavily']) {
    for (const args of [['--plan'], []]) {
      const result = offlineChild(`
        process.argv = [process.execPath, 'scripts/review-${provider}-budget.mjs', ...${JSON.stringify(args)}];
        await import('./scripts/review-${provider}-budget.mjs');
      `);
      assertZeroNetwork(result, args.length ? 0 : 1);
      if (args.length) assert.match(result.stdout, /"writes"\s*:\s*0/u);
    }
  }
});

const retiredSelections = [
  'editorial-additional-20261109-cny433-v1',
  'editorial-verification-20261111-cny433-v1',
  'editorial-bubble-receipt-20261112-v1'
];

test('legacy and unknown selections cannot dispatch through the shared runtime', () => {
  for (const selection of ['', 'monthly', ...retiredSelections, 'unknown']) {
    const result = offlineChild(`
      const assert = (await import('node:assert/strict')).default;
      const { withDeepSeekBudget } = await import('./scripts/lib/deepseek-budget.mjs');
      let sends = 0;
      await assert.rejects(withDeepSeekBudget({}, () => { sends++; }), { budgetCode: 'deepseek_budget_invalid_request' });
      assert.equal(sends, 0);
    `, { DEEPSEEK_BUDGET_SELECTION: selection });
    assertZeroNetwork(result);
  }
});

test('retired and unknown CLI options fail before any monthly lookup', () => {
  // Supply plausible monthly pins so a fall-through would actually try the transport.
  const monthly = { DEEPSEEK_BUDGET_GITHUB_TOKEN: key, DEEPSEEK_BUDGET_GENESIS_SHA: 'a'.repeat(40),
    DEEPSEEK_BUDGET_PRICE_REVIEW_SHA256: 'b'.repeat(64) };
  for (const [selection, args] of [
    ...[...retiredSelections, 'unknown'].map(id => [id, ['--require-eligible']]),
    ['monthly', ['--unknown']], ['monthly', ['--one-shot-plan']],
    ...retiredSelections.map(id => ['monthly', ['--one-shot-plan', id]]),
    ...['--prepare-one-shot', '--prepare-receipt-grant'].map(op => ['monthly', [op, 'missing', '--approved-grant-digest', 'c'.repeat(64)]])
  ]) {
    const result = offlineChild(`
      process.argv = [process.execPath, 'scripts/review-deepseek-budget.mjs', ...${JSON.stringify(args)}];
      await import('./scripts/review-deepseek-budget.mjs');
    `, { ...monthly, DEEPSEEK_BUDGET_SELECTION: selection });
    assertZeroNetwork(result, 1);
    assert.match(result.stderr, /DeepSeek budget HOLD: deepseek_budget_invalid_request/u);
  }
});

function steps(source) {
  return source.split(/(?=^      - (?:name:|uses:))/mu).slice(1);
}

test('each article workflow checks the shared cap before discovery and scopes budget credentials to preflight and provider only', () => {
  for (const [name, collector, provider] of [
    ['macro-risk-editorial-refresh', 'collect:macro-risk-editorial-news', 'run:macro-risk-editorial-deepseek'],
    ['bubble-watch-weekly-editorial-refresh', 'collect:bubble-watch-weekly-news', 'run:bubble-watch-weekly-editorial-deepseek']
  ]) {
    const source = workflow(name), blocks = steps(source);
    const preflights = blocks.filter(block => block.includes('node scripts/review-deepseek-budget.mjs --require-eligible'));
    const providers = blocks.filter(block => block.includes(`npm run ${provider} `));
    assert.equal(preflights.length, 1); assert.equal(providers.length, 1);
    const preflight = preflights[0], paid = providers[0];
    assert.ok(source.indexOf(preflight) < source.indexOf(`npm run ${collector}`));
    assert.ok(source.indexOf(`npm run ${collector}`) < source.indexOf(paid));
    assert.doesNotMatch(preflight, /^        (?:if:|continue-on-error:)/mu, 'budget preflight cannot be bypassed');
    for (const name of ['DEEPSEEK_BUDGET_GITHUB_TOKEN']) {
      assert.equal((source.match(new RegExp(`${name}:`, 'gu')) || []).length, 2);
      assert.match(preflight, new RegExp(`^          ${name}:`, 'mu'));
      assert.match(paid, new RegExp(`^          ${name}:`, 'mu'));
    }
    assert.doesNotMatch(source, /DEEPSEEK_(?:ONE_SHOT|VERIFY_|RECEIPT_|BUDGET_GENESIS|BUDGET_PRICE)|inputs\.budget_selection/u);
    const consumer = name.startsWith('macro') ? 'macro-editorial' : 'bubble-editorial';
    assert.equal(source.split(`DEEPSEEK_BUDGET_CONSUMER: ${consumer}`).length - 1, 2);
    for (const step of [preflight, paid]) assert.ok(step.includes(`DEEPSEEK_BUDGET_CONSUMER: ${consumer}`));
    assert.match(preflight, /name: Check weekly DeepSeek allowance before discovery/u);
    assert.ok(source.indexOf(preflight) < source.indexOf('TAVILY_API_KEYS:'));
    assert.match(source, /--data-only/u);
    for (const id of retiredSelections) assert.ok(!source.includes(id));
    if (consumer === 'bubble-editorial') {
      assert.doesNotMatch(source, /receipt-review-candidate|prepare-bubble-receipt-candidate/u);
      assert.match(source, /path: manual-artifacts\/bubble-watch-weekly-editorial\/safe-diagnostic-receipt\.json/u);
      assert.ok(text('scripts/bubble-watch/run-weekly-editorial-deepseek.mjs').includes('apiCallCount=${result.diagnostics.apiCallCount}'));
    }
    assert.match(preflight, /DEEPSEEK_BUDGET_SELECTION: weekly-count-v1/u);
    assert.match(paid, /DEEPSEEK_BUDGET_SELECTION: weekly-count-v1/u);
    for (const step of [preflight, paid]) {
      assert.ok(step.includes('DEEPSEEK_WEEKLY_AUTOMATIC: ${{ vars.DEEPSEEK_WEEKLY_AUTOMATIC }}'));
      if (name === 'bubble-watch-weekly-editorial-refresh') assert.ok(step.includes('DEEPSEEK_WEEKLY_RECHECK:'));
    }
    assert.equal((source.match(/DEEPSEEK_API_KEY:/gu) || []).length, 1);
    assert.ok(paid.includes('DEEPSEEK_API_KEY: ${{ secrets.DEEPSEEK_API_KEY }}'));
    assert.match(paid, /^        if: .*editorial_ready == 'true'/mu);
    assert.ok(source.includes('cancel-in-progress: false'));
    assert.ok(source.includes('environment: external-ai-production-refresh'));
  }
});

test('retired diagnostic has no workflow entrypoint or copied credential-access invocation', () => {
  const file = '.github/workflows/deepseek-balance-shape-once-20261110.yml';
  assert.equal(existsSync(file), false, 'the single-use credential entrypoint must remain deleted');
  for (const candidate of readdirSync('.github/workflows').filter(name => /\.ya?ml$/u.test(name))) {
    const workflow = readFileSync(`.github/workflows/${candidate}`, 'utf8');
    assert.doesNotMatch(workflow, /DeepSeek Balance Shape Once|deepseek-balance-shape-once|diagnose-deepseek-balance|deepseek-balance-diagnostics|--allow-balance-read|BALANCE_DIAGNOSTIC|acknowledge_single_read|(?:diagnose|inspect|run)Balance|diagnosticContext|api\.deepseek\.com\/user\/balance/u,
      `${candidate} must not copy, rename, invoke or inline the retired diagnostic`);
    if (!workflow.includes('workflow_run:')) continue;
    const trigger = workflow.split('workflow_run:')[1].split(/^  [a-z_]+:/mu)[0];
    assert.match(trigger, /workflows:/u, `${candidate} must have an explicit upstream allowlist`);
    assert.doesNotMatch(trigger, /DeepSeek Balance Shape Once|deepseek-balance-shape-once|\*/u, candidate);
  }
  const history = readFileSync('scripts/bubble-watch/run-editorial-followup.mjs', 'utf8');
  const policy = readFileSync('scripts/bubble-watch/editorial-followup.mjs', 'utf8');
  assert.match(policy, /WORKFLOW = 'bubble-watch-weekly-editorial-refresh.yml'/u);
  assert.ok(history.includes('actions/workflows/${WORKFLOW}/runs?'));
  assert.ok(history.includes('run.path !== `.github/workflows/${WORKFLOW}`'));
  assert.doesNotMatch(history, /actions\/runs\?/u, 'history must remain scoped to original article workflow');
});

test('existing Tavily status workflow remains read-only and cannot probe, initialize, search, or generate', () => {
  const source = workflow('tavily-budget-status');
  assert.ok(source.includes('contents: read'));
  assert.ok(source.includes('persist-credentials: false'));
  assert.match(source, /run: node scripts\/review-tavily-budget\.mjs --verify\s*$/u);
  assert.doesNotMatch(source, /contents: write|--probe|--usage-only|--initialize|--activate|DEEPSEEK_|collect:|build:/u);
});

function scriptInventory(directory = 'scripts') {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? scriptInventory(`${directory}/${entry.name}`)
    : /\.(?:mjs|js)$/u.test(entry.name) ? [`${directory}/${entry.name}`] : []);
}

test('repository endpoint inventory binds every Tavily and Brave search caller to the same durable gates', () => {
  const expected = [
    ['scripts/build-bubble-watch.mjs', 'bubble-ceo'],
    ['scripts/bubble-watch/collect-weekly-editorial-news.mjs', 'bubble-editorial'],
    ['scripts/macro-risk/collect-editorial-news.mjs', 'macro-editorial'],
    ['scripts/oil-directional/diagnose-oil-news-events.mjs', 'oil-news']
  ];
  const files = scriptInventory();
  for (const [endpoint, extra] of [[/https:\/\/api\.tavily\.com\/search/u, []],
    [/https:\/\/api\.search\.brave\.com\/res\/v1\/(?:news\/)?search/u, []]]) {
    // The two one-time Brave acceptance tools (manual canary, official Oil News
    // discovery) were removed on 2026-12-06: the four production callers are the
    // whole inventory for both providers.
    assert.deepEqual(files.filter(file => endpoint.test(text(file))).sort(), [...expected.map(([file]) => file), ...extra].sort(),
      'a new provider caller requires explicit admission and inventory review');
  }
  for (const [file, consumer] of expected) {
    const source = text(file);
    assert.match(source, /import \{ withTavilyBudget \} from ['"].*lib\/tavily-budget\.mjs['"]/u);
    assert.match(source, /import \{ withBraveProviderCap \} from ['"].*lib\/brave-provider-cap\.mjs['"]/u);
    assert.match(source, new RegExp(`budget\\(\\{ key, payload(?:[: ,][^}]+)?, consumer: '${consumer}' \\}`, 'u'));
    assert.match(source, new RegExp(`(?:braveBudget|budget)\\(\\{ key, consumer: '${consumer}' \\}`, 'u'));
  }
});

test('npm aggregate retains old checks and reaches all new offline budget tests', () => {
  const { scripts } = json('package.json');
  assert.ok(scripts['check:all'].includes('npm run check:tavily-budget'));
  assert.ok(scripts['check:deepseek-budget'].includes('tests/unit/deepseek-weekly-count.test.mjs'));
  for (const name of ['deepseek-budget', 'free-search-budget', 'editorial-budget-wiring']) {
    assert.ok(scripts['check:all'].includes(`npm run check:${name}`));
    assert.ok(scripts[`check:${name}`].includes(`node --test tests/unit/${name}.test.mjs`));
  }
  for (const name of ['deepseek', 'tavily', 'brave']) assert.equal(scripts[`review:${name}-budget`], `node scripts/review-${name}-budget.mjs`);
});
