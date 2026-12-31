import { eiaReleaseAt, selectEiaWeeklyCohort } from '../../scripts/oil-directional/eia-weekly-fallback.mjs';
import { buildEiaEvidence, fetchEiaSeries } from '../../scripts/oil-directional/build-oil-directional-pressure.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDnav, probeDnavCohort, projectDnavCohort, replayDnavCohort } from '../../tools/oil-directional/replay-eia-dnav-weekly.mjs';

const target='2026-11-20',cutoff='2026-11-26',id='WDIUPUS2';
const day=86400000, ms=Date.parse(target);
const date=value=>new Date(value).toISOString().slice(0,10);
function fixture(utilization = false) {
 const weeks=[...Array.from({length:5},(_,i)=>{
   const candidate=Date.parse((2021+i)+'-11-19');
   return [date(candidate+((5-new Date(candidate).getUTCDay()+7)%7)*day),utilization ? String(80+i) : String(1000+i)];
 }),...Array.from({length:14},(_,i)=>[date(ms-(13-i)*7*day),utilization ? (i===13?'97.5':String(84+i)) : (i===13?'3,917':String(3000+i))])];
 const months=new Map();
 for(const [d,v] of weeks){
  const key=d.slice(0,4)+'-'+new Date(d).toLocaleString('en',{month:'short',timeZone:'UTC'});
  if(!months.has(key))months.set(key,[]);
  months.get(key).push(d.slice(5).replace('-','/'),v);
 }
 const rows=[...months].map(([k,v])=>'<tr><td>'+k+'</td>'+[...v,...Array(10-v.length).fill('')].map(x=>'<td>'+x+'&nbsp;</td>').join('')+'</tr>').join('');
 return "<title>Weekly U.S. Product Supplied of Distillate Fuel Oil (Thousand Barrels per Day)</title><a href='../hist_xls/WDIUPUS2w.xls'>XLS</a><table class='FloatTitle'><tr><th>Year-Month</th><th>End Date</th></tr>"+rows+"</table><td>Release Date: 11/25/2026</td>";
}
const h=fixture();
test('weekly replay preserves the terminal week, three lags and the five-year references',()=>{
 const a=inspectDnav(h,id,target,cutoff);
 assert.equal(a.releaseDate,'2026-11-25');assert.equal(a.latest,3917);
 assert.equal(a.valuePrior,3012);assert.equal(a.change4w,908);assert.equal(a.change13w,917);
 assert.equal(a.seasonalReferences.length,5);assert.equal(a.points,19);
});
for(const [name,html,series,day,known,reason] of [
 ['wrong series',h,'WCRRIUS2',target,cutoff,/identity/],
 ['wrong unit',h.replace('Thousand Barrels per Day','Barrels per Day'),id,target,cutoff,/identity/],
 ['alternate frequency',h.replace('FloatTitle','AnotherTable'),id,target,cutoff,/table/],
 ['release not yet visible',h,id,target,'2026-11-24',/release/],
 ['older fallback',h,id,'2026-11-27','2026-12-03',/release|target/],
 ['future row',h,id,'2026-11-13',cutoff,/after target/],
 ['invalid date',h.replace('11/20','11/31'),id,target,cutoff,/calendar/],
 ['duplicate period',h.replace('11/20','11/13'),id,target,cutoff,/duplicate/],
 ['suppressed value',h.replace('3012','W'),id,target,cutoff,/incomplete/],
 ['bad numeric',h.replace('3,917','3,91'),id,target,cutoff,/malformed/],
 ['insufficient seasonal reference',h.replace('1000','W'),id,target,cutoff,/five-year/],
]){
 test('refuses '+name,()=>assert.throws(()=>inspectDnav(html,series,day,known),reason));
}

const cohortTitles = {
 WCESTUS1:'Weekly U.S. Ending Stocks excluding SPR of Crude Oil (Thousand Barrels)',
 WCSSTUS1:'Weekly U.S. Ending Stocks of Crude Oil in SPR (Thousand Barrels)',
 WDISTUS1:'Weekly U.S. Ending Stocks of Distillate Fuel Oil (Thousand Barrels)',
 WGTSTUS1:'Weekly U.S. Ending Stocks of Total Gasoline (Thousand Barrels)',
 WGFUPUS2:'Weekly U.S. Product Supplied of Finished Motor Gasoline (Thousand Barrels per Day)',
 WPULEUS3:'Weekly U.S. Percent Utilization of Refinery Operable Capacity (Percent)',
 WCRRIUS2:'Weekly U.S. Refiner Net Input of Crude Oil (Thousand Barrels per Day)',
 WDIUPUS2:'Weekly U.S. Product Supplied of Distillate Fuel Oil (Thousand Barrels per Day)',
};
const readFixture = key => Buffer.from(fixture(key==='WPULEUS3')
 .replace(/<title>[^<]+/, '<title>'+cohortTitles[key]).replace('WDIUPUS2w.xls',key+'w.xls'));
const release='2026-11-25';

test('one cohort returns exactly eight pinned sources with fingerprints',()=>{
 const group=replayDnavCohort(readFixture,target,release,cutoff);
 assert.equal(group.targetDay,target);
 assert.equal(group.releaseDate,release);
 assert.deepEqual(group.series.map(x=>x.id).sort(),Object.keys(cohortTitles).sort());
 assert.ok(group.series.every(x=>x.releaseDate===release && /^[a-f0-9]{64}$/.test(x.sha256)));
});
test('individually valid alternate release day cannot complete a cohort',()=>{
 assert.throws(()=>replayDnavCohort(key=>key===id
  ? Buffer.from(h.replace('11/25/2026','11/26/2026')) : readFixture(key),target,release,cutoff),/pinned release/);
});
test('one missing terminal value cannot produce a partial cohort',()=>{
 assert.throws(()=>replayDnavCohort(key=>key===id
  ? Buffer.from(h.replace('3,917','W')) : readFixture(key),target,release,cutoff),/incomplete/);
});
test('rejects a future pinned day before requesting any snapshot',()=>{
 assert.throws(()=>replayDnavCohort(()=>assert.fail('read before release'),target,'2026-11-27',cutoff),/outside replay/);
});

test('projection keys independent numeric series by ID, not response position',()=>{
 const group=projectDnavCohort(readFixture,target,release,cutoff);
 assert.equal(group.sourceFormat,'eia-dnav-html');
 assert.deepEqual(Object.keys(group.byId).sort(),Object.keys(cohortTitles).sort());
 const utilization=group.byId.WPULEUS3;
 assert.deepEqual(utilization.observations.at(-1),{period:target,value:97.5});
 assert.deepEqual(group.byId.WCRRIUS2.observations.at(-1),{period:target,value:3917});
 assert.equal(utilization.releaseDate,release);
 assert.equal(new URL(utilization.sourceUrl).searchParams.get('s'),'WPULEUS3');
 assert.equal(utilization.sha256,replayDnavCohort(readFixture,target,release,cutoff).series.find(x=>x.id==='WPULEUS3').sha256);
 assert.equal(utilization.observations.length,19);
 assert.ok(utilization.observations.every((x,i,a)=>!i||a[i-1].period<x.period));
});
test('projection cannot return observations from a partial or wrong-ID cohort',()=>{
 assert.throws(()=>projectDnavCohort(key=>readFixture(key===id?'WCRRIUS2':key),target,release,cutoff),/identity/);
 assert.throws(()=>projectDnavCohort(key=>key===id
  ? Buffer.from(h.replace('3012','W')) : readFixture(key),target,release,cutoff),/incomplete/);
});

const scheduled='2026-11-25T15:30:00.000Z';
const afterRelease=Date.parse(scheduled)+1;
const htmlHeaders={'content-type':'text/html; charset=utf-8'};
test('probe makes one request per fixed EIA ID and emits a complete pinned receipt',async()=>{
 const ids=[];
 const fetchImpl=async (address,{signal,redirect})=>{
  const url=new URL(address), key=url.searchParams.get('s');
  assert.equal(url.origin,'https://www.eia.gov');
  assert.equal(url.searchParams.get('f'),'W');
  assert.equal(redirect,'error');
  assert.ok(signal instanceof AbortSignal);
  ids.push(key);
  return new Response(readFixture(key),{headers:htmlHeaders});
 };
 const result=await probeDnavCohort(target,scheduled,{now:afterRelease,fetchImpl});
 assert.deepEqual(ids.sort(),Object.keys(cohortTitles).sort());
 assert.deepEqual(result,replayDnavCohort(readFixture,target,release,cutoff));
});
test('probe does not request data before the pinned release or with an invalid target',async()=>{
 const fetchImpl=()=>assert.fail('early request');
 await assert.rejects(probeDnavCohort(target,scheduled,{now:afterRelease-2,fetchImpl}),/release window/);
 await assert.rejects(probeDnavCohort('2026-11-19',scheduled,{now:afterRelease,fetchImpl}),/release window/);
});
test('probe rejects errors, excessive actual body bytes and wrong-period HTML as whole cohorts',async()=>{
 for(const [bad,reason] of [
  [()=>new Response('retry later',{status:503,headers:htmlHeaders}),/unexpected/],
  [()=>new Response(new Uint8Array(512*1024+1),{headers:htmlHeaders}),/too large/],
  [()=>new Response(h.replace('11/25/2026','11/26/2026'),{headers:htmlHeaders}),/release/],
 ]){
  await assert.rejects(probeDnavCohort(target,scheduled,{now:afterRelease,fetchImpl:async address=>{
   const key=new URL(address).searchParams.get('s');
   return key===id ? bad() : new Response(readFixture(key),{headers:htmlHeaders});
  }}),reason);
 }
});

test('runtime uses the pinned whole cohort and preserves model math, not API/DNav mixtures', async () => {
 const ids = Object.keys(cohortTitles);
 const projected = projectDnavCohort(readFixture, target, release, cutoff);
 const api = Object.fromEntries(ids.map(id => [id,{ok: true, series: projected.byId[id].observations}]));
 api.WDIUPUS2 = {ok: false, reason: 'timeout'};
 const calls = [];
 const probe = (week, at, options) => {
  calls.push([week, at, options]);
  return probeDnavCohort(week, at, {...options,fetchImpl: async address =>
   new Response(readFixture(new URL(address).searchParams.get('s')),{headers:htmlHeaders})});
 };
 const out = await selectEiaWeeklyCohort(api, ids, afterRelease, probe);
 assert.deepEqual(calls,[[target, scheduled, {now:afterRelease,project:true}]]);
 assert.deepEqual(out.fallback,{asOfDate:target,scheduledReleaseAt:scheduled});
 assert.ok(ids.every(id => out.seriesById[id].dnavSha256 === projected.byId[id].sha256));
 const cfg = {id:'WDIUPUS2',unit:'thousand barrels per day',signalGroup:'demandDestructionRisk'};
 const [fallback, season] = buildEiaEvidence(cfg,out.seriesById.WDIUPUS2,afterRelease);
 const [primary, ref] = buildEiaEvidence(cfg,{ok:true,series:projected.byId.WDIUPUS2.observations},afterRelease);
 assert.equal(fallback.source,'EIA:dnav:PET.WDIUPUS2.W');
 const {sourceSha256,...equivalent} = fallback;
 assert.equal(sourceSha256,projected.byId.WDIUPUS2.sha256);
 assert.deepEqual({...equivalent,source:primary.source},primary);
 assert.deepEqual(season,ref);
 assert.equal(buildEiaEvidence(cfg,api.WDIUPUS2,afterRelease)[0].sourceStatus,'missing');
});

test('release calendar matches the official 2027 schedule and leaves no gap', async () => {
 // Standard weeks in winter and summer time, then every listed holiday week.
 for (const [week, at] of [
  ['2026-11-20','2026-11-25T15:30:00.000Z'], ['2026-12-25','2026-12-30T15:30:00.000Z'],
  ['2027-01-01','2027-01-06T15:30:00.000Z'], ['2027-03-05','2027-03-10T15:30:00.000Z'],
  ['2027-03-12','2027-03-17T14:30:00.000Z'], ['2027-10-29','2027-11-03T14:30:00.000Z'],
  ['2027-11-05','2027-11-10T15:30:00.000Z'], ['2027-12-24','2027-12-29T15:30:00.000Z'],
  ['2027-01-15','2027-01-21T17:00:00.000Z'], ['2027-02-12','2027-02-18T17:00:00.000Z'],
  ['2027-05-28','2027-06-03T16:00:00.000Z'], ['2027-07-02','2027-07-08T16:00:00.000Z'],
  ['2027-09-03','2027-09-09T16:00:00.000Z'], ['2027-10-08','2027-10-14T16:00:00.000Z'],
 ]) assert.equal(eiaReleaseAt(week), at, week);
 // Each day at 23:45 UTC (the workflow time) asks for the last released week, never a future one.
 const ids = Object.keys(cohortTitles);
 for (let now = Date.parse('2026-12-31T23:45:00.000Z'); now < Date.parse('2028-01-05T15:30:00.000Z'); now += 86_400_000) {
  let asked;
  await selectEiaWeeklyCohort({}, ids, now, (week, at) => { asked = [week, at]; throw Error('stop'); });
  assert.equal(asked[1], eiaReleaseAt(asked[0]));
  assert.ok(Date.parse(asked[1]) <= now);
  assert.ok(now - Date.parse(asked[0]) < 14 * 86_400_000, new Date(now).toISOString());
 }
});

test('runtime omits DNav before known release, after expiry, with current API or on a newer API week', async () => {
 const ids = Object.keys(cohortTitles);
 const current = Object.fromEntries(ids.map(id=>[id,{ok:true,series:[{period:target,value:1}]}]));
 const newer = {...current,WDIUPUS2:{ok:true,series:[{period:'2026-11-27',value:1}]}};
 for (const [api, now] of [
  [{}, afterRelease-2],
  [{}, Date.parse('2028-01-05T15:30:00.000Z')],
  [current, afterRelease],
  [newer, afterRelease],
 ]) {
  let tries = 0;
  assert.deepEqual(await selectEiaWeeklyCohort(api,ids,now,()=>{tries++;}),{seriesById:api,fallback:null});
  assert.equal(tries,0);
 }
});

test('runtime retains the unmodified API map on partial, old, conflicting or failed fallback', async () => {
 const ids = Object.keys(cohortTitles);
 const group = projectDnavCohort(readFixture,target,release,cutoff);
 const primary = { WDIUPUS2: {ok:true,series:[{period:target,value:3917}]} };
 const { WCRRIUS2: other, ...partial } = group.byId;
 const old = {...group.byId,WCRRIUS2:{observations:other.observations.slice(0,-1)}};
 const conflict = {...primary,WDIUPUS2:{ok:true,series:[{period:target,value:3918}]}};
 const seasonal = group.byId.WDIUPUS2.observations[0];
 const olderConflict = {WDIUPUS2:{ok:true,series:[{...seasonal,value:seasonal.value+1},...primary.WDIUPUS2.series]}};
 for (const [api, probe] of [
  [primary,()=>({byId:partial})],
  [primary,()=>({byId:old})],
  [primary,()=>{throw Error('network unavailable');}],
  [conflict,()=>group],
  [olderConflict,()=>group],
 ]) {
  const out = await selectEiaWeeklyCohort(api,ids,afterRelease,probe);
  assert.equal(out.seriesById,api);
  assert.equal(out.fallback,null);
 }
});

function mixedApi(group) {
 const api = Object.fromEntries(Object.entries(group.byId).map(([key, row]) =>
  [key, {ok:true, series:row.observations}]));
 for (const key of ['WGTSTUS1','WCRRIUS2']) api[key].series = api[key].series.slice(0,-1);
 api.WCSSTUS1 = {ok:false, reason:'timeout'};
 return api;
}

test('five current, two lagging and a timed-out SPR recover via exactly three API revalidations', async () => {
 const group = projectDnavCohort(readFixture,target,release,cutoff);
 const api = mixedApi(group), snapshot = structuredClone(api), calls = [], log = [];
 const ids = Object.keys(cohortTitles);
 const out = await selectEiaWeeklyCohort(api,ids,afterRelease,()=>assert.fail('unexpected DNav'),{
  refresh: async (id,signal)=>{
   calls.push([id,signal]);
   return {ok:true,series:group.byId[id].observations};
  },
  report: line=>log.push(line),
 });
 assert.deepEqual(calls.map(([id])=>id),['WCSSTUS1','WGTSTUS1','WCRRIUS2']);
 assert.ok(calls.every(([,s])=>s instanceof AbortSignal && s===calls[0][1]));
 assert.equal(out.fallback,null);
 assert.ok(ids.every(id=>out.seriesById[id].series.at(-1).period===target));
 assert.deepEqual(api,snapshot);
 assert.match(log[0],/aligned=5\/8.*WCSSTUS1=timeout.*WGTSTUS1=2026-11-13/);
 assert.match(log.at(-1),/recheck aligned=8\/8/);
});

test('failed or inconsistent revalidation never replaces part of the original snapshot', async () => {
 const group = projectDnavCohort(readFixture,target,release,cutoff);
 const api = mixedApi(group), ids = Object.keys(cohortTitles);
 const rows = group.byId.WGTSTUS1.observations;
 for (const bad of [
  rows.slice(0,-1), rows.slice(-14), [...rows,rows.at(-1)],
  [{...rows[0],value:1},...rows.slice(1)], rows.filter((_,i)=>i!==rows.length-2), null,
 ]) {
  const log = [];
  const out = await selectEiaWeeklyCohort(api,ids,afterRelease,()=>{throw Error('private response');},{
   refresh: async id=>{
    if (id==='WCSSTUS1') return {ok:true,series:group.byId[id].observations};
    if (!bad) throw Error('private response');
    return {ok:true,series:bad};
   },
   report: line=>log.push(line),
  });
  assert.equal(out.seriesById,api);
  assert.equal(out.fallback,null);
  assert.match(log.at(-1),/DNav .*rejected=probe_failed/);
  assert.doesNotMatch(log.join(' '),/private response/);
 }
});

test('throttling, authentication and malformed observations skip API retries, still allow whole DNav', async () => {
 const group = projectDnavCohort(readFixture,target,release,cutoff);
 for (const reason of ['http_429','http_403','invalid_observation']) {
  const api = mixedApi(group);
  api.WCSSTUS1.reason = reason;
  let retries = 0;
  const out = await selectEiaWeeklyCohort(api,Object.keys(cohortTitles),afterRelease,()=>group,{
   refresh:()=>{retries++;},
  });
  assert.equal(retries,0);
  assert.equal(out.fallback.asOfDate,target);
  assert.ok(Object.values(out.seriesById).every(row=>row.dnavSha256));
 }
});

test('API revalidation bypasses cached responses and respects the shared deadline', async t => {
 const controller = new AbortController();
 const requests = [];
 t.mock.method(globalThis,'fetch',async (_url, options)=>{
  requests.push(options);
  controller.abort(new DOMException('deadline','TimeoutError'));
  options.signal.throwIfAborted();
 });
 const result = await fetchEiaSeries(id,controller.signal);
 assert.deepEqual(result,{ok:false,reason:'timeout'});
 assert.equal(requests.length,1);
 assert.equal(requests[0].cache,'no-cache');
 assert.equal(requests[0].signal.aborted,true);
});

test('DNav failure reports the affected series and a safe reason', async () => {
 const ids = Object.keys(cohortTitles);
 for (const [failure,reason] of [
  [()=>new Response('private response',{status:503}),'http_503'],
  [()=>{throw Error('private response');},'network_error'],
  [()=>new Response(h.replace('11/25/2026','11/26/2026'),{headers:htmlHeaders}),'release_mismatch'],
 ]) {
  const log = [];
  const fetchImpl = async address=>{
   const key = new URL(address).searchParams.get('s');
   return key===id ? failure() : new Response(readFixture(key),{headers:htmlHeaders});
  };
  const probe = (week,at,opts)=>probeDnavCohort(week,at,{...opts,fetchImpl});
  const out = await selectEiaWeeklyCohort({},ids,afterRelease,probe,{report:line=>log.push(line)});
  assert.equal(out.fallback,null);
  assert.equal(log.at(-1),`DNav target=${target} rejected=${reason} ${id}`);
  assert.doesNotMatch(log.join(' '),/private response/);
 }
});

const allIds = Object.keys(cohortTitles);
const goodPage = key => new Response(readFixture(key),{headers:htmlHeaders});
const unavailable = () => new Response('private response',{status:503,headers:{'retry-after':'0'}});
function networkFixture(fault) {
 const calls = [], log = [];
 const fetchImpl = async (address,{signal,redirect})=>{
  const key = new URL(address).searchParams.get('s');
  const attempt = 1 + calls.filter(row=>row.key===key).length;
  calls.push({key,attempt,signal,redirect});
  return fault(key,attempt) ?? goodPage(key);
 };
 return {calls,log,fetchImpl,report:line=>log.push(line)};
}

test('live DNav keeps all good pages and retries only transient failures with a shared new deadline', async t=>{
 const fixture = networkFixture((key,n)=>{
  if (n!==1) return;
  if (key==='WGTSTUS1') return unavailable();
  if (key==='WCSSTUS1') throw new DOMException('private response','TimeoutError');
  if (key===id) throw Object.assign(Error('private response'),{cause:{code:'ECONNRESET'}});
 });
 const {calls,log,report,fetchImpl} = fixture;
 const deadlines = t.mock.method(AbortSignal,'timeout');
 t.mock.method(globalThis,'fetch',fetchImpl);
 const group = projectDnavCohort(readFixture,target,release,cutoff);
 const out = await selectEiaWeeklyCohort(mixedApi(group),allIds,afterRelease,undefined,{report});
 assert.deepEqual(deadlines.mock.calls.map(c=>c.arguments[0]),[15000,5000]);
 assert.deepEqual(calls.slice(0,8).map(c=>c.key),allIds);
 assert.deepEqual(calls.slice(8).map(c=>c.key),['WCSSTUS1','WGTSTUS1',id]);
 assert.ok(calls.every(c=>c.redirect==='error' && c.signal===deadlines.mock.calls[c.attempt-1].result));
 assert.equal(out.fallback.asOfDate,target);
 for (const key of allIds) {
  assert.equal(out.seriesById[key].dnavSha256,group.byId[key].sha256);
  assert.deepEqual(out.seriesById[key].series,group.byId[key].observations);
 }
 const entries = log.filter(line=>line.startsWith('DNav id='));
 assert.equal(entries.length,11);
 assert.ok(entries.every(line=>/^DNav id=\w+ attempt=[12] http=(none|\d+) elapsedMs=\d+ result=\w+$/.test(line)));
 assert.equal(entries.filter(line=>line.endsWith('result=validated')).length,8);
 assert.match(log.join(' '),/attempt=1 http=503 .*?result=http_503/);
 assert.doesNotMatch(log.join(' '),/private response|https?:|api_key/i);
});

test('throttling requires a usable Retry-After and never shortens an excessive delay', async ()=>{
 for (const after of [null,'','bad','-1','5','90',new Date(Date.now()+120000).toUTCString(),'0']) {
  const f = networkFixture((key,n)=>key===id && n===1 ? new Response('limited',{
   status:429,headers:after===null?{}:{'retry-after':after},
  }):undefined);
  const result = probeDnavCohort(target,scheduled,{...f,now:afterRelease,project:true});
  if (after==='0') assert.equal((await result).byId[id].releaseDate,release);
  else await assert.rejects(result,{dnavReason:'http_429 '+id});
  assert.equal(f.calls.length,after==='0'?9:8);
 }
});

test('permanent errors or invalid evidence stop the batch even alongside a retryable HTTP failure', async ()=>{
 for (const bad of [
  ()=>new Response('denied',{status:403}),
  ()=>new Response('not HTML',{status:200}),
  ()=>new Response(new Uint8Array(512*1024+1),{headers:htmlHeaders}),
  ()=>new Response(h.replace('11/25/2026','11/26/2026'),{headers:htmlHeaders}),
  ()=>new Response(h.replace('3,917','W'),{headers:htmlHeaders}),
  ()=>goodPage('WCRRIUS2'),
  ()=>{throw Object.assign(Error('private response'),{cause:{code:'CERT_HAS_EXPIRED'}});},
 ]) {
  const f = networkFixture(key=>key===id?bad():key==='WCSSTUS1'?unavailable():undefined);
  await assert.rejects(probeDnavCohort(target,scheduled,{...f,now:afterRelease,project:true}));
  assert.equal(f.calls.length,8);
  assert.ok(f.log.includes('DNav retry skipped=not_retryable '+id));
 }
});

test('validated pages in a rejected DNav batch can veto retention but cannot fill an API gap', async t=>{
 const api = mixedApi(projectDnavCohort(readFixture,target,release,cutoff));
 const f = networkFixture(key=>key==='WCSSTUS1' ? goodPage(key) : new Response('denied',{status:403}));
 t.mock.method(globalThis,'fetch',f.fetchImpl);
 const out = await selectEiaWeeklyCohort(api,allIds,afterRelease);
 assert.equal(out.seriesById,api);
 assert.equal(out.seriesById.WCSSTUS1.ok,false);
 assert.equal(out.fallback,null);
 assert.deepEqual(Object.keys(out.vetoRows),['WCSSTUS1']);
 assert.deepEqual(out.vetoRows.WCSSTUS1.at(-1),{period:target,value:3917});
});

test('a second failure, mixed release, missing week or historical conflict retains the entire API map', async ()=>{
 for (const [replacement,reason] of [
  [unavailable,'http_503'],
  [()=>new Response(h.replace('11/25/2026','11/26/2026'),{headers:htmlHeaders}),'release_mismatch'],
  [()=>new Response(h.replace('3,917','W'),{headers:htmlHeaders}),'history_mismatch'],
  [()=>new Response(h.replace('1000','1001'),{headers:htmlHeaders}),'overlap_conflict'],
 ]) {
  const f = networkFixture((key,n)=>key===id?(n===1?unavailable():replacement()):undefined);
  const api = mixedApi(projectDnavCohort(readFixture,target,release,cutoff));
  const probe = (w,a,o)=>probeDnavCohort(w,a,{...o,...f});
  const result = await selectEiaWeeklyCohort(api,allIds,afterRelease,probe,{report:f.report});
  assert.equal(result.seriesById,api);
  assert.equal(result.fallback,null);
  assert.ok(f.log.at(-1).includes('rejected='+reason+' '+id));
  assert.equal(f.calls.length,9);
 }
});
