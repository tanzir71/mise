import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { resolve } from 'node:path';
import {
  startCustomerLinkService,
  installCustomerLinks,
} from '../fixtures/install-customer-links.mjs';

let service: Awaited<ReturnType<typeof startCustomerLinkService>>;
const photo = resolve('tests/fixtures/ocr/invoice-01.png');
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  service = await startCustomerLinkService({ vision: true });
});
test.beforeEach(async () => {
  await service.reset();
});
test.afterAll(async () => {
  await service?.close();
});
const paid = (page: Page) =>
  page.getByRole('button', { name: /Send image for/ });
const cost = (page: Page) =>
  page.getByRole('button', { name: 'Check cost', exact: true });
const editor = (page: Page) =>
  page.getByRole('textbox', { name: 'Editable image text', exact: true });
async function open(page: Page, mode = 'screenshot', flag = true) {
  const flags = '?flags=ocr,cloudSetup' + (flag ? ',visionRead' : '');
  await page.goto('app/' + flags);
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
  await installCustomerLinks(page);
  await page.evaluate(
    (config) => window.miseCustomerLinkTest.initialize(config),
    service.config(),
  );
  await page.goto('app/inbox/capture/' + mode + flags);
  await page.getByLabel('Choose image', { exact: true }).setInputFiles(photo);
  await page
    .getByRole('button', { name: 'Save image and read', exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp('/inbox/.+/image/.+/' + mode));
  // Open the stored source without the initial capture's auto-read history state.
  await page.goto(page.url().split('?')[0] + flags);
  await expect(
    page.getByRole('button', { name: 'Read on this device', exact: true }),
  ).toBeVisible();
}
async function check(page: Page) {
  await cost(page).click();
  await expect(paid(page)).toBeVisible();
  await expect(page.getByText(/full original image/)).toContainText(
    'Test reader',
  );
}
test('only one explicit confirmation shares an image and the result stays editable', async ({
  page,
}) => {
  const bodies: number[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/vision-read') && request.method() === 'POST')
      bodies.push(request.postDataBuffer()?.length ?? 0);
  });
  await open(page);
  expect(bodies).toEqual([]);
  await check(page);
  expect(bodies).toEqual([0]);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(service.vision!.providerCalls()).toHaveLength(0);
  await check(page);
  await paid(page).click();
  await expect(editor(page)).toHaveValue('চাল 2 kg\nOil 3 L');
  await expect(
    page.getByRole('region', { name: 'Online image reader' }),
  ).toHaveCount(1);
  await expect(
    page
      .locator('.capture-text-editor')
      .getByText('Handwriting unclear, check', { exact: true }),
  ).toBeVisible();
  await editor(page).fill('Checked by hand');
  expect(service.vision!.providerCalls()).toHaveLength(1);
  expect(bodies).toHaveLength(3);
  expect(bodies[2]).toBeGreaterThan(1000);
  await check(page);
  await expect(page.getByText(/successful read replaces/)).toBeVisible();
  service.vision!.reply(() =>
    Response.json({ error: 'unavailable' }, { status: 503 }),
  );
  await paid(page).click();
  await expect(page.getByText(/current draft is unchanged/)).toBeVisible();
  await expect(editor(page)).toHaveValue('Checked by hand');
  await cost(page).click();
  await expect(page.getByText(/too little left/)).toBeVisible();
  await expect(paid(page)).toHaveCount(0);
  expect(service.vision!.providerCalls()).toHaveLength(2);
});
test('when the online provider fails a fresh image is read locally without a second charge', async ({
  page,
}) => {
  await open(page);
  await check(page);
  service.vision!.reply(() =>
    Response.json({ error: 'unavailable' }, { status: 503 }),
  );
  await paid(page).click();
  await expect(page.getByText(/Using the on-device reader/)).toBeVisible();
  await expect(editor(page)).toHaveValue(/Oil/i, { timeout: 45000 });
  expect(service.vision!.providerCalls()).toHaveLength(1);
});
test('the flag stays off and offline manual entry works without the online reader', async ({
  page,
  context,
}) => {
  let sent = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/vision-read')) sent++;
  });
  await open(page, 'list', false);
  await expect(cost(page)).toHaveCount(0);
  await context.setOffline(true);
  try {
    await page.getByRole('button', { name: 'Enter by hand' }).click();
    await editor(page).fill('Rice 1 kg');
    await expect(editor(page)).toHaveValue('Rice 1 kg');
  } finally {
    await context.setOffline(false);
  }
  expect(sent).toBe(0);
});
test('no provider runs after a connection change', async ({ page }) => {
  await open(page, 'prescription');
  await check(page);
  await page.evaluate(() => localStorage.clear());
  await paid(page).click();
  await expect(page.getByText(/Online reading failed/)).toBeVisible();
  expect(service.vision!.providerCalls()).toHaveLength(0);
  await page.getByRole('button', { name: /enter by hand/i }).click();
  await expect(editor(page)).toBeVisible();
});
test('online prescription text still needs a separate confirmation for every final line', async ({
  page,
}) => {
  await open(page, 'prescription');
  service.vision!.reply(() =>
    Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: '1 strip Example A\n1 strip Example B',
          },
        },
      ],
    }),
  );
  await check(page);
  await paid(page).click();
  await expect(editor(page)).toHaveValue(
    '1 strip Example A\n1 strip Example B',
  );
  await page
    .getByRole('button', { name: 'Review order lines', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Review order details', exact: true })
    .click();
  const create = page.getByRole('button', {
    name: 'Create unpaid order',
    exact: true,
  });
  await expect(create).toBeDisabled();
  await page.getByLabel(/I checked line 1:/).check();
  await expect(page.getByLabel(/I checked line 2:/)).not.toBeChecked();
  await expect(create).toBeDisabled();
  expect(service.vision!.providerCalls()).toHaveLength(1);
});
test('stopping an online read keeps manual edits even after the provider responds', async ({
  page,
}) => {
  await open(page);
  await check(page);
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  service.vision!.reply(async () => {
    await wait;
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: { role: 'assistant', content: 'Late reply' },
        },
      ],
    });
  });
  try {
    await paid(page).click();
    await expect.poll(() => service.vision!.providerCalls().length).toBe(1);
    await page
      .getByRole('button', { name: 'Stop and enter by hand', exact: true })
      .click();
    await editor(page).fill('My manual text');
  } finally {
    release();
  }
  await check(page);
  await expect(
    page.getByText('Online reading stopped.', { exact: false }),
  ).toBeVisible();
  await expect(editor(page)).toHaveValue('My manual text');
  expect(service.vision!.providerCalls()).toHaveLength(1);
});
test('a quoted invoice fits all five sizes with accessible manual and local alternatives', async ({
  page,
}, info) => {
  await open(page, 'invoice');
  await check(page);
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(paid(page)).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Enter by hand' }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    await page.evaluate(() => scrollTo(0, 0));
    await info.attach('vision-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
  expect(service.vision!.providerCalls()).toHaveLength(0);
});
