import { test, expect, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
async function capture(page: Page, info: TestInfo, key: string) {
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 950 });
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
    await info.attach(key + '-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
}

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
async function openBanglaShop(page: Page) {
  await page.goto('app/?flags=banglaUi');
  await button(page, 'বাংলায় দেখুন').click();
  await expect(
    page.getByRole('heading', { name: 'শুরু করুন', exact: true }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
  await page.getByRole('radio', { name: /^মুদি দোকান/ }).check();
  await button(page, 'এগিয়ে যান').click();
  await page.getByRole('radio', { name: /^বাংলাদেশ/ }).check();
  await button(page, 'এগিয়ে যান').click();
  await page.getByLabel('দোকানের নাম', { exact: true }).fill('Today');
  await page.getByLabel('ফোন নম্বর', { exact: true }).fill('০১৭১২৩৪৫৪৮২');
  await button(page, 'Mise খুলুন').click();
  await expect(
    page.getByRole('heading', { name: 'আজ', exact: true }),
  ).toBeVisible();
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
}

test('keeps English as the default and a private browser can opt in', async ({
  page,
}) => {
  await page.goto('app/');
  await expect(
    page.getByRole('heading', { name: 'Getting started', exact: true }),
  ).toBeVisible();
  await expect(button(page, 'বাংলায় দেখুন')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
test('switches the shop interface offline while preserving the ledger and customer language', async ({
  page,
  context,
}, info) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(12000);
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/settings/business');
  const messages = page.getByRole('combobox', {
    name: 'ক্রেতার বার্তার ভাষা',
    exact: true,
  });
  await expect(messages).toHaveValue('both');
  await expect(page.getByLabel('দোকানের নাম', { exact: true })).toHaveValue(
    'Today',
  );
  await messages.selectOption('en');
  await expect(button(page, 'Use English')).toBeDisabled();
  await button(page, 'পরিবর্তন সংরক্ষণ করুন').click();
  await expect(page.getByRole('status')).toContainText(
    'পরিবর্তন সংরক্ষণ করা হয়েছে',
  );
  await page.goto('app/counter');
  await expect(page.locator('.counter-page')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  const keypad = page.locator('.counter-keypad');
  await keypad.locator('[data-key="7"]').click();
  await keypad.locator('[data-key="5"]').click();
  const cash = page.locator('.counter-cash');
  await expect(cash).toHaveText('নগদ ৳75');
  await capture(page, info, 'bn-counter');
  await cash.click();
  await expect(page.getByLabel('হিসাব', { exact: true })).toHaveValue('');
  await page.goto('app/');
  await expect(page.locator('[data-metric=sales]')).toContainText('৳75');
  await expect(
    page
      .getByRole('navigation', { name: 'প্রধান মেনু' })
      .getByRole('link', { name: 'আজ', exact: true }),
  ).toBeVisible();
  await capture(page, info, 'bn-today');
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(
    page.getByRole('navigation', { name: 'ফোনের মেনু' }).getByRole('link'),
  ).toHaveText(['আজ', 'কাউন্টার', 'অর্ডার', 'খাতা', 'আরও']);
  await page.goto('app/catalogue');
  await expect(
    page.getByRole('heading', { name: 'ব্যবসার তথ্য', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('switch')).toHaveCount(3);
  await page.goto('app/settings/business');
  await expect(messages).toHaveValue('en');
  await button(page, 'Use English').click();
  await expect(
    page.getByRole('heading', { name: 'Settings', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Shop name', { exact: true })).toHaveValue(
    'Today',
  );
  await expect(
    page.getByRole('combobox', { name: 'Customer messages', exact: true }),
  ).toHaveValue('en');
  await page.goto('app/');
  await expect(page.locator('[data-metric=sales]')).toContainText('৳75');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('keeps credit, cash collection and closing records intact across language changes', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(12000);
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/khata');
  await button(page, 'নতুন ক্রেতা').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('নাম', { exact: true }).fill('Cash');
  await dialog.getByLabel('ফোন (ঐচ্ছিক)').fill('০১৭১১২২২৪৮২');
  await dialog.getByRole('switch', { name: 'বাকি দেওয়ার অনুমতি' }).click();
  await dialog.getByLabel('বাকির সীমা (BDT)').fill('৩০০');
  await button(page, 'ক্রেতার তথ্য রাখুন').click();
  await expect(
    page.getByRole('heading', { name: 'Cash', exact: true }),
  ).toBeVisible();

  await page.goto('app/counter');
  await page.getByLabel('হিসাব', { exact: true }).fill('245');
  await button(page, 'বাকি').click();
  await expect(dialog.getByRole('radio', { name: 'Cash' })).toBeChecked();
  await expect(dialog).toContainText('নতুন বাকি ৳245 · সীমা ৳300');
  await capture(page, info, 'bn-credit');
  await button(page, 'Cash · খাতায় যোগ করুন').click();
  const receipt = dialog.getByRole('textbox', { name: 'বার্তার নমুনা' });
  await expect(receipt).toHaveValue(/মোট বাকি ৳245/);
  await expect(receipt).toHaveValue(/Your balance is ৳245/);
  await button(page, 'পাঠিয়েছি').click();
  await expect(dialog).toHaveCount(0);

  await page.goto('app/khata');
  await expect(page.locator('.khata-list a')).toContainText('৳245');
  await capture(page, info, 'bn-khata');
  await page.locator('.khata-list a').click();
  await expect(page.locator('.khata-history-list')).toContainText(
    'রসিদ পাঠানো হয়েছে',
  );
  await capture(page, info, 'bn-account');
  await button(page, 'টাকা পেয়েছি').click();
  const method = dialog.getByRole('combobox', { name: 'টাকা পাওয়ার মাধ্যম' });
  await method.selectOption({ label: 'কার্ড' });
  await expect(method).toHaveValue('Card');
  await method.selectOption({ label: 'নগদ' });
  await expect(method).toHaveValue('Cash');
  await dialog.getByLabel('পাওয়া টাকা (BDT)').fill('১০০');
  await dialog.getByLabel('টাকা পাওয়ার নোট (ঐচ্ছিক)').fill('Today');
  await button(page, 'পাওয়া টাকা লিখুন').click();
  await expect(page.locator('.credit-balance>strong')).toHaveText('৳145');
  await page.goto('app/');
  await button(page, 'ক্যাশবাক্সের টাকা গুনুন').click();
  await expect(dialog.locator('.closing-fact-total')).toContainText('৳100');
  await dialog.getByLabel('গোনা নগদ (BDT)').fill('১০০');
  await expect(dialog).toContainText('গোনা নগদ হিসাবের সঙ্গে মিলেছে।');
  await button(page, 'দিনের সারাংশ রাখুন').click();
  await expect(dialog.locator('.day-summary-content')).toContainText(
    'নগদে বাকি আদায়৳100',
  );
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('app/khata');
  await page.locator('.khata-list a').click();
  await expect(
    page.getByRole('heading', { name: 'Cash', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.credit-balance>strong')).toHaveText('৳145');
  await expect(page.locator('.khata-history-list')).toContainText(
    'Paid by Cash',
  );
  await page.getByText('View note', { exact: true }).first().click();
  await expect(
    page
      .getByText('Today', { exact: true })
      .filter({ visible: true })
      .and(page.locator('details p')),
  ).toBeVisible();
  await page.goto('app/');
  await button(page, 'View day summary').first().click();
  await expect(dialog.locator('.day-summary-content')).toContainText(
    'Cash khata collections৳100',
  );
});

test('prices two offline order lines in Bangla without changing the saved English text', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 390, height: 950 });
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/orders/new');
  await expect(page.locator('.order-form')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await page.getByLabel('ক্রেতার ফোন', { exact: true }).fill('০১৭১১২২২৪৮২');
  await page.getByLabel('ক্রেতার নাম', { exact: true }).fill('Today');
  await page
    .getByRole('radio', { name: 'দোকান থেকে সংগ্রহ', exact: true })
    .check();
  for (const [name, count] of [
    ['Ready', '2'],
    ['Cash', '1'],
  ]) {
    await button(page, 'পণ্য লিখুন').click();
    const form = page.getByRole('dialog', { name: 'পণ্য লিখুন' });
    await form.getByLabel('পণ্যের নাম', { exact: true }).fill(name);
    await form.getByLabel('পরিমাণ', { exact: true }).fill(count);
    await form.getByLabel('একক', { exact: true }).fill('pcs');
    await button(page, 'পণ্য রাখুন').click();
    await expect(form).toHaveCount(0);
  }
  await button(page, 'অর্ডার তৈরি করুন').click();
  const heading = page.locator('.order-detail-heading');
  await expect(heading).toContainText('A-0001');
  const url = page.url();
  await page
    .getByRole('link', { name: 'অর্ডারের দাম দিন', exact: true })
    .click();
  const price = page.getByLabel('বাছাই করা একক দাম', { exact: true });
  await price.fill('৭৫');
  await button(page, 'পরবর্তী').click();
  await expect(page.locator('.order-price-keypad label')).toContainText('Cash');
  await expect(price).toHaveValue('');
  await price.fill('২৫');
  await expect(page.locator('.order-price-footer')).toContainText('মোট ৳175');
  await capture(page, info, 'bn-pricing');
  await button(page, 'দাম রাখুন').click();
  await expect(page.locator('.order-detail-total')).toHaveText('মোট৳175');
  await page.getByLabel('নোট যোগ করুন', { exact: true }).fill('Delivery');
  await button(page, 'নোট রাখুন').click();
  await expect(page.locator('.order-notes-card')).toContainText('Delivery');
  await page.goto('app/orders');
  const order = page.locator('.order-card').first();
  await expect(order).toContainText('Ready');
  await expect(order).toContainText('Cash');
  await expect(order).toContainText('দোকান থেকে সংগ্রহ');
  await expect(
    order.getByRole('button', { name: 'দাম দিয়েছি', exact: true }),
  ).toBeVisible();
  await capture(page, info, 'bn-orders');
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto(url);
  await expect(heading).toContainText('A-0001');
  await expect(page.locator('.order-detail-total')).toHaveText('Total৳175');
  await expect(page.locator('.order-notes-card')).toContainText('Delivery');
  await expect(page.locator('.order-detail')).toContainText('Pickup');
  await expect(page.locator('.order-detail')).toContainText('Ready');
  await expect(page.locator('.order-detail')).toContainText('Cash');
});

test('previews Bangla stock commands and saves only reviewed quantities offline', async ({
  page,
  context,
}, info) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(12000);
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/stock');
  const onHand = (name: string) =>
    page.getByRole('button', { name: 'হাতে থাকা মজুত বদলান ' + name + ',' });
  for (const [name, local, unit, amount] of [
    ['Chicken', 'মুরগি', 'kg', '20'],
    ['Oil', 'তেল', 'L', '9'],
  ]) {
    await page
      .locator('.stock-heading')
      .getByRole('button', { name: 'মজুতে পণ্য যোগ করুন', exact: true })
      .click();
    const dialog = page.getByRole('dialog', {
      name: 'মজুতের নতুন পণ্য',
      exact: true,
    });
    await dialog.getByLabel('নাম', { exact: true }).fill(name);
    await dialog.getByLabel('স্থানীয় নাম (ঐচ্ছিক)', { exact: true }).fill(local);
    await dialog.getByLabel('একক', { exact: true }).fill(unit);
    await dialog.getByLabel('হাতে আছে', { exact: true }).fill(amount);
    await dialog.getByLabel('লক্ষ্য', { exact: true }).fill('25');
    await dialog.getByLabel('প্যাকের আকার', { exact: true }).fill('2');
    await button(page, 'পণ্য মজুতে রাখুন').click();
    await expect(onHand(name)).toHaveText(amount);
  }
  await expect(page.locator('.stock-draft-summary h2')).toHaveText(
    '1টি সরবরাহকারী দল থেকে 2টি পণ্য অর্ডার করতে হবে',
  );
  await capture(page, info, 'bn-stock');
  const input = page.getByLabel('দ্রুত পরিবর্তন', { exact: true });
  const sample = '২ কেজি মুরগি ব্যবহার করেছি, ১০ লিটার তেল এসেছে';
  await expect(input).toHaveAttribute('placeholder', sample);
  await input.fill(sample);
  await button(page, 'যাচাই করুন').click();
  const preview = page.locator('.stock-quick-preview');
  await expect(preview).toContainText('Chicken 20 → 18 kg');
  await expect(preview).toContainText('Oil 9 → 19 L');
  await expect(onHand('Chicken')).toHaveText('20');
  await expect(onHand('Oil')).toHaveText('9');
  await capture(page, info, 'bn-stock-review');
  await button(page, 'পরিবর্তন সংরক্ষণ করুন').click();
  await expect(onHand('Chicken')).toHaveText('18');
  await expect(onHand('Oil')).toHaveText('19');
  await page.reload();
  await expect(onHand('Chicken')).toHaveText('18');
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('app/settings/exports');
  await expect(page.locator('.exports-page')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await expect(
    page.getByRole('heading', { name: 'সেটিংস › রপ্তানি', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('checkbox', { name: 'পুরো ফোন নম্বর রাখুন' }),
  ).not.toBeChecked();
  await expect(button(page, 'জেসন ব্যাকআপ নামান')).toBeEnabled();
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('app/stock');
  await expect(
    page.getByRole('button', { name: 'Edit on hand Chicken,' }),
  ).toHaveText('18');
  await expect(
    page.getByRole('button', { name: 'Edit on hand Oil,' }),
  ).toHaveText('19');
  await page.goto('app/stock/history');
  await expect(button(page, 'Undo used Chicken')).toBeVisible();
  await expect(button(page, 'Undo received Oil')).toBeVisible();
});

test('keeps sync setup empty and reviews the local copy without contacting a provider in Bangla', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(12000);
  await openBanglaShop(page);
  await context.setOffline(true);
  const remote: string[] = [];
  const origin = new URL(page.url()).origin;
  page.on('request', (request) => {
    if (
      request.url().startsWith('https:') &&
      new URL(request.url()).origin !== origin
    )
      remote.push(request.method());
  });
  const sync = 'app/settings/sync?flags=cloudSetup,banglaUi';
  await page.goto(sync);
  await expect(page.locator('.cloud-setup')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await expect(
    page.getByRole('heading', { name: 'সেটিংস › সিঙ্ক সেটআপ' }),
  ).toBeVisible();
  await expect(page.getByLabel('প্রকল্পের ঠিকানা', { exact: true })).toHaveValue(
    '',
  );
  await expect(page.getByLabel('প্রকাশযোগ্য কী', { exact: true })).toHaveValue(
    '',
  );
  await expect(
    page.getByLabel('প্রকাশযোগ্য কী', { exact: true }),
  ).toHaveAttribute('type', 'password');
  await expect(button(page, 'যাচাই কোড পাঠান')).toHaveCount(0);
  await page
    .getByLabel('প্রকল্পের ঠিকানা', { exact: true })
    .fill('https://shop.invalid');
  await page.getByLabel('প্রকাশযোগ্য কী', { exact: true }).fill('invalid');
  await button(page, 'সংযোগ রাখুন').click();
  await expect(page.getByRole('alert')).toContainText(
    'এই ডিভাইসে প্রকল্পের প্রকাশযোগ্য কী ব্যবহার করুন।',
  );
  await page.reload();
  await expect(page.getByLabel('প্রকল্পের ঠিকানা', { exact: true })).toHaveValue(
    '',
  );
  await expect(page.getByLabel('প্রকাশযোগ্য কী', { exact: true })).toHaveValue(
    '',
  );
  await button(page, 'স্থানীয় যাচাইয়ের প্রস্তুতি নিন').click();
  const counts = page.locator('.cloud-review-counts');
  await expect(counts).toBeVisible();
  await expect(page.locator('.cloud-review')).toContainText('আপলোড শুরু হয়নি');
  const snapshot = await counts.locator('dd').allTextContents();
  expect(snapshot.length).toBeGreaterThan(3);
  await capture(page, info, 'bn-sync');
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto(sync);
  await expect(
    page.getByRole('heading', { name: 'Settings › Sync setup' }),
  ).toBeVisible();
  await expect(page.getByLabel('Project URL', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Publishable key', { exact: true })).toHaveValue(
    '',
  );
  await expect(counts.locator('dd')).toHaveText(snapshot);
  await expect(page.locator('.cloud-review')).toContainText(
    'No upload has started.',
  );
  await capture(page, info, 'en-sync');
  expect(remote).toEqual([]);
});
