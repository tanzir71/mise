import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  startCustomerLinkService,
  installCustomerLinks,
} from '../fixtures/install-customer-links.mjs';
let service: Awaited<ReturnType<typeof startCustomerLinkService>>;
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  service = await startCustomerLinkService({ staffTeam: true });
});
test.beforeEach(async () => {
  await service.reset();
});
test.afterAll(async () => {
  await service?.close();
});
async function open(page: Page, enabled = true) {
  const flags =
    '?flags=staffTeam,cloudSetup,handOffs' + (enabled ? ',staffGroup' : '');
  await page.goto('app/' + flags);
  await installCustomerLinks(page);
  await page.evaluate(
    (config) => window.miseCustomerLinkTest.initialize(config),
    service.config(),
  );
  await page.goto('app/team/group' + flags);
}
async function check(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const violations = (
    await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze()
  ).violations;
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
    [],
  );
}
for (const width of [360, 390, 768, 1024, 1440])
  test(
    'group reports fit ' + width + 'px and require a manager decision',
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 1000 });
      await service.groupScene();
      await open(page);
      await expect(page.getByText(/3 waiting for review/)).toBeVisible();
      const confirm = page.getByRole('button', {
        name: 'Confirm Karim · Arrived at the shop',
      });
      await expect(confirm).toBeEnabled();
      expect(
        (await page.locator('.group-overview').boundingBox())!.height,
      ).toBeLessThan(190);
      const before = await service.staffCounts();
      expect(before.checkIns).toBe(0);
      await check(page);
      // Give the fixed mobile navigation its place at the end of the
      // full-page capture, then exercise the buttons at the original height.
      const height = await page.evaluate(
        () => document.documentElement.scrollHeight,
      );
      if (height > 1000) await page.setViewportSize({ width, height });
      await info.attach('staff-group', {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      });
      if (height > 1000) await page.setViewportSize({ width, height: 1000 });
      await confirm.click();
      await expect(page.getByText(/2 waiting for review/)).toBeVisible();
      expect((await service.staffCounts()).checkIns).toBe(1);
      await page
        .getByRole('button', { name: 'Confirm Rafiq · Chicken is running low' })
        .click();
      await expect(page.getByText(/1 waiting for review/)).toBeVisible();
      await page
        .getByRole('button', { name: 'Dismiss Jamal · 15 min late' })
        .click();
      await expect(page.getByText(/0 waiting for review/)).toBeVisible();
      await expect(
        page
          .locator('.group-recent .status-word')
          .filter({ hasText: 'Stock check added to Inbox' }),
      ).toBeVisible();
      await expect(
        page
          .locator('.group-recent .status-word')
          .filter({ hasText: 'Dismissed' }),
      ).toBeVisible();
      await page.getByRole('link', { name: 'On duty', exact: true }).click();
      await expect(page.getByText(/the staff group/).first()).toBeVisible();
    },
  );
test('an owner chooses the group, recovers a lost receipt, and can stop capture', async ({
  page,
}) => {
  await open(page);
  await page.getByRole('button', { name: 'Set up group' }).click();
  await page.getByLabel('Group name').fill('Shorshe Team');
  await page.getByRole('button', { name: 'Save group' }).click();
  await expect(page.getByText('Shorshe Team', { exact: true })).toBeVisible();
  await service.groupScene(false);
  await page.getByRole('button', { name: 'Refresh reports' }).click();
  await expect(page.getByText(/3 waiting for review/)).toBeVisible();
  service.loseNext('manage_staff_group');
  await page
    .getByRole('button', { name: 'Confirm Karim · Arrived at the shop' })
    .click();
  await page.getByRole('button', { name: 'Retry same decision' }).click();
  await expect(page.getByText(/2 waiting for review/)).toBeVisible();
  expect((await service.staffCounts()).checkIns).toBe(1);
  await page.getByRole('button', { name: 'Change group' }).click();
  await page.getByRole('button', { name: 'Stop group capture' }).click();
  await expect(page.getByText('Group capture is off.')).toBeVisible();
  await expect(
    page.getByRole('button', {
      name: 'Confirm Rafiq · Chicken is running low',
    }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Set up group' }).click();
  await page.getByLabel('Group name').fill('Different group');
  await page.getByRole('button', { name: 'Save group' }).click();
  await expect(
    page.getByText('Different group', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', {
      name: 'Confirm Rafiq · Chicken is running low',
    }),
  ).toBeDisabled();
  await expect(page.getByText(/Previous group/)).toHaveCount(2);
});
test('membership requires the chosen number and an explicit group switch', async ({
  page,
}) => {
  await open(page);
  await page.getByRole('link', { name: 'Members', exact: true }).click();
  await page.getByRole('button', { name: 'Add member', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add member', exact: true });
  await dialog.getByLabel('Name', { exact: true }).fill('Afia Khan');
  const setting = dialog.getByRole('switch', {
    name: 'Message in the staff group',
  });
  await expect(setting).not.toBeChecked();
  await setting.click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(
    dialog.getByText(/Enter this member’s WhatsApp number/),
  ).toBeVisible();
  await dialog
    .getByLabel('Phone for contact and reminders')
    .fill('+8801700000099');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByText('Afia Khan', { exact: true }).first(),
  ).toBeVisible();
});
test('HandOff keeps the Bangla reminder editable until a person marks it sent', async ({
  page,
}) => {
  await service.groupScene();
  await open(page);
  await page.getByRole('button', { name: 'Draft in Bangla' }).click();
  const dialog = page.getByRole('dialog', {
    name: 'Reminder for Shorshe Team',
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Message preview')).toHaveValue(/আমি এসেছি/);
  await expect(dialog.getByLabel('Message preview')).toBeEditable();
  await expect(
    dialog.getByRole('button', { name: /Copy/ }).first(),
  ).toBeEnabled();
  await dialog.getByRole('button', { name: 'I sent it' }).click();
  await expect(dialog).toBeHidden();
  expect((await service.staffCounts()).checkIns).toBe(0);
  await expect(page.getByText(/3 waiting for review/)).toBeVisible();
});
test('the group preview stays off by default', async ({ page }) => {
  let requests = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/manage_staff_group')) requests++;
  });
  await open(page, false);
  await expect(
    page.getByRole('heading', { name: 'On duty now' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Staff group' })).toHaveCount(0);
  expect(requests).toBe(0);
});
