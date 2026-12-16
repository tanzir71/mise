import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  startCustomerLinkService,
  installCustomerLinks,
} from '../fixtures/install-customer-links.mjs';

let service: Awaited<ReturnType<typeof startCustomerLinkService>>;
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  service = await startCustomerLinkService({
    ownerTasks: true,
    liveStore: true,
  });
});
test.beforeEach(async () => {
  await service.reset();
});
test.afterAll(async () => {
  await service?.close();
});
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
async function open(page: Page, role: 1 | 2 = 1) {
  await page.goto('app/?flags=operatorControl');
  await installCustomerLinks(page);
  await page.evaluate(
    (v) => window.miseCustomerLinkTest.initialize(v),
    service.config(role),
  );
  await page.goto('app/operator?flags=operatorControl');
  await expect(button(page, 'Resume agent')).toBeVisible();
}
async function enable(page: Page) {
  await button(page, 'Resume agent').click();
  await expect(button(page, 'Pause agent')).toBeEnabled();
  await page
    .getByRole('group', { name: 'Reply to guests' })
    .getByRole('button', { name: 'Ask' })
    .click();
  await page
    .getByRole('group', { name: 'New orders from chats' })
    .getByRole('button', { name: 'Alone' })
    .click();
  await page
    .getByRole('group', { name: 'Book riders and couriers' })
    .getByRole('button', { name: 'Ask' })
    .click();
  for (const label of [
    'Confirm and update orders',
    'Update stock counts',
    'Match recorded payments',
  ]) {
    const group = page.getByRole('group', { name: label });
    await expect(group.getByRole('button', { name: 'Watch' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await group.getByRole('button', { name: 'Ask' }).click();
  }
  await page.getByLabel('Per action (BDT)').fill('5000');
  await page.getByLabel('Refund per order (BDT)').fill('500');
  await page.getByLabel('Discount up to (%)').fill('10');
  await button(page, 'Save permissions').click();
  await expect(button(page, 'Save permissions')).toBeEnabled();
  await expect(page.getByText('Permissions saved.')).toBeVisible();
}
test('saves outlet limits, presents one chat in Inbox and withdraws it on takeover', async ({
  page,
}, info) => {
  await open(page);
  await enable(page);
  await expect(service.operatorChat()).resolves.toMatchObject({
    state: 'waiting',
  });
  await page.reload();
  await expect(page.getByText('Chat · Sadia · Messenger')).toBeVisible();
  await expect(page.getByLabel('Refund per order (BDT)')).toHaveValue('500');
  await expect(
    page
      .getByRole('group', { name: 'Reply to guests' })
      .getByRole('button', { name: 'Ask' }),
  ).toHaveAttribute('aria-pressed', 'true');
  for (const label of [
    'Confirm and update orders',
    'Update stock counts',
    'Match recorded payments',
  ])
    await expect(
      page
        .getByRole('group', { name: label })
        .getByRole('button', { name: 'Ask' }),
    ).toHaveAttribute('aria-pressed', 'true');
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 850 : 1050 });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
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
    await info.attach('operator-permissions-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
  await page.getByRole('link', { name: 'Open Inbox' }).click();
  const card = page
    .locator('.owner-task-card')
    .filter({ hasText: 'Allow operator' });
  await expect(card).toContainText('Your order is ready for collection.');
  await expect(
    card.getByRole('button', { name: 'No', exact: true }),
  ).toBeVisible();
  await card.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.goto('app/operator');
  await expect(page.locator('.op-presence')).toContainText('Ready');
  await button(page, 'Take over').click();
  await expect(page.locator('.op-presence')).toContainText(
    'A person took over',
  );
  await expect(button(page, 'Take over now')).toBeDisabled();
  await expect(button(page, 'Pause agent')).toBeEnabled();
  await button(page, 'Pause agent').click();
  await expect(button(page, 'Resume agent')).toBeVisible();
  expect(service.calls.some((c) => c.path.includes('/otp'))).toBe(false);
});
test('an order shows who holds it and lets a person take over directly', async ({
  page,
}) => {
  await open(page);
  await enable(page);
  await expect(service.operatorOrder()).resolves.toMatchObject({
    state: 'waiting',
  });
  await page.goto('app/orders/' + service.config(1).records.order.id);
  const held = page.getByRole('region', { name: 'Who’s handling' });
  await expect(held).toContainText('Member 106 · Waiting for you');
  await held.getByRole('button', { name: 'Take over' }).click();
  await expect(held).toContainText('A person took over');
  await page.goto('app/inbox');
  await expect(page.locator('.owner-task-caption').first()).toContainText(
    'Checked',
  );
  await expect(
    page.locator('.owner-task-card').filter({ hasText: 'Allow operator' }),
  ).toHaveCount(0);
});
test('manager loses control on access removal, with local history still available', async ({
  page,
}) => {
  await open(page, 2);
  await enable(page);
  await service.ownerTaskRevoke(2);
  await button(page, 'Refresh').click();
  await expect(button(page, 'Save permissions')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Live activity' }),
  ).toBeVisible();
});
test('an offline installation cannot queue or silently apply permission changes', async ({
  page,
  context,
}) => {
  await open(page);
  await context.setOffline(true);
  await expect(button(page, 'Save permissions')).toHaveCount(0);
  await expect(
    page.getByText(/Offline. Reconnect to check permissions/),
  ).toBeVisible();
  await context.setOffline(false);
  await expect(button(page, 'Resume agent')).toBeVisible();
});
