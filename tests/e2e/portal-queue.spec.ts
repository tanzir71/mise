import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { startConvergenceServer } from '../sync-convergence-server';
import { portalOrder } from '../../packages/core/portal-recipe';
// @ts-expect-error Isolated browser installer, never production source.
import { installSyncApplyFixture } from '../fixtures/install-sync-apply.mjs';

test('a portal capture reaches an assigned manager through sync, preserves its source and remains available offline', async ({
  page,
  context,
}) => {
  const server = await startConvergenceServer();
  try {
    await page.goto('app/');
    await installSyncApplyFixture(page);
    await page.evaluate(
      (config) => window.miseSyncApplyTest.initialize(config),
      server.config(2),
    );
    await page.goto('app/counter');
    await expect(page.getByLabel('Calculation', { exact: true })).toBeVisible();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller)
        await new Promise<void>((resolve) =>
          navigator.serviceWorker.addEventListener(
            'controllerchange',
            () => resolve(),
            { once: true },
          ),
        );
    });
    await installSyncApplyFixture(page);
    const source = portalOrder('foodpanda', {
      id: 'FP-204',
      customer: 'Guest A',
      status: 'New',
      total: '৳850',
      items: [{ name: 'কাচ্চি', quantity: '2', lineTotal: '৳800' }],
    });
    const imported = await server.admitPortalExample(source);
    expect(imported.state).toBe('created');
    await page.evaluate(() => window.miseSyncApplyTest.pull());
    const replay = await server.admitPortalExample(source);
    expect(replay).toEqual({ ...imported, state: 'existing' });
    await page.evaluate(() => window.miseSyncApplyTest.pull());
    await context.setOffline(true);
    await page.goto('app/orders/' + imported.queueId);
    await expect(page.locator('.order-detail-heading')).toContainText(
      'Foodpanda #FP-204',
    );
    await expect(page.locator('.order-detail-lines')).toContainText('কাচ্চি');
    await expect(page.locator('.order-progress')).toContainText(
      'recorded by Mise Capture',
    );
    await expect(page.locator('.order-progress')).not.toContainText('portal:');
    await expect(page.locator('.order-detail-lines')).toContainText(
      'Price pending',
    );
    for (const width of [360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate(() => document.fonts.ready.then(() => true));
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const audit = await new AxeBuilder({ page })
        .include('.order-detail')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(audit.violations).toEqual([]);
      await page.screenshot({
        path: 'qa/screens/m43-queue-' + width + '.png',
        fullPage: true,
      });
    }
    await page.goto('app/orders/' + imported.queueId + '/edit');
    await expect(page.locator('.order-form')).toContainText(
      'Foodpanda #FP-204',
    );
    await expect(page.getByRole('group', { name: 'Order source' })).toHaveCount(
      0,
    );
    await page.goto('app/orders/new');
    const choices = page.getByRole('group', { name: 'Order source' });
    await expect(choices).toBeVisible();
    await expect(choices).not.toContainText('Foodpanda');
    await expect(choices).not.toContainText('Pathao');
  } finally {
    await server.close();
  }
});
