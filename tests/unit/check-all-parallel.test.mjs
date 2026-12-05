import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseCheckAllSegments, resolveConcurrency, runPool, summarize } from '../../scripts/check-all-parallel.mjs';

const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

test('the parallel runner executes exactly the segments of check:all, in declared order', () => {
  const chain = packageJson.scripts['check:all'];
  const names = parseCheckAllSegments(chain);
  assert.equal(names.map((name) => `npm run ${name}`).join(' && '), chain);
  for (const name of names) assert.equal(typeof packageJson.scripts[name], 'string', `${name} must be a defined script`);
  const listed = execFileSync(process.execPath, ['scripts/check-all-parallel.mjs', '--list'], { encoding: 'utf8' });
  assert.deepEqual(listed.trim().split(/\r?\n/u), names);
});

test('segments that are not a plain npm run, duplicates and an empty chain are refused', () => {
  assert.deepEqual(parseCheckAllSegments('npm run check:a && npm run check:b'), ['check:a', 'check:b']);
  assert.throws(() => parseCheckAllSegments('npm run check:a && node scripts/x.mjs'), /not a plain "npm run <name>"/u);
  assert.throws(() => parseCheckAllSegments('npm run check:a -- --flag'), /not a plain/u);
  assert.throws(() => parseCheckAllSegments('npm run check:a; npm run check:b'), /not a plain/u);
  assert.throws(() => parseCheckAllSegments('npm run check:a && npm run check:a'), /more than once/u);
  assert.throws(() => parseCheckAllSegments(''), /missing or empty/u);
  assert.throws(() => parseCheckAllSegments(undefined), /missing or empty/u);
});

test('concurrency defaults to at most four and rejects unusable values', () => {
  assert.equal(resolveConcurrency(undefined, 16), 4);
  assert.equal(resolveConcurrency('', 2), 2);
  assert.equal(resolveConcurrency(null, 0), 1);
  assert.equal(resolveConcurrency('3', 16), 3);
  for (const bad of ['0', '-1', '1.5', 'many', '65']) assert.throws(() => resolveConcurrency(bad, 8), /Concurrency must be/u);
});

test('every segment runs after a failure, never more than the limit at once, and results keep declared order', async () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f'];
  let active = 0;
  let peak = 0;
  const finished = [];
  const results = await runPool(names, 2, async (name) => {
    active += 1;
    peak = Math.max(peak, active);
    // Later segments finish first, so order by completion differs from declared order.
    await new Promise((resolve) => setTimeout(resolve, (names.length - names.indexOf(name)) * 3));
    active -= 1;
    if (name === 'b') return { code: 7, output: 'b failed\n' };
    if (name === 'd') throw new Error('could not start');
    return { code: 0, output: `${name} ok\n` };
  }, (result) => finished.push(result.name));

  assert.equal(peak, 2);
  assert.deepEqual(results.map((result) => result.name), names);
  assert.deepEqual(finished.slice().sort(), names);
  assert.deepEqual(results.map((result) => result.code), [0, 7, 0, 1, 0, 0]);
  assert.match(results[3].output, /Failed to run d: could not start/u);

  const summary = summarize(results);
  assert.equal(summary.ok, false);
  assert.deepEqual(summary.failed.map((result) => result.name), ['b', 'd']);
  assert.match(summary.text, /4\/6 segments passed/u);
  assert.match(summary.text, /FAILED b \(exit 7/u);
});

test('a missing exit code counts as a failure and an empty run is never a pass', async () => {
  const results = await runPool(['a', 'b'], 4, async (name) => (name === 'a' ? { output: 'no code' } : { code: 0, output: '' }));
  assert.deepEqual(results.map((result) => result.code), [1, 0]);
  assert.equal(summarize(results).ok, false);
  assert.equal(summarize([]).ok, false);
  assert.equal(summarize([{ name: 'a', code: 0, output: '', ms: 1 }]).ok, true);
});
