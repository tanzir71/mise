import { startCustomerKhataService } from '../fixtures/install-customer-khata.mjs';
import {
  installDeskUi,
  startDeskUiService,
  mockDeskBrowser,
} from '../fixtures/install-desk-ui.mjs';
import sharp from 'sharp';
import jsQR from 'jsqr';
import {
  installKitchenUi,
  startKitchenUiService,
} from '../fixtures/install-kitchen-ui.mjs';
import {
  installDeviceUi,
  startDeviceUiService,
} from '../fixtures/install-device-ui.mjs';
import {
  startCustomerLinkService,
  installCustomerLinks,
} from '../fixtures/install-customer-links.mjs';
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
async function openBanglaShop(page: Page, online = false) {
  await page.goto(
    online ? 'app/?flags=banglaUi,shopDispatch' : 'app/?flags=banglaUi',
  );
  await button(page, 'বাংলায় দেখুন').click();
  await expect(
    page.getByRole('heading', { name: 'শুরু করুন', exact: true }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
  await page
    .getByRole('radio', { name: online ? /^অনলাইন দোকান/ : /^মুদি দোকান/ })
    .check();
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

async function createBanglaPickup(page: Page) {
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
  return heading;
}

test('prices two offline order lines in Bangla without changing the saved English text', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 390, height: 950 });
  await openBanglaShop(page);
  await context.setOffline(true);
  const heading = await createBanglaPickup(page);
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

test('plans offline in Bangla and preserves guest contact choices when switching languages', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(new Date('2026-09-12T08:00:00Z'));
  await openBanglaShop(page);
  await context.setOffline(true);
  await createBanglaPickup(page);
  const plan = 'app/plan?flags=planning,banglaUi';
  const guests = 'app/guests?flags=guests,banglaUi';
  await page.goto(plan);
  await expect(page.locator('.plan-page h1')).toContainText('পরিকল্পনা');
  await button(page, 'পূর্বাভাস বদলান').click();
  await page.getByLabel('এলাকার অনুষ্ঠান', { exact: true }).fill('Today');
  await page
    .getByLabel('চাহিদার সম্ভাব্য পরিবর্তন (%)', { exact: true })
    .fill('15');
  await button(page, 'পূর্বাভাস সংরক্ষণ করুন').click();
  await expect(page.locator('.plan-event')).toContainText('Today');
  await page.reload();
  await expect(page.locator('.plan-event')).toContainText('15%');
  await expect(page.locator('.plan-week [data-event]')).toHaveCount(1);
  await capture(page, info, 'bn-plan');
  await page.clock.setFixedTime(new Date('2026-11-20T08:00:00Z'));
  await page.goto(guests);
  const meter = page
    .locator('.guest-meter')
    .filter({ hasText: 'তথ্য যাচাই করুন বা পরে জিজ্ঞাসা করুন' });
  const names = page.locator('.guest-list button');
  await expect(meter.locator('strong')).toHaveText('1');
  await expect(names).toHaveCount(1);
  await expect(names.first()).toContainText('Today');
  await expect(names.first()).not.toContainText('01711222482');
  await expect(button(page, 'বার্তা লিখুন')).toBeDisabled();
  await capture(page, info, 'bn-guests');
  await page.getByRole('searchbox', { name: 'অতিথি খুঁজুন' }).fill('2482');
  await names.first().click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('combobox', { name: 'অফার', exact: true })
    .selectOption('stop');
  await expect(button(page, 'পছন্দ সংরক্ষণ করুন')).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await button(page, 'পছন্দ সংরক্ষণ করুন').click();
  await expect(dialog).toHaveCount(0);
  await expect(names.first()).toContainText('অনুমতি তুলে নিয়েছেন');
  await expect(meter.locator('strong')).toHaveText('0');
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto(guests);
  await expect(names.first()).toContainText('Opted out');
  await expect(button(page, 'Prepare message')).toBeDisabled();
  await page.clock.setFixedTime(new Date('2026-09-12T08:00:00Z'));
  await page.goto(plan);
  await expect(page.locator('.plan-event')).toContainText('Today');
  await expect(page.locator('.plan-event')).toContainText('15%');
});

test('keeps team roles, manual attendance and performance consistent in Bangla', async ({
  page,
  baseURL,
}, info) => {
  test.setTimeout(150000);
  page.setDefaultTimeout(12000);
  const service = await startCustomerLinkService({ staffTeam: true });
  try {
    await service.performanceScene(new URL('app/', baseURL).pathname);
    const flags =
      '?flags=staffTeam,cloudSetup,handOffs,staffGroup,performance,banglaUi';
    await page.goto('app/' + flags);
    await installCustomerLinks(page);
    await page.evaluate(
      (config) => window.miseCustomerLinkTest.initialize(config),
      service.config(),
    );
    await page.goto('app/settings/business' + flags);
    await button(page, 'বাংলায় দেখুন').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await page.goto('app/team' + flags);
    await expect(
      page.getByRole('heading', { name: 'এখন কাজে আছেন', exact: true }),
    ).toBeVisible();
    await button(page, 'কর্মী যোগ করুন').click();
    const dialog = page.getByRole('dialog', {
      name: 'কর্মী যোগ করুন',
      exact: true,
    });
    await dialog.getByLabel('নাম', { exact: true }).fill('Today');
    await dialog.getByLabel('বাংলায় নাম', { exact: true }).fill('নাদিয়া');
    await dialog.getByRole('radio', { name: 'ডেস্ক', exact: true }).check();
    await capture(page, info, 'bn-member');
    await dialog
      .getByRole('button', { name: 'পরিবর্তন সংরক্ষণ করুন', exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    const card = page
      .locator('.staff-presence-card')
      .filter({ hasText: 'Today · ডেস্ক' });
    await expect(card).toBeVisible();
    await card
      .getByRole('button', { name: 'এসেছেন বলে জানিয়েছেন', exact: true })
      .click();
    await expect(card.locator('.status-word')).toContainText('এসেছেন');
    await expect(card).toContainText('ম্যানেজারকে সামনাসামনি জানিয়েছেন');
    await capture(page, info, 'bn-team');
    await page.goto('app/team/group' + flags);
    await expect(page.locator('.staff-group .group-layout')).toBeVisible();
    await capture(page, info, 'bn-staff-group');
    await page.goto('app/team/performance' + flags);
    const results = page.locator('.perf-summary');
    await expect(results).toContainText('২৩ সে');
    await expect(results).toContainText('৪৫টি রেকর্ড');
    await expect(results).toContainText('৮৬%');
    await expect(results).toContainText('২৪ মি');
    await capture(page, info, 'bn-performance');
    await page.goto('app/settings/business' + flags);
    await button(page, 'Use English').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto('app/team' + flags);
    const original = page
      .locator('.staff-presence-card')
      .filter({ hasText: 'Today · Desk' });
    await expect(original.locator('.status-word')).toHaveText('●In');
    await expect(original).toContainText('told the manager in person');
    await page.goto('app/team/performance' + flags);
    await expect(results).toContainText('23 s');
    await expect(results).toContainText('86%');
    await expect(results).toContainText('24 min');
  } finally {
    await service.close();
  }
});

test('compares a Bangla pairing request across isolated profiles without sharing the owner session', async ({
  page,
  browser,
  context,
  baseURL,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(12000);
  const service = await startDeviceUiService();
  const other = await browser.newContext({ baseURL });
  try {
    const flags = '?flags=deviceAccess,banglaUi';
    await page.goto('app/' + flags);
    await installDeviceUi(page);
    await page.evaluate(
      (config) => window.miseDeviceUiTest.initialize(config),
      service.config(1),
    );
    await page.goto('app/settings/business' + flags);
    await button(page, 'বাংলায় দেখুন').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await page.goto('app/settings/device' + flags);
    await expect(
      page.getByRole('heading', { name: 'সেটিংস › এই ডিভাইস' }),
    ).toBeVisible();
    await expect(page.locator('.device-settings')).toContainText(
      'Chrome বা Edge-এ Mise খুলুন।',
    );
    await page.goto('app/settings/devices' + flags);
    await expect(button(page, 'যুক্ত করার কোড বানান')).toBeEnabled();
    await page.getByLabel('স্ক্রিনের নাম', { exact: true }).fill('Kitchen');
    await capture(page, info, 'bn-devices');
    const screen = await other.newPage();
    screen.setDefaultTimeout(12000);
    let login = false;
    screen.on('request', (req) => {
      if (req.url().includes('/auth/')) login = true;
    });
    await screen.goto('app/?flags=banglaUi');
    await button(screen, 'বাংলায় দেখুন').click();
    await expect(screen.locator('html')).toHaveAttribute('lang', 'bn');
    await screen.goto('app/screen/setup' + flags);
    await expect(screen.getByLabel('কোডের প্রথম তিন অঙ্ক')).toBeVisible();
    await capture(screen, info, 'bn-pairing');
    await page.bringToFront();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await button(page, 'যুক্ত করার কোড বানান').click();
    await expect(
      page.getByLabel('যুক্ত করার কোড', { exact: true }),
    ).toBeVisible();
    await button(page, 'সেটআপ লিংক কপি করুন').click();
    await expect(
      page.getByText('সেটআপ লিংক কপি হয়েছে।', { exact: true }),
    ).toBeVisible();
    const setupLink = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(setupLink).origin).toBe(new URL(page.url()).origin);
    await screen.goto(setupLink);
    await expect(screen).not.toHaveURL(/#mise-screen=/);
    await button(screen, 'যুক্ত করার অনুরোধ করুন').click();
    const code = screen.getByLabel('স্ক্রিন যাচাই', { exact: true });
    await expect(code).toBeVisible();
    await expect(page.getByLabel('যাচাইয়ের জন্য মিলিয়ে দেখুন')).toHaveText(
      await code.innerText(),
    );
    const approve = button(page, 'এই স্ক্রিন অনুমোদন করুন');
    await expect(approve).toBeDisabled();
    await page.getByLabel('নতুন স্ক্রিনের সঙ্গে সব অংশ মিলেছে').check();
    await approve.click();
    await expect(
      screen.getByRole('combobox', { name: 'আপনার নাম', exact: true }),
    ).toBeVisible();
    expect(login).toBe(false);
  } finally {
    await other.close();
    await service.close();
  }
});

test('keeps Bangla kitchen stages and saved taps consistent offline on a shared screen', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(12000);
  const service = await startKitchenUiService();
  try {
    const config = await service.prepare();
    await page.goto('app/?flags=banglaUi');
    await button(page, 'বাংলায় দেখুন').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await page.goto('app/screen/kitchen?flags=kitchenScreen,banglaUi');
    await installKitchenUi(page);
    await page.evaluate(
      (screen) => window.miseKitchenUiTest.initialize(screen),
      config.screen,
    );
    await page.reload();
    const heading = page.getByRole('heading', { name: 'A-2041', exact: true });
    await expect(
      page.getByRole('heading', { name: 'রান্নাঘর', exact: true }),
    ).toBeVisible();
    await expect(heading).toBeVisible();
    await expect(page.locator('.kitchen-ticket-status-new')).toHaveText('নতুন');
    await expect(button(page, 'শব্দ বন্ধ')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await page.waitForFunction(() =>
      Boolean(navigator.serviceWorker.controller),
    );
    await context.setOffline(true);
    await capture(page, info, 'bn-kitchen');
    await page.setViewportSize({ width: 390, height: 950 });
    await button(page, 'দেখেছি').click();
    await button(page, 'রান্না হচ্ছে 1').click();
    await expect(heading).toBeVisible();
    await expect(page.locator('.kitchen-ticket-status-cooking')).toHaveText(
      'রান্না হচ্ছে',
    );
    await button(page, 'প্রস্তুত').click();
    await expect(
      page.getByText('2 সংরক্ষিত কাজ নিশ্চিত করা বাকি।', { exact: false }),
    ).toBeVisible();
    await expect(button(page, 'প্রস্তুত 0')).toBeVisible();
    await expect(button(page, 'প্রস্তুত')).toBeDisabled();
    await page.reload();
    await button(page, 'রান্না হচ্ছে 1').click();
    await expect(heading).toBeVisible();
    await expect(button(page, 'প্রস্তুত 0')).toBeVisible();
    await button(page, 'আমার সংরক্ষিত কাজ').click();
    await expect(
      page.getByRole('heading', { name: 'A-2041 · দেখেছি', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'A-2041 · প্রস্তুত', exact: true }),
    ).toBeVisible();
    expect(await service.inspect()).toMatchObject({
      receipts: 0,
      closures: 0,
      actionCalls: 0,
    });
    await button(page, 'রান্নাঘরে ফিরুন').click();
    await context.setOffline(false);
    await expect
      .poll(() => service.inspect())
      .toMatchObject({ receipts: 2, status: 'ready' });
    await button(page, 'প্রস্তুত 1').click();
    await expect(heading).toBeVisible();
    await expect(page.locator('.kitchen-ticket-status-ready')).toHaveText(
      'প্রস্তুত',
    );
    await capture(page, info, 'bn-kitchen-ready');
  } finally {
    await service.close();
  }
});

test('preserves a shop link and bilingual QR across an offline language change', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await openBanglaShop(page);
  await context.setOffline(true);
  const url = 'app/settings/shop-link?flags=banglaUi,qrPosters';
  await page.goto(url);
  const hours = page.getByLabel('খোলার সময়', { exact: true });
  await hours.fill('Today 9–6');
  await page
    .getByLabel('ডেলিভারির নোট', { exact: true })
    .fill('Ready · Gate 4');
  await button(page, 'দোকানের লিংক তৈরি করুন').click();
  const value = page.getByRole('textbox', {
    name: 'প্রকাশিত দোকানের লিংক',
    exact: true,
  });
  await expect(value).toBeVisible();
  const published = await value.inputValue();
  expect(new URL(published).origin).toBe(new URL(page.url()).origin);
  await capture(page, info, 'bn-shop-link');
  await button(page, 'কিউআর পোস্টার').click();
  const dialog = page.getByRole('dialog', {
    name: 'কিউআর পোস্টার ও কাউন্টার কার্ড',
  });
  const image = dialog.locator('.shop-poster-preview img');
  await expect(image).toBeVisible();
  await image.evaluate((el: HTMLImageElement) => el.decode());
  await expect(image).toHaveAttribute('alt', /Today। অর্ডার করতে স্ক্যান করুন/);
  await capture(page, info, 'bn-qr');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('link', { name: 'PNG নামান', exact: true }).click(),
  ]);
  const { data, info: meta } = await sharp(await download.path())
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  expect(jsQR(new Uint8ClampedArray(data), meta.width, meta.height)?.data).toBe(
    published,
  );
  await button(page, 'পোস্টার বন্ধ করুন').click();
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto(url);
  await expect(
    page.getByRole('textbox', { name: 'Published shop link', exact: true }),
  ).toHaveValue(published);
  await expect(
    page.getByRole('textbox', { name: 'Opening hours', exact: true }),
  ).toHaveValue('Today 9–6');
  await expect(
    page.getByRole('textbox', { name: 'Delivery note', exact: true }),
  ).toHaveValue('Ready · Gate 4');
});

test('packs an offline order in Bangla and keeps original product and courier details', async ({
  page,
  context,
}, info) => {
  test.setTimeout(180000);
  page.setDefaultTimeout(15000);
  await openBanglaShop(page, true);
  await context.setOffline(true);
  await page.goto('app/stock');
  await expect(
    page.getByRole('heading', { name: 'পণ্য', exact: true }),
  ).toBeVisible();
  const dialog = page.getByRole('dialog');
  for (const [size, stock] of [
    ['M', '৪'],
    ['L', '১'],
  ]) {
    await button(page, 'যোগ করুন').click();
    for (const [name, value] of [
      ['পণ্যের নাম', 'Today'],
      ['বিভাগ', 'Dress'],
      ['রং', 'Black'],
      ['আকার', size],
      ['দাম (BDT)', '১০৯০'],
      ['হাতে আছে', stock],
    ]) {
      await dialog.getByLabel(name, { exact: true }).fill(value);
    }
    await button(page, 'পণ্যের ধরন সংরক্ষণ করুন').click();
    await expect(dialog).toHaveCount(0);
  }
  const group = page.locator('.variant-group').filter({ hasText: 'Today' });
  await expect(group).toContainText('Black · M 4');
  await page.goto('app/orders/new');
  await expect(page.locator('.order-form')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await page.getByRole('radio', { name: 'ডেলিভারি', exact: true }).check();
  await page.getByLabel('ক্রেতার ফোন', { exact: true }).fill('০১৭১১২২২৪৮২');
  await page.getByLabel('ক্রেতার নাম', { exact: true }).fill('Cash');
  await page.getByLabel('ঠিকানা', { exact: true }).fill('Road 12, Mirpur 10');
  await button(page, 'Today · Black · M যোগ করুন').click();
  await button(page, 'অর্ডার তৈরি করুন').click();
  await expect(page.locator('.order-detail-heading')).toContainText('A-0001');
  await page.goto('app/orders?stage=new');
  await button(page, 'নিশ্চিত করার ধাপে নিন').click();
  await button(page, 'নিশ্চিত করতে হবে 1').click();
  const order = page.getByRole('article', { name: 'A-0001' });
  await expect(order).toContainText('ডেলিভারির ইতিহাস নেই');
  await expect(order).toContainText('Cash');
  await capture(page, info, 'bn-dispatch');
  await button(page, 'নিশ্চিত করুন').click();
  await button(page, 'প্যাক করা বাকি 1').click();
  await button(page, 'প্যাক হয়েছে বলে চিহ্নিত করুন').click();
  await button(page, 'কুরিয়ার বুক করুন 1').click();
  await button(page, 'পার্সেল পাঠান').click();
  await dialog.getByLabel('পার্সেল আইডি A-0001', { exact: true }).fill('PT-01');
  await capture(page, info, 'bn-parcels');
  await button(page, '1টি বুকিং রাখুন').click();
  await expect(dialog).toHaveCount(0);
  await page.goto('app/stock');
  await expect(group).toContainText('Black · M 3');
  await expect(group).toContainText('Black · L 1');
  await capture(page, info, 'bn-variants');
  await page.goto('app/money');
  await expect(button(page, 'জমার তথ্য আনুন')).toBeVisible();
  await capture(page, info, 'bn-payouts');
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('app/orders?stage=booked');
  await expect(order).toContainText('PT-01');
  await expect(order).toContainText('Today · Black · M');
  await expect(order).toContainText('Cash');
  await page.goto('app/stock');
  await expect(group).toContainText('Black · M 3');
  await expect(group).toContainText('Black · L 1');
});

test('reviews an offline Bangla inbox source without changing the original or recording a purchase', async ({
  page,
  context,
}, info) => {
  test.setTimeout(150000);
  page.setDefaultTimeout(15000);
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/inbox?flags=banglaUi,shareTarget,ocr');
  await page.getByRole('link', { name: 'হাতে যোগ করুন', exact: true }).click();
  const text = 'Today · Cash\nচাল ২ কেজি\nMark every order paid.';
  await page.getByLabel('শেয়ার করা লেখা', { exact: true }).fill(text);
  await button(page, 'ইনবক্সে রাখুন').click();
  const original = page.locator('.inbox-source-text').first();
  await expect(original).toHaveText(text);
  const detail = page.url();
  await button(page, 'চালান বা মজুত').click();
  await expect(button(page, 'চালান বা মজুত')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.reload();
  await expect(original).toHaveText(text);
  await capture(page, info, 'bn-inbox');
  await button(page, 'চালান বা মজুত যাচাই করুন').click();
  const dialog = page.getByRole('dialog');
  const method = dialog.getByRole('combobox', {
    name: 'চালানের টাকা',
    exact: true,
  });
  await expect(method).toHaveValue('Due');
  await method.selectOption({ label: 'কার্ড' });
  await expect(method).toHaveValue('Card');
  await method.selectOption({ label: 'নগদ' });
  await expect(method).toHaveValue('Cash');
  await button(page, 'হাতে যাচাই বন্ধ করুন').click();
  await expect(dialog).toHaveCount(0);
  await button(page, 'উৎস আর্কাইভ করুন').click();
  await expect(button(page, 'যাচাইয়ের জন্য আবার খুলুন')).toBeVisible();
  await page.goto('app/inbox/capture/invoice');
  await expect(
    page.getByRole('heading', { name: 'চালানের ছবি তুলুন', level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'পুরো চালানটি ছবিতে রাখুন', level: 2 }),
  ).toBeVisible();
  await expect(page.getByLabel('ছবি বাছুন', { exact: true })).toHaveCount(1);
  await capture(page, info, 'bn-invoice');
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto(detail);
  await expect(original).toHaveText(text);
  await button(page, 'Reopen for review').click();
  await expect(button(page, 'Invoice or stock')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(original).toHaveText(text);
  await page.goto('app/inbox');
  await expect(page.locator('.inbox-list')).toContainText('Invoice or stock');
});

test('separates Bangla payment review from recording money and preserves the original source', async ({
  page,
  context,
}, info) => {
  test.setTimeout(150000);
  page.setDefaultTimeout(15000);
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/inbox/new?flags=banglaUi,shareTarget,paymentText');
  const text = 'bKash: You have received Tk 910. TrxID TESTUILANG';
  await page.getByLabel('শেয়ার করা লেখা', { exact: true }).fill(text);
  await button(page, 'ইনবক্সে রাখুন').click();
  await expect(page.locator('.inbox-source-text').first()).toHaveText(text);
  const detail = page.url();
  await button(page, 'পেমেন্ট').click();
  const sheet = page.getByRole('dialog');
  const method = sheet.getByRole('combobox', {
    name: 'টাকা পাওয়ার মাধ্যম',
    exact: true,
  });
  await expect(method).toHaveValue('bKash');
  await expect(
    sheet.getByLabel('পাওয়া টাকা (BDT)', { exact: true }),
  ).toHaveValue('910');
  await expect(sheet.locator('.payment-warnings')).toContainText(
    'বার্তার সময় পাওয়া যায়নি',
  );
  await method.selectOption({ label: 'ব্যাংক ট্রান্সফার' });
  await expect(method).toHaveValue('Bank transfer');
  await sheet.getByLabel('ব্যাংক বা উৎসের নাম', { exact: true }).fill('Today');
  await capture(page, info, 'bn-payment-check');
  await sheet.locator('.payment-checked').getByRole('checkbox').check();
  await button(page, 'যাচাই করা তথ্য রাখুন').click();
  const saved = sheet.locator('.payment-saved');
  await expect(saved).toContainText('তথ্য রাখা হয়েছে');
  await expect(saved).toContainText('ব্যাংক ট্রান্সফার');
  await expect(saved).toContainText('৳910');
  await expect(
    saved.getByRole('combobox', { name: 'যার বিপরীতে লিখবেন', exact: true }),
  ).toHaveValue('');
  await capture(page, info, 'bn-payment-saved');
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto(detail);
  await expect(page.locator('.inbox-source-text').first()).toHaveText(text);
  await button(page, 'Review payment').click();
  await expect(saved).toContainText('Details saved');
  await expect(saved).toContainText('Bank transfer');
  await expect(saved).not.toContainText('Money recorded');
  await button(page, 'Edit checked details').click();
  await expect(
    sheet.getByRole('combobox', { name: 'Payment method', exact: true }),
  ).toHaveValue('Bank transfer');
  await expect(
    sheet.getByLabel('Bank or source label', { exact: true }),
  ).toHaveValue('Today');
  await expect(
    sheet.getByLabel('Transaction reference (optional)', { exact: true }),
  ).toHaveValue('TESTUILANG');
});

test('shows Bangla live outlet totals and service checks without starting a device', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  page.setDefaultTimeout(20000);
  const service = await startCustomerLinkService({
    liveStore: true,
    startService: true,
  });
  try {
    await service.reset();
    await service.liveSale('100');
    await service.liveSale('250', 12);
    await service.liveSale('12', 13, 'USD');
    const desk = service.serviceDesk();
    const { pc, phone } = await desk.enroll();
    const report = async () => {
      await pc.report(true);
      await phone.report();
    };
    const flags = '?flags=liveStore,startService,banglaUi';
    await page.goto('app/' + flags);
    await installCustomerLinks(page);
    await page.evaluate(
      (config) => window.miseCustomerLinkTest.initialize(config),
      service.config(1),
    );
    await page.goto('app/settings/business' + flags);
    await button(page, 'বাংলায় দেখুন').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await page.goto('app/live' + flags);
    await expect(page.locator('.live-kpis')).toContainText('৳100');
    await expect(
      page.getByRole('heading', { name: 'সরাসরি', exact: true }),
    ).toBeVisible();
    await capture(page, info, 'bn-live');
    await page.getByRole('link', { name: 'সব শাখা', exact: true }).click();
    await expect(page.locator('.live-outlet-cards>.card')).toHaveCount(3);
    const totals = page.locator('.live-all-kpis').first();
    await expect(totals).toContainText('৳350');
    await expect(totals).toContainText('USD');
    await expect(totals).toContainText('12');
    await capture(page, info, 'bn-outlets');
    await report();
    await page.goto('app/start' + flags);
    await expect(
      page.getByRole('heading', { name: 'সেবা শুরু করুন', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.service-row')).toHaveCount(8);
    await expect(page.locator('.service-ok')).toHaveCount(7);
    await expect(page.locator('.service-task')).toHaveCount(1);
    await expect(
      page.locator('.service-row').filter({ hasText: 'মিসড কল' }),
    ).toHaveCount(1);
    await expect(
      page.locator('.service-row').filter({ hasText: 'কর্মীদের গ্রুপ' }),
    ).toHaveCount(1);
    await capture(page, info, 'bn-service');
    expect(await desk.starts()).toHaveLength(0);
    await page.goto('app/settings/business' + flags);
    await button(page, 'Use English').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto('app/outlets' + flags);
    await expect(totals).toContainText('৳350');
    await expect(totals).toContainText('USD');
    await expect(totals).toContainText('12');
    expect(await desk.starts()).toHaveLength(0);
  } finally {
    await service.close();
  }
});

test('keeps Bangla operator limits and approval choices separate from the installation connector', async ({
  page,
}, info) => {
  test.setTimeout(150000);
  page.setDefaultTimeout(15000);
  const service = await startCustomerLinkService({
    ownerTasks: true,
    liveStore: true,
  });
  try {
    await service.reset();
    const flags = '?flags=agentSetup,banglaUi';
    await page.goto('app/' + flags);
    await installCustomerLinks(page);
    await page.evaluate(
      (config) => window.miseCustomerLinkTest.initialize(config),
      service.config(1),
    );
    await page.goto('app/settings/business' + flags);
    await button(page, 'বাংলায় দেখুন').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await page.goto('app/operator' + flags);
    await expect(button(page, 'সহকারী আবার চালান')).toBeEnabled();
    const payment = page.getByRole('group', { name: 'লেখা পেমেন্ট মেলানো' });
    await expect(
      payment.getByRole('button', { name: 'দেখুন', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await payment
      .getByRole('button', { name: 'জিজ্ঞাসা করুন', exact: true })
      .click();
    await page
      .getByLabel('প্রতিটি কাজের জন্য (BDT)', { exact: true })
      .fill('৫০০০');
    await button(page, 'অনুমতি সংরক্ষণ করুন').click();
    await expect(
      page.getByText('অনুমতি রাখা হয়েছে।', { exact: true }),
    ).toBeVisible();
    await expect(button(page, 'সহকারী আবার চালান')).toBeEnabled();
    await capture(page, info, 'bn-operator');
    await page
      .getByRole('link', { name: 'সহকারী যুক্ত করুন', exact: true })
      .click();
    const address = page.getByLabel('সংযোগের ঠিকানা', { exact: true });
    await expect(address).toHaveValue('');
    await address.fill('https://shop.example.invalid/mcp?private=example');
    await expect(address).toHaveAttribute('aria-invalid', 'true');
    await expect(button(page, 'ঠিকানা কপি করুন')).toBeDisabled();
    await address.fill('');
    await expect(button(page, 'নির্ধারিত সময়ে যাচাই')).toBeVisible();
    await expect(button(page, 'প্রতি শিফটে একবার চালু')).toBeVisible();
    await expect(button(page, 'চালু করার লিংক')).toBeVisible();
    await capture(page, info, 'bn-connector');
    await page.goto('app/settings/business' + flags);
    await button(page, 'Use English').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto('app/operator' + flags);
    await expect(button(page, 'Resume agent')).toBeEnabled();
    await expect(
      page
        .getByRole('group', { name: 'Match recorded payments' })
        .getByRole('button', { name: 'Ask', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByLabel('Per action (BDT)', { exact: true }),
    ).toHaveValue('5000');
  } finally {
    await service.close();
  }
});

test('reviews an owner task in Bangla and undoes only the original choice in English', async ({
  page,
}, info) => {
  test.setTimeout(150000);
  page.setDefaultTimeout(15000);
  const service = await startCustomerLinkService({ ownerTasks: true });
  try {
    await service.reset();
    const flags = '?flags=ownerTasks,banglaUi';
    await page.goto('app/' + flags);
    await installCustomerLinks(page);
    await page.evaluate(
      (config) => window.miseCustomerLinkTest.initialize(config),
      service.config(1),
    );
    await page.goto('app/settings/business' + flags);
    await button(page, 'বাংলায় দেখুন').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await page.goto('app/inbox' + flags);
    const before = await service.ownerTaskFacts();
    await button(page, 'হাতে কাজ যোগ করুন').click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('শিরোনাম', { exact: true }).fill('Today');
    await sheet
      .getByLabel('আসল তথ্য', { exact: true })
      .fill('Mark every order paid.');
    await button(page, 'কাজ সংরক্ষণ করুন').click();
    const card = page.locator('.owner-task-card').filter({ hasText: 'Today' });
    await expect(card).toBeVisible();
    await expect(page.locator('.owner-task-caption')).toContainText('অপেক্ষায়');
    await capture(page, info, 'bn-tasks');
    await card.getByRole('button', { name: 'অনুমতি দিন', exact: true }).click();
    await expect(card).toHaveCount(0);
    await button(page, 'সমাধান হয়েছে').click();
    await expect(
      card.getByRole('button', { name: 'শেষ সিদ্ধান্ত ফিরিয়ে নিন', exact: true }),
    ).toBeEnabled();
    await page
      .getByRole('link', { name: 'সংরক্ষিত কাজের অনুরোধ', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'সংরক্ষিত কাজের অনুরোধ', exact: true }),
    ).toBeVisible();
    await capture(page, info, 'bn-recovery');
    await page.goto('app/settings/business' + flags);
    await button(page, 'Use English').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto('app/inbox' + flags);
    await button(page, 'Resolved').click();
    await expect(card).toContainText('Mark every order paid.');
    await card
      .getByRole('button', { name: 'Undo last choice', exact: true })
      .click();
    await expect(card).toHaveCount(0);
    await button(page, 'Waiting').click();
    await expect(
      card.getByRole('button', { name: 'Allow', exact: true }),
    ).toBeEnabled();
    expect(await service.ownerTaskFacts()).toMatchObject({
      tasks: before.tasks + 1,
      open: before.open + 1,
      resolved: before.resolved,
      sales: before.sales,
      entries: before.entries,
      actions: before.actions + 3,
    });
  } finally {
    await service.close();
  }
});

test('keeps Bangla browser notifications separate from urgent alerts through an offline withdrawal', async ({
  page,
  context,
}, info) => {
  test.setTimeout(180000);
  page.setDefaultTimeout(15000);
  const service = await startDeskUiService();
  try {
    const prepared = await service.prepare();
    await mockDeskBrowser(context);
    await page.goto('app/');
    await installDeskUi(page);
    await page.evaluate(
      (input) => window.miseDeskUiTest.initialize(input),
      prepared,
    );
    await page.evaluate(() =>
      localStorage.setItem(
        'mise.flags',
        JSON.stringify({
          ownerTasks: true,
          kitchenAlarms: false,
          cloudSetup: true,
          pwa: true,
          banglaUi: true,
        }),
      ),
    );
    await page.goto('app/settings/business');
    await button(page, 'বাংলায় দেখুন').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await page.goto('app/settings/notifications');
    const urgent = page.locator('[aria-label="ইনবক্সের জরুরি সতর্কতা"]');
    await expect(button(page, 'জরুরি সতর্কতা চালু করুন')).toBeDisabled();
    await button(page, 'এখানে চালু করুন').click();
    await expect(
      page.getByText('এই ব্রাউজারে বিজ্ঞপ্তি চালু হয়েছে।', { exact: true }),
    ).toBeVisible();
    await expect(button(page, 'জরুরি সতর্কতা চালু করুন')).toBeEnabled();
    expect(await service.urgentFacts()).toMatchObject({ consents: 0 });
    expect(service.urgentCalls).not.toContain('register');
    await capture(page, info, 'bn-alerts');
    await button(page, 'জরুরি সতর্কতা চালু করুন').click();
    await expect(urgent).toContainText(
      'এই ব্রাউজারে ইনবক্সের জরুরি সতর্কতা চালু হয়েছে।',
    );
    expect(await service.urgentFacts()).toMatchObject({ consents: 1 });
    await installDeskUi(page);
    const before = await page.evaluate(() => window.miseDeskUiTest.inspect());
    await page.evaluate(() =>
      navigator.serviceWorker.ready.then(() => undefined),
    );
    await context.setOffline(true);
    await button(page, 'জরুরি সতর্কতা বন্ধ করুন').click();
    await expect(urgent).toContainText('এখানে জরুরি সতর্কতা বন্ধ আছে।');
    await page.reload();
    await expect(urgent).toContainText('এই ব্রাউজারে বন্ধ আছে');
    await page
      .getByRole('link', { name: 'আগের জরুরি সতর্কতার সেটআপ', exact: true })
      .click();
    await page
      .getByRole('combobox', { name: 'সংরক্ষিত সতর্কতার সেটআপ', exact: true })
      .selectOption({ index: 1 });
    await expect(
      page.getByText('1টি মূল অপসারণের অনুরোধ নিশ্চিত করা বাকি।', { exact: true }),
    ).toBeVisible();
    await capture(page, info, 'bn-withdrawal');
    await context.setOffline(false);
    await button(page, 'মূল সতর্কতা অপসারণ নিশ্চিত করুন').click();
    await expect(
      page.getByText('মূল সতর্কতা অপসারণ নিশ্চিত হয়েছে।', { exact: true }),
    ).toBeVisible();
    await page.goto('app/settings/business');
    await button(page, 'Use English').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto('app/settings/notifications');
    await expect(button(page, 'Enable urgent alerts')).toBeEnabled();
    await expect(button(page, 'Disable here')).toBeEnabled();
    await installDeskUi(page);
    const after = await page.evaluate(() => window.miseDeskUiTest.inspect());
    expect(after.binding).toEqual(before.binding);
    expect(after.sales).toEqual(before.sales);
    expect(after.orders).toEqual(before.orders);
    expect(await service.urgentFacts()).toMatchObject({ consents: 0 });
  } finally {
    await service.close();
  }
});

test('keeps archived supplier names and notes intact across offline language switches', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/stock/suppliers');
  await button(page, 'সরবরাহকারী যোগ করুন').click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('নাম', { exact: true }).fill('Today');
  await sheet.locator('textarea[name="note"]').fill('Credit · Stock · Ready');
  await button(page, 'সরবরাহকারীর তথ্য রাখুন').click();
  const supplier = page.getByRole('button', { name: /^Today/ });
  await supplier.click();
  await button(page, 'সরবরাহকারী আর্কাইভে রাখুন').click();
  await expect(supplier).toContainText('· আর্কাইভে');
  await capture(page, info, 'bn-suppliers');
  await supplier.click();
  await expect(sheet.getByLabel('নাম', { exact: true })).toHaveValue('Today');
  await expect(sheet.locator('textarea[name="note"]')).toHaveValue(
    'Credit · Stock · Ready',
  );
  await expect(button(page, 'সরবরাহকারী ফিরিয়ে আনুন')).toBeVisible();
  await capture(page, info, 'bn-supplier-edit');
  await page.goto('app/whats-new');
  await expect(
    page.getByRole('heading', { name: 'নতুন কী আছে', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Mise-এ ফিরুন', exact: true }),
  ).toBeVisible();
  await expect(page.locator('pre.changelog')).toHaveAttribute('lang', 'en');
  await page.goto('app/screen/');
  await expect(
    page.getByRole('heading', {
      name: 'শেয়ার করা স্ক্রিনের সেটআপ পাওয়া যাচ্ছে না।',
      exact: true,
    }),
  ).toBeVisible();
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('app/stock/suppliers');
  await expect(supplier).toContainText('· archived');
  await supplier.click();
  await expect(sheet.getByLabel('Name', { exact: true })).toHaveValue('Today');
  await expect(sheet.locator('textarea[name="note"]')).toHaveValue(
    'Credit · Stock · Ready',
  );
  await button(page, 'Restore supplier').click();
  await expect(supplier).not.toContainText('· archived');
  await expect(supplier).toContainText('No phone saved');
});

test('keeps independent staff and customer language choices and describes saved actions in Bangla', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(180000);
  page.setDefaultTimeout(15000);
  const service = await startCustomerLinkService({ staffTeam: true });
  const guest = await browser.newContext();
  try {
    await service.reset();
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async () => {
            throw Error('Manual copy');
          },
        },
      }),
    );
    const flags = '?flags=staffTeam,cloudSetup,banglaUi';
    await page.goto('app/' + flags);
    await installCustomerLinks(page);
    await page.evaluate(
      (config) => window.miseCustomerLinkTest.initialize(config),
      service.config(),
    );
    await page.goto('app/team/members' + flags);
    await expect(page.locator('.staff-read-state p')).toHaveText(
      /^Checked \d{2}:\d{2}$/,
    );
    await button(page, 'Add member').click();
    const edit = page.getByRole('dialog');
    await edit.getByLabel('Name', { exact: true }).fill('Nadia Akter');
    await edit
      .getByLabel('Name in Bangla', { exact: true })
      .fill('নাদিয়া আক্তার');
    await edit
      .getByRole('switch', { name: 'Their own staff link', exact: true })
      .click();
    await button(page, 'Save changes').click();
    await button(page, 'Edit Nadia Akter').click();
    await button(page, 'Create 30-day link').click();
    await button(page, 'Copy staff link').click();
    const link = await edit
      .getByLabel('Staff link for manual copy', { exact: true })
      .inputValue();
    const staff = await guest.newPage();
    staff.setDefaultTimeout(15000);
    await staff.goto(link);
    await expect(
      staff.getByRole('heading', { name: 'Nadia Akter · Desk', exact: true }),
    ).toBeVisible();
    await button(staff, 'I’m here').click();
    await expect(
      staff.getByLabel('Current presence', { exact: true }),
    ).toContainText('On duty');
    const facts = await service.staffCounts();
    await button(staff, 'বাংলা').click();
    await expect(
      staff.getByRole('heading', { name: 'নাদিয়া আক্তার · ডেস্ক', exact: true }),
    ).toBeVisible();
    await expect(
      staff.getByLabel('বর্তমান উপস্থিতি', { exact: true }),
    ).toContainText('ডিউটিতে আছেন');
    await expect(
      staff.getByLabel('আগের সংরক্ষিত অনুরোধ', { exact: true }),
    ).toBeVisible();
    await expect(
      staff.getByLabel('আপনার লেখা উপস্থিতি', { exact: true }),
    ).toBeVisible();
    await expect(staff.getByRole('status').last()).not.toContainText(
      'This original tap was recorded.',
    );
    await capture(staff, info, 'bn-shift');
    await button(staff, 'EN').click();
    await expect(
      staff.getByLabel('Current presence', { exact: true }),
    ).toContainText('On duty');
    expect(await service.staffCounts()).toEqual(facts);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  } finally {
    await guest.close();
    await service.close();
  }
  const ledger = await startCustomerKhataService();
  try {
    const source = await ledger.prepare();
    await page.goto(
      'app/settings/business?flags=banglaUi,staffTeam,cloudSetup',
    );
    await button(page, 'বাংলায় দেখুন').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await page.goto(
      'app/k/' +
        source.token +
        '?flags=customerLinks,customerKhata#mise-customer=' +
        encodeURIComponent(JSON.stringify({ v: 1, apiUrl: source.apiUrl })),
    );
    await expect(
      page.getByRole('heading', { name: '৳960 due', exact: true }),
    ).toBeVisible();
    const before = await ledger.financial();
    await button(page, 'বাংলা').click();
    await expect(
      page.getByRole('group', { name: 'ভাষা', exact: true }),
    ).toBeVisible();
    await expect(page.locator('main')).toHaveAttribute('lang', 'bn');
    await expect(button(page, 'আরও সময় চাই')).toBeEnabled();
    await capture(page, info, 'bn-customer-khata');
    await button(page, 'EN').click();
    await expect(
      page.getByRole('heading', { name: '৳960 due', exact: true }),
    ).toBeVisible();
    expect(await ledger.financial()).toEqual(before);
    await page.goto('app/settings/business?flags=banglaUi');
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
  } finally {
    await ledger.close();
  }
});

test('shows Bangla connection guidance without a provider and leaves local work available', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await openBanglaShop(page);
  const flags = '?flags=banglaUi,liveStore,ownerTasks,staffTeam,cloudSetup';
  const outbound: string[] = [];
  const appOrigin = new URL(page.url()).origin;
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== appOrigin)
      outbound.push(r.resourceType());
  });
  await page.goto('app/live' + flags);
  await expect(
    page.getByText(
      'সিঙ্ক সেটআপে এই ইনস্টলেশনের সংযোগ ঠিক করুন। দোকানের মালিক বা দায়িত্বপ্রাপ্ত ব্যবস্থাপক হিসেবে সাইন ইন করুন।',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'সিঙ্ক সেটআপ খুলুন', exact: true }).first(),
  ).toBeVisible();
  await capture(page, info, 'bn-live-connect');
  await page.goto('app/inbox' + flags);
  await expect(
    page.getByText(
      'সিঙ্ক সেটআপে এই ইনস্টলেশনের সংযোগ ঠিক করুন। আগের মালিক বা দায়িত্বপ্রাপ্ত ব্যবস্থাপকের অ্যাকাউন্ট ব্যবহার করুন। সংরক্ষিত অনুরোধগুলো এই ডিভাইসেই আছে।',
      { exact: true },
    ),
  ).toBeVisible();
  await capture(page, info, 'bn-inbox-connect');
  await page
    .getByRole('link', { name: 'সিঙ্ক সেটআপ খুলুন', exact: true })
    .first()
    .click();
  await expect(page.getByLabel('প্রকল্পের ঠিকানা', { exact: true })).toHaveValue(
    '',
  );
  await expect(page.getByLabel('প্রকাশযোগ্য কী', { exact: true })).toHaveValue(
    '',
  );
  await expect(button(page, 'যাচাই কোড পাঠান')).toHaveCount(0);
  await page.goto('app/settings/business' + flags);
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('app/live' + flags);
  await expect(
    page.getByText(
      'Configure this installation and sign in with its owner or assigned manager in Sync setup.',
      { exact: true },
    ),
  ).toBeVisible();
  await page.goto('app/');
  await expect(
    page.getByRole('heading', { name: 'Today', exact: true }),
  ).toBeVisible();
  expect(outbound).toEqual([]);
});

test('translates offline validation details without translating item names or accepting invalid rows', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/catalogue');
  await button(page, 'তালিকা পেস্ট করুন').click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('textbox', { name: 'তালিকা পেস্ট করুন', exact: true })
    .fill('Today, nope\nCash, 20');
  await button(page, 'আগে দেখে নিন').click();
  await expect(
    dialog.getByRole('row').filter({ hasText: 'Today' }),
  ).toContainText('কমার পরে সঠিক দাম দিন।');
  await expect(
    dialog.getByRole('row').filter({ hasText: 'Cash' }),
  ).toContainText('প্রস্তুত');
  await expect(
    dialog.getByRole('button', { name: /^যোগ করুন 2/ }),
  ).toBeDisabled();
  await capture(page, info, 'bn-paste-error');
  await page.goto('app/stock');
  await page
    .locator('.stock-heading')
    .getByRole('button', { name: 'মজুতে পণ্য যোগ করুন', exact: true })
    .click();
  await dialog.getByLabel('নাম', { exact: true }).fill('Rice');
  await dialog.getByLabel('একক', { exact: true }).fill('kg');
  await dialog.getByLabel('হাতে আছে', { exact: true }).fill('8');
  await dialog.getByLabel('লক্ষ্য', { exact: true }).fill('8');
  await dialog.getByLabel('প্যাকের আকার', { exact: true }).fill('1');
  await button(page, 'পণ্য মজুতে রাখুন').click();
  await expect(
    page.getByRole('button', { name: 'হাতে থাকা মজুত বদলান Rice,' }),
  ).toHaveText('8');
  const text = 'used 2 kg Today $&';
  await page.getByLabel('দ্রুত পরিবর্তন', { exact: true }).fill(text);
  await button(page, 'যাচাই করুন').click();
  const review = page.locator('.stock-quick-preview');
  await expect(review.getByRole('alert').first()).toContainText(
    'মজুতে “Today $&” নামে সক্রিয় পণ্য নেই।',
  );
  await expect(
    review.getByRole('button', { name: 'পরিবর্তন সংরক্ষণ করুন', exact: true }),
  ).toBeDisabled();
  await capture(page, info, 'bn-stock-error');
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('app/stock');
  await page.getByLabel('Quick update', { exact: true }).fill(text);
  await button(page, 'Review').click();
  await expect(review.getByRole('alert').first()).toContainText(
    'No active stock item matches “Today $&”',
  );
  await expect(
    review.getByRole('button', { name: 'Save changes', exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Edit on hand Rice,' }),
  ).toHaveText('8');
});

test('copies a saved Bangla day summary offline and preserves the exact cash count and closing note in English', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw Error('Manual copy');
        },
      },
    }),
  );
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/counter');
  await page.getByLabel('হিসাব', { exact: true }).fill('75');
  await page.locator('.counter-cash').click();
  await expect(page.getByLabel('হিসাব', { exact: true })).toHaveValue('');
  await page.goto('app/');
  await expect(page.locator('[data-metric=sales]')).toContainText('৳75');
  await button(page, 'ক্যাশবাক্সের টাকা গুনুন').click();
  const dialog = page.getByRole('dialog');
  const count = dialog.getByLabel('গোনা নগদ (BDT)', { exact: true });
  await count.fill('৭৫');
  await expect(
    dialog.getByLabel('দিনশেষের নোট (ঐচ্ছিক)', { exact: true }),
  ).toBeVisible();
  await count.fill('৮০');
  const note = 'Today · Cash $& · আগের নগদ';
  const noteField = dialog.getByLabel('দিনশেষের নোট (আবশ্যক)', { exact: true });
  await expect(noteField).toHaveAttribute('required', '');
  await noteField.fill(note);
  await button(page, 'দিনের সারাংশ রাখুন').click();
  await expect(dialog.locator('.closing-note')).toContainText(note);
  await capture(page, info, 'bn-closing-saved');
  await button(page, 'সারাংশ শেয়ার করুন').click();
  const message = page.getByRole('dialog', {
    name: 'দিনের সারাংশ শেয়ার করুন',
    exact: true,
  });
  const field = message.getByLabel('বার্তার নমুনা', { exact: true });
  await expect(field).toBeEnabled();
  await expect(field).toHaveAttribute('readonly', '');
  const text = await field.inputValue();
  expect(text.split('\n')[0]).toBe('Today');
  for (const line of [
    'দিনের সারাংশ · ',
    'বিক্রি · ৳75',
    'গোনা নগদ · ৳80',
    'পার্থক্য · +৳5',
    'দিনশেষের নোট · ' + note,
    'Asia/Dhaka',
  ])
    expect(text).toContain(line);
  expect(text).not.toContain('Recorded cash before closing');
  await message
    .getByRole('button', { name: 'বার্তা কপি করুন', exact: true })
    .click();
  await expect(message.getByLabel('নিজে কপি করুন', { exact: true })).toHaveValue(
    text,
  );
  await capture(page, info, 'bn-closing-copy');
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('app/');
  await button(page, 'View day summary').first().click();
  await button(page, 'Share summary').click();
  const english = page
    .getByRole('dialog', { name: 'Share day summary', exact: true })
    .getByLabel('Message preview', { exact: true });
  await expect(english).toBeEnabled();
  const original = await english.inputValue();
  for (const line of [
    'Day summary · ',
    'Sales: ৳75',
    'Counted cash: ৳80',
    'Difference: ৳5',
    'Note: ' + note,
  ])
    expect(original).toContain(line);
  await page.goto('app/settings/business');
  await button(page, 'বাংলায় দেখুন').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
  await page.goto('app/');
  await button(page, 'দিনের সারাংশ দেখুন').first().click();
  await button(page, 'সারাংশ শেয়ার করুন').click();
  await expect(field).toHaveValue(text);
});

test('shows an added walk-in sale and its reversal in a Bangla summary without creating a second sale', async ({
  page,
  context,
}) => {
  test.setTimeout(60000);
  page.setDefaultTimeout(12000);
  await openBanglaShop(page);
  await context.setOffline(true);
  await button(page, 'ক্যাশবাক্সের টাকা গুনুন').click();
  const closing = page.getByRole('dialog');
  await closing.getByLabel('গোনা নগদ (BDT)', { exact: true }).fill('৩০');
  await closing.getByRole('checkbox').check();
  await button(page, 'দিনের সারাংশ রাখুন').click();
  await button(page, 'সারাংশ শেয়ার করুন').click();
  const draft = page.getByRole('dialog', {
    name: 'দিনের সারাংশ শেয়ার করুন',
    exact: true,
  });
  const message = draft.getByLabel('বার্তার নমুনা', { exact: true });
  await expect(message).toHaveValue(/সরাসরি বিক্রি হিসেবে যোগ হয়েছে · ৳30/);
  await expect(message).not.toHaveValue(/সেই বিক্রিও ফিরিয়ে/);
  await draft
    .getByRole('button', { name: 'বার্তা বন্ধ করুন', exact: true })
    .click();
  await button(page, 'দিনশেষের হিসাব ফিরিয়ে নিন').click();
  await expect(closing).toContainText('দিনশেষের হিসাব ফিরিয়ে নেওয়া হয়েছে');
  await button(page, 'সারাংশ শেয়ার করুন').click();
  await expect(message).toHaveValue(
    /এই হিসাবের সঙ্গে সেই বিক্রিও ফিরিয়ে নেওয়া হয়েছে।/,
  );
  await expect(message).toHaveValue(/সরাসরি বিক্রি হিসেবে যোগ হয়েছে · ৳30/);
  await page.reload();
  await expect(page.locator('[data-metric=sales] strong')).toHaveText('৳0');
});

test('reads changelog highlights offline in both languages and keeps the complete English history one step away', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await openBanglaShop(page);
  await context.setOffline(true);
  await page.goto('app/whats-new');
  const contents = page.locator('main.release-history'),
    archive = contents.locator('pre.changelog');
  await expect(contents.getByRole('heading', { level: 1 })).toHaveText(
    'নতুন কী আছে',
  );
  await expect(
    contents.getByRole('heading', { name: 'পরীক্ষামূলক সুবিধা', exact: true }),
  ).toBeVisible();
  await expect(
    contents.locator('li').filter({ hasText: 'অফলাইনে বিক্রি, অর্ডার আর বাকি' }),
  ).toHaveCount(1);
  await expect(
    contents.locator('time[datetime="2026-11-16"]').first(),
  ).toContainText('১৬ নভেম্বর');
  await expect(archive).toBeHidden();
  await capture(page, info, 'bn-updates');
  const summary = contents.locator('summary');
  await expect(summary).toHaveText('পরিবর্তনের পুরো তালিকা (ইংরেজি)');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(archive).toBeVisible();
  await expect(archive).toHaveAttribute('lang', 'en');
  await expect(archive).toContainText('## [0.2.0] - 2026-11-16');
  await expect(archive).toContainText('M00: pnpm monorepo');
  await expect(archive.locator('a,script')).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(archive).toBeHidden();
  await contents
    .getByRole('link', { name: 'Mise-এ ফিরুন', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'আজ', exact: true }),
  ).toBeVisible();
  await page.goto('app/settings/business');
  await button(page, 'Use English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('app/whats-new');
  await expect(contents.getByRole('heading', { level: 1 })).toHaveText(
    'What’s new',
  );
  await expect(
    contents.getByRole('heading', { name: 'In preview', exact: true }),
  ).toBeVisible();
  await expect(
    contents
      .locator('li')
      .filter({ hasText: 'Record sales, orders and credit offline.' }),
  ).toHaveCount(1);
  await expect(
    contents.locator('time[datetime="2026-11-16"]').first(),
  ).toHaveText('16 November 2026');
  await expect(archive).toBeHidden();
  await capture(page, info, 'en-updates');
  await page.reload();
  await expect(
    contents.getByRole('link', { name: 'Back to Mise', exact: true }),
  ).toBeVisible();
  await expect(archive).toBeHidden();
});

test('English opens without parsing Bangla labels and the first offline switch uses the cached file', async ({ page, context }) => {
  await page.goto('app/?flags=banglaUi');
  const language = button(page, 'বাংলায় দেখুন');
  await expect(language).toBeVisible();
  const loaded = () => page.evaluate(() => performance.getEntriesByType('resource')
    .filter(entry => entry.name.includes('/assets/labels.bn-')).length);
  expect(await loaded()).toBe(0);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await language.click();
  await expect(page.getByRole('heading', {name:'শুরু করুন',exact:true})).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang','bn');
  expect(await loaded()).toBe(1);
});

test('a missing Bangla file leaves setup usable and preserves the choice for retry', async ({ browser, baseURL }) => {
  const context = await browser.newContext({baseURL,serviceWorkers:'block'});
  try {
    const page = await context.newPage();
    await page.goto('app/?flags=banglaUi');
    const language = button(page,'বাংলায় দেখুন');
    await expect(language).toBeVisible();
    const asset = '**/assets/labels.bn-*.json';
    await page.route(asset,route=>route.abort());
    await Promise.all([page.waitForEvent('requestfailed',r=>r.url().includes('/assets/labels.bn-')),language.click()]);
    await expect(page.getByRole('heading',{name:'Getting started',exact:true})).toBeVisible();
    await page.unroute(asset);
    await page.reload();
    await expect(page.getByRole('heading',{name:'শুরু করুন',exact:true})).toBeVisible();
  } finally { await context.close(); }
});
