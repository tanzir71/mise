import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  startCustomerLinkService,
  installCustomerLinks,
} from '../fixtures/install-customer-links.mjs';
let service: Awaited<ReturnType<typeof startCustomerLinkService>>;
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  service = await startCustomerLinkService({ staffTeam: true });
});
test.beforeEach(async () => {
  await service.reset();
});
test.afterAll(async () => {
  await service.close();
});
async function owner(page: Page) {
  await page.goto('app/?flags=staffTeam,cloudSetup,performance');
  await installCustomerLinks(page);
  await page.evaluate(
    (config) => window.miseCustomerLinkTest.initialize(config),
    service.config(),
  );
  await page.goto('app/team?flags=staffTeam,cloudSetup,performance');
  await expect(
    page.getByRole('heading', { name: 'On duty now', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Add member', exact: true }),
  ).toBeEnabled();
  await expect(page.locator('.staff-read-state p')).toHaveText(
    /^Checked \d{2}:\d{2}$/,
  );
  await expect(page.locator('.staff-person').first()).toBeVisible();
}
test('reviews recorded activity at five widths and keeps exports to summaries', async ({
  page,
  baseURL,
}, info) => {
  await service.performanceScene(new URL('app/', baseURL).pathname);
  await owner(page);
  await page.getByRole('link', { name: 'Performance', exact: true }).click();
  const panel = page.locator('.perf');
  // The seeded shop also has one earlier acknowledgement from the owner.
  await expect(panel.locator('.perf-summary')).toContainText('23 s');
  await expect(panel.locator('.perf-summary')).toContainText('45 records');
  await expect(
    panel.getByRole('button', { name: /Karim Uddin/ }),
  ).toContainText('24 s');
  await expect(panel.locator('.perf-summary')).toContainText('86%');
  await expect(panel.locator('.perf-summary')).toContainText('24 min');
  await expect(panel.locator('.perf-groups')).toContainText('Rush');
  await panel.getByRole('button', { name: /Jamal Mia/ }).click();
  await expect(panel.locator('.perf-focus')).toContainText('24 min');
  await panel.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(panel.locator('.perf-summary')).not.toContainText('24 min');
  await panel.getByRole('button', { name: '4 weeks', exact: true }).click();
  await expect(panel.locator('.perf-weeks').first()).toBeVisible();
  await panel.getByRole('button', { name: '7 days', exact: true }).click();
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      audit.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    await info.attach('performance-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }

  const pending = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export', exact: true }).click();
  const file = await pending;
  const output = await readFile(await file.path(), 'utf8');
  expect(output).toContain('Jamal Mia');
  expect(output).not.toMatch(/memberId|outletId|Local guest|phone|Test road/);
});
test('keeps own results behind fresh staff-link checks, separate from the attendance journal', async ({
  page,
  baseURL,
  context,
}) => {
  const { url } = await service.performanceScene(
    new URL('app/', baseURL).pathname,
  );
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto(url);
  const panel = page.locator('.perf-own');
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'আমার কাজের ফলাফল' }).click();
  await expect(panel).toContainText('অর্ডার নিশ্চিত');
  await expect(panel).not.toContainText('ডেলিভারির সময়');
  await expect(panel).not.toContainText('Karim');
  await expect(panel).toContainText('১ মি ২৪ সে');
  expect(
    await page.evaluate(() => Object.values(localStorage).join(' ')),
  ).not.toContain('"measured"');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await context.setOffline(true);
  await expect(panel).not.toContainText('অর্ডার নিশ্চিত');
  await service.stopPerformance();
  await context.setOffline(false);
  await page.reload();
  await panel.getByRole('button', { name: 'আমার কাজের ফলাফল' }).click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(panel).not.toContainText('অর্ডার নিশ্চিত');
});
