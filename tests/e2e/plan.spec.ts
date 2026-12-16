import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
const btn = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true });
async function start(page: Page, preview = true) {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('app/' + (preview ? '?flags=planning' : ''));
  await page.getByRole('radio', { name: /^Restaurant/ }).check();
  await btn(page, 'Continue').click();
  await page.getByRole('radio', { name: /^Bangladesh/ }).check();
  await btn(page, 'Continue').click();
  await field(page, 'Shop name').fill('Shorshe Kitchen');
  await field(page, 'Phone number').fill('01711222482');
  await btn(page, 'Open Mise').click();
  await expect(
    page.getByRole('heading', { name: 'Today', exact: true }),
  ).toBeVisible();
}
test('keeps planning opt-in', async ({ page }) => {
  await start(page, false);
  await page.goto('app/more');
  await expect(page.getByRole('heading', { name: 'More' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Plan.*Forecast/ })).toHaveCount(
    0,
  );
});
test('plans cover and kitchen prep from a real local order offline at five widths', async ({
  page,
  context,
}, info) => {
  await start(page);
  await page.goto('app/orders/new');
  await expect(page.locator('.order-form')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await page.getByRole('radio', { name: 'Pickup', exact: true }).check();
  await btn(page, 'Add Sample dish').click();
  await btn(page, 'Create order').click();
  await expect(page.locator('.order-detail-heading')).toContainText('A-0001');
  await page.goto('app/more');
  await page.getByRole('link', { name: /Plan.*Forecast/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(page.locator('.plan-staff')).toContainText('Need 1 · Have 0');
  await btn(page, 'Ask in staff group').click();
  await expect(dialog.getByRole('textbox').first()).toHaveValue(
    /Can anyone cover/,
  );
  await btn(page, 'Close message').click();
  await btn(page, 'Adjust forecast').click();
  await field(page, 'Local event').fill('Market night');
  await field(page, 'Expected demand change (%)').fill('15');
  await btn(page, 'Save forecast').click();
  await expect(page.locator('.plan-event')).toContainText('Market night');
  await expect(page.locator('.plan-week [data-event]')).toHaveCount(1);
  await expect(page.locator('.plan-shifts')).toContainText('1 short');
  const hour = await field(page, 'Planning hour').inputValue();
  await field(page, 'Planning hour').selectOption(
    String((Number(hour) + 3) % 24),
  );
  await expect(page.locator('.plan-staff')).toContainText('Need 0 · Have 0');
  await field(page, 'Planning hour').selectOption(hour);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await btn(page, 'Assign').click();
  await field(page, 'Name').fill('Asha');
  await field(page, 'Station or role').fill('Kitchen');
  await btn(page, 'Save assignment').click();
  await expect(page.locator('.plan-staff')).toContainText('Asha');
  await btn(page, 'Edit prep').click();
  await dialog.getByRole('textbox', { name: 'Quantity' }).fill('12');
  await btn(page, 'Save prep').click();
  await expect(page.locator('.plan-prep')).toContainText('12 pc');
  await btn(page, 'Send to kitchen').click();
  await btn(page, 'Publish prep').click();
  await expect(page.locator('.plan-prep')).toContainText('Published');
  await page.reload();
  await expect(page.locator('.plan-staff')).toContainText('Asha');
  await expect(page.locator('.plan-staff')).toContainText('Covered');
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
    await info.attach('plan-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }

  const pending = page.waitForEvent('download');
  await btn(page, 'Download published list').click();
  const file = await pending;
  const sheet = JSON.parse(await readFile(await file.path(), 'utf8'));
  expect(sheet.lines).toEqual([
    { name: 'Sample dish', quantity: 12, unit: 'pc' },
  ]);
  expect(JSON.stringify(sheet)).not.toMatch(/Asha|01711222482|Market night/);
  await btn(page, 'Next week').click();
  await expect(page.locator('.plan-prep')).not.toContainText('Published');
  await btn(page, 'Today').click();
  await expect(page.locator('.plan-prep')).toContainText('Published');
});
