import { expect, test } from '@playwright/test';
import {
  installKitchenUi,
  startKitchenUiService,
} from '../fixtures/install-kitchen-ui.mjs';
import type { startKitchenUiService as Factory } from '../fixtures/kitchen-ui-service';

test('the paired kitchen reviews matching prep copies and revocation hides them', async ({
  page,
}) => {
  const service: Awaited<ReturnType<typeof Factory>> =
    await startKitchenUiService();
  try {
    const { screen } = await service.prepare();
    await page.goto('app/screen/kitchen?flags=kitchenScreen,planning');
    await installKitchenUi(page);
    await page.evaluate(
      (screen) => window.miseKitchenUiTest.initialize(screen),
      screen,
    );
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'A-2041', exact: true }),
    ).toBeVisible();
    const list = page.locator('.kitchen-prep');
    await list.locator('summary').click();
    const upload = (outletId: string) =>
      list
        .getByLabel('Prep file')
        .setInputFiles({
          name: 'prep.json',
          mimeType: 'application/json',
          buffer: Buffer.from(
            JSON.stringify({
              v: 1,
              businessId: screen.credential.device.businessId,
              outletId,
              day: new Date().toISOString().slice(0, 10),
              timezone: 'UTC',
              publishedAt: Date.now(),
              lines: [{ name: 'Kacchi', unit: 'portions', quantity: 15 }],
            }),
          ),
        });
    await upload('other');
    await expect(list.getByRole('alert')).toContainText('valid Mise prep file');
    await upload(screen.credential.device.outletId);
    await list.getByRole('button', { name: 'Use this prep list' }).click();
    await expect(list).toContainText('Imported copy');
    await expect(list).toContainText('15 portions');
    await page.reload();
    await page.locator('.kitchen-prep summary').click();
    await expect(list).toContainText('Kacchi');
    await service.denyOrderRead();
    await page.getByRole('button', { name: 'Check now', exact: true }).click();
    await expect(list).toHaveCount(0);
  } finally {
    await service.close();
  }
});
