import { createServer } from 'node:http';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { test, expect } from '@playwright/test';
import { assess } from '../../scripts/four-cycles/rules.mjs';
import { render } from '../../scripts/four-cycles/render.mjs';
import { createStaticHandler } from './serve.mjs';

let server, origin;
const prefix = '/gfrr-auto-update-site';
const qa = process.env.GFRR_CYCLE_QA_OUTPUT;

test.beforeAll(async () => {
  const pages = createStaticHandler({ root: resolve('_site') });
  const edge = createStaticHandler({ root: resolve(process.env.GFRR_CYCLE_EDGE_STAGE || '_site') });
  server = createServer((req, res) => {
    if (req.url.startsWith(prefix + '/')) { req.url = req.url.slice(prefix.length); pages(req, res); }
    else edge(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
});
test.afterAll(async () => { if (server) await new Promise(done => server.close(done)); });

for (const [site, mount, width] of [['pages', prefix, 390], ['edgeone', '', 1440], ['narrow', prefix, 320]]) {
  test(site + ' homepage, research, dates, charts, edition and return links', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({ width, height: width < 500 ? 844 : 960 });
    // The layout bounds below are for a current edition. Past its review date the page shows an
    // extra notice (covered by its own test), so pin the clock to the edition instead of today.
    const pointer = await (await page.request.get(origin + mount + '/data/four-cycles/current.json')).json();
    await page.clock.setFixedTime(new Date(pointer.asOf));
    await page.goto(origin + mount + '/');
    await page.getByRole('link', { name: '四周期嵌套观察', exact: true }).click();
    await expect(page).toHaveURL(origin + mount + '/four-cycles.html');
    await expect(page.locator('.cycle-card')).toHaveCount(4);
    await expect(page.locator('.cycle-chart svg')).toHaveCount(4);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('四周期嵌套观察');
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth)).toBe(true);
    expect((await page.locator('.cycle-card').last().boundingBox()).y).toBeLessThan(800);
    for (const chart of await page.locator('.cycle-chart').all()) {
      await expect(chart.locator('a')).toHaveAttribute('href', /^https:\/\//);
      await expect(chart.locator('svg')).toHaveAttribute('aria-label', /最近值/);
    }
    if (qa) await page.screenshot({ path: join(qa, site + '-edition.png') });
    await page.locator('.cycle-card[href="#inventory"]').click();
    await expect(page).toHaveURL(/#inventory$/);
    await page.locator('#inventory summary').filter({hasText:'项指标、日期与来源'}).click();
    await expect(page.locator('#inventory .cycle-ledger')).toContainText('最近成功取得');
    const source = page.locator('#inventory .cycle-ledger a').first();
    await expect(source).toHaveAttribute('href', /^https:\/\/fred\.stlouisfed\.org\/series\//);
    const archive = await page.locator('.cycle-history a').first().getAttribute('href');
    const resp = await page.request.get(origin + mount + '/' + archive);
    expect(resp.status()).toBe(200);
    const edition = await resp.json();
    expect(edition.assessment.layers).toHaveLength(4);
    for (const a of await page.locator('.page-bookmarks a').all()) {
      const target = await a.getAttribute('href');
      expect((await page.request.get(origin + mount + '/' + target)).status()).toBe(200);
    }
    await page.getByRole('link', { name: '全球雷达', exact: true }).click();
    await expect(page).toHaveURL(origin + mount + '/index.html?view=radar');
    expect(errors).toEqual([]);
  });
}

test('an edition with no observations renders pending cards, reasons and no synthetic chart', async ({ page }) => {
  const asOf = '2026-12-04T00:00:00.000Z';
  const html = render({ asOf, series: {}, assessment: assess({}, asOf) }, []);
  await page.route('**/four-cycles.html', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(origin + '/four-cycles.html');
  await expect(page.locator('.cycle-card .cycle-value')).toHaveText(['待确认', '待确认', '待确认', '待确认']);
  await expect(page.locator('.cycle-chart svg')).toHaveCount(0);
  await expect(page.locator('#inventory')).toContainText('缺少三个月连续');
});

test('old compiled edition visibly ages even if the update job stops', async ({ page }) => {
  await page.clock.install({ time: new Date('2090-01-01T00:00:00Z') });
  await page.goto(origin + '/four-cycles.html');
  await expect(page.locator('#edition-age')).toBeVisible();
  await expect(page.locator('#edition-label')).toHaveText('历史判读');
  expect(await page.locator('[data-expires].cycle-stale').count()).toBeGreaterThan(0);
});

const mounts = [['GitHub Pages', prefix], ['EdgeOne', '']];
for (const [host, mount] of mounts) for (const width of [320, 390, 1440]) {
  test(host + ' ' + width + 'px nesting figure, scale and linked layers', async ({page}) => {
    await page.setViewportSize({width,height:width===1440?940:844});
    const base = origin + mount + '/';
    const pointer = await (await page.request.get(base+'data/four-cycles/current.json')).json();
    const issue = await (await page.request.get(base+'data/four-cycles/'+pointer.file)).json();
    await page.goto(base+'four-cycles.html');
    await page.getByRole('link',{name:'嵌套与共振',exact:true}).click();
    const nesting = page.locator('figure#nesting');
    await expect(nesting).toBeInViewport();
    await expect(nesting.locator('.nesting-intro')).toContainText(issue.assessment.alignment);
    await expect(nesting.locator('.nesting-label a')).toHaveText(issue.assessment.layers.map(l=>l.name));
    await expect(nesting.locator('.nesting-path li')).toHaveCount(3);
    const axis = await nesting.locator('.nesting-scale div').boundingBox();
    const bar = await nesting.locator('.nesting-layers svg').first().boundingBox();
    expect(Math.abs(axis.x-bar.x)+Math.abs(axis.width-bar.width)).toBeLessThan(1);
    await expect(nesting.locator('.nesting-verdict')).toContainText('观察窗口有交集');
    expect(await nesting.evaluate(f=>f.scrollWidth<=f.clientWidth)).toBe(true);
    await page.getByRole('link',{name:'十年三种情景'}).click();
    const scenarios = page.locator('figure#scenarios');
    await expect(scenarios).toBeInViewport();
    await expect(scenarios.locator('.scenario-origin')).toContainText(issue.asOf.slice(0,10));
    await expect(scenarios.locator('.scenario-path h3')).toHaveText(['渐进调整','多周期向下共振','AI 带动新一轮扩张']);
    await expect(scenarios.locator('.scenario-windows b')).toHaveText(['2026—2027','2027—2029','2029—2032','2032—2035']);
    const positions = await scenarios.locator('.scenario-path').evaluateAll(nodes=>nodes.map(n=>[n.offsetLeft,n.offsetTop]));
    expect(width===1440 ? positions[2][0]>positions[0][0] : positions[2][1]>positions[0][1]).toBe(true);
    expect(await scenarios.evaluate(f=>f.scrollWidth<=f.clientWidth)).toBe(true);
    await page.getByRole('link',{name:'下一期看什么',exact:true}).click();
    const watch = page.locator('#next-watch');
    await expect(watch.getByRole('table')).toBeVisible();
    await expect(watch.locator('.watch-frequency th')).toHaveText(['月度','季度','年度']);
    await expect(watch.locator('caption')).toContainText(issue.asOf.slice(0,10));
    await expect(watch.locator('.watch-item')).toHaveCount(8);
    expect(await watch.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await watch.getByRole('link',{name:'核对这些信号比上期变了什么'}).click();
    const delta = page.locator('#edition-changes');
    await expect(delta).toBeInViewport();
    await expect(delta.locator('.edition-judgments li')).toHaveCount(3);
    const last = await delta.getByRole('link',{name:'查看上期对照表'}).getAttribute('href');
    await delta.getByRole('link',{name:'查看上期对照表'}).click();
    await expect(page.locator(last)).toBeInViewport();
    expect(await delta.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  });
  test(host + ' ' + width + 'px four chart reading questions and source links', async ({page}) => {
    await page.setViewportSize({ width, height: width === 1440 ? 940 : 844 });
    const base = origin + mount + '/';
    const readJson = async file => {
      const response = await page.request.get(base + file);
      expect(response.ok()).toBe(true);
      return response.json();
    };
    const pointer = await readJson('data/four-cycles/current.json');
    const issue = await readJson('data/four-cycles/' + pointer.file);
    expect(issue.asOf).toBe(pointer.asOf);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Same reason as above: measure the edition as it looked while current.
    await page.clock.setFixedTime(new Date(issue.asOf));
    await page.goto(base + 'four-cycles.html');
    const card = page.locator('.phase-row');
    await expect(card).toHaveCount(4);
    await expect(page.locator('#comparison .phase-curve[role="img"]')).toHaveCount(4);
    await expect(page.locator('#comparison .phase-bands > span')).toHaveCount(16);
    for (const [index, layer] of issue.assessment.layers.entries()) {
      const label = { up:'向上', down:'向下', flat:'持平', pending:'待确认', mixed:'分化' }[layer.dir];
      await expect(card.nth(index).locator('.phase-dir')).toContainText(label);
      await expect(card.nth(index).locator('.phase-evidence')).toContainText(layer.lead.value);
    }
    expect((await card.last().boundingBox()).y + (await card.last().boundingBox()).height).toBeLessThan(width === 1440 ? 940 : 844);
    await page.locator('#comparison .phase-key summary').click();
    await expect(card.last().locator('.phase-evidence')).toBeVisible();
    expect(await page.locator('#comparison').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await expect(page.locator('.cycle-history a').first()).toHaveAttribute('href', 'data/four-cycles/' + pointer.file);
    await card.nth(1).click();
    const housing = page.locator('#house-prices');
    const ids = ['worldPrice','advancedPrice','emergingPrice','chinaPrice','usPrice','nzPrice','hkPrice'];
    const dates = ids.filter(id => issue.series[id].points.length).map(id => new Map(issue.series[id].points));
    const quarter = dates[0] && [...dates[0].keys()].filter(d => dates.every(series => series.has(d))).at(-1);
    if (quarter) {
      await expect(housing.locator('.figure-meta')).toContainText(quarter.slice(-1) + ' 季度');
      for (const [id, name] of [['hkPrice','香港'],['nzPrice','新西兰']]) {
        const value = new Map(issue.series[id].points).get(quarter);
        const row = housing.locator('.diverging-row').filter({hasText:name});
        if (Number.isFinite(value)) {
          expect(Number((await row.locator('b').innerText()).replace('%',''))).toBeCloseTo(value, 2);
          if (value !== 0) await expect(row.locator('rect')).toHaveClass(value > 0 ? 'rise' : 'fall');
        }
      }
    } else {
      await expect(housing.locator('.diverging-row rect')).toHaveCount(0);
      await expect(housing.locator('.figure-meta')).toContainText('观察期待确认');
    }
    await expect(housing.getByRole('link').first()).toHaveAttribute('href', /^https:\/\/.*bis\.org\//);
    await expect(page.locator('#housing .turning-table tbody tr')).toHaveCount(3);
    await card.nth(2).click();
    await expect(page).toHaveURL(/#capacity$/);
    if (Date.parse(issue.asOf) >= Date.parse('2026-11-24T17:00:00Z')) {
      const industry = page.locator('#us-industry-capacity');
      await expect(industry).toContainText('第四季度较上年同期的估计');
      await expect(industry.locator('.diverging-row b')).toHaveText(['+11.9%', '+4.4%', '+0.6%', '+0.4%']);
      await expect(industry.getByRole('link')).toHaveAttribute('href', /20261124\/table5_rev.htm$/);
    }
    await expect(page.locator('#capacity .turning-table tbody tr')).toHaveCount(3);
    const inventory = page.locator('#inventory-evidence');
    await expect(inventory).toContainText('受访者认为客户手中的货偏低');
    await expect(inventory).toContainText('实际库存和销售的连续变化');
    const stocks = ['sales','inventories','ratio'].map(id => new Map(issue.series[id].points));
    const common = [...stocks[0].keys()].filter(d => stocks.every(m => m.has(d)));
    await expect(inventory.locator('.recent-months tbody tr')).toHaveCount(common.length ? 3 : 0);
    if (!common.length) await expect(inventory).toContainText('共同基期缺失');
    await expect(inventory.locator('#manufacturing-pmi')).toContainText('全球制造业 PMI');
    await inventory.locator('#manufacturing-pmi a').first().scrollIntoViewIfNeeded();
    await expect(inventory.locator('#manufacturing-pmi a').first()).toHaveAttribute('href', /^https:\/\/www\.ismworld\.org\//);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth)).toBe(true);
    const bubble = await readJson('data/bubble-watch.json');
    await page.locator('#cloud-capital a').click();
    const cloud = page.locator('#cloud-capex-evidence');
    await expect(page).toHaveURL(base + 'bubble-watch.html#cloud-capex-evidence');
    await expect(cloud).toBeInViewport();
    if (bubble.indicators.find(i=>i.id==='hyperscaler_capex_yoy')?.as_of) {
      await expect(page.locator('#cloud-capex-evidence a[href="four-cycles.html#investment-breadth"]')).toBeAttached();
    }
    const summary = bubble.summary;
    await expect(page.locator('#core-signal-mix .core-key b')).toHaveText(['red','yellow','green','unknown'].map(key => String(summary['scoring_' + key + '_count'])));
    const auxiliary = page.locator('.aux-pressure');
    await expect(auxiliary).toContainText('辅助压力区间');
    if (!Number.isFinite(summary.weighted_risk_score) && summary.weighted_risk_score_range) {
      await expect(auxiliary.locator('.aux-pressure-range')).toHaveAttribute('aria-label','辅助压力上下界');
    }
    await expect(auxiliary.locator('.axis-uncertainty')).toHaveCount(0);
    const archive = await readJson('data/world-outlook.json');
    const vintage = archive.editions.at(-1);
    await page.goto(base + 'index.html?view=radar#pressure-path');
    await expect(page.locator('#pressure-path li')).toHaveCount(7);
    await expect(page.locator('#world-outlook select option:checked')).toContainText(vintage.edition);
    await expect(page.locator('#world-debt')).toContainText('一般政府总债务');
    const when = Number(vintage.edition.slice(0,4));
    await expect(page.locator('.weo-pairs')).toContainText(String(vintage.series.growth.values[when]));
    await expect(page.locator('#pressure-path li').filter({hasText:'地产或算力项目再融资'})).toContainText('待验证');
    // The archived cut is used for testing observable branches even if the next publication is delayed.
    await page.clock.setFixedTime(new Date(issue.asOf));
    await page.reload();
    if (['up','down'].includes(issue.assessment.layers.find(l=>l.id==='capacity')?.dir)) {
      await expect(page.locator('#pressure-path li').filter({hasText:'广义设备与行业投资'})).toContainText('已观察到');
    }
    for (const anchor of await page.locator('#pressure-path li a').all()) {
      const href = await anchor.getAttribute('href');
      if (href.startsWith('#')) await expect(page.locator(href)).toBeAttached();
    }
    await page.locator('#pressure-path').getByRole('link',{name:'高收益债利差',exact:true}).click();
    await expect(page.locator('#credit-spreads')).toBeInViewport();
    await page.goto(base+'index.html?view=radar#pressure-path');
    await page.locator('#pressure-path').getByRole('link',{name:'现货与曲线'}).click();
    await expect(page).toHaveURL(base+'oil-market.html#oil-prices');
    await expect(page.locator('#oil-prices')).toBeVisible();
    await expect(page.locator('a[href*="pressure-path"]').first()).toBeAttached();
    await page.locator('.page-bookmarks a').filter({hasText:'每周周报'}).click();
    await expect(page.locator('.page-bookmarks a')).toHaveCount(5);
    expect(errors).toEqual([]);
  });
}

test('an unclassified IMF vintage keeps uncertain debt segments visible and carries the archive on a failed update', async ({page}) => {
  const raw = await (await page.request.get(origin + '/data/world-outlook.json')).json();
  const cut = raw.editions.at(-1);
  cut.projectionsFrom = null;
  raw.lastFailure = cut.obtained;
  await page.route('**/data/world-outlook.json', route => route.fulfill({json:raw}));
  await page.goto(origin + '/index.html?view=radar#world-outlook');
  await expect(page.locator('#world-outlook')).toContainText('最近一次核对未取得新版本');
  await expect(page.locator('#world-debt path.unclassified').first()).toBeAttached();
  await expect(page.locator('#world-debt')).toContainText('估计与预测的分界待核');
});
test('week 35 core counts stay separate from shadows and a missing week breaks AI history', async ({page}) => {
  await page.goto(origin + '/bubble-watch.html');
  await expect(page.locator('#core-signal-mix')).toBeVisible();
  const sample = await page.evaluate(() => {
    const summary = {scoring_total_indicators:23,scoring_red_count:4,scoring_yellow_count:8,scoring_green_count:7,scoring_unknown_count:4};
    const elem = globalThis.document.createElement('div');
    elem.innerHTML = globalThis.coreSignalMix({summary,issue_number:35,as_of_date:'2026-11-30'},4);
    globalThis.drawTrend({as_of_date:'2027-01-19',history_seed:[
      {week:'12-28',red_pct:12,risk_score:21},{week:'01-04',red_pct:16,risk_score:20},{week:'01-18',red_pct:11,risk_score:19}
    ]});
    const path = globalThis.document.querySelector('#trend-chart-wrap svg path').getAttribute('d');
    return {stack:[...elem.querySelectorAll('.core-key b')].map(n=>n.textContent),text:elem.textContent,path};
  });
  expect(sample.stack).toEqual(['4','8','7','4']);
  expect(sample.text).toContain('4 项影子观察');
  expect(sample.text).not.toContain('待确认%');
  expect(sample.path.match(/M/g)).toHaveLength(2);
  expect(sample.path.match(/L/g)).toHaveLength(1);
});
