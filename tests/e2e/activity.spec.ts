import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function start(page: Page, width = 390) {
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('app/?flags=activityLog');
  await page.getByRole('radio', { name: /^Restaurant/ }).check();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('radio', { name: /^Bangladesh/ }).check();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Shop name', { exact: true }).fill('Shorshe Kitchen');
  await page.getByLabel('Phone number', { exact: true }).fill('01712345482');
  await page.getByRole('button', { name: 'Open Mise', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Today', exact: true }),
  ).toBeVisible();
  await page.goto('app/stock');
  await expect(page.locator('.stock-page')).toHaveAttribute(
    'aria-busy',
    'false',
  );
}
async function add(
  page: Page,
  name = 'Chicken',
  onHand = '14',
  target = '20',
  pack = '2',
  unit = 'kg',
  supplier?: string,
) {
  await page
    .locator('.stock-heading')
    .getByRole('button', { name: 'Add stock item', exact: true })
    .click();
  const form = page.getByRole('dialog', {
    name: 'New stock item',
    exact: true,
  });
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('Unit', { exact: true }).fill(unit);
  await form.getByLabel('On hand', { exact: true }).fill(onHand);
  await form.getByLabel('Target (par)', { exact: true }).fill(target);
  await form.getByLabel('Pack size', { exact: true }).fill(pack);
  if (supplier)
    await form
      .getByRole('combobox', { name: 'Supplier', exact: true })
      .selectOption({ label: supplier });
  await form
    .getByRole('button', { name: 'Save stock item', exact: true })
    .click();
  await expect(form).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: `Edit on hand ${name}`, exact: false }),
  ).toHaveText(onHand);
}

async function visit(page: Page) {
  await page.goto('app/more');
  await page.getByRole('link', { name: /Operator.*Live activity/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Live activity' }),
  ).toBeVisible();
}
const undo = (page: Page) =>
  page.getByRole('button', { name: 'Undo Counted stock', exact: true }).first();
const confirm = (page: Page) =>
  page.getByRole('button', { name: 'Confirm undo', exact: true });
async function ready(page: Page) {
  await start(page);
  await add(page);
  await page
    .getByRole('button', { name: 'Increase Chicken', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: /Edit on hand Chicken/ }),
  ).toHaveText('15');
}
test('the activity preview stays off on an ordinary installation', async ({
  page,
}) => {
  await page.goto('app/');
  await expect(page.getByRole('radio', { name: /^Restaurant/ })).toBeVisible();
  await page.getByRole('radio', { name: /^Restaurant/ }).check();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('radio', { name: /^Bangladesh/ }).check();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Shop name', { exact: true }).fill('Original shop');
  await page.getByLabel('Phone number', { exact: true }).fill('01712345482');
  await page.getByRole('button', { name: 'Open Mise', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Today', exact: true }),
  ).toBeVisible();
  await page.goto('app/more');
  await expect(
    page.getByRole('heading', { name: 'More', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: /Operator.*Live activity/ }),
  ).toHaveCount(0);
});
test('Operator shows all five layouts with review, keyboard cancellation and offline undo', async ({
  page,
  context,
}, info) => {
  test.setTimeout(90000);
  await ready(page);
  await visit(page);
  await expect(undo(page)).toBeVisible();
  await expect(
    page.getByText('Not undoable', { exact: true }).first(),
  ).toBeVisible();
  await undo(page).click();
  await expect(
    page.getByRole('button', { name: 'Cancel', exact: true }),
  ).toBeFocused();
  const approval = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(approval.violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(confirm(page)).toHaveCount(0);
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 960 });
    await expect(undo(page)).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const check = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      check.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    await info.attach('operator-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await undo(page).click();
  await expect(page.getByRole('group', { name: 'Review undo' })).toContainText(
    '14 kg',
  );
  await confirm(page).click();
  await expect(
    page.getByText('Reversed a stock movement', { exact: true }),
  ).toBeVisible();
  await expect(undo(page)).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByText('Reversed a stock movement', { exact: true }),
  ).toBeVisible();
  await page.goto('app/stock');
  await expect(
    page.getByRole('button', { name: /Edit on hand Chicken/ }),
  ).toHaveText('14');
});
test('a second tab cannot silently change the stock count under review', async ({
  page,
  context,
}) => {
  await ready(page);
  await visit(page);
  await undo(page).click();
  const other = await context.newPage();
  await other.goto('app/stock');
  await other
    .getByRole('button', { name: 'Increase Chicken', exact: true })
    .click();
  await expect(
    other.getByRole('button', { name: /Edit on hand Chicken/ }),
  ).toHaveText('16');
  await confirm(page).click();
  await expect(page.getByText(/Nothing changed/)).toBeVisible();
  await expect(
    other.getByRole('button', { name: /Edit on hand Chicken/ }),
  ).toHaveText('16');
  await other.close();
});
