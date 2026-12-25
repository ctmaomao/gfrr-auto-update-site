import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIXED_PAGE_TITLES, fetchOfacSummary, parseRecentActions } from '../../scripts/world-order/fetch-ofac.mjs';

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
  const requested = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url) => { requested.push(String(url)); return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }); });
  return { requested, source: await fetchOfacSummary({ config, previousSource }) };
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
    const { source } = await summaryFor(t, body, { previousSource: good, status });
    assert.equal(source.status, 'stale');
    assert.equal(source.summary.recentActionsCount, 18);
    assert.equal(source.reusedPrevious, true);
    t.mock.restoreAll();
  }
});
