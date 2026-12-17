import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildManifest, classify, expandCommand, leafId, MANIFEST_PATH, serialize } from '../../scripts/review-check-manifest.mjs';

test('a command is expanded through npm scripts and suites down to what actually runs', () => {
  const scripts = {
    'check:a': 'node --check scripts/x.mjs && node scripts/x.mjs --flag && node --test tests/unit/one.test.mjs tests/unit/two.test.mjs',
    'check:b': 'node scripts/check-suite.mjs group',
    'check:c': 'npm run check:a && npm run check:c',
    'check:d': 'npm run check:missing && eslint .'
  };
  const suites = { group: ['check:a'] };
  const ids = (command) => expandCommand(command, { scripts, suites }).map((leaf) => [leaf.kind, leaf.target, ...leaf.args].join(' '));
  const a = ['syntax scripts/x.mjs', 'script scripts/x.mjs --flag', 'test tests/unit/one.test.mjs', 'test tests/unit/two.test.mjs'];
  assert.deepEqual(ids('npm run check:a'), a);
  assert.deepEqual(ids('npm run check:b'), a);
  // A script that calls itself is reported, not followed for ever.
  assert.deepEqual(ids('npm run check:c'), [...a, 'other npm run check:c']);
  // Anything that cannot be resolved stays visible as its own leaf.
  assert.deepEqual(ids('npm run check:d'), ['other npm run check:missing', 'other eslint .']);
  assert.deepEqual(expandCommand('npm run check:b', { scripts, suites })[1].trail, ['check:b', 'check:a']);
});

test('names give the domain and the stage word; syntax and test leaves need no source', () => {
  assert.deepEqual(classify({ kind: 'syntax', target: 'scripts/check-acled-x.mjs', args: [], via: ['check:acled-x-design'] }),
    { domain: 'acled', phase: 'design', nature: 'syntax', guards: [], hints: null });
  assert.equal(classify({ kind: 'test', target: 'tests/unit/a.test.mjs', args: [], via: ['check:designer'] }).phase, null);
  assert.equal(classify({ kind: 'script', target: 'scripts/does-not-exist.mjs', args: [], via: [] }).nature, 'unclassified');
  // Tools that check:all runs are labelled by hand, not by how often their own code calls .includes().
  assert.equal(classify({ kind: 'script', target: 'scripts/review-gdelt-cache-health.mjs', args: [], via: ['check:gdelt-cache-health'] }).nature, 'behaviour');
});

test('the committed manifest lists exactly the leaves check:all runs, and is written by this tool', () => {
  const built = buildManifest();
  const committed = JSON.parse(fs.readFileSync(new URL(`../../${MANIFEST_PATH}`, import.meta.url), 'utf8'));
  assert.deepEqual(committed.leaves.map(leafId), built.leaves.map((leaf) => leaf.id));
  assert.deepEqual(committed.segments, built.segments);
  assert.equal(new Set(built.leaves.map((leaf) => leaf.id)).size, built.leaves.length);
  assert.ok(built.leaves.every((leaf) => leaf.kind !== 'other'), 'every part of check:all resolves to a script, test file or syntax check');
  assert.ok(committed.leaves.every((leaf) => leaf.frozen === undefined || (typeof leaf.frozen === 'boolean' && typeof leaf.frozenReason === 'string' && leaf.frozenReason.length > 0)),
    'a frozen mark carries a reason');
  // The file leaves out empty fields and nothing else.
  const written = JSON.parse(serialize(built));
  for (const [index, leaf] of built.leaves.entries()) {
    for (const [key, value] of Object.entries(leaf)) {
      if (key === 'id' || value === null || (Array.isArray(value) && value.length === 0)) assert.equal(written.leaves[index][key], undefined);
      else assert.deepEqual(written.leaves[index][key], value);
    }
  }
});
