import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  installCustomerLinks,
  startCustomerLinkService,
} from '../fixtures/install-customer-links.mjs';

let server: Awaited<ReturnType<typeof startCustomerLinkService>>;
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  server = await startCustomerLinkService({ startService: true });
});
test.beforeEach(async () => {
  await server.reset();
});
test.afterAll(async () => {
  await server?.close();
});
async function open(page: Page, role: 1 | 2 = 1, enabled = true) {
  const flags = enabled ? '?flags=startService' : '';
  await page.goto('app/' + flags);
  await installCustomerLinks(page);
  await page.evaluate(
    (config) => window.miseCustomerLinkTest.initialize(config),
    server.config(role),
  );
  await page.goto('app/' + (enabled ? 'start' : 'more') + flags);
  if (enabled)
    await expect(
      page.getByRole('heading', { name: 'Start service', exact: true }),
    ).toBeVisible();
}
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
for (const width of [360, 390, 768, 1024, 1440])
  test(
    'real reports, start and a sign-in task fit ' + width + 'px and meet AA',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async () => {
              throw new DOMException('Unavailable', 'NotAllowedError');
            },
          },
        }),
      );
      const desk = server.serviceDesk(),
        { pc, phone } = await desk.enroll();
      await pc.report(true);
      await phone.report();
      await open(page, width === 390 ? 2 : 1);
      const rows = page.locator('.service-row');
      await expect(rows).toHaveCount(8);
      await expect(page.locator('.service-ok')).toHaveCount(7);
      await expect(page.locator('.service-task')).toHaveCount(1);
      await expect(page.locator('.service-task h2')).toContainText(
        'Pathao Food on Shop PC',
      );
      if (width < 1024) {
        await expect(
          page.getByRole('progressbar', { name: 'Ready checks' }),
        ).toHaveAttribute('value', '7');
        const start = await button(page, 'Start service').boundingBox();
        const header = await page.locator('.service-header').boundingBox();
        expect(start!.width).toBeGreaterThanOrEqual(header!.width - 8);
      } else {
        const devices = await page.locator('.service-devices').boundingBox();
        const phoneHelp = await page.locator('.service-fallback').boundingBox();
        const channels = await page.locator('.service-channels').boundingBox();
        expect(phoneHelp!.x).toBe(devices!.x);
        expect(phoneHelp!.y).toBeGreaterThan(devices!.y + devices!.height);
        expect(phoneHelp!.y + phoneHelp!.height).toBeCloseTo(
          channels!.y + channels!.height,
          0,
        );
      }
      await expect(page.locator('.service-desk')).not.toContainText(
        'PRIVATE CUSTOMER',
      );
      await page.evaluate(() => document.fonts.ready.then(() => true));
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
      ).toBe(false);
      expect(
        await page
          .locator('.service-desk button:visible')
          .evaluateAll((list) =>
            list.every((el) => el.getBoundingClientRect().height >= 44),
          ),
      ).toBe(true);
      const audit = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(audit.violations).toEqual([]);
      // Keep the fixed navigation outside the full checklist comparison.
      await page.setViewportSize({ width, height: 2000 });
      await page.locator('.service-desk').screenshot({
        path: 'qa/screens/m42-service-desk-' + width + '.png',
      });
      await page.setViewportSize({ width, height: 1000 });
      await button(page, 'Ask the desk').click();
      await button(page, 'Copy').click();
      await expect(page.locator('.service-task')).toContainText(
        'Select and copy',
      );
      await button(page, 'I sent it').click();
      await expect(page.locator('.service-ok')).toHaveCount(7);
      await button(page, 'Remind me in 10 min').click();
      await expect(button(page, 'Cancel reminder')).toBeVisible();
      await button(page, 'Start service').click();
      await expect(page.locator('.service-command')).toContainText('Opening…');
      await expect(page.locator('.service-ok')).toHaveCount(0);
      const command = (await pc.poll()).command;
      expect(command?.action).toBe('open-tabs');
      expect((await phone.poll()).command).toMatchObject({
        id: command!.id,
        action: 'report',
      });
      await pc.report();
      await phone.report();
      await button(page, 'Refresh').click();
      await expect(page.locator('.service-ok')).toHaveCount(8);
      await expect(page.locator('.service-task')).toHaveCount(0);
      expect(await desk.starts()).toHaveLength(1);
      await pc.revoke();
      await button(page, 'Refresh').click();
      await expect(rows).toHaveCount(5);
      await expect(page.locator('.service-desk')).not.toContainText(
        'Pathao Food',
      );
    },
  );
test('never starts on a poll, a lost reply or a reconnect, and never leaves green checks offline', async ({
  page,
  context,
}) => {
  const desk = server.serviceDesk(),
    { pc, phone } = await desk.enroll();
  await pc.report();
  await phone.report();
  await open(page);
  await expect(page.locator('.service-ok')).toHaveCount(8);
  expect(await desk.starts()).toHaveLength(0);
  server.loseNext('start_service');
  await button(page, 'Start service').click();
  await expect(page.locator('.service-desk')).toContainText(
    /Start unconfirmed|Opening…/,
  );
  expect(await desk.starts()).toHaveLength(1);
  await button(page, 'Refresh').click();
  await expect(page.locator('.service-command')).toContainText('Opening…');
  await pc.report();
  await phone.report();
  await button(page, 'Refresh').click();
  await expect(page.locator('.service-ok')).toHaveCount(8);
  await context.setOffline(true);
  await expect(page.locator('.service-ok')).toHaveCount(0);
  await expect(page.locator('.service-desk')).toContainText('Reconnect');
  await expect(button(page, 'Start service')).toHaveCount(0);
  await context.setOffline(false);
  await expect(page.locator('.service-ok')).toHaveCount(8);
  expect(
    server.calls.filter((c) => c.path.endsWith('/start_service')),
  ).toHaveLength(1);
  expect(await desk.starts()).toHaveLength(1);
});
test('an empty desk keeps capture usable without inventing a paired phone or starting a service', async ({
  page,
}) => {
  await open(page);
  await expect(
    page.getByRole('heading', { name: 'No devices paired yet' }),
  ).toBeVisible();
  await expect(button(page, 'Start service')).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'Manage devices', exact: true }),
  ).toHaveAttribute('href', /\/app\/settings\/devices$/);
  await button(page, 'Listen on this phone').click();
  await expect(page.locator('.service-phone-help')).toContainText(
    'This browser can’t read',
  );
  await page.getByRole('link', { name: 'Save an order by hand' }).click();
  await page.getByLabel('Shared text').fill('Two plates of rice for pickup');
  await button(page, 'Save to Inbox').click();
  const source = page.getByRole('region', { name: 'Shared source' });
  await expect(
    source.getByText('Two plates of rice for pickup', { exact: true }),
  ).toBeVisible();
  expect(await server.serviceDesk().starts()).toHaveLength(0);
});
test('Start service stays off by default and makes no device requests from an ordinary shop', async ({
  page,
}) => {
  await open(page, 1, false);
  await expect(
    page.getByRole('heading', { name: 'More', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /Start service/ })).toHaveCount(
    0,
  );
  await page.goto('app/start');
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.locator('.service-desk')).toHaveCount(0);
  expect(
    server.calls.filter(
      (c) =>
        c.path.endsWith('/service_snapshot') ||
        c.path.endsWith('/start_service'),
    ),
  ).toEqual([]);
});
