import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FROZEN_ARTIFACTS_PATH, hashContent, verifyFrozenArtifacts } from '../../scripts/check-frozen-artifacts.mjs';

const body = Buffer.from('line one\nline two\n');
const config = (overrides = {}) => ({
  schemaVersion: 'frozen-artifacts-v1',
  groups: [{ id: 'g', reason: 'finished stage', files: { 'docs/a.md': hashContent(body) }, ...overrides }]
});
const reader = (files) => (file) => { if (!(file in files)) throw new Error('ENOENT'); return files[file]; };

test('an unchanged file passes, with either line ending', () => {
  assert.deepEqual(verifyFrozenArtifacts(config(), { readFile: reader({ 'docs/a.md': body }) }), []);
  assert.deepEqual(verifyFrozenArtifacts(config(), { readFile: reader({ 'docs/a.md': Buffer.from('line one\r\nline two\r\n') }) }), []);
  // Non-text bytes are hashed as they are.
  const binary = Buffer.from([0xff, 0x00, 0x0d, 0x80]);
  assert.equal(hashContent(binary), hashContent(Buffer.from(binary)));
  assert.notEqual(hashContent(binary), hashContent(Buffer.from([0xff, 0x00, 0x80])));
});

test('any change, a missing file or an incomplete entry is reported', () => {
  const run = (cfg, files = { 'docs/a.md': body }) => verifyFrozenArtifacts(cfg, { readFile: reader(files) });
  assert.match(run(config(), { 'docs/a.md': Buffer.from('line one\nline two!\n') })[0], /^g: changed: docs\/a\.md/u);
  assert.match(run(config(), { 'docs/a.md': Buffer.from('line one\nline two\n\n') })[0], /changed/u);
  assert.match(run(config(), {})[0], /missing or unreadable: docs\/a\.md/u);
  assert.match(run(config({ reason: ' ' }))[0], /a reason is required/u);
  assert.match(run(config({ files: {} }))[0], /no files/u);
  assert.match(run(config({ files: { 'docs/a.md': 'abc' } }))[0], /no valid hash/u);
  for (const alias of ['../a.md', './docs/a.md', 'docs/./a.md', 'docs//a.md', '/docs/a.md']) {
    assert.match(run(config({ files: { [alias]: hashContent(body) } }))[0], /not a repository path/u, alias);
  }
  assert.match(run({ schemaVersion: 'frozen-artifacts-v1', groups: [config().groups[0], config().groups[0]] })[0], /listed twice/u);
  assert.deepEqual(run({ schemaVersion: 'other', groups: [] }), ['config is not frozen-artifacts-v1']);
  assert.deepEqual(run(null), ['config is not frozen-artifacts-v1']);
  // An emptied list must not pass as "nothing changed".
  assert.deepEqual(run({ schemaVersion: 'frozen-artifacts-v1', groups: [] }), ['config lists no groups']);
});

test('the committed list is valid and every listed file is unchanged', () => {
  const committed = JSON.parse(fs.readFileSync(new URL(`../../${FROZEN_ARTIFACTS_PATH}`, import.meta.url), 'utf8'));
  assert.deepEqual(verifyFrozenArtifacts(committed), []);
  assert.ok(committed.groups.length > 0);
});
