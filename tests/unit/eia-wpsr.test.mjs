import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {EIA_SERIES as cfg,parseWpsr,currentReport,archiveUrl,unpackWpsr,downloadWpsr,fromWpsr,
  projectHistory,verifyHistory,updatedHistory,cacheFile} from '../../scripts/oil-directional/eia-wpsr.mjs';
import {publishedEiaWindow,selectEiaWeeklyCohort} from '../../scripts/oil-directional/eia-weekly-fallback.mjs';
import {weeklyRetention} from '../../scripts/oil-directional/eia-weekly-retention.mjs';
import {buildEiaEvidence} from '../../scripts/oil-directional/build-oil-directional-pressure.mjs';
import {classifyAt,finalizeBias} from '../../scripts/oil-directional/odp-classifier.mjs';
import {recoverySlot,shouldBuild} from '../../scripts/oil-directional/eia-recovery-window.mjs';
import {collect} from '../../tools/oil-directional/collect-eia-wpsr.mjs';

const now=Date.parse('2027-01-06T16:00Z'),pin=publishedEiaWindow(now),ids=cfg.map(c=>c.id);
const previous='2026-12-25',values=[420000,250000,120000,220000,92.4,17000,8000,3500];
const series=Object.fromEntries(ids.map((id,i)=>[id,{ok:true,series:Array.from({length:270},(_,j)=>({
  period:new Date(Date.parse(previous)-(269-j)*604800000).toISOString().slice(0,10),value:values[i]-(j%3),
}))}]));
const cache=projectHistory(series,previous,{kind:'API'});
const head='Release_Date,Date,Description,Sourcekey,Frequency,Value,Units,Suppression_Flag';
const weekly=cfg.map(({id,unit},i)=>['2027-01-06','2027-01-01','"Test, US"',id,'Weekly',values[i],unit,''].join(','));
const bytes=(rows=weekly)=>Buffer.from([head,...rows].join('\r\n')+'\r\n');
const csv=bytes([...weekly,weekly[0].replace(',Weekly,',',4-Week,'),weekly[4].replace(',Weekly,',',Change from Prior Week,')]);
const independent=(window,checked,veto)=>fromWpsr(csv,window,cache,checked,'independent',veto);
const sha='a'.repeat(40);
test('production history has an independent, contiguous 270-week grid and a valid digest',()=>{
  verifyHistory(JSON.parse(readFileSync(cacheFile)));
  assert.equal(cache.rows.length,270);
  const bad=structuredClone(cache);
  bad.rows[25][3]++;
  assert.throws(()=>verifyHistory(bad));
  const hole=structuredClone(series);
  hole[ids[0]].series.splice(23,1);
  assert.throws(()=>projectHistory(hole,previous,{kind:'API'}));
});

test('Table 2 pins release year, exact observation Friday, frequency, units and identity',()=>{
  assert.equal(archiveUrl(pin.releaseAt),'https://www.eia.gov/petroleum/supply/weekly/archive/2027/2027_01_06/download/psw02.2.csv');
  assert.deepEqual(parseWpsr(csv,pin).values,values);
  assert.throws(()=>parseWpsr(bytes(weekly.slice(1)),pin));
  assert.throws(()=>parseWpsr(bytes([...weekly,weekly[0]]),pin));
  for(const [a,b] of [['2027-01-06','2026-12-30'],['2027-01-01','2026-12-25'],['Weekly','4-Week'],
    ['WCSSTUS1','BAD'],['percent','barrels'],['92.4',''],['420000','-1'],['percent,','percent,W'],
    ['"Test, US"','"bad'],['Release_Date','Release']]) {
    assert.throws(()=>parseWpsr(Buffer.from(csv.toString().replace(a,b)),pin),a);
  }
});
test('bounded download and transport reject denied, oversized and malformed files',async()=>{
  await assert.rejects(downloadWpsr(pin,async()=>new Response('',{status:403})),/http_403/);
  await assert.rejects(downloadWpsr(pin,async()=>new Response(Buffer.alloc(1000001))),/csv_size/);
  for (const bad of ['not a file',gzipSync(Buffer.alloc(1000001)).toString('base64'),'A'.repeat(60001)]) {
    assert.throws(()=>unpackWpsr(bad));
  }
});
test('new year, one timed out and seven stale: 8 new values come solely from the same issue',async()=>{
  const api={...series,WCSSTUS1:{ok:false,reason:'timeout'}};
  const result=await selectEiaWeeklyCohort(api,ids,now,()=>assert.fail('DNav'),{wpsr:independent});
  const next=updatedHistory(result,pin,cache);
  assert.equal(next.week,pin.week);
  assert.deepEqual(next.rows.at(-1),[pin.week,...values]);
  assert.deepEqual(next.rows.slice(0,-1),cache.rows.slice(1));
  assert.equal(updatedHistory(result,pin,next),null);
  assert.equal(weeklyRetention(cfg,result,now),null);
  assert.equal(updatedHistory({seriesById:api},pin,cache),null);
  assert.throws(()=>fromWpsr(csv,pin,projectHistory(Object.fromEntries(ids.map(id=>[id,
    {...series[id],series:series[id].series.map(r=>({...r,period:new Date(Date.parse(r.period)-604800000).toISOString().slice(0,10)}))}])),
    '2026-12-18',{kind:'API'}),{},'archive'),/history_gap/);
});
test('contemporaneous and historical conflicts veto the whole CSV and retention',async()=>{
  for(const row of [{period:pin.week,value:1},{period:previous,value:1}]) {
    const api={...series,[ids[1]]:{ok:true,series:[row]}};
    const chosen=await selectEiaWeeklyCohort(api,ids,now,()=>assert.fail('DNav'),{wpsr:independent});
    assert.equal(chosen.conflict,true);
    assert.equal(weeklyRetention(cfg,chosen,now,()=>[]).metadata.reason,'conflict');
    assert.throws(()=>independent(pin,{}, {[ids[1]]:[row]}),/csv_conflict/);
  }
  const old=independent(pin,series),current=updatedHistory(old,pin,cache);
  assert.throws(()=>fromWpsr(Buffer.from(csv.toString().replace('420000','420001')),pin,current,{},'archive'),/csv_conflict/);
  assert.equal(weeklyRetention(cfg,{seriesById:series},now,()=>[]).metadata.status,'failed');
});
test('original CSV is eligible only within the same release and with all hashes intact',()=>{
  const result=independent(pin,series),builtAt=new Date(now).toISOString();
  const data={schemaVersion:'odp-1',module:'oil-directional-pressure',builtAt,ingestion:result.ingestion,evidence:{},seasonality:{}};
  const history={series:{}};
  for (const c of cfg) {
    const row=result.seriesById[c.id];
    [data.evidence[c.key],data.seasonality[c.key]]=buildEiaEvidence(c,row,now);
    history.series[c.key]={points:row.series,sourceStatus:'live'};
  }
  const phys=classifyAt(history,pin.week),prices={changePct4w:null,curveSlopeRegime:null};
  data.signals={...phys.signals,priceContext:prices};
  data.finalBias=finalizeBias(phys,prices).finalBias;
  data.interpretation={dataSufficiency:'full',physicalBias:phys.bias,finalBias:data.finalBias};
  const retain=t=>weeklyRetention(cfg,{seriesById:series},t,()=>[{commit:sha,data}]).metadata.status;
  assert.equal(retain(now+1000),'retained');
  assert.equal(retain(Date.parse(pin.validUntil)),'failed');
  data.evidence.sprStocks.sourceSha256='0'.repeat(64);
  assert.equal(retain(now+1000),'failed');
});
test('independent collector skips a completed or wrong week and rejects partial files',async()=>{
  const full={builtAt:new Date(now).toISOString(),interpretation:{dataSufficiency:'full'},
    evidence:Object.fromEntries(cfg.map((c,i)=>[c.key,{unit:c.unit,value:values[i],asOfDate:pin.week,sourceStatus:'live'}]))};
  const sends=[];
  const opts={now,requestedWeek:pin.week,download:async()=>{sends.push(true);return csv;}};
  assert.equal(await collect({...opts,current:full}),null);
  assert.equal(await collect({...opts,requestedWeek:previous}),null);
  await assert.rejects(collect({...opts,download:async()=>bytes(weekly.slice(1))}));
  assert.equal(sends.length,0);
  const packet=await collect(opts);
  assert.deepEqual(unpackWpsr(currentReport(packet.packet,pin)),csv);
  assert.equal(currentReport(packet.packet,publishedEiaWindow(Date.parse(pin.validUntil))),'');
  assert.equal(currentReport(packet.packet,null),'');
  assert.throws(()=>unpackWpsr(currentReport(pin.week+'.bad',pin)));
  assert.equal(sends.length,1);
  assert.equal(shouldBuild(now,full,'',pin.week),false);
  assert.equal(shouldBuild(now,{},'',previous),false);
  assert.equal(shouldBuild(now,full,'45 23 * * *'),true);
});
test('published windows select exactly three real slots each, including DST and holiday exceptions',()=>{
  const yaml=readFileSync('.github/workflows/eia-weekly-recovery.yml','utf8');
  const crons=[...yaml.matchAll(/cron: '([^']+)'\s+timezone: America\/New_York/g)].map(m=>m[1]);
  assert.equal(crons.length,6);
  for(const release of ['2027-01-06T15:30Z','2027-01-21T17:00Z','2027-06-09T14:30Z','2027-07-08T16:00Z']) {
    const at=Date.parse(release),window=publishedEiaWindow(at);
    assert.equal(Date.parse(window.releaseAt),at);
    for(const [minutes,count] of [[29,0],[30,1],[120,2],[360,3],[1440,0]]) {
      assert.equal(crons.filter(c=>recoverySlot(at+minutes*60000,window,c)).length,count);
    }
  }
});
