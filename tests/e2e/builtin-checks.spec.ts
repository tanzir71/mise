import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  startCustomerLinkService,
  installCustomerLinks,
} from '../fixtures/install-customer-links.mjs';

let service: Awaited<ReturnType<typeof startCustomerLinkService>>;
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  service = await startCustomerLinkService({
    ownerTasks: true,
    liveStore: true,
  });
});
test.beforeEach(async () => {
  await service.reset();
});
test.afterAll(async () => {
  await service?.close();
});

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
const toggle = (page: Page, name: string) =>
  page.getByRole('switch', { name, exact: true });
async function open(page: Page, role: 1 | 2 = 1, flag = 'builtinChecks') {
  await page.goto('app/?flags=' + flag);
  await installCustomerLinks(page);
  await page.evaluate(
    (v) => window.miseCustomerLinkTest.initialize(v),
    service.config(role),
  );
  await page.goto('app/operator?flags=' + flag);
  await expect(button(page, 'Resume agent')).toBeVisible();
}
test('monitors stock while the agent is paused and shows the outlet controls at five widths', async ({
  page,
}, info) => {
  await open(page, 2);
  const switches = page.locator('.builtin-checks').getByRole('switch');
  await expect(switches).toHaveCount(12);
  expect(
    await switches.evaluateAll((els) =>
      els.every((x) => !(x as HTMLInputElement).checked),
    ),
  ).toBe(true);
  await toggle(page, 'Stock below target').check();
  await page.getByLabel('Percent of target').fill('90');
  await toggle(page, 'Rider has not picked up').check();
  await toggle(page, 'Khata due on payday').check();
  await page.getByLabel('Minimum balance (BDT)').fill('125.50');
  await button(page, 'Save checks').click();
  await expect(page.getByText('Checks saved.')).toBeVisible();
  await service.liveScene();
  await button(page, 'Refresh checks').click();
  const link = page.getByRole('link', { name: '2 open in Inbox' });
  await expect(link).toBeVisible();
  await expect(page.getByLabel('Percent of target')).toHaveValue('90');
  await page.reload();
  await expect(page.getByLabel('Minimum balance (BDT)')).toHaveValue(
    /^125\.5(?:0)?$/,
  );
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
    const height = await page.evaluate(
      () => document.documentElement.scrollHeight,
    );
    await page.setViewportSize({ width, height });
    await info.attach('builtin-checks-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
  await link.click();
  await expect(
    page.getByText('Restock Chicken', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Restock Yogurt', { exact: true })).toBeVisible();
});
test('validates local thresholds and forgets settings when access is lost', async ({
  page,
  context,
}) => {
  await open(page);
  await toggle(page, 'Cash on delivery risk').check();
  const amount = page.getByLabel('Returns in the last 3 deliveries');
  await amount.fill('4');
  await button(page, 'Save checks').click();
  await expect(amount).toBeFocused();
  await amount.fill('1');
  await button(page, 'Save checks').click();
  await expect(page.getByText('Checks saved.')).toBeVisible();
  await page.reload();
  await expect(amount).toHaveValue('1');
  await context.setOffline(true);
  await expect(
    page.getByText('Offline. Reconnect and refresh checks.'),
  ).toBeVisible();
  await expect(amount).toHaveCount(0);
  await service.liveRevoke();
  await context.setOffline(false);
  await button(page, 'Refresh checks').click();
  await expect(
    page.getByText('Refresh to check the latest outlet settings.'),
  ).toBeVisible();
  await expect(amount).toHaveCount(0);
});
test('keeps the new rules opt-in for existing Operator users', async ({
  page,
}) => {
  await open(page, 1, 'operatorControl');
  await expect(page.getByText('Routines and triggers')).toHaveCount(0);
});
