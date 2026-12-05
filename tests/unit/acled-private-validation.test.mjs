import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { validateAcledPrivateBatch } from '../../scripts/world-order/acled-private-validation.mjs';
import { DETAIL_PAGES } from '../../scripts/world-order/acled-detail-discovery.mjs';
import { workbook } from '../fixtures/acled-weekly-workbook.mjs';
// Each test owns its temp namespace: unrelated concurrent validators may create
// and remove same-prefix workspaces in the OS temp directory at any time.
const systemTemp = fs.realpathSync(os.tmpdir());
beforeEach(t => {
  const root = fs.mkdtempSync(path.join(systemTemp, 'gfrr-acled-cleanup-test-'));
  const tempMock = t.mock.method(os, 'tmpdir', () => root);
  t.after(() => {
    tempMock.mock.restore();
    assert.deepEqual(fs.readdirSync(root), [], 'private validation must leave no owned files');
    fs.rmdirSync(root);
  });
});
const listing = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('gfrr-acled-private-')).sort();
const files = () => DETAIL_PAGES.map(p => ({ url: `https://acleddata.com/system/files/2026-09/${p.kind === 'monthly' ? `number_of_${p.identity}_as-of-11Sep2026` : `${p.identity}_aggregated_data_up_to_week_of-2026-09-05`}.xlsx`, bytes: Buffer.from('PRIVATE_INVALID_FILE') }));

test('six real synthetic XLSX inputs pass unchanged weekly sanitizer with no monthly processing', () => {
  const before = listing();
  // Use a completed UTC week so synthetic inputs never age beyond the production freshness limit.
  const latest = new Date();
  latest.setUTCHours(0, 0, 0, 0);
  latest.setUTCDate(latest.getUTCDate() - ((latest.getUTCDay() + 1) % 7) - 7);
  const latestWeek = latest.toISOString().slice(0, 10);
  const bytes = workbook((latest.getTime() - Date.UTC(1899, 11, 30)) / 86400000);
  const weekly = files().filter(f => !f.url.includes('number_of_')).map(f => ({
    ...f, bytes, url: f.url.replace('/2026-09/', '/' + latestWeek.slice(0, 7) + '/').replace('2026-09-05.xlsx', latestWeek + '.xlsx')
  }));
  const r = validateAcledPrivateBatch(weekly, { scope: 'weekly' });
  assert.equal(r.report.status, 'private_validation_passed', JSON.stringify(r.report));
  assert.equal(r.report.cleanupConfirmed, true); assert.equal(r.report.rawFilesRetained, false);
  assert.deepEqual(Object.keys(r.candidates), ['world-order-acled-regional-weekly.json']);
  const value = r.candidates['world-order-acled-regional-weekly.json'];
  assert.equal(value.latestWeek, latestWeek); assert.equal(value.filesIngested.length, 6);
  assert.equal(value.filesIngested.reduce((sum, f) => sum + f.rowCount, 0), 72);
  assert.deepEqual(listing(), before);
});

test('weekly private validation runs only weekly sanitizer and releases exactly one candidate', t => {
  const before = listing(), calls = [];
  t.mock.method(childProcess, 'spawnSync', (_exe, args, options) => {
    calls.push(path.basename(args[0]));
    assert.equal(fs.existsSync(path.join(options.cwd, 'manual-artifacts/world-order/acled-input/monthly')), false);
    assert.equal(options.env.ACLED_DOWNLOAD_PASSWORD, undefined);
    fs.writeFileSync(path.join(options.cwd, 'config/world-order-acled-regional-weekly.json'), '{}');
    return { status: 0 };
  });
  const weekly = files().filter(f => !f.url.includes('number_of_'));
  assert.equal(validateAcledPrivateBatch(weekly).report.reason, 'invalid_batch');
  const r = validateAcledPrivateBatch(weekly, { scope: 'weekly' });
  assert.equal(r.report.status, 'private_validation_passed'); assert.equal(r.report.cleanupConfirmed, true);
  assert.deepEqual(Object.keys(r.candidates), ['world-order-acled-regional-weekly.json']);
  assert.deepEqual(calls, ['sanitize-acled-weekly.mjs']); assert.deepEqual(listing(), before);
});
test('invalid batch cannot create a directory or touch production', () => {
  const before = listing();
  for (const input of [null, [], files().slice(1), files().map(f => ({ ...f, bytes: null }))]) {
    const r = validateAcledPrivateBatch(input);
    assert.equal(r.report.reason, 'invalid_batch'); assert.equal(r.candidates, null);
    assert.equal(r.report.productionWritten, false);
  }
  assert.deepEqual(listing(), before);
});
test('real sanitizer failure is isolated, suppressed, and cleans only new private files', () => {
  const before = listing();
  const paths = ['config/world-order-acled-global-monthly.json', 'config/world-order-acled-regional-weekly.json'];
  const originals = paths.map(p => fs.readFileSync(p));
  const r = validateAcledPrivateBatch(files());
  assert.equal(r.report.reason, 'weekly_validation_failed'); assert.equal(r.candidates, null);
  assert.equal(r.report.cleanupConfirmed, true); assert.equal(r.report.rawFilesRetained, false);
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE|INVALID_FILE|xlsx|[A-Z]:\\/u);
  assert.deepEqual(listing(), before);
  paths.forEach((p, i) => assert.deepEqual(fs.readFileSync(p), originals[i]));
});

test('missing locked XLSX dependency fails before either sanitizer and cleans its private workspace', t => {
  const before = listing(), realpath = fs.realpathSync;
  let calls = 0;
  t.mock.method(fs, 'realpathSync', target => {
    if (path.basename(target) === 'xlsx' && path.basename(path.dirname(target)) === 'node_modules') {
      throw Object.assign(new Error('dependency missing'), { code: 'ENOENT' });
    }
    return realpath(target);
  });
  t.mock.method(childProcess, 'spawnSync', () => { calls++; throw new Error('must not run'); });
  const r = validateAcledPrivateBatch(files());
  assert.equal(r.report.reason, 'private_validation_failed');
  assert.equal(calls, 0); assert.equal(r.candidates, null);
  assert.equal(r.report.cleanupConfirmed, true); assert.equal(r.report.rawFilesRetained, false);
  assert.equal(r.report.productionWritten, false); assert.deepEqual(listing(), before);
});

test('second sanitizer failure never releases the first candidate', t => {
  const before = listing(); let calls = 0;
  t.mock.method(childProcess, 'spawnSync', (_exe, _args, options) => {
    calls++;
    fs.writeFileSync(path.join(options.cwd, 'config', 'world-order-acled-regional-weekly.json'), '{}');
    assert.equal(options.env.NODE_OPTIONS, undefined);
    assert.equal(options.env.ACLED_DOWNLOAD_PASSWORD, undefined);
    return { status: calls === 1 ? 0 : 1 };
  });
  const r = validateAcledPrivateBatch(files());
  assert.equal(calls, 2); assert.equal(r.report.reason, 'monthly_validation_failed');
  assert.equal(r.candidates, null); assert.deepEqual(listing(), before);
});

test('cleanup failure revokes even successful candidates and discloses retained private input', t => {
  const parent = fs.realpathSync(os.tmpdir()); let owned;
  t.mock.method(childProcess, 'spawnSync', (_exe, _args, options) => {
    owned = options.cwd;
    for (const name of ['world-order-acled-regional-weekly.json', 'world-order-acled-global-monthly.json']) fs.writeFileSync(path.join(owned, 'config', name), '{}');
    return { status: 0 };
  });
  const original = fs.rmSync;
  const mocked = t.mock.method(fs, 'rmSync', () => { throw new Error('PRIVATE'); });
  try {
    const r = validateAcledPrivateBatch(files());
    assert.equal(r.candidates, null); assert.equal(r.report.status, 'stopped');
    assert.equal(r.report.reason, 'cleanup_failed'); assert.equal(r.report.rawFilesRetained, true);
    assert.equal(r.report.cleanupConfirmed, false); assert.doesNotMatch(JSON.stringify(r), /PRIVATE/u);
  } finally {
    mocked.mock.restore();
    // Only remove the unique test directory observed from this invocation.
    assert.equal(path.dirname(owned), parent);
    assert.ok(path.basename(owned).startsWith('gfrr-acled-private-'));
    assert.equal(fs.realpathSync(owned), owned);
    original(owned, { recursive: true });
  }
});


test('cleanup assertions ignore concurrent foreign workspaces but detect owned leftovers', () => {
  const before = listing();
  const foreign = fs.mkdtempSync(path.join(systemTemp, 'gfrr-acled-private-'));
  const owned = fs.mkdtempSync(path.join(os.tmpdir(), 'gfrr-acled-private-'));
  try {
    assert.notDeepEqual(listing(), before, 'an owned leak must remain detectable');
    fs.rmdirSync(owned);
    assert.deepEqual(listing(), before, 'another invocation is not an owned leak');
    assert.equal(fs.existsSync(foreign), true, 'foreign workspace must not be removed');
  } finally {
    if (fs.existsSync(owned)) fs.rmdirSync(owned);
    fs.rmdirSync(foreign);
  }
});
