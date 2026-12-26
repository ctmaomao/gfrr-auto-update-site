import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildFredAnchorCandidate, buildPayload, resolveMetric } from '../../scripts/run-realtime.mjs';
import { brentDayMoveTrend, deriveRisk } from '../../scripts/run-daily-pipeline.mjs';

const source = 'fred:DCOILBRENTEU';
const spec = { primary: { kind: 'fred', id: 'DCOILBRENTEU', source }, critical: true };
const day = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
const quotedAt = new Date(Date.now() - 60_000).toISOString();
// Published Dec 4 case (realtime-data 18c88a19): $90.91 ICE over a $98.28 cash fixing was stored as -7.37.
const cash = { values: { brent: 98.28 }, changes: { brent1d: -0.85 },
  sourceDetails: { brent: { ok: true, source, timestamp: day(5), timestampKind: 'observation_date' } } };
const validation = (value, confidence = 'high') => ({
  candidates: [
    { source: 'ice', value, observedAt: quotedAt, quality: 'high', participatesInConsensus: true },
    { source: 'yahoo', value: value + 0.05, observedAt: quotedAt, quality: 'medium', participatesInConsensus: true },
  ],
  consensus: { recommendedValue: value, recommendedSource: 'ice', confidence, canPromoteToPrimary: confidence === 'high' },
});
const promote = (value, prev, confidence) => buildPayload(
  [{ key: 'brent', ok: true, value: 98.28, change: -0.85, source, timestamp: day(5) }], prev, validation(value, confidence));
const readFred = (prev, fetchImpl) => resolveMetric('brent', spec, prev, { apiKey: '', fetchImpl, sleepImpl: async () => {} });
const offline = async () => { throw new Error('offline fixture'); };

test('a promoted futures quote keeps its level and withholds the day move, whatever the previous payload held', () => {
  const futures = promote(91.48, cash);
  for (const confidence of ['high', 'medium']) {
    for (const [value, prev] of [[90.91, cash], [102.5, cash], [92.85, futures], [90.91, null]]) {
      const payload = promote(value, prev, confidence);
      assert.equal(payload.sourceDetails.brent.promotionApplied, true);
      assert.equal(payload.values.brent, value);
      assert.equal(payload.sourceDetails.brent.anchorValue, 98.28);
      assert.equal(payload.changes.brent1d, null);
    }
  }
});

test('a same-source cash move is published unchanged, including a real zero and right after a futures quote', async () => {
  for (const [before, move] of [[99.13, -0.85], [98.28, 0], [92.11, 6.17]]) {
    const csv = `observation_date,DCOILBRENTEU\n${day(2)},${before}\n${day(1)},98.28\n`;
    for (const prev of [cash, promote(90.91, cash)]) {
      const payload = buildPayload([await readFred(prev, async () => new Response(csv))], prev, validation(90.91));
      assert.equal(payload.values.brent, 98.28);
      assert.equal(payload.sourceDetails.brent.promotionApplied, undefined);
      assert.equal(payload.changes.brent1d, move);
    }
  }
});

test('a failed cash read reuses the cash move with its cash value, and never turns a withheld move into flat', async () => {
  for (const [prev, value, move] of [[cash, 98.28, -0.85], [promote(90.91, cash), 90.91, null], [{ values: { brent: 98.28 } }, 98.28, null]]) {
    const failed = await readFred(prev, offline);
    assert.equal(failed.ok, false);
    const payload = buildPayload([failed], prev);
    assert.equal(payload.values.brent, value);
    assert.equal(payload.changes.brent1d, move);
  }
});

test('failed cash reads carry a futures quote as a futures quote: own source and time, never the fresh cash fixing', async () => {
  const oldCode = promote(90.91, cash);
  oldCode.changes.brent1d = -7.37; // written before the day move was withheld
  for (const start of [promote(90.91, cash), oldCode]) {
    let prev = start;
    for (let run = 0; run < 2; run += 1) {
      const failed = await readFred(prev, offline);
      const anchor = buildFredAnchorCandidate(failed, quotedAt);
      assert.deepEqual([anchor.value, anchor.observedAt], [98.28, day(5)]);

      // Fresh futures quotes still replace the carried one, against the real fixing and its real age.
      const fresh = buildPayload([failed], prev, validation(92.4));
      assert.equal(fresh.values.brent, 92.4);
      assert.deepEqual([fresh.sourceDetails.brent.anchorSource, fresh.sourceDetails.brent.anchorValue, fresh.sourceDetails.brent.anchorObservedAt],
        [source, 98.28, day(5)]);
      assert.equal(fresh.changes.brent1d, null);

      // Without them the level stays, with the futures source and the original quote time.
      prev = buildPayload([failed], prev, { candidates: [], consensus: {} });
      const detail = prev.sourceDetails.brent;
      assert.deepEqual([prev.values.brent, detail.value, detail.ok, detail.source, detail.timestamp, detail.timestampKind],
        [90.91, 90.91, false, 'ice:public-consensus-promoted', quotedAt, 'reported_candidate_time']);
      assert.match(prev.sourceStatus.brent, /^fallback:fred:DCOILBRENTEU:/u);
      assert.equal(prev.changes.brent1d, null);
      assert.equal(prev.odpBrentSpotPair, undefined);
    }
    // A good cash read afterwards leaves no trace of the carried quote.
    const csv = `observation_date,DCOILBRENTEU\n${day(2)},99.13\n${day(1)},98.28\n`;
    const detail = buildPayload([await readFred(prev, async () => new Response(csv))], prev, validation(92.4)).sourceDetails.brent;
    assert.deepEqual([detail.source, detail.value, detail.anchorValue], [source, 98.28, undefined]);
  }
});

test('Daily scores a withheld move through the existing missing-input path and reports no direction', () => {
  const values = { brent: 98.44 };
  const withheld = { values, changes: { brent1d: null } };
  assert.deepEqual(deriveRisk(withheld, {}), deriveRisk({ values }, {}));
  assert.deepEqual(deriveRisk(withheld, {}), deriveRisk({ values, changes: { brent1d: 0 } }, {}));
  // Only a rise ever added pressure, so withholding can lower the legacy energy module but not raise it.
  assert.ok(deriveRisk(withheld, {}).modules.energy < deriveRisk({ values, changes: { brent1d: 3.36 } }, {}).modules.energy);
  assert.equal(deriveRisk(withheld, {}).modules.energy, deriveRisk({ values, changes: { brent1d: -7.37 } }, {}).modules.energy);
  assert.throws(() => deriveRisk({ values, changes: { brent1d: Infinity } }, {}), /brent1d/u);

  for (const rt of [withheld, { values }, {}]) assert.equal(brentDayMoveTrend(rt)(3), null);
  // build() cannot run offline here, so pin that it never defaults the move to a flat 0 itself.
  assert.doesNotMatch(fs.readFileSync(new URL('../../scripts/run-daily-pipeline.mjs', import.meta.url), 'utf8'), /brent1d\s*(?:\?\?|\|\|)\s*0/u);
  for (const [move, weight, trend] of [[0, 3, 0], [-0.85, 3, -3], [1.04, 2, 2], [6.17, 3, 9], [-7.37, 2, -9]]) {
    assert.equal(brentDayMoveTrend({ changes: { brent1d: move } })(weight), trend);
  }
});
