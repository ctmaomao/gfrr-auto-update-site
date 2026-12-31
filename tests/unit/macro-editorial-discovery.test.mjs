// Search-only fixtures inject the accounting boundary; budget tests exercise real reservations.
const budget = async (_context, request) => request();
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectProvider } from '../../scripts/macro-risk/collect-editorial-news.mjs';
import { EDITORIAL_TOPICS, validateNewsDiscovery } from '../../scripts/macro-risk/editorial-contract.mjs';
import { assessEditorialNewsReadiness, buildNewsDiscovery, describeProviderHealth, formatProviderHealth } from '../../scripts/macro-risk/editorial-news.mjs';
import { buildEditorialInput } from '../../scripts/macro-risk/editorial-input.mjs';
import { OFR_EDITORIAL_TIME, ofrEditorialFixture } from '../fixtures/macro-editorial-ofr.mjs';
import { buildTavilyEditorialSearch, normalizeTavilyEditorialResults, officialReleaseDate } from '../../scripts/macro-risk/editorial-search-plan.mjs';

const fedUrl = 'https://www.federalreserve.gov/newsevents/speech/waller20260903a.htm';
const blsUrl = 'https://www.bls.gov/news.release/archives/empsit_09042026.htm';
const window = { generatedAt: '2026-09-06T04:27:23Z', windowStart: '2026-08-30', windowEnd: '2026-09-06' };
const healthy = Object.fromEntries(['tavily', 'brave'].map(provider => [provider, {
  status: 'ok', successCount: 6, failureCount: 0,
  queryRuns: EDITORIAL_TOPICS.map(topic => ({ topic, status: 'ok', resultCount: 1 }))
}]));
const row = (overrides = {}) => ({ provider: 'brave', topic: 'central_bank_inflation',
  title: 'Economic outlook and policy discussion', url: 'https://example.com/policy',
  publishedAt: '2026-09-03T10:00:00Z', snippet: 'Synthetic policy commentary discusses the economic outlook and uncertainty around future interest rates.', ...overrides });
const discover = rawStories => buildNewsDiscovery({ ...window, sourceStatus: healthy, rawStories });

test('six slots keep four news searches and allocate exactly two basic primary searches', () => {
  const plans = EDITORIAL_TOPICS.map(topic => buildTavilyEditorialSearch(topic, 'broad query'));
  assert.equal(plans.filter(p => p.topic === 'general').length, 2);
  assert.equal(plans.filter(p => p.topic === 'news').length, 4);
  for (const plan of plans) {
    assert.equal(plan.max_results, 5);
    assert.equal(plan.search_depth, 'basic');
    assert.equal(plan.time_range, 'week');
    assert.equal(plan.include_answer, false);
    assert.equal(plan.include_raw_content, false);
  }
  assert.deepEqual(plans[0].include_domains, ['federalreserve.gov']);
  assert.match(plans[0].query, /monetary policy, discount rate minutes, economic outlook or bank supervision/u);
  assert.deepEqual(plans[3].include_domains, ['bls.gov']);
});

test('only exact official dated release paths yield publication dates', () => {
  assert.equal(officialReleaseDate(fedUrl), '2026-09-03T00:00:00.000Z');
  assert.equal(officialReleaseDate(blsUrl), '2026-09-04T00:00:00.000Z');
  assert.equal(officialReleaseDate('https://federalreserve.gov/newsevents/pressreleases/monetary20260902a.htm'), '2026-09-02T00:00:00.000Z');
  for (const url of [fedUrl.replace('20260903', '20260230'), fedUrl.replace('https:', 'http:'),
    fedUrl.replace('www.federalreserve.gov', 'federalreserve.gov.example.com'),
    fedUrl.replace('www.federalreserve.gov', 'user:password@www.federalreserve.gov'),
    'https://federalreserve.gov/newsevents/2026-speeches.htm',
    'https://bls.gov/news.release/empsit.nr0.htm?date=20260904',
    blsUrl.replace('09042026', '02302026'), 'not a url']) assert.equal(officialReleaseDate(url), null, url);
});

test('general results require registered domain and dated release, ignoring index update date', () => {
  const request = buildTavilyEditorialSearch('central_bank_inflation', 'broad');
  const rows = normalizeTavilyEditorialResults('central_bank_inflation', { results: [
    { url: fedUrl, title: 'Policy outlook', published_date: '2026-09-06', content: 'Bounded synthetic context' },
    { url: blsUrl, title: 'Wrong topic domain' },
    { url: 'https://federalreserve.gov/newsevents.htm', title: 'Updated landing page', published_date: '2026-09-06' }
  ] }, request);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].publishedAt, '2026-09-03T00:00:00.000Z');
});

test('discovery-only incident remains skipped; a current official release makes input eligible', () => {
  const incident = discover([row()]);
  assert.equal(assessEditorialNewsReadiness(incident).expectedSkip, true);
  const recovered = discover([row(), row({ provider: 'tavily', url: fedUrl })]);
  assert.equal(assessEditorialNewsReadiness(recovered).editorialReady, true);
  assert.equal(recovered.stories[0].evidenceStatus, 'official');
  assert.deepEqual(validateNewsDiscovery(recovered).errors, []);
});

test('old, future, undated releases cannot lend credibility to matching current commentary', () => {
  for (const publishedAt of ['2026-08-29T23:59:59Z', '2026-09-07T00:00:00Z', '2026-09-06T05:00:00Z', null, 'yesterday', 'invalid']) {
    const discovery = discover([row(), row({ url: fedUrl, publishedAt })]);
    assert.equal(discovery.stories.length, 1);
    assert.equal(discovery.stories[0].evidenceStatus, 'discovery_only');
    assert.equal(assessEditorialNewsReadiness(discovery).expectedSkip, true);
  }
});

test('two indexes of one publisher remain discovery-only', () => {
  const d = discover([row(), row({ provider: 'tavily' })]);
  assert.equal(d.stories.length, 1);
  assert.equal(d.stories[0].evidenceStatus, 'discovery_only');
  assert.equal(assessEditorialNewsReadiness(d).editorialReady, false);
});

const reuters = (overrides = {}) => row({ title: 'Credit funds face higher withdrawals', url: 'https://www.reuters.com/markets/credit-funds', ...overrides });

test('one excerpt from a registered publisher is named media: usable, ranked below confirmed news', () => {
  const alone = discover([row(), reuters()]);
  assert.deepEqual(alone.stories.map(s => [s.evidenceStatus, s.sourceName]), [['attributed_media', 'Reuters'], ['discovery_only', undefined]]);
  assert.deepEqual(validateNewsDiscovery(alone).errors, []);
  const ready = assessEditorialNewsReadiness(alone);
  assert.deepEqual([ready.editorialReady, ready.credibleCount, ready.attributedMediaCount, ready.officialCount], [true, 1, 1, 0]);
  assert.ok(alone.dataGaps.some(gap => gap.includes('不代表独立核实')));
  const ranked = discover([reuters(), row({ provider: 'tavily', url: fedUrl })]);
  assert.deepEqual(ranked.stories.map(s => s.evidenceStatus), ['official', 'attributed_media']);
  const confirmed = discover([reuters(), row({ title: 'Credit funds face higher withdrawals', snippet: 'A second newsroom separately describes larger redemption requests at several private credit vehicles this quarter.' })]);
  assert.deepEqual(confirmed.stories.map(s => s.evidenceStatus), ['cross_checked']);
});

test('named media needs the exact publisher site, an article page and a real excerpt', () => {
  for (const overrides of [...[
    'reuters.com.example.org/markets/credit-funds', 'notreuters.com/markets/credit-funds',
    'www.reuters.com/sponsored/credit-funds', 'www.reuters.com/pr-newswire/credit-funds', 'www.reuters.com/plus/credit-funds',
    'www.bloomberg.com/press-releases/2026-09-02/credit-fund-closes', 'www.bloomberg.com/sponsored-content/credit-funds', 'sponsored.bloomberg.com/credit-funds',
    'www.morningstar.com/news/globe-newswire/1/credit-fund', 'www.morningstar.com/news/accesswire/1/credit-fund', 'community.morningstar.com/credit-funds',
    'deloitte.wsj.com/credit-funds', 'partners.wsj.com/credit-funds', 'www.ft.com/partnercontent/credit-funds', 'channels.ft.com/credit-funds'
  ].map(address => ({ url: `https://${address}` })),
    { snippet: 'NEW YORK--(BUSINESS WIRE)--Acme Capital today announced the final close of its second private credit fund with two billion dollars of commitments.' },
    { snippet: 'Withdrawals rose again.' }, { snippet: 'Subscribe to read this article about withdrawals from private credit funds and the outlook for lenders this year.' }]) {
    const d = discover([reuters(overrides)]);
    assert.equal(d.stories[0].evidenceStatus, 'discovery_only', JSON.stringify(overrides));
    assert.equal(assessEditorialNewsReadiness(d).editorialReady, false);
  }
  const edition = discover([reuters({ url: 'https://global.morningstar.com/en-nd/markets/credit-funds' })]);
  assert.deepEqual([edition.stories[0].evidenceStatus, edition.stories[0].sourceName], ['attributed_media', 'Morningstar']);
  const copied = discover([reuters(), reuters({ url: 'https://example.com/copied-credit-funds', publishedAt: '2026-09-04T09:00:00Z' })]);
  assert.deepEqual(copied.stories.map(s => [s.evidenceStatus, s.domain]), [['attributed_media', 'reuters.com']]);
  const relabelled = discover([row()]);
  Object.assign(relabelled.stories[0], { evidenceStatus: 'attributed_media', sourceName: 'Reuters' });
  assert.match(validateNewsDiscovery(relabelled).errors.join('\n'), /attributed_media requires a registered publisher/u);
});

test('invalid discovery windows fail closed', () => {
  for (const change of [{ windowStart: 'invalid' }, { generatedAt: 'invalid' }, { windowStart: '2026-09-07' }]) {
    assert.throws(() => buildNewsDiscovery({ ...window, ...change, rawStories: [], sourceStatus: healthy }), /invalid news discovery window/);
  }
});

test('actual Tavily collector uses six requests, recovers primary evidence without extra API calls', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.tavily.com/search');
    assert.ok(init.signal instanceof AbortSignal);
    const body = JSON.parse(init.body); calls.push(body);
    const primaryUrl = body.include_domains?.[0] === 'federalreserve.gov' ? fedUrl : blsUrl;
    return new Response(JSON.stringify({ results: [{
      title: 'Synthetic current economic release', url: body.topic === 'general' ? primaryUrl : 'https://example.com/news',
      content: body.include_domains?.[0] === 'bls.gov' ? 'Synthetic test: Payrolls rose.' : 'Synthetic bounded test snippet', ...(body.topic === 'general' ? {} : { published_date: '2026-09-03T10:00:00Z' })
    }] }));
  });
  const collected = await collectProvider('tavily', ['synthetic-test-key'], { budget });
  assert.equal(calls.length, 6);
  assert.equal(collected.status.status, 'ok');
  assert.equal(collected.rows.length, 6);
  const discovery = discover(collected.rows);
  assert.equal(assessEditorialNewsReadiness(discovery).officialCount, 2);
  assert.deepEqual(validateNewsDiscovery(discovery).errors, []);
  assert.equal(JSON.stringify(discovery).includes('synthetic-test-key'), false);
});

test('the existing Tavily Fed slot can clear the input evidence gate while Brave is unavailable', async (t) => {
  const { createBraveProviderGate } = await import('../../scripts/lib/brave-provider-cap.mjs');
  const replayWindow = { generatedAt: '2026-12-01T11:09:00Z', windowStart: '2026-11-24', windowEnd: '2026-12-01' };
  const official = 'https://www.federalreserve.gov/newsevents/speech/bowman20261125a.htm';
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.tavily.com/search');
    const request = JSON.parse(init.body);
    return new Response(JSON.stringify({ results: request.include_domains?.[0] === 'federalreserve.gov' ? [
      { url: official, title: 'Modernizing Banking Supervision: A Shared Agenda for the Americas',
        content: 'The vice chair discussed supervisory authority to act on material bank risks and noted that uninsured deposits and liquidity preparedness were vulnerabilities at Silicon Valley Bank.' },
      { url: official.replace('20261125', '20261123'), title: 'Outside the current release window',
        published_date: '2026-12-01', content: 'An older test result must not be refreshed by its search index timestamp.' },
      { url: 'https://www.federalreserve.gov/newsevents.htm', title: 'Undated landing page', published_date: '2026-12-01' },
      { url: official.replace('www.federalreserve.gov', 'federalreserve.gov.example.com'), title: 'Unregistered source' }
    ] : [] }));
  });
  const tavily = await collectProvider('tavily', ['synthetic-test-key'], { budget });
  const brave = await collectProvider('brave', ['synthetic-test-key'], { braveBudget: createBraveProviderGate({}) });
  const discovery = buildNewsDiscovery({ ...replayWindow, rawStories: tavily.rows, sourceStatus: { tavily: tavily.status, brave: brave.status } });
  assert.equal(mock.mock.callCount(), 6);
  assert.deepEqual(discovery.stories.map(s => [s.id.split(':')[1], s.publishedAt, s.evidenceStatus]),
    [['central_bank_inflation', '2026-11-25T00:00:00.000Z', 'official']]);
  assert.deepEqual(validateNewsDiscovery(discovery).errors, []);
  assert.equal(assessEditorialNewsReadiness(discovery).editorialReady, true);
  assert.equal(assessEditorialNewsReadiness(discovery).expectedSkip, false);
  assert.equal(describeProviderHealth(discovery)[1].status, 'error');
});

test('actual Brave collector keeps its six news searches', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    const parsed = new URL(url); calls++;
    assert.equal(parsed.pathname, '/res/v1/news/search');
    assert.equal(parsed.searchParams.get('count'), '5');
    assert.equal(parsed.searchParams.get('freshness'), 'pw');
    return new Response(JSON.stringify({ results: [] }));
  });
  const collected = await collectProvider('brave', ['synthetic-test-key'], { braveBudget: budget });
  assert.equal(calls, 6);
  assert.equal(collected.status.status, 'ok');
});

test('malformed responses and HTTP errors remain source-health failures, not expected skips', async (t) => {
  // Captured, not printed: in Actions the runner turns this line into a warning on a healthy run.
  const warn = t.mock.method(console, 'warn', () => {});
  for (const response of [() => new Response('{}'), () => new Response('{}', { status: 432 })]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => response());
    const collected = await collectProvider('tavily', ['synthetic-test-key'], { budget });
    assert.equal(collected.status.status, 'error');
    assert.equal(collected.status.failureCount, 6);
    const d = buildNewsDiscovery({ ...window, rawStories: collected.rows, sourceStatus: { ...healthy, tavily: collected.status } });
    assert.equal(assessEditorialNewsReadiness(d).expectedSkip, false);
    mock.mock.restore();
  }
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /http_432_plan_limit: exhausted key paused/u);
});

test('without keys collector performs no network requests', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { assert.fail('unexpected request'); });
  const collected = await collectProvider('tavily', []);
  assert.equal(collected.status.status, 'not_configured');
});

// Shape of the 2026-09-21 production failure: the durable Tavily account budget
// refused the first query and stopped the session, so only Brave returned news
// and none of it was official or cross-checked.
function commentaryStories() {
  return EDITORIAL_TOPICS.map((topic, index) => ({ provider: 'brave', topic,
    title: `Commentary ${index} on current macro conditions`, url: `https://outlet-${index}.example.com/story`,
    publishedAt: '2026-09-03T10:00:00Z' }));
}
const healthyProviderStatus = () => ({ status: 'ok', successCount: 6, failureCount: 0,
  queryRuns: EDITORIAL_TOPICS.map((topic) => ({ topic, status: 'ok', resultCount: 1 })) });

function budgetHeldDiscovery() {
  return buildNewsDiscovery({ ...window, rawStories: commentaryStories(), sourceStatus: {
    tavily: { status: 'error', successCount: 0, failureCount: 6, queryRuns: EDITORIAL_TOPICS.map((topic, index) => ({
      topic, status: 'error', resultCount: 0,
      error: index === 0 ? 'tavily_budget_account_limit' : 'tavily_budget_session_stopped', providerRequestAttempted: false
    })) },
    brave: healthyProviderStatus()
  } });
}

// Same empty outcome, but the index really failed: this must stay a hard failure.
function brokenProviderDiscovery(error = 'http_432_plan_limit') {
  return buildNewsDiscovery({ ...window, rawStories: commentaryStories(), sourceStatus: {
    tavily: { status: 'error', successCount: 0, failureCount: 6,
      queryRuns: EDITORIAL_TOPICS.map((topic) => ({ topic, status: 'error', resultCount: 0, error })) },
    brave: healthyProviderStatus()
  } });
}

test('degraded no-credible discovery reports bounded classified provider diagnostics', () => {
  const discovery = budgetHeldDiscovery();
  const readiness = assessEditorialNewsReadiness(discovery);
  assert.equal(discovery.status, 'insufficient');
  assert.deepEqual(validateNewsDiscovery(discovery).errors, []);
  assert.equal(readiness.editorialReady, false);
  assert.deepEqual(describeProviderHealth(discovery), [
    { provider: 'tavily', status: 'error', successCount: 0, failureCount: 6,
      errors: ['tavily_budget_account_limit', 'tavily_budget_session_stopped'] },
    { provider: 'brave', status: 'ok', successCount: 6, failureCount: 0, errors: [] }
  ]);
  assert.equal(formatProviderHealth(describeProviderHealth(discovery)),
    'tavily=error(failed=6, errors=tavily_budget_account_limit|tavily_budget_session_stopped); brave=ok(failed=0)');
});

test('provider diagnostics never echo unclassified or unbounded provider text', () => {
  const health = describeProviderHealth({ sourceStatus: {
    tavily: { status: 'HTTP 432 PRIVATE_BODY', successCount: 'x', failureCount: -1,
      queryRuns: [{ error: 'PRIVATE RAW BODY https://example.com/?key=secret' }, { error: 'http_432_plan_limit' }, { error: 42 }] },
    brave: { status: 'ok', successCount: 6, failureCount: 0, queryRuns: [] }
  } });
  assert.deepEqual(health[0], { provider: 'tavily', status: 'unrecognized', successCount: 0, failureCount: 0, errors: ['http_432_plan_limit'] });
  assert.deepEqual(health[1], { provider: 'brave', status: 'ok', successCount: 6, failureCount: 0, errors: [] });
  assert.deepEqual(describeProviderHealth(undefined).map(({ status }) => status), ['missing', 'missing']);
  assert.ok(!formatProviderHealth(health).includes('PRIVATE'));
});

// ADR-0060: a hold raised by our own budget guard before any request skips, while
// every real provider failure keeps the hard failure.
for (const error of ['http_432_plan_limit', 'http_429_rate_limited', 'request_timeout', 'invalid_json', 'network_error']) {
  test(`a real provider failure (${error}) stays a source-health hard failure`, () => {
    const readiness = assessEditorialNewsReadiness(brokenProviderDiscovery(error));
    assert.equal(readiness.editorialReady, false);
    assert.equal(readiness.expectedSkip, false);
    assert.equal(readiness.reason, 'news_source_health_incomplete');
  });
}

test('a pre-network budget hold with zero credible news becomes an explicit budget skip', () => {
  const readiness = assessEditorialNewsReadiness(budgetHeldDiscovery());
  assert.equal(readiness.editorialReady, false);
  assert.equal(readiness.expectedSkip, true);
  assert.equal(readiness.reason, 'search_budget_exhausted');
  assert.equal(readiness.credibleCount, 0);
});

test('a budget hold never masks a second real provider failure or a missing key', () => {
  const held = budgetHeldDiscovery();
  const withBrokenBrave = { ...held, sourceStatus: { ...held.sourceStatus, brave: { status: 'error' } } };
  assert.equal(assessEditorialNewsReadiness(withBrokenBrave).reason, 'news_source_health_incomplete');
  const withMixedTavily = { ...held, sourceStatus: { ...held.sourceStatus, tavily: {
    status: 'error', successCount: 0, failureCount: 6,
    queryRuns: [...held.sourceStatus.tavily.queryRuns.slice(1), { topic: EDITORIAL_TOPICS[0], status: 'error', resultCount: 0, error: 'http_401_unauthorized' }] } } };
  assert.equal(assessEditorialNewsReadiness(withMixedTavily).reason, 'news_source_health_incomplete');
  const withoutBraveKey = { ...held, sourceStatus: { ...held.sourceStatus, brave: { status: 'not_configured', successCount: 0, failureCount: 6, queryRuns: [] } } };
  assert.equal(assessEditorialNewsReadiness(withoutBraveKey).reason, 'news_source_health_incomplete');
});

test('Brave refused before dispatch with fully healthy Tavily is a source-health hard failure', async (t) => {
  const { createBraveProviderGate } = await import('../../scripts/lib/brave-provider-cap.mjs');
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected provider request'));
  const { status: brave } = await collectProvider('brave', ['synthetic-offline-key'], { braveBudget: createBraveProviderGate({}) });
  assert.equal(fetch.mock.callCount(), 0);
  const discovery = buildNewsDiscovery({ ...window, rawStories: [], sourceStatus: { ...healthy, brave } });
  const { reason, editorialReady, expectedSkip } = assessEditorialNewsReadiness(discovery);
  assert.deepEqual({ reason, editorialReady, expectedSkip }, {
    reason: 'news_source_health_incomplete', editorialReady: false, expectedSkip: false
  });
  assert.equal(describeProviderHealth(discovery)[1].status, 'error');

  const dir = mkdtempSync(join(tmpdir(), 'gfrr-macro-editorial-'));
  const file = join(dir, 'news-discovery.json');
  writeFileSync(file, JSON.stringify(discovery));
  const result = spawnSync(process.execPath,
    ['scripts/macro-risk/build-editorial-input.mjs', '--discovery', file, '--allow-expected-news-skip'],
    { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /news_source_health_incomplete/);
  assert.match(result.stderr, /brave=error\(failed=6, errors=brave_provider_binding_unverified\)/u);
  assert.doesNotMatch(result.stdout, /SKIPPED_|editorial input PASS/);
});

test('a real provider failure fails closed naming the cause, not a generic input error', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'gfrr-macro-editorial-')), 'news-discovery.json');
  writeFileSync(file, JSON.stringify(brokenProviderDiscovery()));
  const result = spawnSync(process.execPath,
    ['scripts/macro-risk/build-editorial-input.mjs', '--discovery', file, '--allow-expected-news-skip'],
    { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /news_source_health_incomplete/);
  assert.match(result.stderr, /http_432_plan_limit/);
  assert.doesNotMatch(result.stderr, /requires at least one official or cross_checked news story/);
  assert.doesNotMatch(result.stdout, /editorial input PASS/);
});

test('a budget hold skips green with its own classification and no artifact', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gfrr-macro-editorial-'));
  const file = join(dir, 'news-discovery.json');
  writeFileSync(file, JSON.stringify(budgetHeldDiscovery()));
  const result = spawnSync(process.execPath,
    ['scripts/macro-risk/build-editorial-input.mjs', '--discovery', file, '--allow-expected-news-skip'],
    { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /SKIP \(classification=SKIPPED_SEARCH_BUDGET_EXHAUSTED, reason=search_budget_exhausted/);
  assert.match(result.stdout, /tavily_budget_account_limit/);
  assert.doesNotMatch(result.stdout, /editorial input PASS/);
  assert.doesNotMatch(result.stderr, /news_source_health_incomplete/);
});

// ADR-0090: exercise the real collector and the production gate, not a fabricated
// failure code. A rate-limit or timed-out response is a request that happened, never a
// green pre-dispatch skip, even though later topics are stopped without a request.
test('actual Brave 429 and timeout retain source-health failure', async (t) => {
  const { createBraveProviderGate } = await import('../../scripts/lib/brave-provider-cap.mjs');
  const { keyFingerprint } = await import('../../scripts/lib/free-search-ledger.mjs');
  const key = 'synthetic-offline-key', repository = 'ctmaomao/gfrr-auto-update-site';
  const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main', BRAVE_API_KEYS: key,
    BRAVE_BUDGET_PRIVATE_PROOF: JSON.stringify({ schemaVersion: 'brave-private-proof-v1', repository, branch: 'brave-usage-ledger',
      grants: [{ keyId: keyFingerprint(key), accountPlanBindingSha256: 'b'.repeat(64), bindingType: 'verified_dashboard_login_and_plan_key',
        loginIdentityVerified: true, planKeyAssociationVerified: true, plan: 'search_postpaid', freeOnlyEnabled: true, hardStopConfirmed: true }] }) };
  for (const [response, code] of [[() => new Response('{}', { status: 429 }), 'brave_provider_rate_limited'],
    [() => { throw Object.assign(new Error('offline timeout'), { name: 'AbortError' }); }, 'brave_provider_outcome_unknown']]) {
    let calls = 0;
    const mocked = t.mock.method(globalThis, 'fetch', async () => { calls++; return response(); });
    const collected = await collectProvider('brave', [key], { braveBudget: createBraveProviderGate(env) });
    assert.equal(calls, 1);
    assert.equal(collected.status.queryRuns[0].providerRequestAttempted, true);
    assert.deepEqual(collected.status.queryRuns.map(run => run.error), Array(6).fill(code));
    const discovery = buildNewsDiscovery({ ...window, rawStories: [], sourceStatus: { ...healthy, brave: collected.status } });
    const readiness = assessEditorialNewsReadiness(discovery);
    assert.equal(readiness.expectedSkip, false);
    assert.equal(readiness.reason, 'news_source_health_incomplete');
    mocked.mock.restore();
  }
});

test('budget codes without affirmative pre-dispatch evidence fail closed', () => {
  const discovery = budgetHeldDiscovery();
  for (const run of discovery.sourceStatus.tavily.queryRuns) delete run.providerRequestAttempted;
  assert.equal(assessEditorialNewsReadiness(discovery).expectedSkip, false);
});

test('stories that will be over seven days old when the pack is built are dropped instead of failing the whole input', () => {
  // The window opens at 2026-10-25T00:00Z; at 12:00Z on November 1 the input contract refuses anything before 12:00Z that day.
  const at = OFR_EDITORIAL_TIME, week = 7 * 86_400_000;
  const story = (n, publishedAt) => row({ title: `Separate policy subject number ${n} ${'abcdefgh'[n].repeat(12)}`,
    url: `https://federalreserve.gov/newsevents/pressreleases/monetary2026103${n}a.htm`, publishedAt });
  const ages = { midnight: '2026-10-25T00:00:00Z', justOver: new Date(Date.parse(at) - week - 60_000).toISOString(),
    aboutToExpire: new Date(Date.parse(at) - week + 1_800_000).toISOString(), kept: new Date(Date.parse(at) - week + 2 * 3_600_000).toISOString() };
  const discovery = buildNewsDiscovery({ generatedAt: at, windowStart: '2026-10-25', windowEnd: '2026-11-01', sourceStatus: healthy,
    rawStories: Object.values(ages).map((publishedAt, n) => story(n, publishedAt)) });
  assert.deepEqual(discovery.stories.map(item => Date.parse(item.publishedAt)), [Date.parse(ages.kept)]);
  // Built half an hour later, as a slow run would.
  const generatedAt = new Date(Date.parse(at) + 1_800_000).toISOString();
  assert.doesNotThrow(() => buildEditorialInput({ radarData: ofrEditorialFixture().radar, discovery, generatedAt }));
});
