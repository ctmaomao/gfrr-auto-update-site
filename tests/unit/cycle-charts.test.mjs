import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cardEvidence, indexedStocks, houseBars, layerFigures, trend } from '../../scripts/four-cycles/figures.mjs';
import { verifyFigureCutoff } from '../../scripts/four-cycles/weekly-figure.mjs';
import { render } from '../../scripts/four-cycles/render.mjs';
import { phaseCurve } from '../../scripts/four-cycles/phase-curve.mjs';
import { assess } from '../../scripts/four-cycles/rules.mjs';
import { pressureNodes } from '../../scripts/modules/researchPanels.js';
import { worldValues, collectOutlook, indicators } from '../../scripts/four-cycles/world-outlook.mjs';
import { globalManufacturingReference } from '../../scripts/four-cycles/survey-references.mjs';
const original=JSON.parse(readFileSync(new URL('../../data/four-cycles/2026-12-04T10-30-17-619Z-5aec2a53a90664e9.json',import.meta.url),'utf8'));
const section=(s,id)=>s.slice(s.indexOf('href="#'+id+'"><span class="phase-name"')).split('</a>')[0];

test('phase schematics place the measured series and distinguish partial evidence and unlocated editions',()=>{
  const curves = report => Object.fromEntries(report.assessment.layers.map(l=>[l.id,phaseCurve(report,l)]));
  const current = curves(original);
  assert.match(current['long-wave'],/phase-pin band-1 partial/);
  assert.match(current.housing,/全球实际房价 · 回落/);
  assert.match(current.capacity,/美国设备投资 · 扩张/);
  assert.match(current.inventory,/美国最新单月 · 主动去库/);
  assert.match(current.inventory,/phase-pin band-3 partial/);
  const collect = (series,asOf=original.asOf) => curves({series,asOf,assessment:assess(series,asOf)});
  for (const plot of Object.values(collect(original.series,'2040-01-01'))) {
    assert.match(plot,/本期暂不定位/); assert.doesNotMatch(plot,/class="phase-pin/);
  }
  const monthly = values=>({status:'ok',points:values.map((v,i)=>[['2026-07','2026-08','2026-09'][i],v])});
  const rising=collect({inventories:monthly([1,2,3]),sales:monthly([4,5,6]),ratio:monthly([1,1,1])});
  assert.match(rising.inventory,/美国连续两月 · 主动补库/);assert.match(rising.inventory,/phase-pin band-1"/);
  const flat=collect({worldPrice:{status:'ok',points:[['2026-Q2',0]]}});
  assert.doesNotMatch(flat.housing,/class="phase-pin/);
});

test('December 4 frozen observations retain all four directions without three repeated summaries',()=>{
  const html=render(original,[]);
  assert.match(section(html,'long-wave'),/待确认/);
  assert.match(section(html,'housing'),/↑↓ 分化/);
  assert.match(section(html,'capacity'),/↑ 向上/);
  assert.match(section(html,'inventory'),/待确认/);
  assert.ok(!html.includes('四周期方向对照表'));
  assert.match(houseBars(original),/\+10\.02%/);assert.match(houseBars(original),/-4\.57%/);
  assert.match(houseBars(original),/两地房价方向相反/);
  assert.ok(!render(original,[]).includes('class="phase-active"'));
});
test('common housing quarter, missing regions and genuine zero use their own states',()=>{
  const row=points=>({points}),report={series:{worldPrice:row([['2026-Q1',0],['2026-Q2',-2]]),hkPrice:row([['2026-Q1',5]]),nzPrice:row([['2026-Q1',-3],['2026-Q2',9]])}};
  const bars=houseBars(report);assert.match(bars,/第 1 季度/);assert.match(bars,/>0%</);assert.match(bars,/待确认/);assert.doesNotMatch(bars,/\+9%/);
});

test('housing summaries share the chart quarter and keep old regional evidence out of the current headline',()=>{
  const report={asOf:'2026-12-04',series:{usPrice:{points:[['2026-Q2',0]]},hkPrice:{points:[['2026-Q2',-2],['2026-Q3',5]]}}};
  const summary=cardEvidence(report,{id:'housing'});
  assert.match(summary,/中国香港回落，美国持平/);
  assert.match(houseBars(report),/中国香港回落，美国持平/);
  report.asOf='2027-04-01';
  assert.equal(cardEvidence(report,{id:'housing'}),'');
  assert.match(houseBars(report),/历史对照/);
});

test('industry capacity uses the published revision and investment changes require prior calendar years',()=>{
  const layer=original.assessment.layers.find(l=>l.id==='capacity');
  const report={...original,series:{...original.series},asOf:'2026-11-24T16:59:59Z'};
  assert.doesNotMatch(layerFigures(report,layer),/id="us-industry-capacity"/);
  report.asOf='2026-11-24T17:00:00Z';
  const priorMissing={points:[['2023',2],['2025',5]]};
  for(const id of ['factoryEquipment','builderEquipment','factorySoftware','builderSoftware']) report.series[id]=priorMissing;
  const html=layerFigures(report,layer);
  assert.match(html,/选定高技术行业[\s\S]*?\+11\.9%/);
  const german=html.split('id="sector-investment"')[1].split('</figure>')[0];
  assert.equal((german.match(/<b>待确认<\/b>/g)||[]).length,4);
  assert.doesNotMatch(german,/class="(fall|rise)"/);
});

test('turning evidence keeps year-over-year prices, level growth, and utilization point changes distinct',()=>{
  const row=points=>({points});
  const report={asOf:'2026-12-04',series:{
    worldPrice:row([['2026-Q1',-2],['2026-Q2',-1]]),
    equipment:row([['2025-Q4',100],['2026-Q1',105],['2026-Q3',120]]),
    utilization:row([['2026-08',79],['2026-09',80],['2026-10',79.5]]),
  }};
  const table=id=>layerFigures(report,original.assessment.layers.find(l=>l.id===id)).split('class="turning-table"')[1].split('</table>')[0];
  assert.match(table('housing'),/-2%<small>2026 年 1 季[\s\S]*?-1%<small>2026 年 2 季/);
  assert.match(table('capacity'),/待确认<small>2026 年 2 季[\s\S]*?待确认<small>2026 年 3 季/);
  assert.match(table('capacity'),/\+1<small>2026-09[\s\S]*?-0.5<small>2026-10/);
});
test('inventories rebase at the same positive common point; monthly lines break for withdrawn data',()=>{
  const row=points=>({points});const report={series:{sales:row([['2026-01',0],['2026-02',20],['2026-04',30]]),inventories:row([['2026-01',45],['2026-02',50],['2026-03',60],['2026-04',65]]),ratio:row([['2026-01',1],['2026-02',1.2],['2026-04',1.1]])}};
  const indexed=indexedStocks(report);assert.equal(indexed.base,'2026-02');assert.equal(indexed.period,'2026-04');assert.deepEqual(indexed.groups[0].values,[['2026-02',100],['2026-04',150]]);
  const html=trend(report,indexed.ids,'实测历史','核对缺口',{groups:indexed.groups});
  const line=html.match(/class="trace trace-0"><path d="([^"]+)"/)[1];assert.equal((line.match(/M/g)||[]).length,2);assert.ok(!line.includes('L'));
  assert.match(layerFigures(original,original.assessment.layers[3]),/客户库存低于 50 表示受访者认为客户手中的货偏低/);
});
test('world aggregate requires exact IMF code and region and never converts a blank into zero',()=>{
  assert.deepEqual(worldValues({values:{NGDP_RPCH:{WEOWORLD:{2025:0,2026:null},USA:{2026:9}}}},'NGDP_RPCH'),{2025:0});
  assert.throws(()=>worldValues({values:{NGDP_RPCH:{WEOWEO:{2024:8}}}},'NGDP_RPCH'));
});
test('an IMF version change during retrieval cannot combine editions',async()=>{
  let count=0;
  const get=async url=>{
    if(url.endsWith('/indicators'))return {indicators:Object.fromEntries(Object.values(indicators).map(code=>[code,{dataset:'WEO',source:count?'World Economic Outlook (April 2027)':'World Economic Outlook (October 2026)',unit:code==='GGXWDG_NGDP'?'Percent of GDP':'Annual percent change'}]))};
    const code=url.split('/').at(-2);count++;return {values:{[code]:{WEOWORLD:{2026:4}}}};
  };await assert.rejects(()=>collectOutlook(get),/changed/);
});
test('transmission distinguishes increasing funding and narrowing high-yield spreads; absence remains pending',()=>{
  const cycle={series:{shortRate:{points:[['2026-12-01',3.9],['2026-12-02',4.0]]}}};
  const bubble={credit_spreads:{series:{hy:[{date:'2026-12-01',bps:351},{date:'2026-12-02',bps:348}]}}};
  const nodes=pressureNodes(null,null,cycle,bubble,'2026-12-04');
  assert.equal(nodes[5].state,'出现反向证据');assert.match(nodes[5].text,/上升 10 个基点.*收窄 3 个基点/);assert.equal(nodes[2].state,'待验证');
  assert.equal(pressureNodes(null,null,cycle,bubble,'2027-01-31')[5].state,'待验证');
});
test('global survey reference excludes composite PMI and never translates the reference line to a reading',()=>{
  const ref=(name,key)=>'<div class="listItem"><span class="releaseDate">December&nbsp;01&nbsp;2026</span><span class="releaseTitle">'+name+'</span><a href="https://www.pmi.spglobal.com/Public/Home/PressRelease/'+key+'">Report</a></div>';
  const wrong=ref('JPMorgan Global Composite PMI','a'.repeat(32));assert.equal(globalManufacturingReference(wrong),null);
  const right=globalManufacturingReference(wrong+ref('JPMorgan Global Manufacturing PMI','b'.repeat(32)));
  assert.match(right.url,/b{32}$/);assert.equal(right.period,null);assert.equal(right.published,'2026-12-01');
});

test('weekly figures use the exact UTC cutoff, not the whole calendar day',()=>{
  const cutoff='2026-12-04T20:00:00Z';
  assert.equal(verifyFigureCutoff(cutoff,['2026-12-04T20:00:00.000Z'],'2026-12-04'),Date.parse(cutoff));
  assert.equal(verifyFigureCutoff(cutoff,['2026-12-04T19:59:59.999Z']),Date.parse(cutoff));
  for (const value of ['2026-12-04T20:00:00.001Z','2026-12-04T22:52:15.991Z','2026-12-04','2026-02-30T08:00:00Z', undefined])
    assert.throws(()=>verifyFigureCutoff(cutoff,[value]),/unavailable/);
  assert.throws(()=>verifyFigureCutoff('2026-12-04',[]),/exact UTC/);
  assert.throws(()=>verifyFigureCutoff('2026-02-30T20:00:00Z',[]),/exact UTC/);
  assert.throws(()=>verifyFigureCutoff(cutoff,['2026-12-04T19:00:00.000Z'],'2026-12-05'),/unavailable/);
});
