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
    await page.locator('#inventory summary').click();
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
