import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const reading = (windowEnd, status = 'ok') => ({ status, windowEnd, score: 50, reason: status === 'stale' ? 'HTTP 503' : null });
const structuralChannels = { blocFormation: reading('2026-12-28'), economicWeaponization: reading('2026-12-27', 'stale'), capitalControlRisk: reading('2026-12-29') };
for (const width of [1440, 390]) {
  test(`World Order Events interval and daily channels at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/data/world-order-stress.json*', async route => {
      const wo = JSON.parse(readFileSync('data/world-order-stress.json', 'utf8'));
      wo.externalSources.gdeltEvents = { status: 'stale', summary: {
        violenceLower: 51817, violenceUpper: 51819, windowStartDay: '20261001', windowEndDay: '20261007', quarantinedRows: 2
      } };
      wo.externalSources.structuralChannels = structuralChannels;
      wo.externalSources.ofac = { ...wo.externalSources.ofac, status: 'stale', lastFetchedAt: '2026-12-28T03:00:00Z' };
      wo.warnings = ['免费 Events 已纳入两个冲突维度；新旧分数不可直接比较。'];
      await route.fulfill({ json: wo });
    });
    await page.goto('/index.html?view=radar');
    await expect(page.locator('body')).toHaveClass(/gfrr-data-ready/);
    await page.locator('#world-order-stress-section > summary').click();
    await expect(page.locator('#wo-detail-gdelt-conflict-events')).toHaveText('51,817～51,819（免费编码记录）');
    await expect(page.locator('#wo-detail-source-freshness')).toContainText('20261001～20261007');
    await expect(page.locator('#wo-detail-source-freshness')).toContainText('沿用历史窗口');
    await expect(page.locator('#wo-detail-source-freshness')).toContainText('未知隔离 2 行');
    const clock = page.locator('#wo-detail-source-clock');
    await expect(clock).toContainText('阵营摩擦截至 2026-12-28；贸易政策不确定性截至 2026-12-27（来源没有更新，沿用旧读数）；英国冻结资产名单截至 2026-12-29；美国制裁名单本轮没有读到，沿用 2026-12-28 的读数。');
    await expect(page.locator('#wo-warning-boundary')).toContainText('新旧分数不可直接比较');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    expect(errors).toEqual([]);
  });
}
