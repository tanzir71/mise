import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  installDeviceUi,
  startDeviceUiService,
} from '../fixtures/install-device-ui.mjs';
import type { startDeviceUiService as Factory } from '../fixtures/device-ui-service';
import { newInboxId } from '../../packages/core/inbox';
import {
  newDeviceSecret,
  deviceSecretHash,
  deviceVerification,
} from '../../packages/core/device-access';
import {
  phoneAlertKey,
  type PhoneAlert,
} from '../../packages/core/phone-alert';

let service: Awaited<ReturnType<typeof Factory>>;
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  service = await startDeviceUiService();
});
test.beforeEach(async () => {
  await service.reset();
});
test.afterAll(async () => {
  await service?.close();
});
async function open(page: Page) {
  const config = service.config(1),
    { business, outlet, owner } = config.setup;
  const post = async (path: string, token: string, payload: unknown) => {
    const response = await fetch(config.apiUrl + path, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    expect(response.status).toBe(200);
    return response.json();
  };
  const manage = (choice: unknown) =>
    post('/rest/v1/rpc/manage_service_pairing', config.jwt, {
      p_outlet_id: outlet.id,
      p_expected: {
        v: 1,
        businessId: business.id,
        outletId: outlet.id,
        memberId: owner.id,
        role: 'owner',
      },
      p_choice: choice,
    });
  const id = newInboxId(),
    deviceId = newInboxId(),
    token = newDeviceSecret();
  const invitation = await manage({
    action: 'invite',
    kind: 'order-phone',
    id,
    eventId: newInboxId(),
    name: 'Shop phone',
    sources: ['bkash', 'whatsapp', 'calls'],
  });
  await post('/functions/v1/device-access', token, {
    action: 'pair-companion',
    id: deviceId,
    kind: 'order-phone',
    code: invitation.invitations[0].code,
  });
  await manage({
    action: 'approve',
    id,
    eventId: newInboxId(),
    requestId: deviceId,
    verification: deviceVerification(await deviceSecretHash(token)),
  });
  await page.goto('app/?flags=ownerTasks');
  await installDeviceUi(page);
  await page.evaluate(
    (value) => window.miseDeviceUiTest.initialize(value),
    config,
  );
  await page.goto('app/inbox?flags=ownerTasks');
  await expect(page.locator('.owner-task-caption').first()).toContainText(
    'Checked',
  );
  return async (alert: PhoneAlert) =>
    post('/functions/v1/captures', token, {
      v: 1,
      action: 'phone-notification',
      deviceId,
      key: await phoneAlertKey(alert),
      alert,
    });
}
async function checkLayout(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations
      .filter((v) => ['critical', 'serious'].includes(v.impact ?? ''))
      .map((v) => v.id),
  ).toEqual([]);
}
for (const width of [360, 390, 768, 1024, 1440]) {
  test(
    'review a phone payment and handle a missed call at ' + width + 'px',
    async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 950 });
      await service.walletReceipt();
      const send = await open(page);
      const at = Date.now();
      await send({
        app: 'whatsapp-business',
        at,
        title: 'Customer',
        text: '২ কেজি চাল',
      });
      await send({ app: 'dialer', at, title: 'Missed caller', text: '' });
      const wallet = {
        app: 'bkash' as const,
        at: Date.now(),
        title: 'bKash',
        text: 'You have received Tk 910.00. TrxID SHOP123.',
      };
      service.loseNext('capture');
      await expect(send(wallet)).rejects.toThrow();
      expect((await send(wallet)).state).toBe('existing');
      const cards = page.locator('.owner-task-card'),
        payment = cards.filter({ hasText: 'Review bKash payment' });
      await expect(payment).toBeVisible({ timeout: 9500 });
      const elapsed = Date.now() - wallet.at;
      expect(elapsed).toBeLessThan(10000);
      testInfo.annotations.push({
        type: 'local-inbox-ms',
        description: String(elapsed),
      });
      await expect(cards).toHaveCount(3);
      await expect(
        cards.filter({ hasText: 'Review WhatsApp order' }),
      ).toContainText('২ কেজি চাল');
      const callback = cards.filter({ hasText: 'Call back' });
      await expect(callback).toContainText('Missed caller');
      await expect(callback).toContainText('Shop phone');
      await checkLayout(page);
      await payment
        .getByRole('button', { name: 'Review payment source', exact: true })
        .click();
      await expect(
        page.getByText('Checked source', { exact: false }),
      ).toBeVisible();
      await expect(page.getByText(wallet.text, { exact: true })).toBeVisible();
      await page
        .getByRole('button', { name: 'Check recorded receipts', exact: true })
        .click();
      await page
        .getByRole('button', { name: /^Review receipt / })
        .first()
        .click();
      const dialog = page.getByRole('dialog', {
        name: 'Confirm recorded receipt',
      });
      await expect(
        dialog.getByRole('button', { name: 'Confirm match', exact: true }),
      ).toBeDisabled();
      await checkLayout(page);
      await page.keyboard.press('Escape');
      await page
        .getByRole('link', { name: 'Back to Inbox', exact: true })
        .click();
      await callback
        .getByRole('button', { name: 'It’s fixed', exact: true })
        .click();
      await expect(callback).toHaveCount(0);
      await page.getByRole('button', { name: 'Resolved', exact: true }).click();
      await callback
        .getByRole('button', { name: 'Undo last choice', exact: true })
        .click();
      await expect(callback).toHaveCount(0);
    },
  );
}
