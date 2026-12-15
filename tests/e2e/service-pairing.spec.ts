import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import jsQR from 'jsqr';
// @ts-expect-error The existing PNG verification dependency has no declarations.
import { PNG } from 'pngjs';
import {
  installDeviceUi,
  startDeviceUiService,
} from '../fixtures/install-device-ui.mjs';
import type { startDeviceUiService as ServiceFactory } from '../fixtures/device-ui-service';
import {
  newDeviceSecret,
  deviceVerification,
  deviceSecretHash,
} from '../../packages/core/device-access';
import { newInboxId } from '../../packages/core/inbox';

let server: Awaited<ReturnType<typeof ServiceFactory>>;
test.beforeAll(async () => {
  server = await startDeviceUiService();
});
test.beforeEach(async () => {
  await server.reset();
});
test.afterAll(async () => {
  await server?.close();
});

async function open(page: Page, role: 1 | 2, enabled = true) {
  const flags = '?flags=deviceAccess' + (enabled ? ',startService' : '');
  const config = server.config(role);
  await page.goto('app/' + flags);
  await installDeviceUi(page);
  await page.evaluate(
    (value) => window.miseDeviceUiTest.initialize(value),
    config,
  );
  await page.goto('app/settings/devices' + flags);
  await expect(
    page.getByRole('button', { name: 'Create pairing code', exact: true }),
  ).toBeEnabled();
  const panel = page.locator('.service-pairing');
  if (enabled)
    await panel.getByRole('button', { name: 'Manage devices' }).click();
  return { config, panel };
}
for (const width of [360, 390, 768, 1024, 1440]) {
  test(
    'compare a code, pair and revoke a real companion at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      const phone = width === 390 || width === 1024;
      const { config, panel } = await open(
        page,
        width === 360 || phone ? 2 : 1,
      );
      const button = (name: string) =>
        panel.getByRole('button', { name, exact: true });
      await expect(
        panel.getByText('Connect a device', { exact: true }),
      ).toBeVisible();
      if (phone)
        await panel.getByLabel('Device type').selectOption('order-phone');
      const source = phone ? 'WhatsApp' : 'Foodpanda';
      const create = button(phone ? 'Create phone QR' : 'Create PC code');
      await expect(create).toBeDisabled();
      await panel.getByLabel(source, { exact: true }).check();
      const custom = phone ? 'Dispatch phone' : 'Packing PC';
      await panel.getByLabel('Device name', { exact: true }).fill(custom);
      await create.click();
      const invitation = panel.locator('.service-invite');
      await expect(
        invitation.getByRole('heading', { name: custom }),
      ).toBeVisible();
      let code: string;
      if (phone) {
        const img = invitation.getByRole('img', {
          name: 'One-time order phone pairing code',
        });
        await expect(img).toBeVisible();
        const png = PNG.sync.read(
          Buffer.from((await img.getAttribute('src'))!.split(',')[1], 'base64'),
        );
        const decoded = jsQR(
          new Uint8ClampedArray(png.data),
          png.width,
          png.height,
        );
        expect(decoded).not.toBeNull();
        const value = JSON.parse(decoded!.data);
        expect(value).toEqual({
          v: 1,
          kind: 'order-phone',
          connection: {
            apiUrl: config.apiUrl,
            publishableKey: config.publishableKey,
          },
          code: expect.stringMatching(/^[0-9a-f]{64}$/),
        });
        code = value.code;
      } else {
        code = (await invitation
          .getByLabel('Shop PC pairing code')
          .textContent())!;
        expect(code).toMatch(/^\d{6}$/);
      }
      const id = newInboxId(),
        secret = newDeviceSecret();
      const claim = {
        action: 'pair-companion',
        id,
        kind: phone ? 'order-phone' : 'extension',
        code,
      };
      const visit = (body: unknown) =>
        fetch(config.apiUrl + '/functions/v1/device-access', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + secret,
            apikey: config.publishableKey,
          },
          body: JSON.stringify(body),
        });
      const pending = await visit(claim);
      expect(pending.status).toBe(200);
      expect((await pending.json()).state).toBe('waiting');
      const status = { action: 'companion', health: null };
      expect((await visit(status)).status).toBe(401);
      await button('Check requests').click();
      await expect(invitation).toContainText(
        deviceVerification(await deviceSecretHash(secret)),
      );
      expect(await panel.innerText()).not.toContain(secret);
      await expect(button('Approve device')).toBeDisabled();
      await invitation.getByRole('checkbox').check();
      await expect(button('Approve device')).toBeEnabled();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
      ).toBe(false);
      const audit = await new AxeBuilder({ page })
        .include('.service-pairing')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(audit.violations).toEqual([]);
      // Fit the full panel above the fixed navigation for the comparison.
      await page.setViewportSize({ width, height: 2400 });
      await panel.screenshot({
        path: 'qa/screens/m42-device-pairing-' + width + '.png',
      });
      await page.setViewportSize({ width, height: 1000 });
      await button('Approve device').click();
      await expect(invitation).toHaveCount(0);
      await expect(panel.locator('.device-list')).toContainText(custom);
      const receipt = await visit(claim);
      expect(await receipt.json()).toMatchObject({
        state: 'approved',
        id,
        sources: [phone ? 'whatsapp' : 'foodpanda'],
      });
      expect((await visit(status)).status).toBe(200);
      await button('Revoke').click();
      await button('Keep device').click();
      expect((await visit(status)).status).toBe(200);
      await button('Revoke').click();
      await button('Revoke access').click();
      await expect(button('Revoke')).toHaveCount(0);
      expect((await visit(status)).status).toBe(401);
      expect((await visit(claim)).status).toBe(401);
    },
  );
}
test('existing screen setup stays independent when the service preview is off', async ({
  page,
}) => {
  const { panel } = await open(page, 1, false);
  await expect(panel).toHaveCount(0);
});
