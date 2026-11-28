import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { reduceOpportunity } from '../../tools/oil-directional/reduce-thermal-opportunity.mjs';

const a = { id: 'a', area: 3 };
const b = { id: 'b', area: 7 };
const passId = 'sealed-pass-a';
const row = (id, classCode) => ({ id, passId, classCode, registrationVerified: true, qaPassed: true });
const run = (observations, support = [a, b]) => reduceOpportunity({
  product: 'VJ114IMG.002', passId, support, observations
});

test('only complete qualified class 5 is a no-detection opportunity', () => {
  const result = run([row('a', 5), row('b', 5)]);
  assert.equal(result.signal, 'no_reported_detection');
  assert.equal(result.coverage, 'complete');
  assert.equal(result.areas.no_reported_detection, 10);
});

test('a detection survives partial coverage without shrinking the denominator', () => {
  for (const observations of [[row('a', 8)], [row('b', 4), row('a', 9)]]) {
    const result = run(observations);
    assert.equal(result.signal, 'detected');
    assert.equal(result.coverage, 'partial');
    assert.equal(result.totalArea, 10);
    assert.equal(result.assessableArea, 3);
  }
});

test('uncertainty outranks clear support, and detection outranks uncertainty', () => {
  assert.equal(run([row('a', 5), row('b', 7)]).signal, 'uncertain');
  assert.equal(run([row('b', 7)]).signal, 'uncertain');
  assert.equal(run([row('a', 8), row('b', 7)]).signal, 'detected');
});

test('mask gaps, cloud and unverified QA cannot create a negative', () => {
  for (const [classCode, state] of [[0, 'unprocessed'], [1, 'bowtie_deleted'], [2, 'glint'], [3, 'water'], [4, 'cloud'], [6, 'unclassified']]) {
    const result = run([row('a', 5), row('b', classCode)]);
    assert.equal(result.signal, 'undetermined');
    assert.equal(result.areas[state], 7);
    assert.equal(Object.values(result.areas).reduce((total, area) => total + area), result.totalArea);
  }
  assert.equal(run([{ ...row('a', 9), qaPassed: 'true' }]).areas.qa_unverified, 3);
  assert.equal(run([{ ...row('a', 9), registrationVerified: false }]).areas.unregistered, 3);
  assert.equal(run([]).coverage, 'unknown');
  assert.equal(run([]).areas.missing, 10);
});

test('duplicate, out-of-scope, ill-typed, and wrong-product evidence reject', () => {
  assert.throws(() => run([row('a', 5), row('a', 9)]), /duplicate/);
  assert.throws(() => run([row('outside', 5)]), /Unknown/);
  assert.throws(() => run([{ ...row('a', 5), passId: 'other' }]), /different pass/);
  assert.throws(() => reduceOpportunity({product: 'VJ114IMG.002', support: [a], observations: []}), /pass ID/);
  assert.throws(() => run([row('a', '5')]), /class/);
  assert.throws(() => run([row('a', 10)]), /class/);
  assert.throws(() => run([], [a, a]), /duplicate/);
  assert.throws(() => run([], [{...a, area: Number.MAX_SAFE_INTEGER}, b]), /overflow/);
  assert.throws(() => reduceOpportunity({product: 'GOES-19-ACMC', support: [a], observations: []}), /edition/);
});

test('existing historical GOES cloud replay supplies no qualified VIIRS evidence', () => {
  const audit = JSON.parse(readFileSync(new URL('../../docs/fixtures/oil-thermal/goes-19-neutral-2025-05-02.audit.json', import.meta.url)));
  assert.equal(audit.viirs_collocation, 'not_evaluated');
  assert.equal(audit.acm_counts_dqf_good.reduce((sum, count) => sum + count), audit.dqf_good_and_valid_acm);
  // The fix is to exclude the cloud-only evidence, not pass GOES classes to VIIRS.
  const result = run([]);
  assert.equal(result.signal, 'undetermined');
  assert.equal(result.assessableArea, 0);
  assert.equal(result.areas.missing, result.totalArea);
});
