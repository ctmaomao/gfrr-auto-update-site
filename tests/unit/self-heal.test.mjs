import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { MAX_ATTEMPTS, REFRESHES, githubApi, judgeRefresh, selfHeal } from '../../scripts/self-heal.mjs';

const NOW = Date.parse('2026-12-30T15:00:00Z');
const at = hours => new Date(NOW - hours * 3_600_000).toISOString();
const run = (hours, conclusion, extra = {}) => ({ created_at: at(hours), status: 'completed', conclusion, event: 'schedule',
  actor: { login: 'owner' }, html_url: `https://example.invalid/${hours}`, ...extra });
const bot = (hours, conclusion) => run(hours, conclusion, { event: 'workflow_dispatch', actor: { login: 'github-actions[bot]' } });
const act = (...runs) => judgeRefresh(runs, { maxAgeHours: 36 }, NOW).action;

test('a refresh is started again after a failure or a missed schedule, twice at most', () => {
  assert.equal(act(run(12, 'success')), 'none');
  assert.equal(act(run(37, 'success')), 'restart');
  assert.equal(act(run(3, 'failure'), run(27, 'success')), 'restart');
  assert.equal(act(run(3, 'success'), run(27, 'failure')), 'none');
  assert.equal(act(bot(3, 'failure'), run(12, 'failure'), run(30, 'success')), 'restart');
  const spent = judgeRefresh([bot(3, 'failure'), bot(7, 'failure'), run(12, 'failure'), run(36, 'success')], { maxAgeHours: 36 }, NOW);
  assert.deepEqual(spent, { action: 'alarm', failed: true, attempts: MAX_ATTEMPTS, ageHours: 36, url: 'https://example.invalid/3' });
  // A person's own reruns, and attempts before the last success, do not use up the two.
  assert.equal(act(run(3, 'failure', { event: 'workflow_dispatch' }), bot(5, 'failure'), run(30, 'success')), 'restart');
  assert.equal(act(run(3, 'failure'), run(27, 'success'), bot(50, 'failure'), bot(60, 'failure')), 'restart');
});

test('running, very recent and unfinished history is left alone', () => {
  assert.equal(act(run(0.1, null, { status: 'queued' }), run(50, 'success')), 'wait');
  assert.equal(act(run(0.5, 'failure'), run(50, 'success')), 'wait');
  assert.equal(act(run(2, 'cancelled'), run(12, 'success')), 'none');
  assert.equal(act(run(2, 'skipped')), 'none');
  assert.equal(act(), 'none');
});

function rehearsal({ histories = {}, broken = [], refused = null, now = NOW, headAge = 9 } = {}) {
  const sent = [], logs = [];
  const api = async (method, route, body) => {
    if (route === 'commits/main') return { commit: { committer: { date: at(headAge) } } };
    const file = route.split('/')[2];
    if (broken.includes(file)) throw new Error('HTTP 503');
    if (method === 'POST' && refused) throw new Error(refused);
    if (method === 'POST') { sent.push([file, body]); return null; }
    return { workflow_runs: histories[file] ?? (file === 'self-heal.yml' ? [] : [run(5, 'success')]) }; // the site is newer than main
  };
  return selfHeal({ api, now, log: line => logs.push(line) }).then(exit => ({ exit, sent, logs: logs.join('\n') }));
}

test('a healthy project sends nothing; one broken lookup neither stops the rest nor calls for a person', async () => {
  assert.deepEqual((await rehearsal()).sent, []);
  const partial = await rehearsal({ broken: ['build-daily-radar-data.yml'], histories: { 'refresh-qqq-market-pricing.yml': [run(200, 'success')] } });
  assert.deepEqual(partial.sent, [['refresh-qqq-market-pricing.yml', { ref: 'main' }]]);
  assert.equal(partial.exit, 0);
  assert.match(partial.logs, /::warning title=.*每日简报（HTTP 503）/u);
});

test('a restart that GitHub refuses calls for a person; one it could not answer is tried next time', async () => {
  const histories = { 'build-daily-radar-data.yml': [run(480, 'success')] };
  const refused = await rehearsal({ histories, refused: 'HTTP 422' });
  assert.equal(refused.exit, 1);
  assert.match(refused.logs, /::error title=需要处理::每日简报：GitHub 拒绝了查询或重跑（HTTP 422）/u);
  for (const passing of ['HTTP 429', 'HTTP 502', 'timeout', 'network']) assert.equal((await rehearsal({ histories, refused: passing })).exit, 0, passing);
});

test('the site is published again only when main has been ahead of it for an hour, twice at most', async () => {
  const pages = 'deploy-static-site-to-pages.yml';
  const play = async (headAge, ...runs) => rehearsal({ headAge, histories: { [pages]: runs } });
  const started = [[pages, { ref: 'main', inputs: { force_deploy: 'false' } }]];
  assert.deepEqual((await play(3, run(5, 'success'))).sent, started);
  assert.deepEqual((await play(3, run(2, 'cancelled'), run(5, 'success'))).sent, started);
  assert.deepEqual((await play(3, run(2, 'success'))).sent, []);
  assert.deepEqual((await play(0.5, run(5, 'success'))).sent, []);
  assert.deepEqual((await play(3, run(1, null, { status: 'in_progress' }), run(5, 'success'))).sent, []);
  const spent = await play(9, bot(2, 'failure'), bot(5, 'failure'), run(10, 'success'));
  assert.deepEqual([spent.exit, spent.sent], [1, []]);
});

test('the weekly bubble page is recovered by its free twin, whose success also counts', async () => {
  const late = { 'refresh-bubble-watch.yml': [run(200, 'success')], 'refresh-bubble-watch-free.yml': [] };
  assert.deepEqual((await rehearsal({ histories: late })).sent, [['refresh-bubble-watch-free.yml', { ref: 'main' }]]);
  assert.deepEqual((await rehearsal({ histories: { ...late, 'refresh-bubble-watch-free.yml': [bot(20, 'success')] } })).sent, []);
});

test('thermal data is not restarted while the new UTC day is still empty', async () => {
  const histories = { 'refresh-oil-thermal-watch.yml': [run(60, 'success')] };
  assert.equal((await rehearsal({ histories })).sent.length, 1);
  assert.equal((await rehearsal({ histories, now: Date.parse('2026-12-31T03:00:00Z') })).sent.some(([file]) => file.includes('thermal')), false);
});

test('two failed attempts call for a person once a day, in the run result', async () => {
  const spent = { 'build-daily-radar-data.yml': [bot(3, 'failure'), bot(7, 'failure'), run(50, 'success')] };
  const first = await rehearsal({ histories: spent });
  assert.deepEqual([first.exit, first.sent], [1, []]);
  assert.match(first.logs, /::error title=需要处理::每日简报：自动重跑 2 次仍未成功，已 50 小时没有更新。失败记录 https/u);
  const later = await rehearsal({ histories: { ...spent, 'self-heal.yml': [run(4, 'failure')] } });
  assert.equal(later.exit, 0);
  assert.match(later.logs, /::warning title=需要处理/u);
  assert.equal((await rehearsal({ histories: { ...spent, 'self-heal.yml': [run(23, 'failure')] } })).exit, 1);
});

test('only free refreshes that accept a manual start on main are listed', () => {
  for (const { workflow, restart = workflow } of REFRESHES) {
    const text = fs.readFileSync(`.github/workflows/${restart}`, 'utf8');
    assert.match(text, /^  workflow_dispatch:/mu, restart);
    assert.doesNotMatch(text, /DEEPSEEK_API_KEY|ACLED_DOWNLOAD|required: true/u, restart);
  }
  const workflow = fs.readFileSync('.github/workflows/self-heal.yml', 'utf8');
  assert.doesNotMatch(workflow, /secrets\.|contents: write/u);
});

test('reads are repeated, a dispatch is sent once', async () => {
  const play = async (method, responses) => {
    let calls = 0;
    const api = githubApi({ repository: 'o/r', token: 't', wait: async () => {}, fetchImpl: async () => { const next = responses[calls++]; if (next instanceof Error) throw next; return next; } });
    const result = await api(method, 'x', method === 'POST' ? {} : undefined).catch(error => error.message);
    return [calls, result];
  };
  const down = () => new Response('', { status: 503 });
  assert.deepEqual(await play('GET', [down(), new Error('reset'), Response.json({ ok: 1 })]), [3, { ok: 1 }]);
  assert.deepEqual(await play('GET', [down(), down(), down()]), [3, 'HTTP 503']);
  assert.deepEqual(await play('POST', [down(), new Response(null, { status: 204 })]), [1, 'HTTP 503']);
  assert.deepEqual(await play('POST', [new Response(null, { status: 204 })]), [1, null]);
});
