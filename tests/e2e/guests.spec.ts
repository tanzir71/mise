import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function start(page: Page, width = 390, business = 'Corner shop') {
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('app/?flags=guests');
  await page.getByRole('radio', { name: new RegExp(`^${business}`) }).check();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('radio', { name: /^Bangladesh/ }).check();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Shop name', { exact: true }).fill('Shorshe Kitchen');
  await page.getByLabel('Phone number', { exact: true }).fill('01712345482');
  await page.getByRole('button', { name: 'Open Mise', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Today', exact: true }),
  ).toBeVisible();
}
async function person(page: Page, limit = '1000') {
  await page.goto('app/khata');
  await page.getByRole('button', { name: 'New customer', exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: 'New customer',
    exact: true,
  });
  await dialog.getByLabel('Name', { exact: true }).fill('Rina');
  await dialog
    .getByLabel('Phone (optional)', { exact: true })
    .fill('01711222482');
  await dialog
    .getByLabel('Address (optional)', { exact: true })
    .fill('Flat 3, Road 12');
  await dialog
    .getByRole('switch', { name: 'Allow credit', exact: true })
    .click();
  await dialog.getByLabel('Credit limit (BDT)', { exact: true }).fill(limit);
  await dialog
    .getByRole('button', { name: 'Save customer', exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
}
async function newOrder(page: Page) {
  await page.goto('app/orders/new');
  await expect(page.locator('.order-form')).toHaveAttribute(
    'aria-busy',
    'false',
  );
}
async function pick(page: Page) {
  await page
    .getByLabel('Saved customer', { exact: true })
    .selectOption({ label: 'Rina' });
}
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
test('reviews guest choices and saves individual win-back confirmations offline at five widths', async ({
  page,
  context,
}, info) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(new Date('2026-09-12T08:00:00Z'));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await start(page, 390, 'Restaurant');
  await person(page);
  await newOrder(page);
  await pick(page);
  await page.getByRole('radio', { name: 'Pickup', exact: true }).check();
  await button(page, 'Add Sample dish').click();
  await button(page, 'Create order').click();
  await expect(page.locator('.order-detail-heading')).toContainText('A-0001');
  await newOrder(page);
  await page.getByRole('radio', { name: 'Pickup', exact: true }).check();
  await button(page, 'Add Sample dish').click();
  await button(page, 'Create order').click();
  await expect(page.locator('.order-detail-heading')).toContainText('A-0002');
  await page.goto('app/more');
  await page.getByRole('link', { name: /Guests.*orders/ }).click();
  await expect(page.locator('.guest-metrics')).toContainText('New this week2');
  await page.clock.setFixedTime(new Date('2026-11-20T08:00:00Z'));
  await page.reload();
  const root = page.locator('.guest-page'),
    dialog = page.getByRole('dialog');
  await expect(root).toContainText('Ask at next visit');
  await expect(page.locator('.guest-metrics')).toContainText('Drifting away2');
  await expect(button(page, 'Prepare message')).toBeDisabled();
  await page.getByRole('searchbox', { name: 'Search guests' }).fill('2482');
  await expect(page.locator('.guest-list button')).toHaveCount(1);
  await page.locator('.guest-list button').first().click();
  await dialog
    .getByRole('combobox', { name: 'Offers', exact: true })
    .selectOption('allowed');
  await expect(button(page, 'Save contact choice')).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await button(page, 'Save contact choice').click();
  await expect(dialog).toHaveCount(0);
  await button(page, 'Show all').click();
  await expect(page.locator('.guest-list')).not.toContainText('01711222482');
  await expect(button(page, 'Prepare message')).toBeEnabled();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  async function capture(key: string) {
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
      const result = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      ).toEqual([]);
      await info.attach(key + '-' + width, {
        body: await page.screenshot({
          fullPage: key === 'guests',
          animations: 'disabled',
        }),
        contentType: 'image/png',
      });
    }
  }
  await capture('guests');
  await button(page, 'Prepare message').click();
  await dialog
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('We miss you. See you at lunch.');
  await dialog.getByRole('checkbox', { name: 'Add their name' }).check();
  await button(page, 'Review first guest').click();
  await expect(
    dialog.getByRole('heading', { name: 'Next · Rina' }),
  ).toBeVisible();
  await expect(button(page, 'I sent it')).toBeEnabled();
  await capture('winback');
  await button(page, 'Copy message').click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('Rina, We miss you.');
  await expect(dialog).toContainText('0 of 1 sent');
  await button(page, 'Skip').click();
  await expect(dialog).toContainText('1 skipped');
  await page.reload();
  await button(page, 'Review progress').click();
  await button(page, 'Review skipped guests').click();
  await expect(dialog).toContainText('Next · Rina');
  await button(page, 'I sent it').click();
  await expect(dialog).toContainText('1 of 1 sent');
  await page.reload();
  await button(page, 'Review progress').click();
  await expect(dialog).toContainText('1 of 1 sent');
  await expect(button(page, 'I sent it')).toHaveCount(0);
});
test('keeps guest messaging out of the default installation', async ({
  page,
}) => {
  await page.goto('app/');
  await expect(page.getByRole('radio', { name: /^Restaurant/ })).toBeVisible();
  await page.getByRole('radio', { name: /^Restaurant/ }).check();
  await button(page, 'Continue').click();
  await page.getByRole('radio', { name: /^Bangladesh/ }).check();
  await button(page, 'Continue').click();
  await page.getByLabel('Shop name', { exact: true }).fill('Lunch');
  await page.getByLabel('Phone number', { exact: true }).fill('01712345482');
  await button(page, 'Open Mise').click();
  await expect(
    page.getByRole('heading', { name: 'Today', exact: true }),
  ).toBeVisible();
  await page.goto('app/more');
  await expect(page.getByRole('heading', { name: 'More' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Guests.*orders/ })).toHaveCount(
    0,
  );
});
