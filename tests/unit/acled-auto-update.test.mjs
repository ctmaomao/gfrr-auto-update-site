import test from 'node:test';
import { isolateFixtureGitEnvironment } from '../helpers/acled-git-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { acledFailureCanWait, runAcledAutoUpdate, acledAutoContext } from '../../scripts/world-order/acled-auto-update.mjs';
import { acledWeekSlot, claimAcledSlot, dispatchAcledFollowup } from '../../scripts/world-order/acled-auto-github.mjs';
import { publishAcledPair } from '../../scripts/world-order/acled-pair-publication.mjs';
import { prepareAcledPairCommit } from '../../scripts/world-order/acled-pair-commit.mjs';
import { checkAcledRefreshReceipt, acledSourceMatches, projectAcledPublishedSource } from '../../scripts/world-order/acled-refresh-receipt.mjs';
import { fetchAcledSummary } from '../../scripts/world-order/fetch-acled.mjs';
import { compactObject } from '../../scripts/world-order/normalize-world-order-inputs.mjs';
import { isReviewedAcledAuthWorkflow, AUTO_WORKFLOW_PATH } from '../../scripts/acled-auth-workflow-policy.mjs';
import { isAcledRepositoryOrigin } from '../../scripts/world-order/acled-repository.mjs';
import { validateAcledPrivateBatch } from '../../scripts/world-order/acled-private-validation.mjs';
import { DETAIL_PAGES } from '../../scripts/world-order/acled-detail-discovery.mjs';
import { workbook } from '../fixtures/acled-weekly-workbook.mjs';
import { acledAutoPlan, validAcledScheduledSlot } from '../../scripts/world-order/acled-auto-cadence.mjs';

const sha = v => createHash('sha256').update(v).digest('hex');
const paths = { weekly: 'config/world-order-acled-regional-weekly.json', monthly: 'config/world-order-acled-global-monthly.json' };
const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
  GITHUB_RUN_ATTEMPT: '1', GITHUB_REPOSITORY: 'ctmaomao/gfrr-auto-update-site',
  GITHUB_WORKFLOW_REF: 'ctmaomao/gfrr-auto-update-site/.github/workflows/acled-auto-update.yml@refs/heads/main',
  ACLED_DOWNLOAD_USERNAME: 'secret_username', ACLED_DOWNLOAD_PASSWORD: 'secret_password', GH_TOKEN: 'secret_token' };
const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const pubHead = 'a'.repeat(40);
const runResponse = () => json({ workflow_run_id: 42, run_url: 'https://api.github.com/repos/ctmaomao/gfrr-auto-update-site/actions/runs/42',
  html_url: 'https://github.com/ctmaomao/gfrr-auto-update-site/actions/runs/42' });
test.beforeEach(isolateFixtureGitEnvironment);

function fixture(t, automatic = false, monthlyWhitespace = false, invalidMonthly = false) {
  const parent = fs.realpathSync(os.tmpdir()), root = fs.mkdtempSync(path.join(parent, 'gfrr-auto-test-'));
  t.after(() => { if (path.dirname(fs.realpathSync(root)) !== parent || !path.basename(root).startsWith('gfrr-auto-test-')) throw new Error('unsafe cleanup'); fs.rmSync(root, { recursive: true }); });
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, GIT_OPTIONAL_LOCKS: '0' } }).trim();
  git(['init', '-b', 'main']); git(['remote', 'add', 'origin', 'https://github.com/ctmaomao/gfrr-auto-update-site.git']);
  const code = ['check-world-order-acled-weekly.mjs', 'check-world-order-acled-monthly.mjs', 'world-order/acled-weekly-coverage.mjs',
    'world-order/acled-weekly-window.mjs', 'world-order/acled-freshness.mjs', 'world-order/acled-monthly-trend.mjs',
    'world-order/sanitize-acled-weekly.mjs', 'world-order/sanitize-acled-monthly.mjs'];
  for (const file of code.map(p => `scripts/${p}`).concat(Object.values(paths))) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.copyFileSync(file, path.join(root, file));
  }
  for (const file of Object.values(paths)) {
    const data = JSON.parse(fs.readFileSync(path.join(root, file)));
    // Fixture mode must not change after production switches to automatic input.
    data.preparedBy = automatic ? 'github-actions-acled-auto' : 'manual';
    if (invalidMonthly && file === paths.monthly) data.global.fatalitiesLatestFullYear = -1;
    fs.writeFileSync(path.join(root, file), `${JSON.stringify(data, null, monthlyWhitespace && file === paths.monthly ? '\t' : 2)}\n${monthlyWhitespace && file === paths.monthly ? '\n' : ''}`);
  }
  git(['-c', 'core.autocrlf=false', 'add', '.']);
  git(['-c', 'user.name=Test', '-c', 'user.email=test@localhost', '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture']);
  const head = git(['rev-parse', 'HEAD']); git(['update-ref', 'refs/remotes/origin/main', head]);
  const candidates = Object.fromEntries(Object.values(paths).map(file => [path.basename(file), JSON.parse(fs.readFileSync(path.join(root, file)))]));
  const calls = [], claims = new Set(); let prepared;
  const collect = async ({ scope = 'pair' } = {}) => { calls.push('collect'); return { report: { status: 'authenticated_zip_batch_read', requestCount: scope === 'weekly' ? 14 : 26,
    logout: 'confirmed', sessionMayRemain: false }, workbooks: [Buffer.from('private')] }; };
  const validate = (_workbooks, { scope = 'pair' } = {}) => { calls.push('validate'); return { report: { status: 'private_validation_passed', cleanupConfirmed: true },
    candidates: structuredClone(Object.fromEntries(Object.entries(candidates).filter(([key]) => scope === 'pair' || key === path.basename(paths.weekly)))) }; };
  const fetchImpl = async (url, options) => {
    assert.equal(options.redirect, 'manual'); assert.ok(options.signal); const body = JSON.parse(options.body);
    if (url.endsWith('/dispatches')) { calls.push('dispatch'); assert.equal(body.ref, 'main'); assert.equal(options.headers['X-GitHub-Api-Version'], '2026-03-10'); return runResponse(); }
    assert.equal(url, 'https://api.github.com/graphql');
    if (body.query.startsWith('query($name:')) { calls.push('claim-query'); return json({ data: { repository: { id: 'R_test', ref: { target: { oid: head } }, claim: claims.has(body.variables.name) ? { id: 'claimed' } : null } } }); }
    if (body.query.includes('createRef')) {
      calls.push('claim'); const input = body.variables.input; assert.equal(input.oid, head); assert.equal(input.repositoryId, 'R_test');
      claims.add(input.name); return json({ data: { createRef: { ref: { prefix: 'refs/tags/', name: input.name.slice(10), target: { oid: head } } } } });
    }
    if (body.query.startsWith('query ')) { calls.push('publish-query'); return json({ data: { repository: { ref: { target: { oid: head } } } } }); }
    calls.push('publish'); assert.equal(body.variables.input.expectedHeadOid, head);
    assert.deepEqual(body.variables.input.fileChanges.additions.map(f => f.path), Object.values(paths));
    for (const f of body.variables.input.fileChanges.additions) assert.equal(JSON.parse(Buffer.from(f.contents, 'base64')).preparedBy, 'github-actions-acled-auto');
    if (monthlyWhitespace) assert.equal(Buffer.from(body.variables.input.fileChanges.additions.find(f => f.path === paths.monthly).contents, 'base64').toString('utf8'), fs.readFileSync(path.join(root, paths.monthly), 'utf8'));
    return json({ data: { createCommitOnBranch: { commit: { oid: pubHead, tree: { oid: prepared.tree }, parents: { nodes: [{ oid: head }] } }, ref: { target: { oid: pubHead } } } } });
  };
  const publish = input => publishAcledPair({ ...input, prepare: v => { prepared = prepareAcledPairCommit(v); return prepared; } });
  return { root, git, head, candidates, calls, claims, fetchImpl, options: { execute: true, env, root, collect, validate, fetchImpl, publish } };
}

test('an inherited Git config override holds an otherwise approved automatic update before requests', async t => {
  const f = fixture(t, true);
  process.env.GIT_CONFIG_COUNT = '0';
  const result = await runAcledAutoUpdate(f.options);
  assert.equal(result.status, 'execution_hold');
  assert.equal(result.plan, undefined);
  assert.equal(result.githubRequests, 0);
  assert.equal(result.acledRequests, 0);
  assert.deepEqual(f.calls, []);
});

test('exact workflow, context and default CLI preserve zero source/GitHub operations', async () => {
  assert.equal(isReviewedAcledAuthWorkflow(AUTO_WORKFLOW_PATH, fs.readFileSync(AUTO_WORKFLOW_PATH, 'utf8')), true);
  assert.equal(acledAutoContext(env), true);
  for (const [k, v] of [['GITHUB_RUN_ATTEMPT', '2'], ['GITHUB_EVENT_NAME', 'pull_request'], ['GITHUB_REF', 'refs/heads/topic'], ['GITHUB_REPOSITORY', 'other/repo'], ['GITHUB_WORKFLOW_REF', 'wrong']]) assert.equal(acledAutoContext({ ...env, [k]: v }), false);
  let calls = 0; const r = await runAcledAutoUpdate({ fetchImpl: () => { calls++; } });
  assert.equal(r.status, 'dry_run'); assert.equal(calls, 0);
  for (const args of [[], ['--dry-run'], ['--live'], ['--live', '--retry']]) {
    const child = spawnSync(process.execPath, ['scripts/run-acled-auto-update.mjs', ...args], { encoding: 'utf8', timeout: 10000,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
    assert.equal(JSON.parse(child.stdout).acledRequests, 0); assert.equal(child.status, args.includes('--live') ? 1 : 0);
  }
});

test('UTC Monday slots separate initial and weekly budgets, including year boundaries', () => {
  assert.equal(acledWeekSlot('2026-09-20T23:59:59Z'), '2026-09-14');
  assert.equal(acledWeekSlot('2026-09-21T00:00:00Z'), '2026-09-21');
  assert.equal(acledWeekSlot('2027-01-01T00:00:00Z'), '2026-12-28');
  assert.throws(() => acledWeekSlot('invalid'));
});

test('exact schedule, UTC weekday and start threshold select only 26/14/14 budgets', () => {
  let total = 0;
  for (const [day, date, scope, maximum] of [[1, '2026-09-21', 'pair', 26], [3, '2026-09-23', 'weekly', 14], [5, '2026-09-25', 'weekly', 14]]) {
    const scheduled = { ...env, GITHUB_EVENT_NAME: 'schedule', ACLED_AUTO_SCHEDULE: `30 0 * * ${day}` };
    assert.equal(acledAutoPlan(scheduled, `${date}T00:29:59Z`), null);
    assert.deepEqual(acledAutoPlan(scheduled, `${date}T00:30:00Z`), { slot: date, scope, maxAcledRequests: maximum });
    assert.equal(acledAutoPlan(scheduled, `${date}T23:59:59Z`).slot, date);
    assert.equal(acledAutoPlan(scheduled, 'invalid'), null); total += maximum;
  }
  assert.equal(total, 54);
  assert.equal(acledAutoPlan({ ...env, GITHUB_EVENT_NAME: 'schedule', ACLED_AUTO_SCHEDULE: '30 0 * * 5' }, '2027-01-01T00:30:00Z').slot, '2027-01-01');
  assert.deepEqual(acledAutoPlan(env), { slot: 'initial', scope: 'pair', maxAcledRequests: 26 });
  for (const slot of ['2026-09-21', '2026-09-23', '2026-09-25', '2027-01-01']) assert.equal(validAcledScheduledSlot(slot), true);
  for (const slot of ['2026-09-22', '2026-09-24', '2026-09-26', '2026-09-27', '2026-02-30', 'bad', null]) assert.equal(validAcledScheduledSlot(slot), false);
});

test('missing schedule, wrong day, delayed cross-day and retry stop before GitHub or source access', async () => {
  for (const overrides of [{}, { ACLED_AUTO_SCHEDULE: '30 0 * * *' }, { ACLED_AUTO_SCHEDULE: '30 0 * * 1' },
    { ACLED_AUTO_SCHEDULE: '30 0 * * 3', GITHUB_RUN_ATTEMPT: '2' }]) {
    const result = await runAcledAutoUpdate({ execute: true, env: { ...env, GITHUB_EVENT_NAME: 'schedule', ...overrides },
      now: '2026-09-23T00:30:00Z', root: 'must-not-touch', fetchImpl: () => assert.fail('no requests'), collect: () => assert.fail('no source') });
    assert.equal(result.status, 'execution_hold'); assert.equal(result.githubRequests, 0); assert.equal(result.acledRequests, 0);
  }
  for (const now of ['2026-09-23T00:29:59Z', '2026-09-24T00:30:00Z']) assert.equal(acledAutoPlan({ ...env, GITHUB_EVENT_NAME: 'schedule', ACLED_AUTO_SCHEDULE: '30 0 * * 3' }, now), null);
});

test('weekly-only strict publication preserves exact monthly bytes and pins; daily claims prevent repeat', async t => {
  const f = fixture(t, true, true);
  const original = fs.readFileSync(path.join(f.root, paths.monthly), 'utf8');
  // Same filename/date revision must still publish; no artificial date advancement.
  f.candidates[path.basename(paths.weekly)].preparedBy = 'manual';
  f.candidates[path.basename(paths.weekly)].global.fatalitiesLast4Weeks += 1;
  let observed;
  const options = { ...f.options, env: { ...env, GITHUB_EVENT_NAME: 'schedule', ACLED_AUTO_SCHEDULE: '30 0 * * 3' },
    now: '2026-09-23T00:30:00Z', publish: input => { observed = input; return f.options.publish(input); } };
  const r = await runAcledAutoUpdate(options);
  assert.equal(r.status, 'refresh_dispatched_site_pending', JSON.stringify(r));
  assert.equal(r.acledRequests, 14); assert.equal(r.githubRequests, 5);
  assert.equal(observed.candidate.monthly, original);
  assert.equal(observed.expectedBaselineSha256.monthly, sha(original));
  assert.equal(r.receipt.acled_monthly_sha256, sha(original));
  assert.equal(r.comparison.monthly.status, 'unchanged'); assert.equal(r.comparison.weekly.status, 'same_date_revision');
  assert.deepEqual([...f.claims], ['refs/tags/acled-auto-attempt-v1/2026-09-23']);
  f.calls.length = 0;
  assert.equal((await runAcledAutoUpdate(options)).status, 'slot_unavailable'); assert.deepEqual(f.calls, ['claim-query']);
  assert.equal(fs.readFileSync(path.join(f.root, paths.monthly), 'utf8'), original);
  assert.equal(f.git(['status', '--porcelain']), '');
});

test('staggered synthetic XLSX survives the real sanitizer, comparison and strict pair publication', async t => {
  const f = fixture(t, true, true);
  const monthly = fs.readFileSync(path.join(f.root, paths.monthly), 'utf8');
  const latestMs = Math.floor(Date.now() / 86400000) * 86400000 - 7 * 86400000;
  const latestWeek = new Date(latestMs).toISOString().slice(0, 10);
  const newerWeek = new Date(latestMs + 7 * 86400000).toISOString().slice(0, 10);
  const serial = (latestMs - Date.UTC(1899, 11, 30)) / 86400000;
  const workbooks = DETAIL_PAGES.filter(p => p.kind === 'weekly').map((p, index) => ({
    url: `https://acleddata.com/system/files/${latestWeek.slice(0, 7)}/${p.identity}_aggregated_data_up_to_week_of-${index < 3 ? newerWeek : latestWeek}.xlsx`,
    bytes: workbook(index < 3 ? serial + 7 : serial, { weeks: index < 3 ? 13 : 12, newestEvents: index < 3 ? 1000 : 1 }),
  }));
  const snapshots = workbooks.map(w => Buffer.from(w.bytes));
  let validated, published;
  const r = await runAcledAutoUpdate({ ...f.options,
    env: { ...env, GITHUB_EVENT_NAME: 'schedule', ACLED_AUTO_SCHEDULE: '30 0 * * 3' },
    now: '2026-11-11T06:52:29Z',
    // All transports remain synthetic. The real private sanitizer and strict
    // commit preparation run without contacting ACLED or remote GitHub.
    collect: async () => ({ report: { status: 'authenticated_zip_batch_read', requestCount: 14,
      logout: 'confirmed', sessionMayRemain: false }, workbooks }),
    validate: (input, options) => {
      const result = validateAcledPrivateBatch(input, options);
      validated = structuredClone(result);
      return result;
    },
    publish: input => { published = input; return f.options.publish(input); },
  });
  assert.equal(validated.report.status, 'private_validation_passed');
  assert.equal(validated.report.cleanupConfirmed, true);
  assert.equal(validated.report.rawFilesRetained, false);
  const candidate = validated.candidates[path.basename(paths.weekly)];
  assert.equal(candidate.latestWeek, latestWeek);
  assert.equal(candidate.quality.weeklyWindow.latestWeek, latestWeek);
  assert.equal(candidate.filesIngested.filter(file => file.weekRange[1] === newerWeek).length, 3);
  assert.equal(candidate.global.eventsLast4Weeks, 24);
  assert.equal(candidate.global.eventsLast12Weeks, 72);
  assert.equal(r.status, 'refresh_dispatched_site_pending', JSON.stringify(r));
  assert.equal(r.acledRequests, 14); assert.equal(r.githubRequests, 5);
  assert.equal(r.comparison.status, 'review_required');
  assert.equal(r.comparison.boundaries.productionEligible, false);
  assert.equal(published.candidate.monthly, monthly);
  assert.equal(r.receipt.acled_monthly_sha256, sha(monthly));
  assert.equal(fs.readFileSync(path.join(f.root, paths.monthly), 'utf8'), monthly);
  assert.equal(f.git(['status', '--porcelain']), '');
  workbooks.forEach((w, index) => assert.deepEqual(w.bytes, snapshots[index]));
});

test('Friday weekly unchanged skips mutation; unexpected monthly candidate or request overrun holds', async t => {
  const f = fixture(t, true);
  const options = { ...f.options, env: { ...env, GITHUB_EVENT_NAME: 'schedule', ACLED_AUTO_SCHEDULE: '30 0 * * 5' }, now: '2026-09-25T00:30:00Z' };
  const r = await runAcledAutoUpdate(options);
  assert.equal(r.status, 'unchanged', JSON.stringify(r)); assert.equal(r.acledRequests, 14);
  assert.ok(!f.calls.includes('publish')); assert.ok(!f.calls.includes('dispatch'));
  for (const mode of ['extra_candidate', 'overrun']) {
    const g = fixture(t, true);
    const result = await runAcledAutoUpdate({ ...options, ...g.options, env: options.env, now: options.now,
      ...(mode === 'extra_candidate' ? { validate: () => ({ report: { status: 'private_validation_passed', cleanupConfirmed: true }, candidates: g.candidates }) }
        : { collect: async () => ({ report: { status: 'authenticated_zip_batch_read', requestCount: 26, logout: 'confirmed', sessionMayRemain: false }, workbooks: [] }) }) });
    assert.equal(result.status, mode === 'extra_candidate' ? 'validation_failed' : 'collection_failed');
    assert.ok(!g.calls.includes('publish')); assert.ok(!g.calls.includes('dispatch'));
  }
});

test('weekly update cannot bypass strict validation of the untouched monthly baseline', async t => {
  const f = fixture(t, true, false, true);
  f.candidates[path.basename(paths.weekly)].global.fatalitiesLast4Weeks += 1;
  const result = await runAcledAutoUpdate({ ...f.options,
    env: { ...env, GITHUB_EVENT_NAME: 'schedule', ACLED_AUTO_SCHEDULE: '30 0 * * 3' }, now: '2026-09-23T00:30:00Z' });
  assert.equal(result.status, 'hold', JSON.stringify(result)); assert.equal(result.acledRequests, 14);
  assert.equal(result.configurationsPublished, false); assert.ok(f.calls.includes('publish-query'));
  assert.ok(!f.calls.includes('publish')); assert.ok(!f.calls.includes('dispatch'));
  assert.equal(f.git(['status', '--porcelain']), '');
});

test('manual monthly provenance holds before claim/login, never a post-publication receipt failure', async t => {
  const f = fixture(t);
  const original = fs.readFileSync(path.join(f.root, paths.monthly), 'utf8');
  const r = await runAcledAutoUpdate({ ...f.options,
    env: { ...env, GITHUB_EVENT_NAME: 'schedule', ACLED_AUTO_SCHEDULE: '30 0 * * 3' }, now: '2026-09-23T00:30:00Z' });
  assert.equal(r.status, 'monthly_baseline_receipt_hold');
  assert.equal(r.githubRequests, 0); assert.equal(r.acledRequests, 0); assert.deepEqual(f.calls, []);
  assert.equal(fs.readFileSync(path.join(f.root, paths.monthly), 'utf8'), original);
  assert.equal(f.git(['status', '--porcelain']), '');
});

test('official checkout origin passes the full chain; only two exact HTTPS spellings are accepted', async t => {
  const base = 'https://github.com/ctmaomao/gfrr-auto-update-site';
  for (const value of [base, `${base}.git`]) assert.equal(isAcledRepositoryOrigin(value), true);
  for (const value of [null, undefined, '', `${base}/`, `${base}?x=1`, `${base}.git#main`,
    `${base}-other`, base.replace('https:', 'http:'), base.replace('github.com', 'github.com.evil.test'),
    base.replace('github.com', 'user@github.com'), base.replace('ctmaomao', 'other'),
    'git@github.com:ctmaomao/gfrr-auto-update-site.git']) assert.equal(isAcledRepositoryOrigin(value), false);
  const f = fixture(t);
  f.git(['remote', 'set-url', 'origin', base]);
  const result = await runAcledAutoUpdate(f.options);
  assert.equal(result.status, 'refresh_dispatched_site_pending', JSON.stringify(result));
  assert.deepEqual(f.calls, ['claim-query', 'claim', 'collect', 'validate', 'publish-query', 'publish', 'dispatch']);
  f.calls.length = 0;
  f.git(['remote', 'set-url', 'origin', `${base}-other`]);
  assert.equal((await runAcledAutoUpdate(f.options)).status, 'execution_hold');
  assert.deepEqual(f.calls, []);
});

test('real strict preparation, paired publication and exact refresh receipt run in order; repeat consumes no source requests', async t => {
  const f = fixture(t), before = JSON.stringify(f.candidates);
  const r = await runAcledAutoUpdate(f.options);
  assert.equal(r.status, 'refresh_dispatched_site_pending', JSON.stringify(r));
  assert.equal(r.githubRequests, 5); assert.equal(r.acledRequests, 26); assert.equal(r.sitePublished, false);
  assert.equal(r.receipt.acled_config_commit, pubHead); assert.equal(r.refresh.runId, 42);
  assert.deepEqual(f.calls, ['claim-query', 'claim', 'collect', 'validate', 'publish-query', 'publish', 'dispatch']);
  assert.equal(f.git(['rev-parse', 'HEAD']), f.head); assert.equal(f.git(['status', '--porcelain']), '');
  assert.equal(JSON.stringify(f.candidates), before); assert.ok(!JSON.stringify(r).includes('secret_'));
  f.calls.length = 0; const again = await runAcledAutoUpdate(f.options);
  assert.equal(again.status, 'slot_unavailable'); assert.equal(again.acledRequests, 0); assert.deepEqual(f.calls, ['claim-query']);
  const weekly = await runAcledAutoUpdate({ ...f.options, env: { ...env, GITHUB_EVENT_NAME: 'schedule', ACLED_AUTO_SCHEDULE: '30 0 * * 1' }, now: new Date('2026-09-21T00:30:00Z') });
  assert.equal(weekly.status, 'refresh_dispatched_site_pending');
  assert.deepEqual([...f.claims].sort(), ['refs/tags/acled-auto-attempt-v1/2026-09-21', 'refs/tags/acled-auto-attempt-v1/initial']);
});

test('claim failure or lost mutation response stops before login, and invalid slots never request', async t => {
  const f = fixture(t); let calls = 0;
  const fetchImpl = async (url, options) => { calls++; if (calls === 1) return f.fetchImpl(url, options); throw new Error('secret_body'); };
  const r = await runAcledAutoUpdate({ ...f.options, fetchImpl });
  assert.equal(r.status, 'claim_unknown'); assert.equal(r.acledRequests, 0); assert.equal(calls, 2);
  assert.ok(!f.calls.includes('collect')); assert.ok(!JSON.stringify(r).includes('secret_body'));
  const invalid = await claimAcledSlot({ slot: '2026-09-22', expectedHead: f.head, token: env.GH_TOKEN, fetchImpl: () => { throw new Error('must not run'); } });
  assert.equal(invalid.requestCount, 0);
});

test('collection/logout and private cleanup failures never publish and preserve claimed slot', async t => {
  for (const mode of ['collection', 'logout', 'cleanup', 'throw']) {
    const f = fixture(t);
    const collect = async () => mode === 'throw' ? Promise.reject(new Error('secret_raw')) : { report: { requestCount: 26,
      status: mode === 'collection' ? 'stopped' : 'authenticated_zip_batch_read', logout: mode === 'logout' ? 'unconfirmed' : 'confirmed',
      sessionMayRemain: mode === 'logout' }, workbooks: [Buffer.from('private')] };
    const r = await runAcledAutoUpdate({ ...f.options, collect,
      validate: () => ({ report: { status: 'private_validation_passed', cleanupConfirmed: false }, candidates: f.candidates }) });
    assert.ok(['collection_failed', 'validation_failed'].includes(r.status)); assert.equal(r.configurationsPublished, false);
    assert.equal(f.claims.size, 1); assert.ok(!f.calls.includes('publish')); assert.ok(!JSON.stringify(r).includes('secret_raw'));
  }
});

test('unchanged automatic pair skips mutation and dispatch; unknown publication/dispatch never redownloads', async t => {
  const same = fixture(t, true); const noChange = await runAcledAutoUpdate(same.options);
  assert.equal(noChange.status, 'unchanged', JSON.stringify(noChange)); assert.equal(noChange.githubRequests, 3);
  assert.ok(!same.calls.includes('publish')); assert.ok(!same.calls.includes('dispatch'));
  const unknown = fixture(t);
  const r = await runAcledAutoUpdate({ ...unknown.options, publish: async () => { throw new Error('secret'); } });
  assert.equal(r.status, 'publication_unknown'); assert.equal(r.configurationsPublished, null); assert.equal(r.acledRequests, 26);
  const f = fixture(t);
  const dispatched = await runAcledAutoUpdate({ ...f.options, fetchImpl: async (url, options) => url.endsWith('/dispatches') ? new Response('secret', { status: 500 }) : f.fetchImpl(url, options) });
  assert.equal(dispatched.status, 'published_refresh_unknown'); assert.equal(dispatched.configurationsPublished, true);
  assert.equal(dispatched.acledRequests, 26); assert.equal(dispatched.githubRequests, 5);
});

test('followup allowlist and response identity hold, with no retry or arbitrary workflow', async () => {
  const bad = await dispatchAcledFollowup({ target: 'arbitrary', token: env.GH_TOKEN }); assert.equal(bad.requestCount, 0);
  for (const response of [new Response(null, { status: 204 }), json({ workflow_run_id: 42, run_url: 'https://evil.invalid', html_url: 'https://evil.invalid' }), new Response('secret')]) {
    let count = 0; const r = await dispatchAcledFollowup({ target: 'edgeone', token: env.GH_TOKEN, fetchImpl: async () => { count++; return response; } });
    assert.equal(count, 1); assert.equal(r.status, 'dispatch_unknown'); assert.ok(!JSON.stringify(r).includes('secret'));
  }
});

test('Pages followup asks for a normal, unforced deployment; inherited names are not targets', async () => {
  for (const target of ['toString', '__proto__', 'deploy-static-site-to-pages.yml', undefined]) {
    assert.equal((await dispatchAcledFollowup({ target, token: env.GH_TOKEN })).requestCount, 0);
  }
  const sent = [];
  const r = await dispatchAcledFollowup({ target: 'pages', token: env.GH_TOKEN, fetchImpl: async (url, options) => {
    sent.push([url, JSON.parse(options.body)]);
    return json({ workflow_run_id: 42, run_url: 'https://api.github.com/repos/ctmaomao/gfrr-auto-update-site/actions/runs/42',
      html_url: 'https://github.com/ctmaomao/gfrr-auto-update-site/actions/runs/42' });
  } });
  assert.equal(r.status, 'dispatch_accepted'); assert.equal(r.runId, 42);
  assert.deepEqual(sent, [['https://api.github.com/repos/ctmaomao/gfrr-auto-update-site/actions/workflows/deploy-static-site-to-pages.yml/dispatches',
    { ref: 'main', inputs: { force_deploy: 'false' } }]]);
  // The input must exist, or GitHub refuses the dispatch.
  assert.match(fs.readFileSync('.github/workflows/deploy-static-site-to-pages.yml', 'utf8'), /workflow_dispatch:\r?\n    inputs:\r?\n      force_deploy:/u);
});

test('refresh receipt requires ancestor and exact pair bytes; projection checks preserve null/zero and metadata', t => {
  const f = fixture(t, true);
  const receipt = { acled_config_commit: f.head, acled_weekly_sha256: sha(fs.readFileSync(path.join(f.root, paths.weekly))),
    acled_monthly_sha256: sha(fs.readFileSync(path.join(f.root, paths.monthly))) };
  assert.equal(checkAcledRefreshReceipt({ root: f.root, receipt }), true);
  f.git(['remote', 'set-url', 'origin', 'https://github.com/ctmaomao/gfrr-auto-update-site']);
  assert.equal(checkAcledRefreshReceipt({ root: f.root, receipt }), true);
  f.git(['remote', 'set-url', 'origin', 'https://github.com/other/gfrr-auto-update-site']);
  assert.equal(checkAcledRefreshReceipt({ root: f.root, receipt }), false);
  f.git(['remote', 'set-url', 'origin', 'https://github.com/ctmaomao/gfrr-auto-update-site']);
  assert.equal(checkAcledRefreshReceipt({ root: f.root, receipt: { ...receipt, acled_config_commit: pubHead } }), false);
  fs.appendFileSync(path.join(f.root, paths.monthly), '\n');
  assert.equal(checkAcledRefreshReceipt({ root: f.root, receipt }), false);
  f.git(['-c', 'core.autocrlf=false', 'add', paths.monthly]);
  f.git(['-c', 'user.name=Test', '-c', 'user.email=test@localhost', '-c', 'commit.gpgsign=false', 'commit', '-m', 'later pair']);
  const unrelated = { ...receipt, acled_monthly_sha256: sha(fs.readFileSync(path.join(f.root, paths.monthly))) };
  assert.equal(checkAcledRefreshReceipt({ root: f.root, receipt: unrelated }), false, 'valid ancestor cannot attest later config bytes');
  const source = { enabled: true, status: 'ok', summary: { value: 0, latestWeek: '2026-09-05' }, evidence: [] };
  assert.equal(acledSourceMatches(source, structuredClone(source)), true);
  assert.equal(acledSourceMatches({ ...source, summary: { ...source.summary, value: null } }, source), false);
  assert.equal(acledSourceMatches({ ...source, status: 'partial' }, source), false);
});

test('refresh workflow keeps input hashes out of shell, verifies before/after and dispatches EdgeOne only after publication', () => {
  const source = fs.readFileSync('.github/workflows/refresh-world-order-stress.yml', 'utf8');
  const pages = fs.readFileSync('.github/workflows/deploy-static-site-to-pages.yml', 'utf8');
  assert.match(source, /^name: Refresh World Order Stress\r?$/mu);
  assert.doesNotMatch(source, /^run-name:/mu, 'keep the stable name used by workflow_run listeners');
  assert.match(pages, /^      - Refresh World Order Stress\r?$/mu);
  assert.ok(source.indexOf('--before') < source.indexOf('npm run build:world-order'));
  const publish = source.indexOf('node scripts/publish-daily-candidate.mjs --world-order\n');
  assert.ok(publish > source.indexOf('git commit'));
  assert.ok(source.indexOf('--after') < publish);
  assert.ok(source.indexOf('--edgeone') > publish);
  assert.match(source, /name: Dispatch custom-domain synchronization after verified ACLED refresh\n\s+if: \$\{\{ inputs\.acled_config_commit != '' \}\}/u);
  // Asked separately, because this run cannot fire the Pages listener; an EdgeOne failure must not stop it.
  assert.match(source, /name: Dispatch GitHub Pages deployment after verified ACLED refresh\n\s+if: \$\{\{ !cancelled\(\) && steps\.publish_world_order\.outcome == 'success' && inputs\.acled_config_commit != '' \}\}/u);
  assert.ok(source.indexOf('verify-acled-refresh.mjs --pages') > source.indexOf('--edgeone'));
  assert.match(source, /id: publish_world_order\n/u);
  assert.match(source, /ACLED_CONFIG_COMMIT: \$\{\{ inputs\.acled_config_commit \}\}/u);
  assert.ok(!source.includes('secrets.ACLED_DOWNLOAD')); assert.ok(!source.includes('run: ${{ inputs.'));
});

test('refresh compares the real builder publication contract, not its internal source-only fields', async () => {
  const builder = fs.readFileSync('scripts/build-world-order-stress.mjs', 'utf8');
  const expression = builder.match(/externalSources: (Object\.fromEntries\([\s\S]*?\n    \)),\n    dimensions:/u)?.[1];
  assert.ok(expression, 'actual producer projection must remain discoverable; review any contract change');
  // Evaluate only the local producer's pure projection, never its main/fetchers.
  const serialize = new Function('SOURCE_KEYS', 'externalSources', `return ${expression};`);
  const source = await fetchAcledSummary(); // local JSON only
  const actual = compactObject(serialize(['acled'], { acled: source })).acled;
  const expected = projectAcledPublishedSource(source);
  assert.equal(acledSourceMatches(actual, source), false, 'old raw-object comparison must reproduce the defect');
  assert.equal(acledSourceMatches(actual, expected), true);
  assert.deepEqual(Object.keys(expected).sort(), ['enabled', 'lastFetchedAt', 'status', 'summary']);
  assert.equal(acledSourceMatches({ ...actual, lastFetchedAt: '2000-01-01T00:00:00Z' }, expected), false);
  assert.equal(acledSourceMatches({ ...actual, summary: { ...actual.summary, latestWeek: '2000-01-01' } }, expected), false);
  assert.equal(acledSourceMatches({ ...actual, unexpected: true }, expected), false);
  const zeroSource = { ...source, summary: { ...source.summary, eventsLast4Weeks: 0, absentMetric: null } };
  const zeroExpected = projectAcledPublishedSource(zeroSource);
  assert.equal(zeroExpected.summary.eventsLast4Weeks, 0); assert.equal(zeroExpected.summary.absentMetric, null);
  assert.equal(acledSourceMatches({ ...zeroExpected, summary: { ...zeroExpected.summary, eventsLast4Weeks: null } }, zeroExpected), false);
  assert.match(fs.readFileSync('scripts/verify-acled-refresh.mjs', 'utf8'), /projectAcledPublishedSource\(await fetchAcledSummary\(\)\)/u);
});

test('a refused download waits for the next slot unless the account needs its owner or the data is old', () => {
  const now = new Date('2026-12-23T06:21:00Z'), recent = '2026-12-21T06:06:41.000Z';
  const refused = { status: 'collection_failed', configurationsPublished: false, collection: { loginFailure: 'unclassified_denial' } };
  const withLogin = loginFailure => ({ ...refused, collection: { loginFailure } });
  for (const report of [refused, withLogin('rate_limited'), withLogin('non_json_denial'), withLogin(undefined), { ...refused, collection: undefined }]) {
    assert.equal(acledFailureCanWait(report, recent, now), true);
  }
  for (const reason of ['credentials_rejected', 'unauthorized', 'consent_required', 'profile_required_fields', 'access_denied', 'invalid_url', 'new_reason']) {
    assert.equal(acledFailureCanWait(withLogin(reason), recent, now), false, reason);
  }
  for (const status of ['execution_hold', 'claim_unknown', 'validation_failed', 'candidate_hold', 'publication_unknown', 'published_refresh_unknown']) {
    assert.equal(acledFailureCanWait({ ...refused, status }, recent, now), false, status);
  }
  assert.equal(acledFailureCanWait({ ...refused, configurationsPublished: null }, recent, now), false);
  for (const preparedAt of ['2026-12-12T00:00:00Z', '2026-12-24T00:00:00Z', 'invalid', undefined]) {
    assert.equal(acledFailureCanWait(refused, preparedAt, now), false, String(preparedAt));
  }
});
