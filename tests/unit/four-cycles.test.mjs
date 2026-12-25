import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog } from '../../scripts/four-cycles/catalog.mjs';
import { assess, technologyEvidenceAt } from '../../scripts/four-cycles/rules.mjs';
import { validate } from '../../scripts/four-cycles/build.mjs';
import { collect, parseChina, cloudSeries } from '../../scripts/four-cycles/sources.mjs';
import { expires, normalize, periodEnd } from '../../scripts/four-cycles/periods.mjs';
import { render } from '../../scripts/four-cycles/render.mjs';
import { nestingFigure } from '../../scripts/four-cycles/nesting.mjs';
import { scenarioFigure } from '../../scripts/four-cycles/scenarios.mjs';
import { watchlist } from '../../scripts/four-cycles/watchlist.mjs';
import { editionChanges } from '../../scripts/four-cycles/edition-changes.mjs';
import { isAllowedPagesArtifactFile } from '../../scripts/build-pages-artifact.mjs';

const day = '2026-12-04T01:00:00.000Z';

test('nesting separates US downside alignment from mixed, stale and disjoint observations', () => {
  const asOf = '2026-11-11T00:00:00Z';
  const months = ['2026-08','2026-09','2026-10'];
  const row = (dates, values) => ({status:'ok',points:dates.map((date,i)=>[date,values[i]])});
  const series = { inventories:row(months,[8,9,10]), sales:row(months,[12,11,10]), ratio:row(months,[1,1.1,1.2]),
    equipment:row(['2026-Q1','2026-Q2','2026-Q3'],[100,95,90]) };
  const figure = (date = asOf) => nestingFigure({asOf:date,series,assessment:assess(series,date)});
  assert.match(figure(),/已出现初步向下共振/); // September is in both observation windows.
  series.equipment = row(['2025-Q4','2026-Q1','2026-Q2'],[100,95,90]);
  assert.match(figure(),/两层都向下，观察期尚未对齐/);
  series.equipment = row(['2026-Q1','2026-Q2','2026-Q3'],[90,95,100]);
  assert.match(figure(),/设备投资仍在扩张，尚未与库存形成向下共振/);
  assert.match(figure('2028-11-01'),/尚缺同时向下的证据/);
  assert.doesNotMatch(figure('2028-11-01'),/已出现初步向下共振|NaN|undefined/);
});
const monthly = (values, dates = ['2026-07', '2026-08', '2026-09']) => ({
  points: dates.map((p, i) => [p, values[i]]), status: 'ok', fetchedAt: day, url: 'https://example.org',
});
const layer = (rows, name, asOf = day) => assess(rows, asOf).layers.find(l => l.id === name);
const stocks = (a, b, c) => ({ inventories: monthly(a), sales: monthly(b), ratio: monthly(c) });

test('published phases and scoped card conclusions agree with the original cuts and continuous observations', () => {
  for (const file of ['2026-12-04T10-30-17-619Z-5aec2a53a90664e9.json','2026-12-04T22-52-15-991Z-3b1ef44fc306851e.json']) {
    const report = JSON.parse(readFileSync(new URL('../../data/four-cycles/'+file,import.meta.url)));
    validate(report);
    const evidence = technologyEvidenceAt(report);
    assert.deepEqual(evidence.investment.rising,['builderSoftware']);
    assert.equal(evidence.adoption.rising.length,2);
    assert.equal(evidence.accelerating,true);
    const html = render(report,[]);
    assert.match(html,/AI 应用扩散，行业投资尚未全面跟进/);
    assert.match(html,/8 月偏被动去库，9 月偏主动去库/);
    assert.match(html,/当月更符合<\/th><td>偏被动去库<\/td><td>偏主动去库/);
    assert.match(html,/11 月 17 日发布的 9 月初值/);
    report.series.builderSoftware.points = report.series.builderSoftware.points.filter(([p])=>p!=='2024');
    assert.equal(technologyEvidenceAt(report).investment,null);
    report.series.constructionAI.status = 'missing';
    assert.equal(technologyEvidenceAt(report).adoption,null);
  }
  const ratioRises = stocks([3,2,1],[2,3,2],[1.3,1.2,1.4]);
  const html = render({series:ratioRises,asOf:day,assessment:assess(ratioRises,day)},[]);
  assert.doesNotMatch(html,/9 月偏主动去库/);
});

test('the inventory next-month note follows the latest month, not a fixed destocking line', () => {
  const next = (a,b,c) => {
    const series = stocks(a,b,c);
    return render({series,asOf:day,assessment:assess(series,day)},[]).match(/下月看什么？<\/strong> ([^<]*)/)[1];
  };
  assert.equal(next([3,2,3],[3,2,3],[1.4,1.3,1.3]),'若下月实际库存和实际销售继续上升，存销比持平或下降，就会连续两个月符合主动补库的条件。');
  assert.equal(next([1,2,3],[1,2,3],[1.4,1.3,1.3]),'若下月实际库存和实际销售继续上升，存销比持平或下降，主动补库的判断就会延续。');
  assert.equal(next([3,2,1],[2,3,2],[1.4,1.3,1.3]),'若下月实际库存和实际销售继续下降，存销比持平或下降，就会连续两个月符合主动去库的条件。');
  assert.equal(next([3,2,3],[2,3,2],[1.3,1.2,1.4]),'若下月实际库存和存销比继续上升，实际销售继续下降，就会连续两个月符合被动积压的条件。');
  assert.equal(next([2,3,2],[3,2,3],[1.3,1.4,1.3]),'若下月实际库存和存销比继续下降，实际销售继续上升，就会连续两个月符合被动去库的条件。');
  assert.match(next([3,2,1],[2,3,2],[1.3,1.2,1.4]),/^最近一个月的信号不一致/);
});

test('paired editions separate enrollment and refreshed sources from new macro observations', () => {
  const archive = name => JSON.parse(readFileSync(new URL('../../data/four-cycles/'+name,import.meta.url)));
  const first = archive('2026-12-04T10-30-17-619Z-5aec2a53a90664e9.json');
  const second = archive('2026-12-04T22-52-15-991Z-3b1ef44fc306851e.json');
  assert.match(editionChanges(first,null), /首期建立基线，尚无上期可比/);
  const delta = editionChanges(second,first);
  for (const text of ['首次纳入<small>5 项','沿用上期读数<small>29 项','本期重新取到来源','三种情景均未触发改判','10:30:17 UTC','22:52:15 UTC']) assert.ok(delta.includes(text),text);
  assert.doesNotMatch(delta,/有新观察期|同一观察期有修订/);
});

test('edition changes track dates even at zero, historical revisions, gaps, staleness and simultaneous scenario transitions', () => {
  const report = (series,date=day) => ({asOf:date,catalog,series,assessment:assess(series,date)});
  const quarters = ['2026-Q1','2026-Q2','2026-Q3'];
  const stocksDown = stocks([8,9,10],[12,11,10],[1,1.1,1.2]);
  const before = report({...stocksDown,usPrice:monthly([-1],['2026-Q2']),equipment:monthly([3,4,5],quarters)});
  const after = report({...stocksDown,usPrice:monthly([-1],['2026-Q2']),equipment:monthly([7,6,5],quarters)});
  const delta = editionChanges(after,before);
  assert.match(delta,/2 种情景的支持信号发生变化/);
  assert.match(delta,/同一观察期有修订<small>1 项/);
  assert.match(delta,/尚缺初步共振信号 → 已见初步信号/);
  const a = report({usPrice:monthly([0,0],['2026-Q1','2026-Q2'])});
  const b = report({usPrice:monthly([0,0],['2026-Q2','2026-Q3'])});
  assert.match(editionChanges(b,a),/有新观察期/);
  assert.doesNotMatch(editionChanges(b,a),/原有观察缺失/);
  const gap = report({usPrice:monthly([0],['2026-Q2'])});
  assert.match(editionChanges(gap,a),/原有观察缺失/);
  assert.match(editionChanges(gap,b),/观察期回退/);
  assert.match(editionChanges(report({}),a),/本期缺测/);
  const missing = report({usPrice:{status:'missing',points:[]}});
  assert.match(editionChanges(a,missing),/恢复观测/);
  assert.match(editionChanges(report(a.series,'2030-01-01'),a),/本期已超龄/);
});

test('watchlist uses the common stock month, dated comparable intervals, and preserves zero and missing readings', () => {
  const series = stocks([8,9,10],[100,100,90],[1.2,1.1,1]);
  series.sales.points.push(['2026-10',135]);
  series.usPrice = monthly([0],['2026-Q2']);
  series.equipment = monthly([5,8],['2026-Q1','2026-Q3']);
  series.manufacturingAI = {...monthly([0],['2025']),status:'cached'};
  series.productivity = monthly([100,100,133.1],['2020-Q3','2023-Q3','2026-Q3']);
  const table = (asOf = day) => watchlist({asOf,series,assessment:assess(series,asOf)});
  const html = table();
  for (const value of ['实际销售环比 <b>-10%</b><small> · 2026-09','房价同比 <b>0%</b>','季环比 <b>待确认</b>',
    '制造业 <b>0%</b><small> · 2025 年 · 沿用','近三年年均增长 <b>+10%</b>','此前三年年均增长 <b>0%</b>']) assert.ok(html.includes(value),value);
  assert.doesNotMatch(table('2032-01-01'), /<b>[^<]*[%]|NaN|undefined/);
  series.ratio.points = [];
  assert.match(table(), /实际销售环比 <b>待确认/);
});

test('scenario emphasis follows the edition, overlapping observations and diffusion, independent of calendar windows', () => {
  const quarters = ['2026-Q1','2026-Q2','2026-Q3'];
  const series = {usPrice:monthly([-1],['2026-Q2']), equipment:monthly([1,2,3],quarters)};
  const chart = (date = day) => scenarioFigure({series,asOf:date,assessment:assess(series,date)});
  assert.match(chart(), /本期证据更支持渐进调整/);
  series.usPrice = monthly([0],['2026-Q2']);
  assert.match(chart(), /不足以选出/);
  Object.assign(series, stocks([8,9,10],[12,11,10],[1,1.1,1.2]), { equipment:monthly([3,2,1],quarters) });
  assert.match(chart(), /美国已有初步信号/);
  series.equipment = monthly([3,2,1],['2025-Q4','2026-Q1','2026-Q2']);
  assert.match(chart('2026-10-15'), /不足以选出/);
  for (const id of ['manufacturingAI','constructionAI','factoryEquipment','builderEquipment','factorySoftware','builderSoftware']) {
    series[id] = monthly([1,2,3], ['2023','2024','2025']);
  }
  series.productivity = monthly([100,102,115],['2020-Q3','2023-Q3','2026-Q3']);
  assert.match(chart(), /AI 扩张情景获得更多支持/);
  series.equipment = monthly([3,2,1],quarters);
  assert.match(chart(), /美国短周期转弱与欧美技术扩散并存/);
  for (const date of [day,'2033-12-04']) assert.match(chart(date), /2026—2027[\s\S]*2032—2035/);
  assert.match(chart('2033-12-04'), /不足以选出/);
  assert.doesNotMatch(chart('2033-12-04'), /class="scenario-path scenario-marked"|NaN|undefined/);
});

test('pending cards distinguish observed movements from missing or stale months and label research outcomes', () => {
  const rows = stocks([103, 102, 101], [98, 100, 99], [1.36, 1.35, 1.33]);
  const page = (series, asOf = day) => render({ series, asOf, assessment: assess(series, asOf) }, []);
  const inventoryCard = html => html.match(/<a class="cycle-card phase-row" href="#inventory">([\s\S]*?)<\/a>/)[1];
  const html = page(rows);
  assert.match(inventoryCard(html), /实际库存连续两个月下降，销售先升后降，存销比连续两个月下降/);
  assert.match(inventoryCard(html), /待确认/);
  assert.match(html, /2026-08<\/th><td>100<\/td><td>102<\/td><td>1.35/);
  assert.match(html, /人均营业收入提高约 4.1%/);
  assert.match(html, /人均增加值衡量为 3.4%/);
  assert.match(html, /持续经营的工厂/);
  assert.match(inventoryCard(page(rows, '2027-08-01T00:00:00.000Z')), /需要实际销售、实际库存和名义存销比的共同月份/);
  rows.ratio.points.splice(1, 1);
  assert.match(inventoryCard(page(rows)), /存销数据缺月/);
  assert.match(inventoryCard(page(stocks([3,2,1], [1,2,3], [3,2,1]))), /被动去库，销售吸收库存/);
});

test('low customer inventories and a PMI above 50 cannot locate the business inventory cycle', () => {
  const l = layer({ customerInventories: monthly([42, 40, 39]), pmi: monthly([51, 52, 53]) }, 'inventory');
  assert.equal(l.dir, 'pending');
  assert.equal(l.lead.period, null);
  assert.match(l.confidence, /缺少三个月/);
});

test('reader graphics follow the edition, including reversals, zero adoption and expired observations', () => {
  const rows = stocks([103,102,101], [98,100,99], [1.36,1.35,1.33]);
  const annual = n => monthly([n], ['2025']);
  Object.assign(rows, { technologyAI: annual(55), manufacturingAI: annual(0), constructionAI: annual(12) });
  const page = (asOf = day) => render({ series: rows, asOf, assessment: assess(rows, asOf) }, []);
  assert.match(page(), /连续两个月去库存，销售先升后降/);
  assert.match(page(), /↑ 2.04%<\/td><td>↓ 1%/);
  assert.match(page(), /2026-09 销售回落、库存仍降/);
  assert.match(page(), /class="rise" width="0" height="8"\/><\/svg><b>0%/);
  rows.inventories.points[2][1] = 105;
  assert.doesNotMatch(page(), /2026-09 销售回落、库存仍降/);
  rows.sales.points.splice(1,1);
  assert.doesNotMatch(page(), /class="monthly-moves"/);
  assert.doesNotMatch(page('2028-01-01'), /id="ai-adoption"|class="monthly-moves"/);
});

test('two aligned monthly increases in stocks and ratio with falling real sales identify passive accumulation', () => {
  const l = layer(stocks([100, 101, 102], [103, 102, 101], [1.1, 1.2, 1.3]), 'inventory');
  assert.equal(l.dir, 'down');
  assert.match(l.phase, /被动补库/);
  assert.equal(l.lead.period, '2026-09');
  assert.match(l.basis, /实际销售降、降/);
});

test('falling global real prices with recovering local transactions preserve geography and construction divergence', () => {
  const r = { worldPrice: monthly([-2], ['2026-Q2']), chinaResales: monthly([4], ['2026-10']), chinaStarts: monthly([-6], ['2026-10']) };
  const l = layer(r, 'housing');
  assert.equal(l.dir, 'mixed');
  assert.match(l.phase, /全球实际房价回落，地区分化/);
  assert.match(l.contrary, /二手房交易网签面积 4/);
  assert.match(l.basis, /住宅新开工面积 -6/);
  const localOnly = layer({ worldPrice: r.worldPrice, usSales: monthly([80, 95], ['2025-10', '2026-10']) }, 'housing');
  assert.match(localOnly.phase, /地区分化/);
});

test('two quarters of price changes and aligned consecutive local sales and permits change the housing judgment', () => {
  for (const sign of [1, -1]) {
    const series = { worldPrice: monthly([sign, sign], ['2026-Q1', '2026-Q2']), usSales: monthly([5, 5 + sign, 5 + 2 * sign]), usPermits: monthly([9, 9 + sign, 9 + 2 * sign]) };
    assert.match(layer(series, 'housing').phase, sign === 1 ? /美国成交与许可同升/ : /美国成交与许可同降/);
    series.usPermits.points.pop();
    assert.match(layer(series, 'housing').phase, /量与建设待核/);
  }
});

test('all other inventory quadrants, flat ratio, one reversal and missing months', () => {
  for (const [a, b, c, name] of [
    [[1, 2, 3], [1, 2, 3], [1, 1, 1], '主动补库'],
    [[3, 2, 1], [3, 2, 1], [1, 1, 1], '主动去库'],
    [[3, 2, 1], [1, 2, 3], [3, 2, 1], '被动去库'],
    [[1, 2, 3], [3, 1, 2], [1, 2, 3], '待确认'],
  ]) assert.ok(layer(stocks(a, b, c), 'inventory').phase.includes(name));
  const r = stocks([1, 2, 3], [3, 2, 1], [1, 2, 3]);
  r.sales.points[1][0] = '2026-06';
  assert.equal(layer(r, 'inventory').dir, 'pending');
  r.sales = monthly([3, 2, 1], ['2026-03', '2026-04', '2026-05']);
  assert.equal(layer(r, 'inventory').lead.period, null);
});

test('stale, zero, malformed date, future observations and genuine absent output', () => {
  const s = monthly([0], ['2026-Q2']);
  assert.equal(layer({ worldPrice: s }, 'housing').lead.value, '0%');
  assert.equal(layer({ worldPrice: s }, 'housing', '2027-03-01').lead.period, null);
  assert.equal(expires('worldPrice', '2026-Q2'), '2027-01-31');
  assert.throws(() => periodEnd('2026-02-30'));
  assert.throws(() => normalize('worldPrice', [['2026-Q2', null]], day));
  assert.throws(() => normalize('sales', [['2027-04', 42]], day));
  const html = render({ series: {}, asOf: day, assessment: assess({}, day) }, []);
  assert.match(html, /连续历史不足/);
  assert.doesNotMatch(html, /NaN|undefined|>0%<|class="series"/);
});
test('one source fails without refreshing the cache timestamp or losing its value', async () => {
  const old = { ...monthly([0], ['2026-Q2']), url: catalog.worldPrice.url, fetchedAt: '2026-11-15T00:00:00.000Z' };
  const fake = async url => {
    if (url.endsWith('id=TCU')) return 'observation_date,TCU\n2026-10-01,76\n';
    throw new Error('fixture unavailable');
  };
  const collected = await collect({ worldPrice: old }, day, fake);
  assert.deepEqual(collected.worldPrice, { ...old, status: 'cached' });
  assert.equal(collected.usPrice.status, 'missing');
  assert.deepEqual(collected.usPrice.points, []);
  assert.deepEqual(collected.utilization.points, [['2026-10', 76]]);
});

test('a shorter lagging response cannot move a series backwards', async () => {
  const old = { ...monthly([1, 2, 3]), url: catalog.sales.url };
  const result = await collect({ sales: old }, day, async url => url.endsWith('id=CMRMTSPL') ? 'observation_date,CMRMTSPL\n2026-05-01,200\n' : '');
  assert.deepEqual(result.sales, { ...old, status: 'cached' });
});

test('NBS parser keeps reported year-to-date rates and separates the secondary market', () => {
  const html = '<meta name="ArticleTitle" content="2026年1—10月份全国房地产市场基本情况"><meta name="PubDate" content="2026/11/16 10:00">' +
    '住宅投资800亿元，下降2.0%。住宅新开工面积11万平方米，下降3.0%。其中住宅销售面积下降1.0%。二手房交易网签面积（见附注6）12万平方米，同比增长4.0%。';
  const r = parseChina(html, catalog.chinaStarts.url);
  assert.deepEqual(r.chinaResales.points, [['2026-10', 4]]);
  assert.deepEqual(r.chinaSales.points, [['2026-10', -1]]);
  assert.equal(r.chinaStarts.published, '2026-11-16');
});

test('strong company-wide capex alone cannot establish adoption, productivity gains or an economy-wide upswing', () => {
  const justCloud = { cloudCapex: monthly([60], ['2026-09-30']) };
  assert.equal(layer(justCloud, 'long-wave').dir, 'pending');
  assert.equal(layer(justCloud, 'capacity').dir, 'pending');
  assert.doesNotMatch(assess(justCloud, day).headline, /AI 建设.*扩张/);
  assert.match(layer(justCloud, 'long-wave').contrary, /AI 基础设施的单独投入额待确认/);
  assert.throws(() => cloudSeries(catalog.cloudCapex, { indicators: [{ id: catalog.cloudCapex.code, stale: true }] }));
});

test('packaging allows just the new published page and browser asset, and home links preserve prefixes', () => {
  assert.ok(isAllowedPagesArtifactFile('four-cycles.html'));
  assert.ok(isAllowedPagesArtifactFile('scripts/four-cycles-age.js'));
  assert.equal(isAllowedPagesArtifactFile('scripts/four-cycles/sources.mjs'), false);
  for (const [f, relative] of [['weekly-reports.html', ''], ['weekly-reports/index.html', '../']]) {
    assert.ok(readFileSync(new URL('../../' + f, import.meta.url), 'utf8').includes('href="' + relative + 'four-cycles.html"'));
  }
});
