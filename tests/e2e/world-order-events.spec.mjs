import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const reading = (windowEnd, status = 'ok') => ({ status, windowEnd, score: 50, reason: status === 'stale' ? 'HTTP 503' : null });
// The committed snapshot may or may not carry the daily channels yet, so both states are set here.
const channels = { blocFormation: reading('2026-12-28'), economicWeaponization: reading('2026-12-27', 'stale'), capitalControlRisk: reading('2026-12-29') };
for (const [width, structuralChannels] of [[1440], [390], [1440, channels], [390, channels]]) {
  test(`World Order Events interval and ${structuralChannels ? 'daily channels' : 'historical window'} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/data/world-order-stress.json*', async route => {
      const wo = JSON.parse(readFileSync('data/world-order-stress.json', 'utf8'));
      wo.externalSources.gdeltEvents = { status: 'stale', summary: {
        violenceLower: 51817, violenceUpper: 51819, windowStartDay: '20261001', windowEndDay: '20261007', quarantinedRows: 2
      } };
      wo.externalSources.structuralChannels = structuralChannels;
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
    if (structuralChannels) {
      await expect(clock).toContainText('阵营摩擦截至 2026-12-28；贸易政策不确定性截至 2026-12-27（来源没有更新，沿用旧读数）；英国冻结资产名单截至 2026-12-29。');
      await expect(clock).not.toContainText('Cloud');
      await expect(page.locator('#wo-detail-source-freshness')).not.toContainText('Cloud');
    } else {
      await expect(clock).toContainText('历史 Cloud 摘要最后获取');
      await expect(page.locator('#wo-detail-source-freshness')).toContainText('其余三维仍含历史 Cloud');
    }
    await expect(page.locator('#wo-warning-boundary')).toContainText('新旧分数不可直接比较');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    expect(errors).toEqual([]);
  });
}
