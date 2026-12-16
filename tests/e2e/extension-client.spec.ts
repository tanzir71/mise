import {
  expect,
  test,
  chromium,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { newInboxId } from '../../packages/core/inbox';
import { startDeviceUiService } from '../fixtures/install-device-ui.mjs';
import foodpanda from '../fixtures/portals/foodpanda.json';
import pathao from '../fixtures/portals/pathao.json';

test.describe.configure({ timeout: 150000 });
const folder = resolve('apps/extension');
import type { TestInfo } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { reviewConsignments } from '../../packages/core/courier-forms';
const courierExamples = [
  [
    'Pathao Courier',
    'merchant.pathao.com',
    'Merchant order ID',
    'Consignment ID',
  ],
  ['Steadfast', 'steadfast.com.bd', 'Invoice', 'Tracking code'],
  ['RedX', 'redx.com.bd', 'Merchant invoice ID', 'Tracking ID'],
] as const;
async function testCourierTables(
  context: BrowserContext,
  page: Page,
  info: TestInfo,
) {
  await page.locator('#courier summary').click();
  const status = page.locator('#parcel-notice');
  try {
    for (const [name, host, invoice, tracking] of courierExamples) {
      const root = 'https://' + host,
        form = root + '/mise-fixture/bulk',
        results = root + '/mise-fixture/results';
      const headers = [
        invoice,
        'Recipient',
        'Phone',
        'Address',
        'COD',
        'Weight (kg)',
      ];
      const table =
        '<table><thead><tr>' +
        headers.map((h) => '<th>' + h + '</th>').join('') +
        '</tr></thead><tbody>' +
        [1, 2]
          .map(
            (n) =>
              '<tr>' +
              headers
                .map((k) => '<td><input aria-label="' + k + ' ' + n + '"></td>')
                .join('') +
              '</tr>',
          )
          .join('') +
        '</tbody></table>';
      const slip =
        '<table><thead><tr><th>' +
        invoice +
        '</th><th>' +
        tracking +
        '</th></tr></thead><tbody><tr><td>A-0002</td><td>TR-002</td></tr><tr><td>A-0001</td><td>TR-001</td></tr></tbody></table>';
      await context.route(root + '/**', (route) => {
        const url = route.request().url();
        if (url !== form && url !== results) return route.abort();
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body:
            '<!doctype html><html lang="en"><title>Test courier</title><body><form onsubmit="document.body.dataset.submitted=1;return false">' +
            (url === form ? table : slip) +
            '<button>Submit</button></form></body></html>',
        });
      });
      const tab = await context.newPage();
      try {
        await tab.goto(form);
        await page.locator('#parcel-carrier').selectOption(name);
        await page.locator('#parcel-csv').setInputFiles({
          name: 'synthetic.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(
            headers.join(',') +
              '\nA-0001,Rumana,01712345482,Dhaka,120,0.25\nA-0002,Rima,01812345482,Sylhet,0,1',
          ),
        });
        await expect(page.locator('#parcel-preview')).toContainText(
          '2 parcels',
        );
        await page.locator('#parcel-page').fill(form);
        const fields = tab.locator('input');
        await fields.last().fill('needs review');
        await exact(page, 'Fill the form').click();
        await expect(status).toContainText('unchanged table');
        await expect(fields.first()).toHaveValue('');
        await fields.last().fill('');
        await exact(page, 'Fill the form').click();
        await expect(status).toContainText('2 parcels filled');
        await expect(fields.first()).toHaveValue('A-0001');
        await expect(fields.nth(2)).toHaveValue('01712345482');
        await expect(fields.nth(10)).toHaveValue('0');
        await expect(tab.locator('body')).not.toHaveAttribute(
          'data-submitted',
          '1',
        );
        if (name === 'Pathao Courier') {
          for (const width of [360, 390, 768, 1024, 1440]) {
            await page.setViewportSize({ width, height: 1000 });
            await page.evaluate(async () => {
              await document.fonts.ready;
              document
                .querySelector('#courier')
                ?.scrollIntoView({ block: 'start' });
            });
            expect(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
            ).toBe(true);
            const audit = await new AxeBuilder({ page })
              .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
              .analyze();
            expect(
              audit.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
            ).toEqual([]);
            await info.attach('courier-panel-' + width, {
              body: await page.screenshot({ animations: 'disabled' }),
              contentType: 'image/png',
            });
          }
        }
        await tab.goto(results);
        await page.locator('#parcel-results').fill(results);
        await exact(page, 'Read consignment IDs').click();
        await expect(status).toContainText('2 IDs matched by invoice');
        const pending = page.waitForEvent('download');
        await exact(page, 'Download consignment IDs').click();
        const data = await readFile(await (await pending).path(), 'utf8');
        expect(data).not.toContain('01712345482');
        expect(
          reviewConsignments(name, ['A-0001', 'A-0002'], data).get('A-0001'),
        ).toBe('TR-001');
        await tab
          .locator('tbody tr')
          .last()
          .locator('td')
          .first()
          .evaluate((el) => {
            el.textContent = 'A-0002';
          });
        await exact(page, 'Read consignment IDs').click();
        await expect(status).toContainText('unchanged table');
        await expect(exact(page, 'Download consignment IDs')).toHaveCount(0);
      } finally {
        await tab.close();
      }
    }
  } finally {
    await page.locator('#courier summary').click();
  }
}
const teachOrigin = 'https://orders.example.test';
async function testWebsite(
  context: BrowserContext,
  page: Page,
  info: TestInfo,
) {
  const board = teachOrigin + '/live-orders';
  await context.route(teachOrigin + '/**', (route) => {
    const index = Number(
      new URL(route.request().url()).searchParams.get('page') ?? 1,
    );
    const rows = [0, 1, 2, 3, 4, 5]
      .map(
        (n) =>
          '<article><strong>#KH-' +
          (index * 100 + n) +
          '</strong><span>' +
          (n === 0 ? 'Rima' : 'Guest ' + n) +
          '</span><b>৳' +
          (index === 5 && n === 4 ? '?' : 780 + n) +
          '</b></article>',
      )
      .join('');
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body:
        '<!doctype html><html lang="en"><title>Example orders</title><style>article{display:grid;gap:8px;min-width:180px;padding:16px}section{display:grid;grid-template-columns:repeat(3,1fr)}</style><body><main><h1>Live orders</h1><section>' +
        rows +
        '</section></main>' +
        (index === 6 ? '<input type=password>' : '') +
        '</body></html>',
    });
  });
  const tab = await context.newPage(),
    status = page.locator('#site-status');
  try {
    await tab.goto(board);
    await tab.bringToFront();
    await page.locator('#teach summary').click();
    await page.locator('#site-page').fill(board);
    await exact(page, 'Point to fields').click();
    await expect(tab.getByText(/Mise · Click the order number/)).toBeVisible();
    await tab.locator('article strong').first().click();
    await tab.locator('article span').nth(1).click();
    await tab.locator('article b').first().click();
    await expect(status).toContainText('Couldn’t read');
    await expect(page.locator('#site-cards article')).toHaveCount(0);
    await expect(exact(page, 'Confirm sample')).toBeHidden();
    await exact(page, 'Point to fields').click();
    await expect(tab.getByText(/Mise · Click the order number/)).toBeVisible();
    for (const tag of ['strong', 'span', 'b'])
      await tab.locator('article').first().locator(tag).click();
    await expect(page.locator('#site-count')).toHaveText('6 orders found');
    await expect(page.locator('#site-cards article')).toHaveCount(6);
    await expect(page.locator('#site-cards article').first()).toContainText(
      'KH-100',
    );
    await expect(exact(page, 'Save source')).toBeHidden();
    await exact(page, 'Confirm sample').click();
    await exact(page, 'Test next page').click();
    await expect(status).toContainText('at least one different order');
    for (const sample of [2, 3]) {
      await tab.goto(board + '?page=' + sample);
      await exact(page, 'Test next page').click();
      await expect(page.locator('#site-cards article').last()).toContainText(
        'KH-' + sample + '05',
      );
      if (sample === 3) {
        for (const width of [360, 390, 768, 1024, 1440]) {
          await page.setViewportSize({ width, height: 1000 });
          await page.evaluate(async () => {
            await document.fonts.ready;
            document
              .querySelector('#teach')
              ?.scrollIntoView({ block: 'start' });
          });
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          const audit = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
            .analyze();
          expect(
            audit.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
          ).toEqual([]);
          await info.attach('site-panel-' + width, {
            body: await page.screenshot({ animations: 'disabled' }),
            contentType: 'image/png',
          });
        }
      }
      await exact(page, 'Confirm sample').click();
    }
    await expect(page.locator('#site-progress')).toHaveText(
      '3 of 3 sample pages confirmed',
    );
    await page.locator('#site-label').fill('Partner orders');
    await page.locator('#site-auto').check();
    await exact(page, 'Save source').click();
    await expect(page.locator('#site-title')).toHaveText('Partner orders');
    await tab.goto(board + '?page=4');
    await page.reload();
    await page.locator('#teach summary').click();
    await expect(page.locator('#site-cards article')).toHaveCount(6);
    await expect(page.locator('#site-cards article').last()).toContainText(
      'KH-405',
    );
    await expect(page.locator('#site-cards button')).toHaveCount(6);
    const json = await page.evaluate(async () =>
      JSON.stringify(
        (
          await (
            globalThis as unknown as {
              chrome: {
                storage: {
                  local: {
                    get(key: string): Promise<{ account: { site: unknown } }>;
                  };
                };
              };
            }
          ).chrome.storage.local.get('account')
        ).account.site,
      ),
    );
    expect(json).not.toMatch(/Rima|KH-\d+|Guest |৳/);
    for (const sample of [5, 6]) {
      await tab.goto(board + '?page=' + sample);
      await exact(page, 'Read orders').click();
      await expect(status).toContainText('Couldn’t read');
      await expect(page.locator('#site-cards article')).toHaveCount(0);
    }
    await exact(page, 'Remove website').click();
    await expect(page.locator('#site-page')).toBeVisible();
    await expect(page.locator('#site-title')).toBeEmpty();
    await page.locator('#teach summary').click();
  } finally {
    await tab.close();
  }
}

const names = ['foodpanda', 'pathao'];
const exact = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });

async function launch(dir: string) {
  const context = await chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium',
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    const origin = 'chrome-extension://' + new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto(origin + '/panel.html');
    await expect(
      page.getByRole('heading', { name: 'Pair this shop PC' }),
    ).toBeVisible();
    return { context, page, worker, origin };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function audit(page: Page, name: string) {
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1040 });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(audit.violations).toEqual([]);
    await page.screenshot({
      path: 'qa/screens/m43-' + name + '-' + width + '.png',
      fullPage: true,
    });
  }
}

test('the unpacked archive opens with no site grants and fits the side panel', async ({}, info) => {
  execFileSync(process.execPath, ['build.mjs'], { cwd: folder, stdio: 'pipe' });
  const target = info.outputPath('unpacked');
  const archive = unzipSync(
    readFileSync(resolve(folder, 'mise-extension-preview.zip')),
  );
  expect(Object.keys(archive)).toEqual(
    expect.arrayContaining([
      'manifest.json',
      'worker.js',
      'panel.html',
      'reader.js',
    ]),
  );
  for (const [name, data] of Object.entries(archive)) {
    expect(name).toMatch(/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/);
    expect(name.split('/')).not.toContain('..');
    const output = resolve(target, name);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, data);
    expect(data).toEqual(
      new Uint8Array(readFileSync(resolve(folder, 'dist', name))),
    );
  }
  const manifest = JSON.parse(
    readFileSync(resolve(target, 'manifest.json'), 'utf8'),
  );
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.host_permissions).toBeUndefined();
  expect(manifest.permissions).not.toContain('cookies');
  expect(manifest.permissions).not.toContain('tabs');
  const { context, page, worker } = await launch(target);
  try {
    const grants = await worker.evaluate(
      async () =>
        (
          await (
            globalThis as unknown as {
              chrome: {
                permissions: { getAll(): Promise<{ origins: string[] }> };
              };
            }
          ).chrome.permissions.getAll()
        ).origins,
    );
    expect(grants).toEqual([]);
    await audit(page, 'setup');
    await page
      .getByLabel('Shop backend URL')
      .fill('http://unsafe.example.test');
    await page.getByLabel('Publishable key').fill('not-a-key');
    await page.getByLabel('Pairing code').fill('123456');
    await exact(page, 'Pair this PC').click();
    await expect(page.getByRole('status')).toContainText(
      'Check the backend URL',
    );
  } finally {
    await context.close();
  }
});

async function fixtureBoards(context: BrowserContext) {
  // Local saved HTML only. No live portal requests, even on navigation.
  for (const recipe of [foodpanda, pathao]) {
    await context.route(new URL(recipe.url).origin + '/**', (route) => {
      if (route.request().url() !== recipe.url) return route.abort();
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        path: resolve('tests/fixtures/portals/' + recipe.source + '.html'),
      });
    });
  }
}

test('a shop authorizes its own PC, opens grouped portal tabs, compares orders and revokes access', async ({}, info) => {
  execFileSync(process.execPath, ['build.mjs'], { cwd: folder, stdio: 'pipe' });
  const target = info.outputPath('local-shop');
  const archive = unzipSync(
    readFileSync(resolve(folder, 'mise-extension-preview.zip')),
  );
  for (const [name, data] of Object.entries(archive)) {
    if (
      !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(name) ||
      name.split('/').includes('..')
    )
      throw Error('Unexpected archive entry');
    const output = resolve(target, name);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, data);
  }
  // Native browser consent cannot be granted by a headless user. Only this
  // temporary profile's copy declares access to the routed fixture pages.
  const file = resolve(target, 'manifest.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.host_permissions = [
    'http://127.0.0.1/*',
    teachOrigin + '/*',
    ...courierExamples.map(([, host]) => 'https://' + host + '/*'),
    ...[foodpanda, pathao].map((r) => new URL(r.url).origin + '/*'),
  ];
  writeFileSync(file, JSON.stringify(manifest));
  const { context, page, origin, worker } = await launch(target);
  let server: Awaited<ReturnType<typeof startDeviceUiService>> | undefined;
  try {
    await fixtureBoards(context);
    server = await startDeviceUiService({
      origin,
      recipes: JSON.stringify([foodpanda, pathao]),
      imports: true,
    });
    const config = server.config(1);
    const outlet = config.setup.outlet.id;
    const scope = {
      v: 1,
      businessId: config.setup.business.id,
      outletId: outlet,
      memberId: config.setup.owner.id,
      role: 'owner',
    };
    async function call(rpc: string, options: object) {
      const response = await fetch(config.apiUrl + '/rest/v1/rpc/' + rpc, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + config.jwt,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_outlet_id: outlet, ...options }),
      });
      expect(response.status).toBe(200);
      return response.json();
    }
    const manage = (choice: unknown) =>
      call('manage_service_pairing', { p_expected: scope, p_choice: choice });
    const id = newInboxId();
    const created = await manage({
      action: 'invite',
      id,
      eventId: newInboxId(),
      kind: 'extension',
      name: 'Shop PC',
      sources: names,
    });
    await page.getByLabel('Shop backend URL').fill(config.apiUrl);
    await page.getByLabel('Publishable key').fill(config.publishableKey);
    await page.getByLabel('Pairing code').fill(created.invitations[0].code);
    await exact(page, 'Pair this PC').click();
    await expect(page.locator('#proof')).toBeVisible();
    const { requests } = (await manage(null)).invitations[0];
    expect(requests).toHaveLength(1);
    const claim = requests[0];
    await expect(page.locator('#proof')).toHaveText(claim.verification);
    await page.reload();
    await expect(page.locator('#proof')).toHaveText(claim.verification);
    await manage({
      action: 'approve',
      eventId: newInboxId(),
      id,
      requestId: claim.id,
      verification: claim.verification,
    });
    await exact(page, 'Check approval').click();
    await testWebsite(context, page, info);
    await testCourierTables(context, page, info);
    for (const [name, recipe] of [
      ['Foodpanda', foodpanda],
      ['Pathao Food', pathao],
    ] as const) {
      await page.getByLabel(name + ' orders URL').fill(recipe.url);
      await exact(page, 'Allow ' + name).click();
      const summary = page
        .locator('#sources summary')
        .filter({ hasText: name });
      await expect(summary).toBeVisible();
      await expect(exact(page, 'Remove ' + name)).toBeHidden();
      await summary.click();
      await expect(exact(page, 'Remove ' + name)).toBeVisible();
      await summary.click();
    }
    expect(
      server.extensionCalls.some((c) => c.action === 'portal-recipe'),
    ).toBe(false);
    expect(context.pages()).toHaveLength(2);
    await call('start_service', {
      p_expected: scope,
      p_id: newInboxId(),
      p_event_id: newInboxId(),
    });
    // Only the actual service-worker alarm can consume this remote command.
    await expect
      .poll(
        () =>
          server!.extensionCalls.filter((c) => c.action === 'portal-recipe')
            .length,
        { timeout: 45000 },
      )
      .toBe(2);
    await expect(exact(page, 'Check portals')).toBeEnabled();
    expect(
      server.extensionCalls.every((c) => c.approvedOrigin && c.status === 200),
    ).toBe(true);
    expect(
      server.extensionCalls.filter((c) => c.action === 'portal-recipe'),
    ).toHaveLength(2);
    const opened = () =>
      worker.evaluate(async () => {
        const api = (
          globalThis as unknown as {
            chrome: {
              tabs: {
                query(q: object): Promise<
                  {
                    groupId: number;
                    url?: string;
                    status: string;
                    autoDiscardable: boolean;
                  }[]
                >;
              };
            };
          }
        ).chrome;
        return (await api.tabs.query({}))
          .filter(
            (t) => t.status === 'complete' && t.url?.startsWith('https://'),
          )
          .map((t) => ({
            url: t.url,
            group: t.groupId,
            discard: t.autoDiscardable,
          }));
      });
    await expect.poll(async () => (await opened()).length).toBe(2);
    const groups = await opened();
    expect(groups.map((t) => t.url).sort()).toEqual([
      foodpanda.url,
      pathao.url,
    ]);
    expect(groups[0].group).toBeGreaterThanOrEqual(0);
    expect(groups[0].group).toBe(groups[1].group);
    expect(groups.every((t) => !t.discard)).toBe(true);
    // Chromium can start an extension tab before Playwright attaches its route.
    // Reload only the two test-domain error documents after attachment.
    await expect.poll(() => context.pages().length).toBe(4);
    for (const tab of context.pages()) {
      if (tab.url() === 'chrome-error://chromewebdata/') await tab.reload();
    }
    await expect
      .poll(
        () =>
          context
            .pages()
            .filter((p) => [foodpanda.url, pathao.url].includes(p.url()))
            .length,
      )
      .toBe(2);
    const portal = context.pages().find((p) => p.url() === foodpanda.url)!;
    await portal.locator('main').waitFor();
    await exact(page, 'Check portals').click();
    await expect(page.locator('#orders .item')).toHaveCount(3);
    await expect(page.locator('#orders')).toContainText('FP-104');
    await expect(page.locator('#orders')).toContainText('৳40 above item total');
    await expect(page.locator('#orders')).toContainText('৳50 below item total');
    await expect(page.locator('#orders')).toContainText('বোরহানি');
    expect(await opened()).toEqual(groups);
    expect(await page.locator('body').innerText()).not.toContain(
      config.publishableKey,
    );
    await audit(page, 'orders');
    const ready = await call('service_snapshot', {});
    expect(
      ready.devices[0].report.sources.every(
        (row: { state: string }) => row.state === 'stopped',
      ),
    ).toBe(true);
    server.loseNext('report');
    await exact(page, 'Check portals').click();
    await expect(page.getByRole('status')).toContainText('Couldn’t confirm');
    await expect(page.locator('#orders .item')).toHaveCount(0);
    expect(await server.portalCounts()).toEqual({
      orders: 0,
      captures: 0,
      paid: 0,
    });
    expect(server.extensionCalls.some((c) => c.action === 'captures')).toBe(
      false,
    );
    await page.locator('#device summary').click();
    await page.locator('#setup-url').fill('http://unsafe.example.test/setup/');
    await exact(page, 'Check daily').click();
    await expect(page.getByRole('status')).toContainText('HTTPS Setup page');
    await expect(page.locator('#new-version')).toBeHidden();
    server.loseNext('capture');
    await exact(page, 'Enable order imports').click();
    await expect(page.locator('#orders')).toContainText('Import unconfirmed');
    expect(await server.portalCounts()).toEqual({
      orders: 3,
      captures: 3,
      paid: 0,
    });
    await page.locator('#device summary').click();
    await exact(page, 'Check portals').click();
    await expect(page.locator('#orders .saved')).toHaveCount(3);
    await expect(page.locator('#orders .saved').first()).toContainText(
      'In queue · A-0001',
    );
    expect(await server.portalCounts()).toEqual({
      orders: 3,
      captures: 3,
      paid: 0,
    });
    const delivery = await call('service_snapshot', {});
    expect(delivery.devices[0].report.sources).toEqual([
      { source: 'foodpanda', state: 'listening' },
      { source: 'pathao', state: 'listening' },
    ]);
    await audit(page, 'delivered');
    await portal
      .locator('[data-guest]')
      .first()
      .evaluate((el) => {
        el.textContent = 'Customer changed';
      });
    await exact(page, 'Check portals').click();
    await expect(page.locator('#orders .review')).toContainText(
      'Review A-0001',
    );
    expect(await server.portalCounts()).toEqual({
      orders: 3,
      captures: 3,
      paid: 0,
    });
    expect(
      (await call('service_snapshot', {})).devices[0].report.sources,
    ).toContainEqual({ source: 'foodpanda', state: 'stopped' });
    // Advance only the synthetic PC's last comparison. The next poll follows
    // the production 20-minute path with the normal server clock and grants.
    expect((await call('portal_coverage', {})).pending).toBe(0);
    await page.evaluate(async () => {
      type Local = { comparisons: { foodpanda: { at: number } } };
      const session = (
        globalThis as unknown as {
          chrome: {
            storage: {
              session: {
                get(key: string): Promise<{ live: Local }>;
                set(value: { live: Local }): Promise<void>;
              };
            };
          };
        }
      ).chrome.storage.session;
      const { live } = await session.get('live');
      live.comparisons.foodpanda.at -= 20 * 60 * 1000;
      await session.set({ live });
    });
    await portal
      .locator('main [data-ticket]')
      .first()
      .evaluate((el) => {
        el.querySelector('[data-guest]')!.textContent = 'Guest A';
        const missed = el.cloneNode(true) as Element;
        missed.querySelector('[data-ref]')!.textContent = '#FP-106';
        el.after(missed);
      });
    await exact(page, 'Check portals').click();
    await expect(page.locator('#orders .saved')).toHaveCount(4);
    const recovered = await call('portal_coverage', {});
    expect(recovered.pending).toBe(1);
    expect(recovered.first).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    await exact(page, 'Check portals').click();
    await expect(page.locator('#orders .saved')).toHaveCount(4);
    expect((await call('portal_coverage', {})).pending).toBe(1);
    expect(await server.portalCounts()).toEqual({
      orders: 4,
      captures: 4,
      paid: 0,
    });
    await portal
      .locator('main')
      .evaluate((el) => el.setAttribute('data-login', ''));
    await exact(page, 'Check portals').click();
    await expect(page.locator('#sources')).toContainText('Sign in on PC');
    await expect(page.locator('#orders .item')).toHaveCount(1);
    expect(
      (await call('service_snapshot', {})).devices[0].report.sources,
    ).toContainEqual({ source: 'foodpanda', state: 'signed-out' });
    await portal
      .locator('main')
      .evaluate((el) => el.removeAttribute('data-login'));
    await portal
      .locator('[data-due]')
      .last()
      .evaluate((el) => el.remove());
    await exact(page, 'Check portals').click();
    await expect(page.locator('#sources')).toContainText('Check layout');
    await expect(page.locator('#orders .item')).toHaveCount(1);
    const snapshot = await call('service_snapshot', {});
    expect(snapshot.devices[0].report.sources).toContainEqual({
      source: 'foodpanda',
      state: 'recipe-broken',
    });
    await exact(page, 'Pause').click();
    await expect(page.locator('#orders .item')).toHaveCount(0);
    await expect
      .poll(async () => (await opened()).every((t) => t.discard))
      .toBe(true);
    await exact(page, 'Resume').click();
    await expect(exact(page, 'Pause')).toBeVisible();
    await expect(page.locator('#orders .item')).toHaveCount(1);
    expect(await opened()).toEqual(groups);
    await page.locator('#device summary').click();
    await exact(page, 'Disconnect this PC').click();
    await expect(exact(page, 'Disconnect')).toBeFocused();
    await manage({ action: 'revoke', id: claim.id, eventId: newInboxId() });
    await expect(
      page.getByRole('heading', { name: 'Pair this shop PC' }),
    ).toBeVisible({ timeout: 45000 });
    await expect(page.locator('#orders .item')).toHaveCount(0);
    expect((await opened()).every((t) => t.discard)).toBe(true);
  } finally {
    await context.close();
    await server?.close();
  }
});
