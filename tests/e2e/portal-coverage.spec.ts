import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  startCustomerLinkService,
  installCustomerLinks,
} from '../fixtures/install-customer-links.mjs';
let server: Awaited<ReturnType<typeof startCustomerLinkService>>;
test.beforeAll(async () => {
  server = await startCustomerLinkService({
    startService: true,
    liveStore: true,
    ownerTasks: true,
  });
});
test.beforeEach(async () => {
  await server.reset();
});
test.afterAll(async () => {
  await server?.close();
});
const flags = '?flags=startService,liveStore,ownerTasks';
for (const width of [360, 390, 768, 1024, 1440]) {
  test(
    'queue and Live require complete portal checks and offer draft review at ' +
      width +
      'px',
    async ({ page, context }) => {
      await page.setViewportSize({ width, height: 1000 });
      const { pc } = await server.serviceDesk().enroll();
      await page.goto('app/' + flags);
      await installCustomerLinks(page);
      await page.evaluate(
        (v) => window.miseCustomerLinkTest.initialize(v),
        server.config(width === 390 ? 2 : 1),
      );
      await page.goto('app/start' + flags);
      await page
        .getByRole('button', { name: 'Start service', exact: true })
        .click();
      await expect(page.locator('.service-command')).toContainText('Opening…');
      await pc.check('foodpanda');
      await pc.report();
      await page.goto('app/orders' + flags);
      const banner = page.locator('.portal-coverage');
      await expect(banner).toContainText('Portal check incomplete');
      await pc.check('pathao');
      await pc.report();
      for (const path of ['orders', 'live']) {
        await page.goto('app/' + path + flags);
        await expect(banner).toContainText(
          /Nothing missed.*Checked \d{1,2}:\d{2} (am|pm)/,
        );
        await page.evaluate(() => document.fonts.ready.then(() => true));
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        expect(
          (
            await new AxeBuilder({ page })
              .include('.portal-coverage')
              .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
              .analyze()
          ).violations,
        ).toEqual([]);
        await page.screenshot({
          path: 'qa/screens/m44-' + path + '-' + width + '.png',
          fullPage: true,
        });
      }
      await context.setOffline(true);
      await expect(banner).toHaveCount(0);
      await context.setOffline(false);
      const draft = await pc.check('foodpanda', true);
      await pc.report();
      await page.goto('app/orders' + flags);
      await expect(banner).toContainText('One missing order added as a draft');
      await expect(
        banner.getByRole('link', { name: 'Sync to review' }),
      ).toHaveAttribute('href', /\/settings\/sync$/);
      await expect(
        banner.getByRole('link', { name: 'Review draft' }),
      ).toHaveCount(0);
      // The browser starts with only the original order. Install the exact
      // server draft to exercise the transition once the local row arrives.
      const next = server.config(width === 390 ? 2 : 1);
      next.records.order = draft!;
      await installCustomerLinks(page);
      await page.evaluate(
        (v) => window.miseCustomerLinkTest.initialize(v),
        next,
      );
      await expect(
        banner.getByRole('link', { name: 'Review draft' }),
      ).toHaveAttribute('href', /\/orders\/[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
      await expect(banner).not.toContainText('Nothing missed');
      await page.screenshot({
        path: 'qa/screens/m44-review-' + width + '.png',
        fullPage: true,
      });
      await banner.getByRole('link', { name: 'Review draft' }).click();
      await expect(page.locator('.order-detail-heading')).toContainText(
        'Foodpanda #FP-204',
      );
      await page.goto('app/inbox' + flags);
      await expect(
        page
          .locator('.owner-task-card')
          .filter({ hasText: 'Review recovered order' }),
      ).toHaveCount(1);
    },
  );
}
