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
