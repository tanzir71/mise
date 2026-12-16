import { test, expect, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const regions = [
  [
    'BD',
    'Bangladesh',
    '01712345482',
    '+8801712345482',
    'BDT',
    '৳1,84,300',
    'bKash',
    'foodpanda',
    'Asia/Dhaka',
    'bn',
    'Bangla QR',
  ],
  [
    'ID',
    'Indonesia',
    '081234567890',
    '+6281234567890',
    'IDR',
    'Rp1.843.000',
    'GoPay',
    'GrabFood',
    'Asia/Makassar',
    'id',
    'QRIS',
  ],
  [
    'IN',
    'India',
    '९८७६५४३२१०',
    '+919876543210',
    'INR',
    '₹1,84,300',
    'UPI',
    'Swiggy',
    'Asia/Kolkata',
    'hi',
    'UPI QR',
  ],
  [
    'KE',
    'Kenya',
    '0712345678',
    '+254712345678',
    'KES',
    'KSh184,300',
    'M-Pesa',
    'Glovo',
    'Africa/Nairobi',
    'sw',
    'Lipa na M-Pesa till',
  ],
  [
    'OTHER',
    'Other',
    '+14155552671',
    '+14155552671',
    'USD',
    '$1,843',
    'Cash',
    '',
    'UTC',
    'en',
    'Payment QR',
  ],
] as const;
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
for (const [
  code,
  country,
  local,
  phone,
  currency,
  example,
  wallet,
  delivery,
  timezone,
  lang,
  qr,
] of regions) {
  test.describe(country, () => {
    test.use({ timezoneId: timezone });
    test(
      'preserves market choices, formats and details offline for ' + country,
      async ({ page, context }, info) => {
        test.setTimeout(60000);
        const press = (name: string) =>
          page.getByRole('button', { name, exact: true }).click();
        const field = (name: string) => page.getByLabel(name, { exact: true });
        await page.goto('app/');
        await page.getByRole('radio', { name: /^Restaurant/ }).check();
        await press('Continue');
        const choice = page.getByRole('radio', {
          name: new RegExp('^' + country + '\\b'),
        });
        await expect(choice).toBeChecked();
        const card = page
          .locator('.market-identity')
          .filter({ hasText: country });
        await expect(card).toContainText(example);
        await expect(card).toContainText(wallet);
        if (delivery) await expect(card).toContainText(delivery);
        if (code === 'BD') await capture(page, info, 'markets');
        await choice.check();
        await press('Continue');
        await field('Shop name').fill('Sample kitchen');
        await field('Phone number').fill(local);
        await press('Open Mise');
        await expect(
          page.getByRole('heading', { name: 'Today', exact: true }),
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
        await page.reload();
        await expect(field('Phone number')).toHaveValue(phone);
        await expect(field('Timezone')).toHaveValue(timezone);
        await expect(
          page.getByRole('combobox', { name: 'Currency', exact: true }),
        ).toHaveValue(currency);
        const guide = page.locator('details.market-guide');
        await guide.locator('summary').click();
        await expect(guide).toContainText(qr);
        await expect(guide).toContainText(wallet);
        await expect(guide.locator('dd[lang="' + lang + '"]')).toHaveCount(2);
        if (code === 'IN' || code === 'BD') {
          const family = code === 'IN' ? 'Hind' : 'Hind Siliguri';
          expect(
            await guide
              .locator('dd[lang]')
              .first()
              .evaluate(async (el, font) => {
                const fonts = await document.fonts.load(
                  '400 16px "' + font + '"',
                  el.textContent ?? '',
                );
                return (
                  fonts.length > 0 && fonts.every((f) => f.status === 'loaded')
                );
              }, family),
          ).toBe(true);
        }
        if (code === 'IN') await capture(page, info, 'market-details');
        if (code === 'OTHER') {
          await expect(guide).not.toContainText('M-Pesa');
          await expect(guide).toContainText('Scan to order');
        }
      },
    );
  });
}
