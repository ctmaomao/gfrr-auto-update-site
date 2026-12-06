import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { createMeteredTavilyUsage, emptyMeterLedger as newMeterLedger, validateMeterLedger, createTavilyMeterStore } from '../../scripts/lib/tavily-usage-meter.mjs';
import { budgetFailure, keyFingerprint, createSearchLedger } from '../../scripts/lib/free-search-ledger.mjs';
import { createTavilyBudget, emptyLedger, validateUsage, verifyBudgetStatus, summarizeLedger } from '../../scripts/lib/tavily-budget.mjs';
import { createBraveProviderGate } from '../../scripts/lib/brave-provider-cap.mjs';
import { createSearchKeyPool } from '../../scripts/lib/search-key-pool.mjs';
import { collectProvider as macro } from '../../scripts/macro-risk/collect-editorial-news.mjs';
import { collectProvider as bubble } from '../../scripts/bubble-watch/collect-weekly-editorial-news.mjs';
import { runDiagnosis } from '../../scripts/oil-directional/diagnose-oil-news-events.mjs';

// No test in this suite may fall through to a real transport. Individual tests
// explicitly replace this guard with synthetic responses.
test.before(() => { globalThis.fetch = async () => { throw new Error('offline_test_network_forbidden'); }; });

const clock = Date.parse('2026-11-08T12:00:00.000Z');
// Existing fixture authority was initialized before the full conservative startup window.
const emptyMeterLedger = (initializedAt = new Date(clock - 662000).toISOString()) => newMeterLedger(initializedAt);
const key = 'SYNTHETIC_ONLY_SECRET';
const context = { key, consumer: 'oil-news', mode: 'automated', runId: '42' };
const usage = () => ({ account: { current_plan: 'Researcher', plan_usage: 100, plan_limit: 1000, paygo_usage: null, paygo_limit: null }, key: { usage: 100, limit: 1000 } });
function memory(initial) {
  let ledger = structuredClone(initial), head = 0, serverTime = clock;
  return { setServerTime(value) { serverTime = value; }, async read() { return { head, serverTime, ledger: structuredClone(ledger) }; }, async write(previous, next) {
    if (previous.head !== head) return false;
    ledger = structuredClone(next); head++;
    return true;
  } };
}
// The gate production uses: bound to the one configured key by the identity pin (see providerCapEnvironment below).
const boundBraveGate = () => createBraveProviderGate(providerCapEnvironment());
const never = () => assert.fail('Provider must not be called');
const rejectedResponse = status => Object.assign(new Error(`HTTP ${status}`), { httpStatus: status, providerResponseReceived: true });
const source = readFileSync('scripts/build-bubble-watch.mjs', 'utf8');
function ceoApi(fetchImpl, braveBudget, tavilyBudget) {
  const start = source.indexOf('const ceoTavilyKeyPool =');
  const end = source.indexOf('async function fetchCeoHedgingFromTavilyPublic', start);
  return vm.runInNewContext(`${source.slice(start, end)}\n({ braveNewsSearch, tavilySearch })`, {
    createSearchKeyPool, TAVILY_API_KEYS: [key], BRAVE_API_KEYS: [key], withBraveProviderCap: braveBudget,
    withTavilyBudget: tavilyBudget, fetch: fetchImpl, AbortController, setTimeout, clearTimeout, UA: 'offline-test'
  });
}

test('Tavily accepts only evidenced Researcher free plan and explicit disabled PAYGO', () => {
  assert.equal(validateUsage(usage()).planLimit, 1000);
  for (const patch of [{ current_plan: undefined }, { current_plan: 'Free' }, { current_plan: 'paid' }, { paygo_usage: 1 }, { paygo_limit: 1 }, { paygo_limit: undefined }, { plan_limit: 1001 }]) {
    assert.throws(() => validateUsage({ ...usage(), account: { ...usage().account, ...patch } }), /tavily_budget_/);
  }
});

test('production read-only verification never calls usage and reports unknown, not eligibility', async () => {
  const store = memory(emptyLedger()); store.write = never;
  const result = await verifyBudgetStatus({ store, keys: [key], now: () => clock });
  assert.equal(result.status, 'tavily_budget_usage_unavailable');
  assert.equal(result.eligible, false);
  assert.deepEqual(result.meters, []);
  assert.equal(result.writes, 0);
  assert.equal(result.searches, 0);
});

test('meter reserves before every usage request and shares 10/10-minute cap across keys, success, failed and pending', async () => {
  const initial = emptyMeterLedger();
  initial.entries = Array.from({ length: 8 }, (_, index) => ({ id: randomUUID(), keyId: 'a'.repeat(16), time: new Date(clock).toISOString(), state: ['reserved','failed','success'][index % 3] }));
  const store = memory(initial); let calls = 0;
  for (const providerKey of ['one', 'two']) {
    const read = createMeteredTavilyUsage({ store, now: () => clock, readUsage: async () => {
      calls++; assert.equal((await store.read()).ledger.entries.at(-1).state, 'reserved'); return usage();
    } });
    await read(providerKey);
  }
  await assert.rejects(createMeteredTavilyUsage({ store, now: () => clock, readUsage: never })('third'), /meter_rate_limit/);
  assert.equal(calls, 2);
  assert.equal((await store.read()).ledger.entries.length, 10);
  store.setServerTime(clock + 600000);
  await assert.rejects(createMeteredTavilyUsage({ store, now: () => clock + 600000, readUsage: never })(key), /meter_rate_limit/);
  store.setServerTime(clock + 661001);
  await createMeteredTavilyUsage({ store, now: () => clock + 661001, readUsage: async () => usage() })(key);
  assert.equal((await store.read()).ledger.entries.length, 11, 'historical attempt records are preserved');
});

test('meter concurrent last slot is CAS protected; uncertain reserve sends no usage', async () => {
  const initial = emptyMeterLedger();
  initial.entries = Array.from({ length: 9 }, () => ({ id: randomUUID(), keyId: 'a'.repeat(16), time: new Date(clock).toISOString(), state: 'success' }));
  const store = memory(initial); let calls = 0;
  const results = await Promise.allSettled([1,2].map(() => createMeteredTavilyUsage({ store, now: () => clock, readUsage: async () => { calls++; return usage(); } })(key)));
  assert.equal(calls, 1);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
  const uncertain = memory(emptyMeterLedger()), write = uncertain.write;
  uncertain.write = async (...args) => { await write(...args); throw new Error('uncertain'); };
  await assert.rejects(createMeteredTavilyUsage({ store: uncertain, now: () => clock, readUsage: never })(key), /uncertain/);
  assert.equal((await uncertain.read()).ledger.entries[0].state, 'reserved');
});

test('meter failed response consumes attempt and missing receipt stops search without stale usage reuse', async () => {
  const store = memory(emptyMeterLedger());
  await assert.rejects(createMeteredTavilyUsage({ store, now: () => clock, readUsage: async () => { throw new Error('HTTP 429'); } })(key), /429/);
  assert.equal((await store.read()).ledger.entries[0].state, 'failed');
  const missing = memory(emptyMeterLedger()), write = missing.write;
  let writes = 0;
  missing.write = (...args) => ++writes === 1 ? write(...args) : Promise.reject(new Error('receipt unavailable'));
  const read = createMeteredTavilyUsage({ store: missing, now: () => clock, readUsage: async () => usage() });
  const search = createTavilyBudget({ store: memory(emptyLedger()), readUsage: read, now: () => clock });
  await assert.rejects(search({ ...context, payload: { search_depth: 'basic' } }, never), /receipt unavailable/);
  await assert.rejects(read(key), /session_stopped/);
  assert.equal((await missing.read()).ledger.entries[0].state, 'reserved');
});

test('meter invalid/duplicate/future state and unreadable authority fail closed', async () => {
  const row = { id: randomUUID(), keyId: 'a'.repeat(16), time: new Date(clock).toISOString(), state: 'reserved' };
  for (const entries of [[row, row], [{ ...row, time: new Date(clock + 1).toISOString() }], [{ ...row, state: 'ignored' }]]) {
    assert.throws(() => validateMeterLedger({ ...emptyMeterLedger(), entries }, clock), /invalid_ledger/);
  }
  await assert.rejects(createMeteredTavilyUsage({ store: { read: async () => { throw new Error('store missing'); } }, readUsage: never })(key), /store missing/);
});

for (const [name, collect, consumer] of [['macro',macro,'macro-editorial'],['bubble',bubble,'bubble-editorial']]) test(`${name} actual search callers pass Brave through the provider gate, reserve Tavily, and send nothing when the gate is unbound`, async t => {
  const tavilyStore = memory(emptyLedger());
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => { calls++; assert.equal(init.redirect, 'error'); return Response.json({ results: [], usage: { credits: 1 } }); });
  const brave = await collect('brave', [key], { braveBudget: boundBraveGate() });
  const tavily = await collect('tavily', [key], { budget: createTavilyBudget({ store: tavilyStore, readUsage: async () => usage(), now: () => clock }) });
  assert.equal(brave.status.status, 'ok'); assert.equal(tavily.status.status, 'ok');
  assert.equal(calls, 12);
  assert.ok((await tavilyStore.read()).ledger.entries.every(row => row.consumer === consumer && row.state === 'success'));
  calls = 0;
  const held = await collect('brave', [key, 'another'], { braveBudget: createBraveProviderGate({}) });
  assert.equal(calls, 0); assert.equal(held.status.failureCount, 6);
  assert.ok(held.status.queryRuns.every(row => row.error === 'brave_provider_binding_unverified'));
});

test('oil actual collector sends Brave through the provider gate, accounts Tavily, and holds an unbound gate', async t => {
  const oldCwd = process.cwd(), directory = mkdtempSync(join(tmpdir(), 'gfrr-free-search-'));
  process.chdir(directory);
  t.after(() => { process.chdir(oldCwd); rmSync(directory, { recursive: true, force: true }); });
  const names = ['TAVILY_API_KEYS','TAVILY_API_KEY','BRAVE_API_KEYS','BRAVE_API_KEY'];
  const old = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => { for (const name of names) if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name]; });
  process.env.TAVILY_API_KEYS = key; process.env.BRAVE_API_KEYS = key;
  process.env.TAVILY_API_KEY = ''; process.env.BRAVE_API_KEY = '';
  const tavilyStore = memory(emptyLedger()); let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => { calls++; assert.equal(init.redirect, 'error'); return Response.json({ results: [], usage: { credits: 1 } }); });
  const options = { allowNetwork: true, sources: ['tavily','brave'], windowDays: 7, maxResults: 5, writeOutput: false,
    braveBudget: boundBraveGate(), budget: createTavilyBudget({ store: tavilyStore, readUsage: async () => usage(), now: () => clock }) };
  const result = await runDiagnosis(options);
  assert.ok(result.sourceResults.every(row => row.status === 'ok'));
  assert.equal(calls, 8);
  assert.equal((await tavilyStore.read()).ledger.entries.length, 4);
  calls = 0;
  const held = await runDiagnosis({ ...options, sources: ['brave'], braveBudget: createBraveProviderGate({}) });
  assert.equal(calls, 0);
  assert.ok(held.sourceResults[0].queryRuns.every(row => row.error === 'brave_provider_binding_unverified'));
});

test('CEO actual transport functions use the provider gate, Tavily accounting and key pool, with zero requests when the gate is unbound', async () => {
  const tavilyStore = memory(emptyLedger()); let calls = 0;
  const api = ceoApi(async (_url, init) => { calls++; assert.equal(init.redirect, 'error'); return Response.json({ results: [], usage: { credits: 1 } }); },
    boundBraveGate(), createTavilyBudget({ store: tavilyStore, readUsage: async () => usage(), now: () => clock }));
  await api.braveNewsSearch(new URLSearchParams({ q: 'synthetic' }));
  await api.tavilySearch({ search_depth: 'basic', query: 'synthetic' });
  assert.equal(calls, 2);
  assert.equal((await tavilyStore.read()).ledger.entries[0].consumer, 'bubble-ceo');
  const held = ceoApi(never, createBraveProviderGate({}), never);
  await assert.rejects(held.braveNewsSearch(new URLSearchParams()), /brave_provider_binding_unverified/);
});

test('CEO-only fallback removal preserves unrelated existing Wind configuration and audit opt-in', () => {
  assert.ok(!source.includes('fetchCeoHedgingFromWindNews'));
  assert.ok(!source.includes('capSingleSourceCeoHedgingRed'));
  const start = source.indexOf('function readWindApiKey()'), end = source.indexOf('function readSecretList', start);
  const readConfiguredKey = env => vm.runInNewContext(`${source.slice(start, end)}\nreadWindApiKey()`, {
    process: { env }, fs: new Proxy({}, { get: never }), os: new Proxy({}, { get: never })
  });
  assert.equal(readConfiguredKey({ WIND_API_KEY: 'SYNTHETIC', BUBBLE_WATCH_DISABLE_WIND: '0' }), 'SYNTHETIC');
  assert.equal(readConfiguredKey({ WIND_API_KEY: 'SYNTHETIC', BUBBLE_WATCH_DISABLE_WIND: '1' }), '');
  assert.match(readFileSync('.github/workflows/refresh-bubble-watch.yml', 'utf8'), /WIND_API_KEY: \$\{\{ secrets.WIND_API_KEY \}\}/u);
  assert.ok(readFileSync('.github/workflows/audit-bubble-watch-sources.yml', 'utf8').includes('allow_paid_wind:'));
  assert.ok(readFileSync('scripts/audit-bubble-watch-sources.mjs', 'utf8').includes("const allowPaidWind = args.has('--allow-paid-wind')"));
});

test('CEO exhausted free paths cannot call paid fallback or invent a result', async () => {
  const start = source.indexOf('async function fetchCeoHedgingWithTieredSources()'), end = source.indexOf('const hybridCuratedBuilders', start);
  const run = vm.runInNewContext(`${source.slice(start,end)}\nfetchCeoHedgingWithTieredSources`, {
    fetchCeoHedgingFromGdeltPublic: async () => { throw new Error('offline'); }, hasAnyCeoHedgingSearchKey: () => true,
    collectCeoHedgingFreeSearchConfirmations: async () => [], fetchCeoHedgingFromWindNews: never, console: { warn() {} }
  });
  await assert.rejects(run(), /CEO Wind fallback disabled by free-only search policy/);
});

test('shared accounting adapter pins immutable read, CAS parent and isolated branch; no missing-state reset', async () => {
  const branch = 'tavily-meter-ledger';
  const head = 'a'.repeat(40), next = 'b'.repeat(40), requests = [];
  const replyJson = (body, init = {}) => Response.json(body, { ...init, headers: { Date: new Date(clock).toUTCString() } });
  const initial = emptyMeterLedger();
  const store = createSearchLedger({ branch, prefix: 'test_budget', token: 'synthetic', now: () => clock, initialLedger: () => initial, fetchImpl: async (url, init) => {
    requests.push(url); assert.equal(init.redirect, 'error');
    if (url.includes('/git/ref/heads/')) return replyJson({ object: { sha: head } });
    if (url.includes('/contents/')) { assert.ok(url.endsWith(`?ref=${head}`)); return replyJson({ encoding: 'base64', content: Buffer.from(JSON.stringify(initial)).toString('base64') }); }
    if (url.endsWith('/git/trees')) return replyJson({ sha: next }, { status: 201 });
    if (url.endsWith('/git/commits')) { assert.deepEqual(JSON.parse(init.body).parents, [head]); return replyJson({ sha: next }, { status: 201 }); }
    assert.equal(JSON.parse(init.body).force, false); return replyJson({ object: { sha: next } });
  } });
  assert.equal(await store.write(await store.read(), initial), true);
  await assert.rejects(store.initialize(), /initialization_refused/);
  assert.ok(requests.every(url => !url.includes('/heads/main')));
  const missing = createTavilyMeterStore({ token: 'synthetic', now: () => clock, fetchImpl: async () => new Response('', { status: 404, headers: { Date: new Date(clock).toUTCString() } }) });
  await assert.rejects(missing.read(), /uninitialized/);
});

test('meter metadata delay cannot shorten the provider window or dispatch a stale reservation', async () => {
  const store = memory(emptyMeterLedger()), write = store.write; let time = clock;
  store.write = async (...args) => { const saved = await write(...args); time += 30001; return saved; };
  await assert.rejects(createMeteredTavilyUsage({ store, now: () => time, readUsage: never })(key), /dispatch_deadline/);
  assert.equal((await store.read()).ledger.entries[0].state, 'reserved');
});

test('Oil News networkUsed records search dispatch, not budget I/O or query outcomes', async t => {
  const oldCwd = process.cwd(), directory = mkdtempSync(join(tmpdir(), 'gfrr-oil-dispatch-'));
  process.chdir(directory);
  t.after(() => { process.chdir(oldCwd); rmSync(directory, { recursive: true, force: true }); });
  for (const provider of ['BRAVE', 'TAVILY']) {
    for (const [suffix, value] of [['API_KEYS', key], ['API_KEY', '']]) {
      const name = `${provider}_${suffix}`, old = process.env[name];
      process.env[name] = value;
      t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
    }
  }

  const dispatches = [];
  let fetchSearch;
  const budgetReads = [];
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === 'https://api.github.com/synthetic-ledger' || url === 'https://api.tavily.com/usage') {
      budgetReads.push(url);
      return Response.json({});
    }
    dispatches.push(new URL(url).hostname);
    return fetchSearch();
  });
  const config = { allowNetwork: true, windowDays: 7, maxResults: 5, writeOutput: false };
  const verify = (row, { dispatched, successes = 0, errors }) => {
    assert.equal(row.successCount, successes);
    assert.equal(row.failureCount, 4 - successes);
    assert.equal(row.status, successes === 4 ? 'ok' : successes ? 'partial' : 'error');
    assert.equal(row.articleCount, 0);
    assert.deepEqual(row.queryRuns.map(run => run.error ?? null), errors);
    assert.equal(row.networkUsed, dispatched, row.source);
  };

  await t.test('pre-dispatch unbound-gate and usage-meter holds', async () => {
    const braveBudget = createBraveProviderGate({});
    const budget = createTavilyBudget({ store: memory(emptyLedger()), now: () => clock, readUsage: async () => {
      await fetch('https://api.tavily.com/usage');
      budgetFailure('tavily_budget_usage_unavailable');
    } });
    const result = await runDiagnosis({ ...config, sources: ['brave', 'tavily'], braveBudget, budget });
    assert.deepEqual(dispatches, []);
    assert.deepEqual(budgetReads, ['https://api.tavily.com/usage']);
    assert.deepEqual(result.sourceResults.map(row => row.networkUsed), [false, false]);
    verify(result.sourceResults[0], { dispatched: false, errors: Array(4).fill('brave_provider_binding_unverified') });
    verify(result.sourceResults[1], { dispatched: false,
      errors: ['tavily_budget_usage_unavailable', ...Array(3).fill('tavily_budget_session_stopped')] });
  });

  for (const [label, response] of [
    ['success', () => Response.json({ results: [], usage: { credits: 1 } })],
    ['HTTP rejection', () => new Response('', { status: 403 })],
    ['transport failure', () => { throw new TypeError('fetch failed'); }]
  ]) {
    await t.test(label, async () => {
      dispatches.length = 0;
      fetchSearch = response;
      const braveBudget = boundBraveGate();
      const budget = createTavilyBudget({ store: memory(emptyLedger()), now: () => clock, readUsage: async () => usage() });
      const result = await runDiagnosis({ ...config, sources: ['brave', 'tavily'], braveBudget, budget });
      const success = label === 'success', transportFailure = label === 'transport failure';
      const error = success ? null : 'http_403_forbidden';
      assert.deepEqual(dispatches, [...Array(transportFailure ? 1 : 4).fill('api.search.brave.com'), ...Array(4).fill('api.tavily.com')]);
      verify(result.sourceResults[0], { dispatched: true, successes: success ? 4 : 0, errors: transportFailure
        ? Array(4).fill('brave_provider_outcome_unknown') : Array(4).fill(error) });
      verify(result.sourceResults[1], { dispatched: true, successes: success ? 4 : 0,
        errors: Array(4).fill(transportFailure ? 'network_error' : error) });
      if (transportFailure) {
        // A later collection in this process must not mistake a stopped
        // session's earlier dispatch provenance for a new request.
        dispatches.length = 0;
        const stopped = await runDiagnosis({ ...config, sources: ['brave'], braveBudget });
        assert.deepEqual(dispatches, []);
        verify(stopped.sourceResults[0], { dispatched: false, errors: Array(4).fill('brave_provider_outcome_unknown') });
      }
    });
  }
});

test('four actual Brave callers pass one provider gate, and one quota refusal stops all of them', async t => {
  const oldCwd = process.cwd(), directory = mkdtempSync(join(tmpdir(), 'gfrr-four-callers-'));
  process.chdir(directory);
  t.after(() => { process.chdir(oldCwd); rmSync(directory, { recursive: true, force: true }); });
  const old = [process.env.BRAVE_API_KEYS, process.env.BRAVE_API_KEY];
  t.after(() => { ['BRAVE_API_KEYS','BRAVE_API_KEY'].forEach((name,index) => { if (old[index] === undefined) delete process.env[name]; else process.env[name] = old[index]; }); });
  process.env.BRAVE_API_KEYS = key; process.env.BRAVE_API_KEY = '';
  const gate = boundBraveGate(); let calls = 0, refuse = false;
  const fakeFetch = async () => { calls++; return refuse ? new Response('', { status: 402 }) : Response.json({ results: [] }); };
  t.mock.method(globalThis, 'fetch', fakeFetch);
  assert.equal((await macro('brave', [key], { braveBudget: gate })).status.successCount, 6);
  assert.equal((await bubble('brave', [key], { braveBudget: gate })).status.successCount, 6);
  const oil = await runDiagnosis({ allowNetwork: true, sources: ['brave'], windowDays: 7, maxResults: 5, writeOutput: false, braveBudget: gate });
  assert.equal(oil.sourceResults[0].successCount, 4);
  await ceoApi(fakeFetch, gate, never).braveNewsSearch(new URLSearchParams());
  assert.equal(calls, 17);
  refuse = true;
  await assert.rejects(ceoApi(fakeFetch, gate, never).braveNewsSearch(new URLSearchParams()), /brave_provider_quota_unavailable/);
  assert.equal(calls, 18);
  const stopped = await macro('brave', [key], { braveBudget: gate });
  assert.equal(calls, 18, 'no further provider request in this process after a quota refusal');
  assert.deepEqual(stopped.status.queryRuns.map(row => row.error), Array(6).fill('brave_provider_quota_unavailable'));
});

for (const [name, collect] of [['macro', macro], ['bubble', bubble]]) test(`${name} real Brave transport distinguishes a rate limit from an unknown outcome and never rotates keys`, async t => {
  for (const [response, expectedCode] of [
    [() => new Response('rejected', { status: 429 }), 'brave_provider_rate_limited'],
    [() => new Response('upstream error PRIVATE_RESPONSE_TEXT', { status: 503 }), 'brave_provider_outcome_unknown']
  ]) {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; return response(); });
    const result = await collect('brave', [key, 'different-key'], { braveBudget: boundBraveGate() });
    assert.equal(calls, 1);
    assert.equal(result.status.failureCount, 6);
    assert.deepEqual(result.status.queryRuns.map(row => row.error), Array(6).fill(expectedCode));
    assert.ok(!JSON.stringify(result).includes('PRIVATE_RESPONSE_TEXT'));
    t.mock.restoreAll();
  }
  // A 200 response that is not a result list is an unknown outcome, not "no news".
  for (const body of [{ error: 'PRIVATE_RESPONSE_TEXT' }, {}, { results: [], errors: ['PRIVATE_RESPONSE_TEXT'] }, { results: 'PRIVATE_RESPONSE_TEXT' }, null]) {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json(body); });
    const result = await collect('brave', [key, 'different-key'], { braveBudget: boundBraveGate() });
    assert.equal(calls, 1);
    assert.equal(result.status.status, 'error');
    assert.deepEqual(result.status.queryRuns.map(row => row.error), Array(6).fill('brave_provider_outcome_unknown'));
    assert.ok(!JSON.stringify(result).includes('PRIVATE_RESPONSE_TEXT'));
    t.mock.restoreAll();
  }
});

test('CEO real Brave transport reports rate limits, uncertain 5xx and unreadable bodies through the provider gate', async () => {
  for (const [response, errorCode] of [
    [() => new Response('', { status: 429 }), /brave_provider_rate_limited/],
    [() => new Response('', { status: 503 }), /brave_provider_outcome_unknown/],
    [() => Response.json({ error: 'unknown response' }), /brave_provider_outcome_unknown/],
    [() => Response.json({}), /brave_provider_outcome_unknown/]
  ]) {
    let calls = 0;
    const api = ceoApi(async () => { calls++; return response(); }, boundBraveGate(), never);
    await assert.rejects(api.braveNewsSearch(new URLSearchParams()), errorCode);
    assert.equal(calls, 1);
  }
});

test('oil real Brave transport stops after one rejected, failed or unreadable response and exposes no body text', async t => {
  const oldCwd = process.cwd(), directory = mkdtempSync(join(tmpdir(), 'gfrr-brave-pending-oil-'));
  process.chdir(directory);
  t.after(() => { process.chdir(oldCwd); rmSync(directory, { recursive: true, force: true }); });
  const old = [process.env.BRAVE_API_KEYS, process.env.BRAVE_API_KEY];
  t.after(() => { ['BRAVE_API_KEYS','BRAVE_API_KEY'].forEach((name,index) => { if (old[index] === undefined) delete process.env[name]; else process.env[name] = old[index]; }); });
  process.env.BRAVE_API_KEYS = key; process.env.BRAVE_API_KEY = '';
  for (const [response, code] of [
    [() => new Response('rejected', { status: 429 }), 'brave_provider_rate_limited'],
    [() => new Response('unknown PRIVATE_RESPONSE_TEXT', { status: 503 }), 'brave_provider_outcome_unknown']
  ]) {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; return response(); });
    const result = await runDiagnosis({ allowNetwork: true, sources: ['brave'], windowDays: 7, maxResults: 5, writeOutput: false, braveBudget: boundBraveGate() });
    assert.equal(calls, 1);
    assert.deepEqual(result.sourceResults[0].queryRuns.map(row => row.error), Array(4).fill(code));
    assert.ok(!JSON.stringify(result).includes('PRIVATE_RESPONSE_TEXT'));
    t.mock.restoreAll();
  }
  {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ error: 'PRIVATE_RESPONSE_TEXT' }); });
    const result = await runDiagnosis({ allowNetwork: true, sources: ['brave'], windowDays: 7, maxResults: 5, writeOutput: false, braveBudget: boundBraveGate() });
    assert.equal(calls, 1);
    assert.equal(result.sourceResults[0].networkUsed, true);
    assert.deepEqual(result.sourceResults[0].queryRuns.map(row => row.error), Array(4).fill('brave_provider_outcome_unknown'));
    assert.ok(!JSON.stringify(result).includes('PRIVATE_RESPONSE_TEXT'));
  }
});

function githubMeterFixture(initial = emptyMeterLedger(), branch = 'tavily-meter-ledger') {
  let serverTime = clock, sequence = 1, head = initial ? sequence.toString(16).padStart(40, '0') : null;
  const trees = new Map(), commits = new Map(initial ? [[head, { ledger: structuredClone(initial), parent: null }]] : []);
  const reply = (body, status = 200) => Response.json(body, { status, headers: { Date: new Date(serverTime).toUTCString() } });
  const nextSha = () => (++sequence).toString(16).padStart(40, '0');
  return {
    now: () => serverTime,
    setTime(value) { serverTime = value; },
    ledger: () => structuredClone(commits.get(head).ledger),
    async fetch(url, init) {
      assert.equal(init.cache, 'no-store');
      assert.equal(init.headers['Cache-Control'], 'no-cache');
      assert.ok(url.startsWith('https://api.github.com/repos/ctmaomao/gfrr-auto-update-site/'));
      if (url.endsWith(`/git/ref/heads/${branch}`)) return head ? reply({ object: { sha: head } }) : reply({}, 404);
      if (url.includes('/contents/usage.json?ref=')) {
        const ref = url.split('?ref=')[1];
        assert.ok(commits.has(ref));
        return reply({ encoding: 'base64', content: Buffer.from(JSON.stringify(commits.get(ref).ledger)).toString('base64') });
      }
      const body = JSON.parse(init.body);
      if (url.endsWith('/git/trees')) {
        const sha = nextSha();
        trees.set(sha, JSON.parse(body.tree[0].content));
        return reply({ sha }, 201);
      }
      if (url.endsWith('/git/commits')) {
        const sha = nextSha();
        assert.equal(body.parents.length, head ? 1 : 0);
        commits.set(sha, { ledger: structuredClone(trees.get(body.tree)), parent: body.parents[0] || null });
        return reply({ sha }, 201);
      }
      if (url.endsWith('/git/refs')) {
        assert.equal(init.method, 'POST');
        assert.equal(body.ref, `refs/heads/${branch}`);
        if (head) return reply({}, 422);
        head = body.sha;
        return reply({ object: { sha: head } }, 201);
      }
      assert.ok(url.endsWith(`/git/refs/heads/${branch}`));
      assert.equal(init.method, 'PATCH');
      assert.equal(body.force, false);
      if (commits.get(body.sha)?.parent !== head) return reply({}, 422);
      head = body.sha;
      return reply({ object: { sha: head } });
    }
  };
}

test('real GitHub CAS meter rejects a fresh fast runner and uses authoritative time across allowed opposite skews', async () => {
  const github = githubMeterFixture(); let calls = 0;
  const client = skew => {
    const now = () => github.now() + skew;
    return createMeteredTavilyUsage({ now, store: createTavilyMeterStore({ token: 'synthetic', now, fetchImpl: github.fetch }),
      readUsage: async () => { calls++; return usage(); } });
  };
  for (let index = 0; index < 10; index++) await client(index % 2 ? 29000 : -29000)(key);
  assert.equal(calls, 10);
  assert.ok(github.ledger().entries.every(row => row.time === new Date(clock).toISOString()), 'timestamps come from GitHub Date, not either runner');
  await assert.rejects(client(630000)(key), /clock_skew/);
  for (const skew of [-29000,29000]) await assert.rejects(client(skew)(key), /meter_rate_limit/);
  assert.equal(calls, 10, 'a new clock or process cannot manufacture an 11th attempt');
  github.setTime(clock + 600000);
  for (const skew of [-29000,29000]) await assert.rejects(client(skew)(key), /meter_rate_limit/);
  github.setTime(clock + 661000);
  await assert.rejects(client(-29000)(key), /meter_rate_limit/);
  github.setTime(clock + 662000);
  await client(-29000)(key);
  assert.equal(calls, 11);
  assert.equal(github.ledger().entries.length, 11);
});

test('real GitHub CAS plus Date protects the tenth slot under concurrent opposite-skew processes', async () => {
  const ledger = emptyMeterLedger();
  ledger.entries = Array.from({ length: 9 }, () => ({ id: randomUUID(), keyId: keyFingerprint(key), time: new Date(clock).toISOString(), state: 'success' }));
  const github = githubMeterFixture(ledger); let calls = 0;
  const outcomes = await Promise.allSettled([-29000,29000].map(skew => {
    const now = () => github.now() + skew;
    return createMeteredTavilyUsage({ now, store: createTavilyMeterStore({ token: 'synthetic', now, fetchImpl: github.fetch }),
      readUsage: async () => { calls++; return usage(); } })(key);
  }));
  assert.equal(calls, 1);
  assert.equal(outcomes.filter(row => row.status === 'fulfilled').length, 1);
  assert.equal(github.ledger().entries.length, 10);
});

test('missing, invalid, stale or future GitHub Date cannot admit a usage call', async () => {
  for (const date of [null, 'not-a-date', new Date(clock - 31000).toUTCString(), new Date(clock + 31000).toUTCString()]) {
    const store = createTavilyMeterStore({ token: 'synthetic', now: () => clock, fetchImpl: async () => Response.json({ object: { sha: 'a'.repeat(40) } }, {
      headers: date === null ? {} : { Date: date }
    }) });
    await assert.rejects(createMeteredTavilyUsage({ store, now: () => clock, readUsage: never })(key), /clock_unknown|clock_skew/);
  }
});

test('post-dispatch failures keep attempted evidence; an unbound Brave gate is a pre-dispatch hold', async () => {
  for (const callback of [async () => { throw rejectedResponse(429); }, async () => { throw new Error('timeout'); }]) {
    await assert.rejects(boundBraveGate()(context, callback), error => error.providerRequestAttempted === true);
  }
  await assert.rejects(createBraveProviderGate({})(context, never), error => error.providerRequestAttempted !== true);
  const tavily = createTavilyBudget({ store: memory(emptyLedger()), now: () => clock, readUsage: async () => usage() });
  await assert.rejects(tavily({ ...context, payload: { search_depth: 'basic' } }, async () => { throw new Error('HTTP 503'); }), error => error.providerRequestAttempted === true);
});

test('real meter bootstrap records GitHub genesis and waits a complete safe window for unknown legacy probes', async () => {
  const github = githubMeterFixture(null);
  const now = () => github.now();
  const store = createTavilyMeterStore({ token: 'synthetic', now, fetchImpl: github.fetch });
  let calls = 0;
  const read = () => createMeteredTavilyUsage({ store, now, readUsage: async () => { calls++; return usage(); } })(key);
  await assert.rejects(read(), /uninitialized/);
  assert.equal(await store.initialize(), true);
  assert.equal(github.ledger().initializedAt, new Date(clock).toISOString());
  assert.equal(github.ledger().entries.length, 0);
  await assert.rejects(read(), /initialization_cooldown/);
  github.setTime(clock + 600000);
  await assert.rejects(read(), /initialization_cooldown/);
  github.setTime(clock + 661000);
  await assert.rejects(read(), /initialization_cooldown/);
  assert.equal(calls, 0, 'empty genesis cannot erase unknown calls from old CLI/status paths');
  github.setTime(clock + 662000);
  await read();
  assert.equal(calls, 1);
  assert.equal(github.ledger().entries.length, 1);
  await assert.rejects(store.initialize(), /initialization_refused/);
});

test('meter with missing or future genesis holds without inferring an empty history', async () => {
  assert.throws(() => newMeterLedger(), /initialization_time_unknown/);
  for (const ledger of [{ schemaVersion: 'tavily-meter-v1', entries: [] }, emptyMeterLedger(new Date(clock + 1).toISOString())]) {
    await assert.rejects(createMeteredTavilyUsage({ store: memory(ledger), now: () => clock, readUsage: never })(key), /invalid_ledger/);
  }
});

test('key fallback cannot replace an attempted provider failure with an expected preflight skip', async () => {
  const pool = createSearchKeyPool(['first','second']); let calls = 0;
  await assert.rejects(pool(async selected => {
    calls++;
    if (selected === 'first') throw Object.assign(new Error('HTTP 401'), { providerRequestAttempted: true });
    throw Object.assign(new Error('brave_provider_binding_unverified'), { budgetCode: 'brave_provider_binding_unverified', providerRequestAttempted: false });
  }), error => error.budgetCode === 'brave_provider_binding_unverified' && error.providerRequestAttempted === true);
  assert.equal(calls, 2);
});

test('paused key quota errors keep attempted evidence for remaining topics', async () => {
  const pool = createSearchKeyPool([key], () => {}); let calls = 0;
  await assert.rejects(pool(async () => { calls++; throw Object.assign(new Error('HTTP 432 private'), { providerRequestAttempted: true }); }), error => error.providerRequestAttempted === true && error.httpStatus === 432);
  await assert.rejects(pool(never), error => error.providerRequestAttempted === true && error.httpStatus === 432);
  assert.equal(calls, 1);
});

test('a new Tavily admission refuses a long CAS delay without dispatch or refund', async () => {
  const store = memory(emptyLedger()), write = store.write;
  let monotonic = 0, calls = 0;
  store.write = async (...args) => { const saved = await write(...args); monotonic = 30000; return saved; };
  const run = createTavilyBudget({ store, now: () => clock, monotonicNow: () => monotonic, readUsage: async () => usage() });
  await assert.rejects(run({ ...context, payload: { search_depth: 'basic' } }, async () => { calls++; return { results: [] }; }), error => /dispatch_deadline/.test(error.budgetCode) && error.providerRequestAttempted !== true);
  assert.equal(calls, 0);
  assert.equal((await store.read()).ledger.entries[0].state, 'reserved');
});

test('project counter summary and offline plan state reservation-time scope without claiming strict dispatch history', () => {
  const summary = summarizeLedger(emptyLedger(), clock);
  assert.equal(summary.countBasis, 'recorded_reservation_time');
  assert.equal(summary.strictDispatchWindowVerified, false);
  const result = spawnSync(process.execPath, ['scripts/review-tavily-budget.mjs', '--plan'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.countBasis, 'recorded_reservation_time');
  assert.equal(plan.strictDispatchWindowVerified, false);
  assert.equal(plan.dispatchDeadlineMs, 30000);
  assert.equal(plan.searches, 0);
  assert.equal(plan.writes, 0);
});

test('fingerprint mode is offline, reports parsed variable sets only, and refuses ambiguous parsing', () => {
  const run = patch => spawnSync(process.execPath, ['scripts/review-brave-budget.mjs', '--key-fingerprints'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, ...patch } });
  const one = 'SYNTHETIC_ALPHA', two = 'SYNTHETIC_BETA';
  const result = run({ BRAVE_API_KEYS: `  ${one},${two};${one}\n`, BRAVE_API_KEY: two });
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.variables.BRAVE_API_KEYS.count, 2);
  assert.equal(body.variables.BRAVE_API_KEY.count, 1);
  assert.deepEqual(body.combined.fingerprints, [keyFingerprint(one), keyFingerprint(two)]);
  assert.equal(body.searches + body.ledgerReads + body.writes, 0);
  assert.ok(!result.stdout.includes(one) && !result.stdout.includes(two));
  assert.equal(JSON.parse(run({}).stdout).combined.missing, true);
  const invalid = run({ BRAVE_API_KEYS: `${one} ${two}` });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /^brave_budget_key_parsing_ambiguous\s*$/u);
  assert.ok(!invalid.stderr.includes(one));
  const workflow = readFileSync('.github/workflows/tavily-budget-status.yml', 'utf8');
  const isolated = workflow.split('  brave-key-fingerprint:')[1].split('  verify:')[0];
  assert.match(workflow, /default: tavily-status/u);
  assert.match(isolated, /github.ref == 'refs\/heads\/main' && inputs.operation == 'brave-key-fingerprint'/u);
  assert.match(isolated, /ref: \$\{\{ github.sha \}\}/u);
  assert.match(isolated, /persist-credentials: false/u);
  assert.deepEqual([...isolated.matchAll(/secrets\.([A-Z_]+)/gu)].map(match => match[1]).sort(), ['BRAVE_API_KEY', 'BRAVE_API_KEYS']);
  assert.doesNotMatch(isolated, /npm |--verify|--initialize|--activate|TAVILY_|DEEPSEEK_|schedule:/u);
  assert.match(isolated, /run: node scripts\/review-brave-budget.mjs --key-fingerprints/u);
});

function providerCapEnvironment() {
  // The proof is intentionally long expired with only one old reservation.
  // Binding remains valid: the current provider hard stop is the only cap.
  const verifiedAt = '2020-01-01T00:00:00.000Z', expiresAt = '2020-01-01T12:00:00.000Z';
  const repository = 'ctmaomao/gfrr-auto-update-site';
  return { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'schedule',
    GITHUB_WORKFLOW_REF: repository + '/.github/workflows/refresh-oil-news-event-watch.yml@refs/heads/main',
    BRAVE_API_KEYS: key, BRAVE_API_KEY: key,
    BRAVE_BUDGET_PRIVATE_PROOF: JSON.stringify({
      schemaVersion: 'brave-private-proof-v1', repository, branch: 'brave-usage-ledger',
      ledgerId: randomUUID(), commitmentNonce: 'c'.repeat(64), recordingStartedAt: verifiedAt,
      grants: [{ id: randomUUID(), keyId: keyFingerprint(key), scope: 'provider_enforced_free_only', source: 'owner_dashboard',
        evidenceSha256: 'a'.repeat(64), accountPlanBindingSha256: 'b'.repeat(64), verifiedAt, expiresAt,
        protectionEndsAt: expiresAt, requestLimit: 1, freeOnlyEnabled: true, hardStopConfirmed: true,
        plan: 'search_postpaid', bindingType: 'verified_dashboard_login_and_plan_key', loginIdentityVerified: true,
        planKeyAssociationVerified: true, accountObservation: { source: 'owner_dashboard', observedAt: verifiedAt,
          requestsUsed: 0, usageCostUsd: '0.00', outOfPocketCostUsd: '0.00', monthlyFreeCreditUsd: '5.00' } }]
    })
  };
}

test('provider gate refuses other repositories, non-main refs and missing, rotated or ambiguous keys without any dispatch', async () => {
  const env = providerCapEnvironment(), answer = { results: [] };
  for (const patch of [{ GITHUB_ACTIONS: 'false' }, { GITHUB_REPOSITORY: 'another/repository' },
    { GITHUB_REF: 'refs/heads/pr' },
    { BRAVE_API_KEYS: '', BRAVE_API_KEY: '' }, { BRAVE_BUDGET_PRIVATE_PROOF: 'SYNTHETIC_SECRET_BAD_JSON' },
    { BRAVE_BUDGET_PRIVATE_PROOF: undefined }, { BRAVE_API_KEYS: 'different', BRAVE_API_KEY: 'different' },
    { BRAVE_API_KEYS: key + ',different' }, { BRAVE_API_KEY: 'different' }, { BRAVE_API_KEYS: key + ' two' }]) {
    const run = createBraveProviderGate({ ...env, ...patch });
    await assert.rejects(run(context, never), /^Error: brave_provider_binding_unverified$/u);
  }
  // Every in-repository consumer, workflow and trigger is admitted on the same terms.
  for (const patch of [{ GITHUB_EVENT_NAME: 'workflow_dispatch' }, { GITHUB_EVENT_NAME: 'workflow_run' },
    { GITHUB_WORKFLOW_REF: 'ctmaomao/gfrr-auto-update-site/.github/workflows/macro-risk-editorial-refresh.yml@refs/heads/main' }]) {
    for (const consumer of ['macro-editorial', 'bubble-editorial', 'oil-news', 'bubble-ceo']) {
      assert.equal(await createBraveProviderGate({ ...env, ...patch })({ ...context, consumer }, () => answer), answer);
    }
  }
  const run = createBraveProviderGate(env);
  await assert.rejects(run({ ...context, key: 'not-the-configured-key' }, never), /brave_provider_binding_unverified/);
  for (let i = 0; i < 51; i++) assert.equal(await run(context, () => answer), answer);
  // An answer that is not a result list is refused as an unknown outcome, and the gate then stays stopped.
  // A news answer is accepted with its list, with an empty list, or (type "news") without one.
  for (const good of [{ type: 'news', results: [{ title: 'x' }] }, { results: [] }, { results: [], errors: [] }, { type: 'news', query: { original: 'x' } }, { type: 'news', results: null }]) {
    assert.equal(await createBraveProviderGate(env)(context, () => good), good);
  }
  for (const bad of ['ok', null, undefined, [], {}, { results: null }, { type: 'news', results: 'x' }, { type: 'web' },
    { results: [], error: 'x' }, { results: [], errors: ['x'] }, { type: 'news', error: { code: 'x' } }]) {
    const gate = createBraveProviderGate(env); let calls = 0;
    await assert.rejects(gate(context, () => { calls++; return bad; }),
      error => error.budgetCode === 'brave_provider_outcome_unknown' && error.providerRequestAttempted === true);
    await assert.rejects(gate(context, never), error => error.budgetCode === 'brave_provider_outcome_unknown' && error.providerRequestAttempted === false);
    assert.equal(calls, 1);
  }
});

test('real Oil collector treats quota refusals as Brave-only, leaves Tavily intact, and probes again next run', async t => {
  const checkpoint = [];
  let firstResponse;
  const gdeltPath = mkdtempSync(join(tmpdir(), 'synthetic-gdelt-provider-cap-'));
  t.after(() => rmSync(gdeltPath, { recursive: true, force: true }));
  const env = providerCapEnvironment();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const host = new URL(url).hostname;
    checkpoint.push(host);
    switch (host) {
      case 'api.search.brave.com':
        assert.equal(options.headers['X-Subscription-Token'], key);
        assert.equal(options.redirect, 'error');
        if (firstResponse === 'transport') throw new TypeError('SYNTHETIC_PRIVATE_BODY');
        return firstResponse ? new Response('SYNTHETIC_PRIVATE_BODY', { status: firstResponse }) : Response.json({ results: [] });
      case 'api.gdeltproject.org': return Response.json({ articles: [] });
      case 'api.tavily.com': return Response.json({ results: [], usage: { credits: 1 } });
      default: assert.fail('unexpected API or accounting: ' + host);
    }
  });
  const execute = (braveBudget, includeGdelt = false) => runDiagnosis({ allowNetwork: true,
    sources: ['brave', 'tavily', ...(includeGdelt ? ['gdelt_doc'] : [])], gdeltCachePath: join(gdeltPath, 'absent.json'),
    windowDays: 7, maxResults: 5, writeOutput: false, braveBudget,
    budget: createTavilyBudget({ store: memory(emptyLedger()), now: () => clock, readUsage: async () => usage() }) });
  for (const name of ['BRAVE_API_KEYS', 'BRAVE_API_KEY', 'TAVILY_API_KEYS', 'TAVILY_API_KEY']) {
    const original = process.env[name];
    process.env[name] = key;
    t.after(() => { if (original === undefined) delete process.env[name]; else process.env[name] = original; });
  }
  const disabled = await execute(undefined);
  assert.equal(disabled.sourceResults[0].networkUsed, false);
  assert.ok(disabled.sourceResults[0].queryRuns.every(row => row.error === 'brave_provider_binding_unverified'));
  assert.deepEqual(checkpoint, Array(4).fill('api.tavily.com'));
  for (const status of [402, 432, 433, 429, 503, 'transport']) {
    firstResponse = status;
    checkpoint.length = 0;
    const run = createBraveProviderGate(env);
    const { sourceResults: [brave, tavily, gdelt] } = await execute(run, status === 402);
    assert.deepEqual(checkpoint, ['api.search.brave.com', ...Array(4).fill('api.tavily.com'),
      ...(status === 402 ? ['api.gdeltproject.org'] : [])]);
    if (status === 402) assert.equal(gdelt.status, 'ok');
    assert.equal(brave.networkUsed, true);
    assert.equal(brave.status, 'error');
    const reason = status === 429 ? 'rate_limited' : [503, 'transport'].includes(status) ? 'outcome_unknown' : 'quota_unavailable';
    assert.deepEqual(brave.queryRuns.map(row => row.error), Array(4).fill('brave_provider_' + reason));
    assert.equal(tavily.status, 'ok');
    assert.doesNotMatch(JSON.stringify(brave), /SYNTHETIC_PRIVATE_BODY|SYNTHETIC_ONLY_SECRET/u);
    await assert.rejects(run(context, never), { providerRequestAttempted: false, httpStatus: reason === 'outcome_unknown' ? undefined : status });
  }
  firstResponse = null;
  checkpoint.length = 0;
  const { sourceResults: [brave, tavily] } = await execute(createBraveProviderGate(env));
  assert.deepEqual(checkpoint, [...Array(4).fill('api.search.brave.com'), ...Array(4).fill('api.tavily.com')]);
  assert.equal(brave.status, 'ok'); assert.equal(tavily.status, 'ok');
});
