import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPayload, resolveMetric } from '../../scripts/run-realtime.mjs';
import { buildOdpBrentSpotPair, ODP_BRENT_FRED } from '../../scripts/realtime/odp-brent-spot-pair.mjs';
import { readOdpBrentHistory } from '../../scripts/oil-directional/odp-brent-spot-input.mjs';
import { priceContextFromReuse } from '../../scripts/oil-directional/build-oil-directional-pressure.mjs';
import { oilObservation } from '../../scripts/modules/oilEvidenceQuality.js';

const SOURCE = ODP_BRENT_FRED;
const SPEC = { primary: {kind:'fred',id:'DCOILBRENTEU',source:SOURCE}, critical:true };
const OCT = '2026-10-27', NOV = '2026-11-24';
const DATA = `observation_date,DCOILBRENTEU\n${OCT},123.10\n2026-11-22,.\n2026-11-23,91.20\n${NOV},91.80\n`;
const RECEIVED = '2026-11-27T11:45:00.000Z';
const BUILD = '2026-11-27T12:00:00.000Z';
const RUN = '2026-11-27T11:44:00.000Z';
const BRANCH = 'realtime-data';
const brentQuote = (now = BUILD) => ({
  ...oilObservation(91.8,NOV,5,Date.parse(now),'live'),quoteSource:SOURCE
});
const samplePair = () => buildOdpBrentSpotPair(DATA,'csv',RECEIVED);
const samplePayload = () => ({
  updatedAt: RUN, sourceMode: 'live', cacheOnly: false, unavailable: false, odpBrentSpotPair: samplePair(),
  values: {brent:91.8}, sourceDetails: {brent:{
    ok:true, fallbackUsed:false, source:SOURCE, timestamp:NOV, timestampKind:'observation_date', value:91.8
  }}
});

test('known dated FRED spot series pairs the actual nearest 28-day endpoints', () => {
  assert.deepEqual(samplePair().points,[{date:OCT,value:123.1},{date:NOV,value:91.8}]);
  const json = JSON.stringify({units:'lin',count:2,observations:[{date:OCT,value:'123.10'},{date:NOV,value:'91.80'}]});
  assert.deepEqual(buildOdpBrentSpotPair(json,'api',RECEIVED),samplePair());
  assert.equal(buildOdpBrentSpotPair(json.replace('"lin"','"pch"'),'api',RECEIVED),null);
  assert.equal(buildOdpBrentSpotPair(json.replace('"count":2','"count":3'),'api',RECEIVED),null);
});

test('wrong series, malformed/missing conflicts, future and out-of-range rows fail closed', () => {
  for (const raw of [DATA.replace('DCOILBRENTEU','DCOILWTICO'), DATA.replace('91.80','91.8,wrong'),
    DATA.replace('91.80','9.18e1'), DATA.replace(OCT,'2026-10-32'),
    DATA.replace(OCT,'2026-11-20'), DATA + `${NOV},92\n`, DATA + `${NOV},.\n`,
    DATA + '2026-11-28,92\n', DATA + ' '.repeat(32768)]) assert.equal(buildOdpBrentSpotPair(raw,'csv',RECEIVED),null,raw.slice(0,160));
  assert.deepEqual(buildOdpBrentSpotPair(DATA + `${NOV},91.8\n`,'csv',RECEIVED),samplePair());
});

const relativeDay = days => new Date(Date.now() - days * 86_400_000).toISOString().slice(0,10);
const CURRENT_START = relativeDay(30), CURRENT_END = relativeDay(2);
const CURRENT_CSV = `observation_date,DCOILBRENTEU\n${CURRENT_START},123.10\n${CURRENT_END},91.80\n`;
const CURRENT_JSON = JSON.stringify({
  units:'lin',count:2,observations:[{date:CURRENT_START,value:'123.10'},{date:CURRENT_END,value:'91.80'}]
});
test('existing realtime collector carries optional evidence from its own response without a second request or pricing changes', async () => {
  for (const [transport,valid] of [['csv',true],['api',true],['csv',false]]) {
    let calls = 0;
    const result = await resolveMetric('brent',SPEC,null,{
      apiKey:transport === 'csv' ? '' : 'synthetic-no-real-key',
      fetchImpl:async url => {
        calls++;
        const u=new URL(url);
        if (transport === 'csv') {
          assert.equal(u.searchParams.get('id'),'DCOILBRENTEU');
          return new Response(valid ? CURRENT_CSV : CURRENT_CSV.replace('DCOILBRENTEU','DCOILWTICO'));
        }
        assert.equal(u.searchParams.get('series_id'),'DCOILBRENTEU');
        return new Response(CURRENT_JSON);
      },
      sleepImpl:()=>assert.fail('unexpected retry'),
    });
    assert.equal(calls,1);
    const payload=buildPayload([result],null);
    assert.equal(payload.values.brent,91.8);
    assert.equal(payload.sourceDetails.brent.source,SOURCE);
    assert.equal(payload.sourceDetails.brent.timestamp,CURRENT_END);
    assert.equal(Object.hasOwn(payload,'odpBrentSpotPair'),valid);
    if (valid) {
      assert.deepEqual(payload.odpBrentSpotPair.points,[{date:CURRENT_START,value:123.1},{date:CURRENT_END,value:91.8}]);
      const {odpBrentSpotPair,...oldResult}=result;
      const {odpBrentSpotPair:out,...legacy}=payload;
      assert.deepEqual(legacy,buildPayload([oldResult],null));
    }
  }
});

test('realtime cached fallback does not readmit a pair, and off-origin response cannot supply one',async () => {
  for (const redirected of [true,false]) {
    const prev=samplePayload();
    const response=new Response(CURRENT_CSV);
    Object.defineProperty(response,'url',{value:'https://different.example/spot.csv'});
    Object.defineProperty(response,'redirected',{value: true});
    const result=await resolveMetric('brent',SPEC,prev,{
      apiKey:'',fetchImpl:async()=>{if(redirected)return response;throw new Error('synthetic network failure');},sleepImpl:async()=>{}
    });
    assert.equal(buildPayload([result],prev).odpBrentSpotPair,undefined);
  }
});

test('actual Git ancestry pins Daily input and ODP accepts only matching same-source and pre-build evidence',t => {
  const dir=mkdtempSync(join(tmpdir(),'odp-brent-commit-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=args=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','ignore']});
  git(['init','-q']);
  mkdirSync(join(dir,'realtime'));
  const write=payload=>writeFileSync(join(dir,'realtime','market.json'),JSON.stringify(payload));
  const commit=message=>{
    git(['add','realtime/market.json']);
    git(['-c','user.name=Fixture','-c','user.email=fixture@example.com','commit','-qm',message]);
    return git(['rev-parse','HEAD']).trim();
  };
  write(samplePayload());
  const sha=commit('captured input');
  write({ ...samplePayload(), updatedAt: '2026-11-27T11:50:00.000Z', odpBrentSpotPair:undefined });
  const tip=commit('different later realtime revision');
  git(['update-ref','refs/remotes/origin/realtime-data',tip]);
  const input={branch:BRANCH,commitSha:sha,updatedAt:RUN,sourceMode:'live',capturedAt:'2026-11-27T11:58:00.000Z'};
  const read=(overrides={},quote=brentQuote(),build=BUILD)=>readOdpBrentHistory({...input,...overrides},quote,Date.parse(build),git);
  const reused={brentPrice:brentQuote(),curve:{sourceStatus:'live',slopeRegime:'backwardation'}};
  assert.equal(priceContextFromReuse(reused,Date.parse(BUILD),read()).changePct4w,-25.43);
  for (const change of [{commitSha:tip},{commitSha:'HEAD'},{branch:'main'},{updatedAt:RECEIVED},
    {capturedAt:'2026-11-27T11:42:00.000Z'},{capturedAt:'2026-11-27T12:01:00.000Z'}]) assert.deepEqual(read(change),[]);
  const stale='2026-12-01T12:18:04.497Z';
  assert.deepEqual(read({},brentQuote(stale),stale),[]);
  assert.deepEqual(read({}, {...brentQuote(),quoteSource:'EIA:RBRTE'}),[]);
  assert.deepEqual(read({}, {...brentQuote(),value:92}),[]);
  for (const [label,update] of [
    ['fallback bit', p => { p.sourceDetails.brent.fallbackUsed = true; }],
    ['promotion bit', p => { p.sourceDetails.brent.promotionApplied = true; }],
    ['receipt after build', p => { p.odpBrentSpotPair.receivedAt = '2026-11-27T12:00:00.001Z'; }],
    ['unknown metadata', p => { p.odpBrentSpotPair.extra = 'unregistered'; }],
  ]) {
    const rejected = samplePayload();
    update(rejected);
    write(rejected);
    const commitSha = commit(label);
    git(['update-ref','refs/remotes/origin/realtime-data',commitSha]);
    assert.deepEqual(read({commitSha}),[],label);
  }
  write(samplePayload());
  const unrelated=commit('not on official realtime ref');
  assert.deepEqual(read({commitSha:unrelated}),[]);
});
