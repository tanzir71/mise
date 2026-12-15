import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  startCustomerLinkService,
  installCustomerLinks,
} from '../fixtures/install-customer-links.mjs';

let service: Awaited<ReturnType<typeof startCustomerLinkService>>;
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  service = await startCustomerLinkService({ liveStore: true });
});
test.beforeEach(async () => {
  await service.reset();
});
test.afterAll(async () => {
  await service?.close();
});

test('Live checks outlet access again before confirming an open undo', async ({
  page,
}) => {
  await page.goto('app/?flags=liveStore,activityLog');
  await installCustomerLinks(page);
  await page.evaluate(
    (v) => window.miseCustomerLinkTest.initialize(v),
    service.config(1),
  );
  await page.goto('app/live?flags=liveStore,activityLog');
  await page
    .getByRole('button', { name: 'Review activity', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('button', { name: 'Undo Updated order status', exact: true })
    .click();
  await service.liveRevoke();
  const confirm = dialog.getByRole('button', {
    name: 'Confirm undo',
    exact: true,
  });
  if (await confirm.isVisible()) await confirm.click();
  await expect(page.locator('.live-kpis')).toHaveCount(0, { timeout: 10000 });
  await expect(dialog).toHaveCount(0);
  await page.goto('app/operator');
  await expect(
    page.getByRole('heading', { name: 'Live activity' }),
  ).toBeVisible();
  await expect(
    page.getByText('Restored an order status', { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText('Updated order status', { exact: true }).first(),
  ).toBeVisible();
});

test('Live keeps a remote sale read only and reverses the locally verified order status', async ({
  page,
}, info) => {
  await service.liveSale('150');
  const before = await service.liveFacts();
  await page.goto('app/?flags=liveStore,activityLog');
  await installCustomerLinks(page);
  const config = service.config(1);
  await page.evaluate((v) => window.miseCustomerLinkTest.initialize(v), config);
  await page.goto('app/live?flags=liveStore,activityLog');
  await expect(page.locator('.live-kpis')).toBeVisible();
  const review = page.getByRole('button', {
    name: 'Review activity',
    exact: true,
  });
  for (const width of [1440, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 980 });
    if (!(await review.isVisible()))
      await page.locator('#live-activity .live-panel-toggle').click();
    await expect(review).toBeVisible();
    await review.click();
    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByText('Recorded sale', { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText('Not undoable', { exact: true }).first(),
    ).toBeVisible();
    const sale = dialog
      .getByRole('listitem')
      .filter({ hasText: 'Recorded sale' });
    await expect(sale.getByText('Not undoable', { exact: true })).toBeVisible();
    await expect(sale.getByRole('button')).toHaveCount(0);
    await expect(
      dialog.getByRole('button', {
        name: 'Undo Updated order status',
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    const check = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      check.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    await info.attach('live-' + width, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
  await review.click();
  const detail = page.getByRole('dialog');
  await detail
    .getByRole('button', { name: 'Undo Updated order status', exact: true })
    .click();
  await detail
    .getByRole('button', { name: 'Confirm undo', exact: true })
    .click();
  await expect(
    detail.getByText('Undone. Both actions are saved in history.'),
  ).toBeVisible();
  await expect(
    detail.getByRole('button', {
      name: 'Undo Updated order status',
      exact: true,
    }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto('app/operator');
  await expect(
    page.getByText('Restored an order status', { exact: true }),
  ).toBeVisible();
  expect(await service.liveFacts()).toEqual(before);
});
