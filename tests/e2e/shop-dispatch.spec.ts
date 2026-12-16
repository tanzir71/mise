import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
test.describe.configure({ timeout: 90000 });
const btn = (p: Page, name: string) =>
  p.getByRole('button', { name, exact: true });
const field = (p: Page, name: string) => p.getByLabel(name, { exact: true });
async function open(p: Page, flag = true, shop = 'Online shop') {
  await p.setViewportSize({ width: 390, height: 900 });
  await p.goto('app/' + (flag ? '?flags=shopDispatch' : ''));
  await p.getByRole('radio', { name: new RegExp('^' + shop) }).check();
  await btn(p, 'Continue').click();
  await p.getByRole('radio', { name: /^Bangladesh/ }).check();
  await btn(p, 'Continue').click();
  await field(p, 'Shop name').fill('Tulip & Thread');
  await field(p, 'Phone number').fill('01711222482');
  await btn(p, 'Open Mise').click();
  await expect(
    p.getByRole('heading', { name: 'Today', exact: true }),
  ).toBeVisible();
}
async function delivery(
  p: Page,
  sequence: number,
  name = 'Rumana',
  steps = ['to confirm'],
) {
  await p.goto('app/orders/new');
  await expect(p.locator('.order-form')).toHaveAttribute('aria-busy', 'false');
  await p.getByRole('radio', { name: 'Delivery', exact: true }).check();
  await field(p, 'Customer phone').fill(
    name === 'Rumana' ? '01712345482' : '01812345482',
  );
  await field(p, 'Customer name').fill(name);
  await field(p, 'Address').fill('Road 12, Mirpur 10');
  await btn(p, 'Add T-shirt').click();
  await field(p, 'Delivery fee (BDT)').fill('120');
  await btn(p, 'Create order').click();
  await expect(p.locator('.order-detail-heading')).toContainText(
    'A-000' + sequence,
  );
  for (const step of steps) await btn(p, 'Mark ' + step).click();
  await expect(p.locator('.order-detail-heading')).toContainText(
    new RegExp(steps.at(-1) ?? 'new', 'i'),
  );
}
test('shows previous returns at five widths, reviews a bKash request and packs only after explicit confirmation', async ({
  page,
  context,
}, info) => {
  await open(page);
  const returned = [
    'to confirm',
    'confirmed',
    'packed',
    'booked',
    'with courier',
    'returning',
    'returned',
  ];
  await delivery(page, 1, 'Rumana', returned);
  await delivery(page, 2, 'Rumana', returned);
  await delivery(page, 3, 'Farhan');
  await delivery(page, 4);
  await page.goto('app/orders?stage=confirm');
  const card = page.getByRole('article', { name: 'A-0004' }),
    other = page.getByRole('article', { name: 'A-0003' });
  await expect(card).toContainText('Returned 2 of the last 2');
  await expect(other).toContainText('No delivery history');
  await expect(other.getByText('Ask for advance')).toHaveCount(0);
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
    await info.attach('shop-dispatch-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
  await btn(page, 'Review A-0003').click();
  await expect(btn(page, 'Ask for advance')).toHaveCount(0);
  await btn(page, 'Review A-0004').click();
  await btn(page, 'Ask for advance').click();
  await expect(field(page, 'Shop’s bKash number')).toHaveValue('');
  await field(page, 'Shop’s bKash number').fill('01712345482');
  await btn(page, 'Review request').click();
  await expect(page.getByRole('alert')).toContainText('receiving number');
  await field(page, 'Shop’s bKash number').fill('01711222482');
  await btn(page, 'Review request').click();
  const preview = field(page, 'Message preview');
  await expect(preview).toBeEnabled();
  await expect(preview).toHaveValue(/01711222482/);
  await expect(preview).toHaveValue(/বিকাশ/);
  await expect(
    page.getByRole('link', { name: 'Open WhatsApp' }),
  ).toHaveAttribute('href', /^https:\/\/wa.me\/8801712345482\?text=/);
  await btn(page, 'Copy message').click();
  await btn(page, 'I sent it').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(card).toContainText('COD');
  await expect(page.getByText(/Contact logged/)).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await btn(page, 'Confirm').click();
  await expect(card).toHaveCount(0);
  await btn(page, 'To pack 1').click();
  await btn(page, 'Mark packed').click();
  await btn(page, 'Book courier 1').click();
  await page.reload();
  await expect(card).toBeVisible();
  await expect(card).toContainText('COD');
});
test('books selected parcels by hand using the shop template and keeps consignment IDs offline', async ({
  page,
  context,
}, info) => {
  await open(page);
  const steps = ['to confirm', 'confirmed', 'packed'];
  await delivery(page, 1, 'Rumana', steps);
  await delivery(page, 2, 'Farhan', steps);
  await page.goto('app/orders?stage=ship');
  await field(page, 'Select all visible orders').check();
  await btn(page, 'Ship selected · 2').click();
  await btn(page, 'Steadfast').click();
  const dialog = page.getByRole('dialog', { name: 'Ship 2 orders' });
  await expect(dialog).toBeVisible();
  await dialog.getByText('Advance, fee and parcel details').click();
  await field(page, 'Advance already received (BDT)').fill('20.50');
  await field(page, 'Weight (kg)').fill('0.550');
  await field(page, 'Quoted fee (BDT)').fill('80');
  await expect(dialog.getByText(/COD ৳174.50/)).toBeVisible();
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw Error('Denied');
        },
      },
    }),
  );
  await btn(page, 'Copy details for A-0002').click();
  await expect(
    dialog.getByRole('textbox', { name: 'Manual copy', exact: true }),
  ).toHaveValue(/Collect \(BDT\) · 174.50/);
  await field(page, 'Consignment ID for A-0002').fill('SF-0019');
  await expect(btn(page, 'Save 1 booking')).toBeEnabled();
  await btn(page, 'RedX').click();
  await expect(dialog.getByRole('alert')).toContainText('Clear');
  await dialog.getByRole('button', { name: /A-0001/ }).click();
  await field(page, 'Consignment ID for A-0001').fill('SF-0018');
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      document
        .querySelector('dialog')
        ?.scrollTo({ top: 0, behavior: 'instant' });
    });
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      audit.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    await info.attach('book-parcels-' + width, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
  await dialog.getByText('Prepare Steadfast CSV').click();
  await field(page, 'Merchant template').setInputFiles({
    name: 'sample.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Invoice,Recipient,Phone,Address,COD,Instructions\r\nold,Example,011,Address,200,Sample\r\n',
    ),
  });
  await btn(page, 'Download Steadfast CSV').click();
  await expect(dialog.getByRole('alert')).toContainText('Choose');
  await dialog
    .getByRole('combobox', { name: 'Instructions', exact: true })
    .selectOption('empty');
  const output = page.waitForEvent('download');
  await btn(page, 'Download Steadfast CSV').click();
  const csv = await readFile(await (await output).path(), 'utf8');
  expect(csv).not.toContain('Example');
  expect(csv).toContain('"174.50"');
  expect(csv).toContain('"01712345482"');
  await dialog.getByText('Import IDs from Mise Capture').click();
  const file = field(page, 'Consignment CSV');
  const downloadIds = (contents: string) =>
    file.setInputFiles({
      name: 'mise-consignments.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Courier,Invoice,Consignment ID\r\n' + contents),
    });
  await downloadIds('Steadfast,A-0001,WRONG');
  await expect(dialog.getByRole('alert')).toContainText('conflicting ID');
  await field(page, 'Consignment ID for A-0001').fill('');
  await downloadIds('Steadfast,A-0002,SF-0019\r\nSteadfast,A-0001,SF-0018');
  await expect(dialog.getByRole('status')).toContainText(
    '2 consignment IDs ready',
  );
  await expect(field(page, 'Consignment ID for A-0001')).toHaveValue('SF-0018');
  await expect(btn(page, 'Save 2 bookings')).toBeEnabled();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await btn(page, 'Save 2 bookings').click();
  await expect(dialog).toHaveCount(0);
  await btn(page, 'Booked 2').click();
  await page.reload();
  await expect(page.getByRole('article', { name: 'A-0002' })).toContainText(
    'Steadfast · SF-0019',
  );
  await expect(page.getByRole('article', { name: 'A-0001' })).toContainText(
    'Steadfast · SF-0018',
  );
});
test('reviews selected customers individually and exports only the checked orders', async ({
  page,
}) => {
  await open(page);
  await delivery(page, 1);
  await delivery(page, 2, 'Farhan');
  await page.goto('app/orders');
  await field(page, 'Select A-0002').check();
  const saved = page.waitForEvent('download');
  await btn(page, 'Export 1').click();
  await btn(page, 'Download order CSV').click();
  const download = await saved;
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).not.toContain('88018');
  expect(csv).not.toContain('Mirpur');
  expect(csv).toContain('Farhan');
  expect(csv).not.toContain('Rumana');
  await field(page, 'Select all visible orders').check();
  await btn(page, 'Send requests · 2').click();
  await expect(field(page, 'Message preview')).toHaveValue(/A-0002/);
  await btn(page, 'I sent it').click();
  await expect(field(page, 'Message preview')).toHaveValue(/A-0001/);
  await btn(page, 'I sent it').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.dispatch-list article')).toHaveCount(2);
  await field(page, 'Select all visible orders').check();
  await btn(page, 'Call list').click();
  await expect(
    page.getByRole('link', { name: 'Call', exact: true }),
  ).toHaveAttribute('href', 'tel:+8801812345482');
  await btn(page, 'I called / spoke to them').click();
  await expect(
    page.getByRole('link', { name: 'Call', exact: true }),
  ).toHaveAttribute('href', 'tel:+8801712345482');
  await btn(page, 'I called / spoke to them').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('link', { name: 'All orders', exact: true }).click();
  await expect(page.locator('.order-card')).toHaveCount(2);
});
test('stops a stale request when another tab changes the customer order', async ({
  page,
  context,
}) => {
  await open(page);
  await delivery(page, 1, 'Rumana', []);
  const detail = page.url();
  await page.goto('app/orders');
  await btn(page, 'Move to confirm').click();
  await btn(page, 'To confirm 1').click();
  await btn(page, 'Send request').click();
  await expect(field(page, 'Message preview')).toBeEnabled();
  const second = await context.newPage();
  await second.goto(detail);
  await second
    .locator('.order-detail-actions')
    .getByRole('button', { name: 'Mark confirmed', exact: true })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Order changed' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open WhatsApp' })).toHaveCount(
    0,
  );
  await second.close();
});
for (const [shop, flag] of [
  ['Online shop', false],
  ['Restaurant', true],
] as const)
  test(
    shop + ' keeps the regular order board outside the shop preview',
    async ({ page }) => {
      await open(page, flag, shop);
      await page.goto('app/orders');
      await expect(page.locator('.orders-page')).toBeVisible();
      await expect(page.locator('.shop-dispatch')).toHaveCount(0);
    },
  );
test('reviews a short payout offline at five widths, drafts the claim and withdraws only the review', async ({
  page,
  context,
}, info) => {
  await open(page);
  await delivery(page, 1, 'Rumana', ['to confirm', 'confirmed', 'packed']);
  await page.goto('app/orders?stage=ship');
  await btn(page, 'Ship parcel').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Advance, fee and parcel details').click();
  await field(page, 'Quoted fee (BDT)').fill('20');
  await field(page, 'Consignment ID for A-0001').fill('PT-01');
  await btn(page, 'Save 1 booking').click();
  await expect(dialog).toHaveCount(0);
  await btn(page, 'Booked 1').click();
  await page.getByRole('link', { name: 'Manage order' }).click();
  await btn(page, 'Mark with courier').click();
  await btn(page, 'Mark delivered').click();
  await expect(page.locator('.order-detail-heading')).toContainText(
    'Delivered',
  );
  await page.goto('app/more');
  await page.getByRole('link', { name: /Money.*Reconcile courier/ }).click();
  const stats = page.locator('.money-stats');
  await expect(stats).toContainText('৳195');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await btn(page, 'Import payout').click();
  await field(page, 'Payout reference').fill('DEC-1');
  const upload = (line: string) =>
    field(page, 'Statement CSV').setInputFiles({
      name: 'Payout.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Consignment ID,Net Payout,Fees,COD\r\n' + line),
    });
  await upload('PT-01,155,20,195\r\nPT-01,155,20,195');
  await btn(page, 'Review parcels').click();
  await expect(dialog.getByRole('alert')).toContainText('Repeated consignment');
  await upload('PT-01,155,20,195\r\nPT-02,12,10,22');
  await btn(page, 'Review parcels').click();
  await expect(btn(page, 'Record payout')).toBeDisabled();
  await btn(page, 'Edit statement').click();
  await upload('PT-01,155,20,195');
  await btn(page, 'Review parcels').click();
  await expect(dialog).toContainText('Received ৳155 · Expected ৳175');
  await expect(dialog).toContainText('Short payout');
  await btn(page, 'Record payout').click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(stats).toContainText('৳155');
  const row = page.locator('button.money-row');
  await expect(row).toContainText('1 to review');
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
    await info.attach('shop-money-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }

  await page.setViewportSize({ width: 390, height: 900 });
  await row.click();
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw Error('Denied');
        },
      },
    }),
  );
  await btn(page, 'Copy claim message').click();
  await expect(
    page.getByRole('textbox', { name: 'Copy claim by hand', exact: true }),
  ).toHaveValue(/PT-01.*DEC-1.*৳175.*৳155/);
  await expect(
    page.getByRole('textbox', { name: 'Copy claim by hand', exact: true }),
  ).not.toHaveValue(/Rumana|01712345482/);
  await btn(page, 'Accept difference').click();
  await expect(row).toContainText('Reviewed');
  await row.click();
  await btn(page, 'Remove from statement').click();
  await btn(page, 'Confirm removal').click();
  await expect(row).toHaveCount(0);
  await expect(stats).toContainText('৳195');
});
test('reviews returned goods at five widths, restocks offline and reopens a write-off', async ({
  page,
  context,
}, info) => {
  await open(page);
  await page.goto('app/stock?view=counts');
  await page
    .locator('.stock-heading')
    .getByRole('button', { name: 'Add stock item', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  for (const [name, value] of [
    ['Name', 'Cotton T-shirt'],
    ['Unit', 'pc'],
    ['On hand', '3'],
    ['Target (par)', '10'],
    ['Pack size', '1'],
  ])
    await dialog.getByLabel(name, { exact: true }).fill(value);
  await btn(page, 'Save stock item').click();
  await expect(dialog).toHaveCount(0);
  await delivery(page, 1, 'Rumana', [
    'to confirm',
    'confirmed',
    'packed',
    'booked',
    'with courier',
    'returning',
    'returned',
  ]);
  await page.goto('app/money');
  const row = page.locator('.return-row');
  await expect(row).toContainText('T-shirt');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await btn(page, 'Restock').click();
  await dialog
    .getByRole('combobox', { name: 'Stock item' })
    .selectOption({ index: 1 });
  await expect(btn(page, 'Confirm restock')).toBeDisabled();
  await dialog.getByRole('checkbox').check();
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
    await info.attach('shop-return-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }

  await btn(page, 'Confirm restock').click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByText('Reviewed items · 1').click();
  await expect(row).toContainText('Restocked · Cotton T-shirt');
  await btn(page, 'Reopen').click();
  await btn(page, 'Confirm reopen').click();
  await expect(btn(page, 'Write off')).toBeVisible();
  await btn(page, 'Write off').click();
  await expect(btn(page, 'Confirm write-off')).toBeDisabled();
  await dialog
    .getByRole('textbox', { name: 'Reason for write-off' })
    .fill('Torn at the seam');
  await btn(page, 'Confirm write-off').click();
  await page.getByText('Reviewed items · 1').click();
  await expect(row).toContainText('Written off · Torn at the seam');
  await btn(page, 'Reopen').click();
  await btn(page, 'Confirm reopen').click();
  await btn(page, 'Restock').click();
  await expect(
    dialog.getByRole('combobox', { name: 'Stock item' }),
  ).toContainText('3 pcs on hand');
});
test('reserves variants on confirmation and shows each available size offline at five widths', async ({
  page,
  context,
}, info) => {
  await open(page);
  await page.goto('app/stock');
  await expect(
    page.getByRole('heading', { name: 'Products', exact: true }),
  ).toBeVisible();
  const option = async (
    product: string,
    colour: string,
    size: string,
    opening: string,
  ) => {
    await btn(page, 'Add').click();
    const sheet = page.getByRole('dialog');
    for (const [name, value] of [
      ['Product name', product],
      ['Category', product.includes('kurti') ? 'Kurtis' : 'Sarees'],
      ['Colour', colour],
      ['Size', size],
      ['Price (BDT)', product.includes('kurti') ? '1090' : '3450'],
      ['On hand', opening],
    ]) {
      await sheet.getByLabel(name, { exact: true }).fill(value);
    }
    await btn(page, 'Save product option').click();
    await expect(sheet).toHaveCount(0);
  };
  await option('Cotton kurti', 'Black', 'S', '4');
  await option('Cotton kurti', 'Black', 'M', '1');
  await option('Cotton kurti', 'Black', 'L', '7');
  await option('Jamdani saree', 'Red', '', '2');
  await option('Jamdani saree', 'Green', '', '5');
  await field(page, 'Search products').fill('Green');
  await expect(page.locator('.variant-group')).toHaveCount(1);
  await field(page, 'Search products').fill('');
  await page.goto('app/orders/new');
  await expect(page.locator('.order-form')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await page.getByRole('radio', { name: 'Delivery', exact: true }).check();
  await field(page, 'Customer name').fill('Rumana');
  await field(page, 'Customer phone').fill('01712345482');
  await field(page, 'Address').fill('Mirpur 10');
  await btn(page, 'Add Cotton kurti · Black · M').click();
  await btn(page, 'Create order').click();
  await btn(page, 'Mark to confirm').click();
  await btn(page, 'Mark confirmed').click();
  await expect(page.locator('.order-detail-heading')).toContainText(
    'Confirmed',
  );
  await page.goto('app/stock');
  await expect(page.locator('.variant-group')).toHaveCount(2);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  const kurti = page
    .locator('.variant-group')
    .filter({ hasText: 'Cotton kurti' });
  await expect(kurti).toContainText('Black · M 0');
  await expect(kurti).toContainText('Black · L 7');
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
    await info.attach('shop-variants-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }

  await expect(page.locator('.variant-desktop')).toContainText(
    '1 on hand · 1 held',
  );
  await page.setViewportSize({ width: 390, height: 900 });
  await btn(page, 'Sold out 1').click();
  await expect(page.locator('.variant-group')).toHaveCount(1);
  await kurti.click();
  await expect(page.getByRole('dialog')).toContainText('1 on hand · 1 held');
  await btn(page, 'Update Cotton kurti · Black · M').click();
  await expect(page.getByRole('dialog')).toContainText(
    'Cotton kurti · Black · M',
  );
});
test('maps a shop courier report offline and advances only matching parcels at five widths', async ({
  page,
  context,
}, info) => {
  await open(page);
  await delivery(page, 1, 'Rumana', ['to confirm', 'confirmed', 'packed']);
  await page.goto('app/orders?stage=ship');
  await btn(page, 'Ship parcel').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Advance, fee and parcel details').click();
  await field(page, 'Quoted fee (BDT)').fill('20');
  await field(page, 'Consignment ID for A-0001').fill('PT-01');
  await btn(page, 'Save 1 booking').click();
  await expect(dialog).toHaveCount(0);

  await btn(page, 'Booked 1').click();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await btn(page, 'Update tracking').click();
  const upload = (line: string) =>
    field(page, 'Tracking CSV').setInputFiles({
      name: 'Parcels.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Consignment ID,Current Status\r\n' + line),
    });
  await upload('PT-01,Out for delivery\nPT-02,Unverified');
  await btn(page, 'Review tracking').click();
  await expect(dialog.getByRole('alert')).toContainText('Choose a meaning');
  await dialog
    .getByRole('combobox', { name: 'Out for delivery' })
    .selectOption('with_courier');
  await dialog
    .getByRole('combobox', { name: 'Unverified' })
    .selectOption('ignore');
  await btn(page, 'Review tracking').click();
  await expect(dialog).toContainText('Booked → With courier');
  await expect(dialog).toContainText('Skipped by you');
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
    await info.attach('shop-tracking-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }

  await btn(page, 'Update 1 parcel').click();
  await expect(dialog).toHaveCount(0);
  await btn(page, 'With courier 1').click();
  await page.reload();
  await expect(page.getByRole('article', { name: 'A-0001' })).toContainText(
    'PT-01',
  );
  await btn(page, 'Update tracking').click();
  await upload('PT-01,Out for delivery');
  await dialog
    .getByRole('combobox', { name: 'Out for delivery' })
    .selectOption('with_courier');
  await btn(page, 'Review tracking').click();
  await expect(dialog).toContainText('Already up to date');
  await expect(btn(page, 'Update 0 parcels')).toBeDisabled();
});
