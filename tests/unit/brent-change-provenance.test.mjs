import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPayload, resolveMetric } from '../../scripts/run-realtime.mjs';
import { deriveRisk, suppressIncomparableBrentChange } from '../../scripts/run-daily-pipeline.mjs';

const source = 'fred:DCOILBRENTEU';
const spec = { primary: { kind: 'fred', id: 'DCOILBRENTEU', source }, critical: true };
const date = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
const prior = { values: { brent: 98.28 }, changes: { brent1d: -0.85 } };

test('Realtime collector preserves the FRED level and distinguishes an incomplete series from flat and down', async () => {
  for (const [before, delta] of [[null, null], [98.28, 0], [99.13, -0.85]]) {
    const csv = `observation_date,DCOILBRENTEU\n${date(2)},${before ?? '.'}\n${date(1)},98.28\n`;
    let requests = 0;
    const result = await resolveMetric('brent', spec, prior, {
      apiKey: '',
      fetchImpl: async () => { requests++; return new Response(csv); },
      sleepImpl: () => assert.fail('the successful read must not retry'),
    });
    const payload = buildPayload([result], prior);
    assert.equal(requests, 1);
    assert.equal(payload.values.brent, 98.28);
    assert.equal(payload.changes.brent1d, delta);
    assert.equal(payload.sourceDetails.brent.ok, before !== null);
    if (before !== null) assert.equal(payload.sourceStatus.brent, source);
    else assert.match(payload.sourceStatus.brent, /^fallback:fred:DCOILBRENTEU:/u);
  }
});

test('Realtime collector does not repeat a cached day move on transport failure', async () => {
  const result = await resolveMetric('brent', spec, prior, {
    apiKey: '', fetchImpl: async () => { throw new Error('offline fixture'); }, sleepImpl: async () => {},
  });
  const payload = buildPayload([result], prior);
  assert.equal(payload.values.brent, 98.28);
  assert.equal(payload.changes.brent1d, null);
  assert.equal(payload.sourceDetails.brent.ok, false);
});

test('Realtime keeps a promoted indication but never subtracts the old cash anchor from it', () => {
  const reference = new Date(Date.now() - 60_000).toISOString();
  const cash = { key: 'brent', ok: true, value: 98.28, change: -0.85, source, timestamp: date(5) };
  for (const [confidence, canPromoteToPrimary] of [['high', true], ['medium', false]]) {
    const candidates = [
      { source: 'ice', value: 91.19, observedAt: reference, quality: 'high', participatesInConsensus: true },
      { source: 'yahoo', value: 91.44, observedAt: reference, quality: 'medium', participatesInConsensus: true },
    ];
    const consensus = { recommendedValue: 91.19, recommendedSource: 'ice', confidence, canPromoteToPrimary };
    const payload = buildPayload([cash], prior, { candidates, consensus });
    assert.equal(payload.values.brent, 91.19);
    assert.equal(payload.sourceDetails.brent.timestamp, reference);
    assert.equal(payload.sourceDetails.brent.promotionApplied, true);
    assert.equal(payload.changes.brent1d, null);
  }
});

test('Daily filters existing promoted and cached deltas without changing levels or the strict score model', () => {
  // Observed Realtime branch snapshots 18c88a195a33 and 029f7d0eaa68.
  for (const [brent, brent1d] of [[90.91, -7.37], [91.19, -7.09], [91.19, 7.09]]) {
    const rt = {
      values: { brent }, changes: { brent1d, dxy1d: 0.01 },
      sourceStatus: { brent: 'promoted:public-consensus' },
      sourceDetails: { brent: { ok: true, promotionApplied: true } },
    };
    const cleaned = suppressIncomparableBrentChange(rt);
    assert.deepEqual(cleaned, { ...rt, changes: { ...rt.changes, brent1d: null } });
    assert.equal(cleaned.values, rt.values);
    assert.equal(rt.changes.brent1d, brent1d);
    assert.deepEqual(deriveRisk(cleaned, {}), deriveRisk({ ...rt, changes: {} }, {}));
  }
  for (const metadata of [{ sourceDetails: { brent: { ok: false } } },
    { sourceStatus: { brent: 'fallback:fred:DCOILBRENTEU:offline' } }]) {
    assert.equal(suppressIncomparableBrentChange({ ...prior, ...metadata }).changes.brent1d, null);
  }
  for (const change of [0, -0.85, 2.25]) {
    const rt = { ...prior, changes: { brent1d: change }, sourceStatus: { brent: source } };
    assert.equal(suppressIncomparableBrentChange(rt), rt);
  }
  const invalid = { ...prior, changes: { brent1d: Infinity } };
  assert.throws(() => deriveRisk(suppressIncomparableBrentChange(invalid), {}), /brent1d/u);
});
