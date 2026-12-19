import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { cash, controlled, flags, setup } from './helpers/pwa';

for (const [width,chunk,bn] of [
  [360,'ScreenProfileGuard',false], [360,'LocalApp',false],
  [390,'LocalApp',true], [768,'ScreenProfileGuard',true],
  [1024,'LocalApp',false], [1440,'ScreenProfileGuard',false],
] as const) {
  test('the saved counter survives a missing cached ' + chunk + ' module at ' + width + 'px', async ({ page, context }) => {
    await page.setViewportSize({width,height:810});
    // Disable the HTTP cache so only the actual worker cache can satisfy an offline request.
    await page.route('**/assets/**', route => route.continue());
    await flags(context);
    await setup(page);
    await controlled(page);
    await cash(page, '27.50');
    await page.goto(bn ? 'app/?flags=banglaUi' : 'app/');
    if (bn) await page.evaluate(() => {
      localStorage.setItem('mise.ui-language:' + location.pathname, 'bn');
    });
    const total = page.locator('[data-metric=sales] strong');
    await expect(total).toHaveText('৳27.50');

    // Evict exactly one real precached module in this isolated profile.
    // Keep the service worker running and IndexedDB intact.
    const removed = await page.evaluate(async prefix => {
      const names = await caches.keys();
      for (const name of names) {
        const cache = await caches.open(name);
        const key = (await cache.keys()).find(r => {
          const path = new URL(r.url).pathname;
          return path.includes('/assets/' + prefix + '-') && path.endsWith('.js');
        });
        if (key) return cache.delete(key);
      }
      return false;
    },chunk);
    expect(removed).toBe(true);
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByRole('heading',{name:bn ? 'Mise এই স্ক্রিনটি খুলতে পারেনি।' : 'Mise couldn’t open this screen.'})).toBeVisible();
      await expect(page.getByRole('alert')).toContainText(bn ? 'প্রয়োজনীয় একটি ফাইল' : 'Reconnect and reload');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(page.locator('html')).toHaveAttribute('lang',bn ? 'bn' : 'en');
      await page.screenshot({path:'qa/screens/m18-recovery-' + chunk + '-' + width + '.png'});
      expect((await new AxeBuilder({page}).analyze()).violations).toEqual([]);
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button',{name:bn ? 'আবার লোড করুন' : 'Reload',exact:true})).toBeFocused();
    } finally {
      await context.setOffline(false);
    }
    await page.keyboard.press('Enter');
    await expect(total).toHaveText('৳27.50');
    await context.setOffline(true);
    await page.reload();
    await expect(total).toHaveText('৳27.50');
  });
}
