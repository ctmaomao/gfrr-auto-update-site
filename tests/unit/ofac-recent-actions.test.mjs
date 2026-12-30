import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCrossValidationMatrix } from '../../scripts/modules/buildCrossValidationMatrix.js';
import { worldOrderSourceClock } from '../../scripts/modules/worldOrderSourceDisplay.js';
import { FIXED_PAGE_TITLES, fetchOfacSummary, parseRecentActions } from '../../scripts/world-order/fetch-ofac.mjs';
import { scoreWorldOrderStress } from '../../scripts/world-order/score-world-order-stress.mjs';
import { checkPublished, dailyChannels, eventsSource, withReadings } from '../helpers/world-order-channels.mjs';

// OFAC's own list as it stood on 2026-12-17, the last day the old page parser worked.
const LISTED = [
  ["2026-12-17","Venezuela-related Designation Removal"],
  ["2026-12-16","Counter Narcotics Designations; Counter Narcotics and North Korea Designations Removals"],
  ["2026-12-15","Cyber-related Designations"],
  ["2026-12-14","Issuance of Amended Russia-related General Licenses and Frequently Asked Questions; Publication of OFAC/OFSI Joint Blog Post"],
  ["2026-12-10","Counter Terrorism Designations and Designation Update; Issuance of Amended Venezuela-related General License and Frequently Asked Question"],
  ["2026-12-09","Counter Terrorism and Counter Narcotics Designations"],
  ["2026-12-08","Iran-related Designations; Counter Terrorism Designations and Designation Removal; Counter Narcotics and Russia-related Designations Removals"],
  ["2026-12-07","Designations Updates; Designations Removals"],
  ["2026-12-02","Iran-related Designation"],
  ["2026-11-23","Iran-related Designations"],
  ["2026-11-20","Iran Designations; Issuance of Cuba Frequently Asked Questions"],
  ["2026-11-19","Counter Narcotics Designations; Cyber-related Designations; Issuance of Illicit Drugs General License; Issuance of Amended Russia-related General License and Frequently Asked Questions"]
].map(([date, title]) => ({ category: 'any', category_label: 'Any', date, id: date, title, url: `/recent-actions/${date.replaceAll('-', '')}/` }));
const NOW = Date.parse('2026-12-18T02:00:00Z');
const config = JSON.parse(readFileSync('config/world-order-rules.json', 'utf8')).ofac;

async function summaryFor(t, body, { previousSource = null, status = 200, now = NOW } = {}) {
  const requested = [], logged = [];
  t.mock.method(console, 'log', line => logged.push(line)); // a mocked failure must not show up as a warning on the CI run
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url) => { requested.push(String(url)); return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }); });
  return { requested, logged, source: await fetchOfacSummary({ config, previousSource }) };
}

test('the official list reproduces the reading published on December 18 from the old page', async t => {
  const { source, requested } = await summaryFor(t, LISTED);
  assert.deepEqual(requested, ['https://ofac.treasury.gov/recent-actions/index.json']);
  assert.equal(source.status, 'ok');
  assert.deepEqual(source.summary, {
    recentActionsCount: 18, listUpdatesCount: 10, enforcementActionsCount: 1, guidanceCount: 4,
    highRiskPrograms: ['Russia', 'Iran', 'North Korea', 'Cyber', 'Terrorism', 'Venezuela'],
    lastUpdated: 'December 17, 2026', sourceFreshness: 'fresh', errors: []
  });
  assert.equal(FIXED_PAGE_TITLES, 8);
  assert.match(source.evidence[0].summary, /最近 10 条行动（最新 2026-12-17）.*含 8 个固定栏目标题：近期行动 18/u);
});

test('only the ten newest actions count, whatever order the file is in; repeated titles count once', () => {
  const picked = parseRecentActions(JSON.stringify([...LISTED].reverse()), NOW);
  assert.equal(picked.length, 10);
  assert.deepEqual(picked.map(item => item.date), LISTED.slice(0, 10).map(item => item.date));
});

// The December 2026 redesign returned 200 with an empty shell, which was published as a healthy
// source with one action for a week and pulled the score down by about 20 points.
const redesigned = '<!doctype html><title>Recent Actions</title><h2>Recent OFAC Actions</h2><p id=action-count>Loading actions...</p>';
for (const [name, body, message] of [
  ['the redesigned page shell', redesigned, /响应解析失败/u],
  ['an object instead of a list', { items: LISTED }, /not a list/u],
  ['an empty list', [], /only 0 usable/u],
  ['fewer than ten usable entries', LISTED.map((row, n) => (n < 9 ? row : { ...row, title: ' ' })), /only 9 usable/u],
  ['renamed fields', LISTED.map(({ title, ...row }) => ({ ...row, headline: title })), /only 0 usable/u],
  ['a list that stopped being updated', LISTED.map(row => ({ ...row, date: row.date.replace('2026', '2025') })), /newest entry 2025-12-17 is out of range/u],
  ['a newest entry in the future', [{ ...LISTED[0], date: '2027-01-05' }, ...LISTED], /newest entry 2027-01-05 is out of range/u],
]) {
  test(`${name} is reported as a failure, never as a quiet day`, async t => {
    const { source } = await summaryFor(t, body);
    assert.equal(source.status, 'error');
    assert.equal(source.summary.recentActionsCount, 0);
    assert.match(source.summary.errors.join(' '), message);
  });
}

test('a failed read keeps the previous summary but marks it stale', async t => {
  const { source: good } = await summaryFor(t, LISTED);
  t.mock.restoreAll();
  for (const [body, status] of [[redesigned, 200], ['unavailable', 503]]) {
    const { source, logged } = await summaryFor(t, body, { previousSource: good, status });
    assert.match(logged.join('\n'), /^::warning::World Order OFAC list not read .*keeping the reading of/u);
    assert.equal(source.status, 'stale');
    assert.equal(source.summary.recentActionsCount, 18);
    assert.equal(source.summary.sourceFreshness, 'stale');
    assert.equal(source.reusedPrevious, true);
    t.mock.restoreAll();
  }
});

test('the previous summary is reused only until its newest action is 45 days old', async t => {
  const { source: good } = await summaryFor(t, LISTED);
  for (const [day, status] of [['2027-01-31', 'stale'], ['2027-02-01', 'error']]) {
    t.mock.restoreAll();
    const { source } = await summaryFor(t, 'unavailable', { previousSource: good, status: 503, now: Date.parse(`${day}T00:00:00Z`) });
    assert.equal(source.status, status, day);
  }
  t.mock.restoreAll();
  const { source } = await summaryFor(t, 'unavailable', { previousSource: { ...good, summary: { ...good.summary, lastUpdated: null } }, status: 503 });
  assert.equal(source.status, 'error');
});

// Until 2026-12-30 the review check refused a stale list, so one failed read stopped the whole refresh.
test('a failed read is published with the same score, and every reader says the reading is old', async t => {
  const world = JSON.parse(readFileSync('data/world-order-stress.json')), dataPayload = JSON.parse(readFileSync('data/radar-data.json'));
  const rules = JSON.parse(readFileSync('config/world-order-rules.json'));
  const { source: good } = await summaryFor(t, LISTED);
  t.mock.restoreAll();
  good.lastFetchedAt = new Date(NOW).toISOString();
  const { source: failed } = await summaryFor(t, 'unavailable', { previousSource: good, status: 503 });
  t.mock.restoreAll();
  const { source: expired } = await summaryFor(t, 'unavailable', { status: 503 });
  t.mock.restoreAll();
  const snapshot = ofac => {
    const gdeltEvents = eventsSource(NOW), structuralChannels = dailyChannels(NOW);
    const scored = scoreWorldOrderStress({ externalSources: { ...world.externalSources, ofac }, marketConfirmation: world.dimensions.marketConfirmation,
      dataPayload, rules, gdeltEvents, structuralChannels, nowMs: NOW });
    const { enabled, status, lastFetchedAt, summary } = ofac;
    return withReadings(world, scored, NOW, { ofac: { enabled, status, lastFetchedAt, summary }, gdeltEvents, structuralChannels });
  };
  const before = snapshot(good), after = snapshot(failed);
  assert.equal(after.externalSources.ofac.status, 'stale');
  assert.equal(after.score, before.score);
  for (const key of Object.keys(before.dimensions)) assert.equal(after.dimensions[key].score, before.dimensions[key].score, key);
  const evidence = item => item.dimensions.economicWeaponization.evidence.find(entry => entry.source === 'OFAC');
  assert.match(evidence(after).summary, /沿用上次的读数/u);
  assert.ok(evidence(after).confidence < evidence(before).confidence);
  assert.match(worldOrderSourceClock(after, NOW), /美国制裁名单本轮没有读到，沿用 2026-12-18 的读数。$/u);
  assert.doesNotMatch(worldOrderSourceClock(before, NOW), /美国制裁名单/u);
  const narrative = item => buildCrossValidationMatrix(dataPayload, item).narratives.find(entry => entry.id === 'world_order_pressure_crossing');
  assert.match(JSON.stringify(narrative(after).missingEvidence), /美国制裁名单来源没有更新/u);
  assert.doesNotMatch(JSON.stringify(narrative(before).missingEvidence), /美国制裁名单/u);
  assert.match(JSON.stringify(narrative(after).supportingEvidence), /不能确认当前活动/u);
  assert.match(JSON.stringify(narrative(before).supportingEvidence), /存在现实活动/u);
  for (const script of ['check-world-order-stress.mjs', 'check-world-order-stress-review.mjs', 'check-world-order-narrative-density.mjs']) {
    const run = checkPublished(script, after);
    assert.equal(run.status, 0, `${script}\n${run.stdout}${run.stderr}`);
  }
  // With nothing recent enough to keep, the score would be wrong, so publication still stops.
  const refused = checkPublished('check-world-order-narrative-density.mjs', snapshot(expired));
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /ofac_recent_actions/u);
});
