import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveOdpPriceEvidence } from '../../scripts/modules/oilEvidenceQuality.js';
import { normalizePreviousBrentFuturesPriceCurve } from '../../scripts/run-daily-pipeline.mjs';
import { reuseFromRadar, priceContextFromReuse } from '../../scripts/oil-directional/build-oil-directional-pressure.mjs';

const now = Date.parse('2026-12-05T04:44:51.057Z');
const published = (front='2026-12-04T05:00:00.000Z', back='2026-12-03T05:00:00.000Z') => ({
  brentPricingLayer: { futuresPriceCurve: {
    source:'Yahoo:BZ-monthly-futures', curveStatus:'live_proxy_priced', updatedAt:'2026-12-04T05:00:00.000Z',
    frontPrice:90.95, backPrice:81.08, frontMinusBack:9.87, slopeRegime:'backwardation',
    // Real first and last Yahoo rows from Daily input pinned by ODP run 47480244893.
    contracts:[
      {symbol:'BZG27.NYM',contractMonth:'Feb27',price:90.95,updatedAt:front},
      {symbol:'BZU27.NYM',contractMonth:'Sep27',price:81.08,updatedAt:back},
    ],
  } },
});
test('individually fresh front and back from different dates cannot imply a curve or direction', () => {
  const radar=published(), before=structuredClone(radar);
  const curve=resolveOdpPriceEvidence(radar,now).curve;
  assert.deepEqual([curve.sourceStatus,curve.value,curve.frontMinusBack,curve.slopeRegime],['missing',null,null,null]);
  assert.equal(priceContextFromReuse(reuseFromRadar(now,radar),now).curveSlopeRegime,null);
  assert.deepEqual(radar,before);
});
test('cohort compares normalized UTC observation dates and preserves valid raw leg clock and spread',()=>{
  const same=published('2026-12-03T23:30:00-05:00','2026-12-04T05:00:00.000Z');
  const curve=resolveOdpPriceEvidence(same,now).curve;
  assert.deepEqual([curve.sourceStatus,curve.frontMinusBack,curve.slopeRegime,curve.asOfDate],
    ['live',9.87,'backwardation','2026-12-03T23:30:00-05:00']);
});
test('no date, impossible date and stale pair stay unavailable',()=>{
  for (const [a,b] of [[null,'2026-12-04'],['2026-11-31','2026-11-31'],['2026-11-29','2026-11-29']]) {
    const curve=resolveOdpPriceEvidence(published(a,b),now).curve;
    assert.equal(curve.frontMinusBack,null);
    assert.equal(curve.slopeRegime,null);
  }
});

test('Daily projection withholds legacy mixed-date aggregate but preserves individual quotes',()=>{
  const input=published().brentPricingLayer.futuresPriceCurve;
  const output=normalizePreviousBrentFuturesPriceCurve(input);
  assert.deepEqual([output.curveStatus,output.frontMinusBack,output.slopeRegime,output.updatedAt],['missing',null,'未知',null]);
  assert.deepEqual(output.contracts,input.contracts);
  assert.equal(input.frontMinusBack,9.87);
});
test('Daily projection preserves comparable and fallback status rather than promoting the fallback',()=>{
  const input=published('2026-12-04T04:00:00.000Z','2026-12-04T05:00:00.000Z').brentPricingLayer.futuresPriceCurve;
  for(const curveStatus of ['live_proxy_priced','fallback_proxy_priced']) {
    const q=normalizePreviousBrentFuturesPriceCurve({...input,curveStatus});
    assert.deepEqual([q.curveStatus,q.frontMinusBack,q.slopeRegime,q.updatedAt],
      [curveStatus,9.87,'backwardation',input.updatedAt]);
    assert.deepEqual(q.contracts,input.contracts);
  }
});
