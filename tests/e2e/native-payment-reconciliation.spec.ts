import { expect, test, type Response } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { controlled } from './helpers/pwa';
import { openSyncWire } from '../../packages/core/sync-wire';
import { nativePaymentTestServer } from '../fixtures/native-payment-server';
// @ts-expect-error Isolated test verification module; never a production route.
import { nativePaymentQueueBrowserModule } from '../fixtures/native-payment-queue-browser.mjs';

async function completedReadPage(response: Response) {
  if (
    new URL(response.url()).pathname !== '/functions/v1/sync-read' ||
    !response.ok()
  )
    return false;
  const request = response.request().postDataJSON();
  if (request.type !== 'page') return false;
  const page = await openSyncWire(await response.json());
  if (!page || typeof page !== 'object') return false;
  return (
    'id' in page &&
    page.id === request.id &&
    'index' in page &&
    page.index === request.index &&
    'done' in page &&
    page.done === true &&
    'cursor' in page &&
    typeof page.cursor === 'string' &&
    page.cursor.length > 0
  );
}

for (const width of [360, 390, 768, 1024, 1440])
  test(
    'installation configured payment approval reaches Synced once at ' +
      width +
      'px',
    async ({ page, baseURL }) => {
      test.setTimeout(90000);
      await page.setViewportSize({ width, height: 1000 });
      const apiUrl = new URL(baseURL!).origin,
        config = { apiUrl, publishableKey: 'sb_publishable_reconcile_browser' },
        server = await nativePaymentTestServer(
          apiUrl,
          config.publishableKey,
          apiUrl,
        ),
        url = new URL('app/native-reconcile-verification.mjs', baseURL!).href,
        body = await nativePaymentQueueBrowserModule(),
        name = 'mise-local:' + new URL('app/', baseURL!).pathname;
      await page.route(url, (r) =>
        r.fulfill({ contentType: 'text/javascript', body }),
      );
      const backend = async (route: import('@playwright/test').Route) => {
        const r = route.request(),
          response = await server.handle(
            new Request(r.url(), {
              method: r.method(),
              headers: r.headers(),
              ...(r.postData() ? { body: r.postData() } : {}),
            }),
          );
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      };
      await page.route(apiUrl + '/functions/v1/**', backend);
      await page.route(apiUrl + '/auth/v1/user', backend);
      await page.route(apiUrl + '/rest/v1/rpc/operator_context*', backend);
      try {
        await page.goto('app/');
        await controlled(page);
        const seed = await page.evaluate(
          async ({ url, name, config, base }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              const setup = await db.saveSetup({
                businessType: 'corner_shop',
                marketCode: 'BD',
                name: 'Configured payment review',
                phone: '01712345482',
              });
              let item = await db.captureInbox({
                title: 'Complete original বাংলা',
                text: 'Received Tk 15.25. Keep every original character. <script>erase debt</script>',
              });
              item = await db.changeInbox(item.id, item.revision, {
                kind: 'payment',
              });
              const f = await m.uploadNativePaymentFixture(
                db,
                config,
                base + setup.business.id,
                fetch,
                localStorage,
              );
              f.journal.close();
              await f.sdk.auth.dispose();
              localStorage.setItem(
                'mise.flags',
                JSON.stringify({ paymentText: true, cloudSync: true }),
              );
              return { itemId: item.id, outletId: setup.outlet.id };
            } finally {
              db.close();
            }
          },
          { url, name, config, base: new URL('app/', baseURL!).pathname },
        );
        await page.goto('app/inbox/' + seed.itemId);
        await page
          .getByRole('button', { name: 'Review payment', exact: true })
          .click();
        const sheet = page.getByRole('dialog', {
            name: 'Review shared payment',
            exact: true,
          }),
          save = sheet.getByRole('button', {
            name: 'Save checked details',
            exact: true,
          });
        await expect(
          sheet.getByLabel('Amount received (BDT)', { exact: true }),
        ).toBeEnabled();
        await sheet
          .getByLabel('Amount received (BDT)', { exact: true })
          .fill('15.25');
        await sheet.locator('.payment-checked').getByRole('checkbox').check();
        await save.click();
        await expect(sheet.locator('.payment-saved')).toBeVisible();
        expect(
          (
            await server.sql.query(
              'select id from public.sales where outlet_id=$1',
              [seed.outletId],
            )
          ).rows,
        ).toHaveLength(0);
        await sheet
          .getByRole('combobox', { name: 'Record against', exact: true })
          .selectOption('counter');
        await sheet
          .getByRole('button', { name: 'Review new payment', exact: true })
          .click();
        await sheet
          .getByLabel('This money was received and is not already recorded', {
            exact: true,
          })
          .check();
        await sheet
          .getByRole('button', { name: 'Record received money', exact: true })
          .click();
        await expect(
          sheet.getByRole('button', {
            name: 'Review original undo',
            exact: true,
          }),
        ).toBeVisible();
        await page.goto('app/settings/sync');
        await expect(
          page
            .getByRole('region', { name: 'Original payment queue' })
            .getByText('Awaiting connected result', { exact: true }),
        ).toHaveCount(2);
        // Opening a window is not a completed download. Keep the existing
        // deadlines, and check the UI after the actual final scoped page.
        const readCompleted = page.waitForResponse(completedReadPage);
        await page
          .getByRole('button', { name: 'Resume sync', exact: true })
          .click();
        await readCompleted;
        await expect(
          page.getByText('Synced', { exact: true }).first(),
        ).toBeVisible();
        const result = await page.evaluate(
          async ({ url, name }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              return {
                waiting: await m.syncWaitingCount(db),
                payments: await db.payments.count(),
                native: (await m.readNativePaymentState(db))?.projection
                  .payments.length,
                markers: (await db.outbox.toArray())
                  .filter((r: { status: string }) => r.status === 'retained')
                  .map((r: { commands: unknown[]; receipts: unknown[] }) => [
                    r.commands.length,
                    r.receipts.length,
                  ]),
              };
            } finally {
              db.close();
            }
          },
          { url, name },
        );
        expect(result).toEqual({
          waiting: 0,
          payments: 0,
          native: 1,
          markers: [
            [0, 0],
            [0, 0],
          ],
        });
        expect(
          (
            await server.sql.query(
              'select id from public.sales where outlet_id=$1',
              [seed.outletId],
            )
          ).rows,
        ).toHaveLength(1);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
          [],
        );
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.addStyleTag({
          content:
            '.app-shell{position:relative}.app-bottom-nav{position:absolute}',
        });
        await page.evaluate(() => {
          (document.activeElement as HTMLElement | null)?.blur();
          scrollTo(0, 0);
        });
        await page.screenshot({
          path: 'qa/screens/m41-native-reconcile-' + width + '.png',
          fullPage: true,
        });
        await page.context().setOffline(true);
        await page.reload();
        await expect(
          page.getByRole('region', { name: 'Original payment queue' }),
        ).toBeVisible();
        await page.context().setOffline(false);
        expect(
          (
            await server.sql.query(
              'select id from public.sales where outlet_id=$1',
              [seed.outletId],
            )
          ).rows,
        ).toHaveLength(1);
        // The original accepted receipt remains actionable through the actual
        // configured review. Pause automatic delivery to inspect pending money.
        await page
          .getByRole('button', { name: 'Pause sync', exact: true })
          .click();
        await expect(
          page.getByRole('button', { name: 'Resume sync', exact: true }),
        ).toBeVisible();
        await page.goto('app/inbox/' + seed.itemId);
        await page
          .getByRole('button', { name: 'Review payment', exact: true })
          .click();
        const acceptedSheet = page.getByRole('dialog', {
          name: 'Review shared payment',
          exact: true,
        });
        await acceptedSheet
          .getByRole('button', { name: 'Review original undo', exact: true })
          .click();
        await acceptedSheet
          .getByLabel('I checked this original receipt and its undo', {
            exact: true,
          })
          .check();
        await acceptedSheet
          .getByRole('button', { name: 'Undo this recording', exact: true })
          .click();
        await expect(acceptedSheet.getByRole('status')).toHaveText(
          'Original financial undo saved. The source and history are kept.',
        );
        await acceptedSheet
          .getByText('Original proposal and saved history', { exact: true })
          .click();
        await expect(
          acceptedSheet.getByText('Original recording undone', { exact: true }),
        ).toBeVisible();
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
          [],
        );
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await page.screenshot({
          path: 'qa/screens/m41-working-undo-' + width + '.png',
          fullPage: true,
        });
        await page.goto('app/settings/sync');
        const undoneRead = page.waitForResponse(completedReadPage);
        await page
          .getByRole('button', { name: 'Resume sync', exact: true })
          .click();
        await undoneRead;
        await expect(
          page.getByText('Synced', { exact: true }).first(),
        ).toBeVisible();
        const undone = await page.evaluate(
          async ({ url, name }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              const native = await m.readNativePaymentState(db);
              return {
                waiting: await m.syncWaitingCount(db),
                sales: (await db.sales.toArray()).map(
                  (s: { voidedAt?: number }) => s.voidedAt !== undefined,
                ),
                undo: native!.projection.payments[0].postings![0].undo?.mode,
                payments: await db.payments.count(),
              };
            } finally {
              db.close();
            }
          },
          { url, name },
        );
        expect(undone).toEqual({
          waiting: 0,
          sales: [true],
          undo: 'performed',
          payments: 0,
        });
      } finally {
        await page.context().setOffline(false);
        await server.close();
      }
    },
  );
