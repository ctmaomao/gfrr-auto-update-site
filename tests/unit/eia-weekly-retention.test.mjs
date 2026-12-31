import test from 'node:test';
import assert from 'node:assert/strict';
import { EIA_SERIES, buildEiaEvidence } from '../../scripts/oil-directional/build-oil-directional-pressure.mjs';
import { classifyAt } from '../../scripts/oil-directional/odp-classifier.mjs';
import { publishedEiaWindow, selectEiaWeeklyCohort } from '../../scripts/oil-directional/eia-weekly-fallback.mjs';
import { weeklyRetention } from '../../scripts/oil-directional/eia-weekly-retention.mjs';

const week = '2026-12-25', builtAt = '2026-12-31T04:31:52.012Z';
const now = Date.parse('2026-12-31T05:19:55.193Z');
const commit = 'a'.repeat(40);
const ids = EIA_SERIES.map(c=>c.id);
const window = publishedEiaWindow(now);

function fixture(dnav=false) {
  const history = {series:{}}, evidence = {}, seasonality = {}, api = {};
  for (const [index,cfg] of EIA_SERIES.entries()) {
    const series = Array.from({length:280},(_,i)=>({
      period:new Date(Date.parse(week)-(279-i)*604800000).toISOString().slice(0,10), value:500+index+i,
    }));
    const full = {ok:true,series,...(dnav?{dnavSha256:'b'.repeat(64)}:{})};
    [evidence[cfg.key],seasonality[cfg.key]]=buildEiaEvidence(cfg,full,Date.parse(builtAt));
    history.series[cfg.key]={sourceStatus:'live',points:series};
    api[cfg.id]={ok:true,series:index%2 ? series.slice(0,-1) : series};
  }
  const {bias,signals}=classifyAt(history,week);
  signals.priceContext={brentChangePct4w:null,curveSlopeRegime:null};
  const ingestion = dnav
    ? {mode:'A-fallback',provider:'EIA DNav',route:'/dnav/pet/hist/LeafHandler.ashx',asOfDate:week,scheduledReleaseAt:window.releaseAt}
    : {mode:'A',provider:'EIA API v2',route:'/v2/seriesid/PET.<id>.W'};
  const data={schemaVersion:'odp-1',module:'oil-directional-pressure',builtAt,ingestion,
    evidence:{...evidence,brentPrice:{value:999}},seasonality,signals,finalBias:bias,
    interpretation:{physicalBias:bias,finalBias:bias,dataSufficiency:'full'}};
  return {api,data};
}
const select = (api,data,opts={})=>weeklyRetention(EIA_SERIES,{seriesById:api,...opts},now,()=>[{commit,data}]);

test('recover only the complete physical cohort, with original provenance and a new age',async()=>{
  for (const dnav of [false,true]) {
    const {api,data}=fixture(dnav);
    const before=structuredClone(data);
    const selected=await selectEiaWeeklyCohort(api,ids,now,()=>{throw Object.assign(Error(),{dnavReason:'http_403 WCSSTUS1'});});
    const partial={builtAt,finalBias:'insufficient_data',evidence:{}};
    const out=weeklyRetention(EIA_SERIES,selected,now,()=>[{commit,data:partial},{commit,data}]);
    assert.deepEqual(out.metadata,{status:'retained',targetWeek:week,attemptedAt:new Date(now).toISOString(),alignedCount:4,
      snapshotBuiltAt:builtAt,snapshotCommit:commit,reason:'access_denied',validUntil:'2027-01-06T15:30:00.000Z'});
    assert.equal(out.physical.bias,data.interpretation.physicalBias);
    assert.equal(out.physical.signals.priceContext,undefined);
    assert.deepEqual(out.ingestion,data.ingestion);
    assert.deepEqual(out.seasonality,data.seasonality);
    assert.deepEqual(Object.keys(out.evidence),EIA_SERIES.map(c=>c.key));
    for (const {key} of EIA_SERIES) {
      const row=out.evidence[key];
      assert.deepEqual({...row,ageDays:data.evidence[key].ageDays},data.evidence[key]);
      assert.equal(row.ageDays,6.223);
    }
    assert.deepEqual(data,before);
  }
});

test('repeated failure cannot renew the original timestamp, cross a release or promote a retained copy',()=>{
  const {data}=fixture();
  const previous={...data,ingestion:{...data.ingestion,weeklyRefresh:select({},data).metadata}};
  const selected={seriesById:{}};
  const history=()=>[{commit:'c'.repeat(40),data:previous},{commit,data}];
  const next=Date.parse(window.validUntil);
  const last=weeklyRetention(EIA_SERIES,selected,next-1,history);
  assert.equal(last.metadata.snapshotBuiltAt,builtAt);
  assert.equal(last.metadata.snapshotCommit,commit);
  assert.equal(last.metadata.alignedCount,0);
  assert.equal(weeklyRetention(EIA_SERIES,selected,next,history).metadata.status,'failed');
  assert.equal(select({},previous).metadata.status,'failed');
  assert.equal(weeklyRetention(EIA_SERIES,selected,now,()=>{throw Error('no git history');}).metadata.status,'failed');
  assert.equal(weeklyRetention(EIA_SERIES,selected,Date.parse('2028-01-05T15:30Z'),history),null);
});

test('no partially valid, wrong-week, malformed or mismatched original can become the snapshot',()=>{
  for (const damage of [
    d=>{delete d.evidence.sprStocks;}, d=>{d.evidence.sprStocks.value=null;},
    d=>{d.evidence.refinerCrudeInputs.asOfDate='2026-12-18';},
    d=>{d.evidence.refineryUtilization.sourceStatus='stale';},
    d=>{d.evidence.gasolineStocks.unit='percent';},d=>{d.evidence.crudeStocksExSpr.sourceSha256='bad';},
    d=>{d.ingestion.scheduledReleaseAt='2026-12-30T16:00:00.000Z';},
    d=>{d.signals.refineryConfirmation=null;},d=>{d.signals.inventoryDrawPressure.change4w+=1;},
    d=>{d.seasonality.gasolineStocks.sampleYears=3;},d=>{d.builtAt='2026-12-31T06:00:00.000Z';},
    d=>{d.interpretation.dataSufficiency='partial';},d=>{d.finalBias='insufficient_data';},
  ]) {
    const {api,data}=fixture(true);
    damage(data);
    assert.equal(select(api,data).metadata.status,'failed',String(damage));
  }
});

test('reject revisions to observed or lagged values, newer data, and conflicting rechecks',async()=>{
  for (const n of [1,2,5,14]) {
    const {api,data}=fixture();
    api.WCESTUS1.series.at(-n).value+=1;
    assert.equal(select(api,data).metadata.reason,'conflict');
  }
  const {api,data}=fixture();
  assert.equal(select(api,data,{rejection:'overlap_conflict WCSSTUS1 2026-12-18'}).metadata.reason,'conflict');
  const newer={ok:true,series:[{period:'2027-01-01',value:10}]};
  assert.equal(select({...api,WCSSTUS1:newer},data).metadata.reason,'conflict');
  const result=await selectEiaWeeklyCohort(api,ids,now,()=>({byId:{}}),{refresh:async()=>newer});
  assert.equal(select(api,data,result).metadata.reason,'conflict');
  const corrected={...api,WCSSTUS1:{ok:true,series:[{period:week,value:900}]}};
  assert.equal(select(api,data,{checked:corrected}).metadata.reason,'conflict');
});

test('a validated page from an incomplete backup cannot override or contradict the original',()=>{
  const {api,data}=fixture();
  api.WCSSTUS1={ok:false,reason:'timeout'};
  const value=data.evidence.sprStocks.value;
  const vetoRows={WCSSTUS1:[{period:week,value}]};
  assert.equal(select(api,data,{vetoRows}).metadata.status,'retained');
  vetoRows.WCSSTUS1[0].value+=1;
  assert.equal(select(api,data,{vetoRows}).metadata.reason,'conflict');
});

test('intervening incomplete publications can veto retention through a revised historical change alone',()=>{
  for (const n of [1,4,13]) {
    const {data}=fixture();
    const partial={builtAt,finalBias:'insufficient_data',evidence:structuredClone(data.evidence)};
    partial.evidence.sprStocks['change'+n+'w']+=1;
    const history=()=>[{commit:'c'.repeat(40),data:partial},{commit,data}];
    const result=weeklyRetention(EIA_SERIES,{seriesById:{}},now,history);
    assert.equal(result.metadata.reason,'conflict');
    assert.equal(result.physical,undefined);
  }
});

test('a new complete response wins without history reads, including after an outage',()=>{
  const complete=Object.fromEntries(ids.map(id=>[id,{ok:true,series:[{period:week,value:0}]}]));
  let reads=0;
  assert.equal(weeklyRetention(EIA_SERIES,{seriesById:complete},now,()=>{reads++;return [];}),null);
  assert.equal(reads,0);
});
