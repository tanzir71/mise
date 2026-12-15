import { readFile, writeFile } from 'node:fs/promises';
import {
  expect,
  test,
  type Browser,
  type Page,
  type Response,
} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { cash, controlled } from './helpers/pwa';
import { openSyncWire } from '../../packages/core/sync-wire';
import { parsePaymentObservationBackup } from '../../packages/core/payment-observation-backup';
import { parseNativePaymentBackup } from '../../packages/core/native-payment-backup';
import { nativePaymentTestServer } from '../fixtures/native-payment-server';
import { installRealtimeFixture } from '../realtime-browser-fixture';
// @ts-expect-error Isolated verification module; never a production route.
import { nativePaymentQueueBrowserModule } from '../fixtures/native-payment-queue-browser.mjs';

async function completedRead(response: Response) {
  if (
    new URL(response.url()).pathname !== '/functions/v1/sync-read' ||
    !response.ok()
  )
    return false;
  const request = response.request().postDataJSON();
  if (request.type !== 'page') return false;
  const value = await openSyncWire(await response.json());
  return (
    !!value &&
    typeof value === 'object' &&
    'id' in value &&
    value.id === request.id &&
    'index' in value &&
    value.index === request.index &&
    'done' in value &&
    value.done === true &&
    'cursor' in value &&
    typeof value.cursor === 'string' &&
    value.cursor.length > 0
  );
}

async function downloadBackup(page: Page) {
  await page.goto('app/settings/exports');
  await expect(page.locator('.exports-page')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  const exportSheet = page.getByRole('dialog', { name: 'Export', exact: true });
  if (await exportSheet.isVisible())
    await exportSheet
      .getByRole('button', { name: 'Backup and restore', exact: true })
      .click();
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download JSON backup', exact: true })
    .click();
  return readFile((await (await download).path())!);
}

async function restoreOffline(
  browser: Browser,
  baseURL: string,
  url: string,
  body: string,
  width: number,
  bytes: Buffer,
  errors: string[],
) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height: 1000 },
  });
  try {
    await context.addInitScript(() =>
      localStorage.setItem(
        'mise.flags',
        JSON.stringify({ paymentText: true, exports: true }),
      ),
    );
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(url, (route) =>
      route.fulfill({ contentType: 'text/javascript', body }),
    );
    await page.goto('app/');
    await controlled(page);
    await page.evaluate((url) => import(url).then(() => undefined), url);
    await page
      .getByRole('button', { name: 'Restore a backup', exact: true })
      .click();
    await context.setOffline(true);
    await page.getByLabel('Choose JSON backup', { exact: true }).setInputFiles({
      name: 'original-withdrawal.json',
      mimeType: 'application/json',
      buffer: bytes,
    });
    const restore = page.getByRole('dialog', {
      name: 'Restore backup',
      exact: true,
    });
    await expect(
      restore.getByRole('button', { name: 'Restore this backup', exact: true }),
    ).toBeDisabled();
    await restore
      .getByLabel('Restore this shop on this browser', { exact: true })
      .check();
    await restore
      .getByRole('button', { name: 'Restore this backup', exact: true })
      .click();
    await expect(page.locator('.today-page')).toHaveAttribute(
      'aria-busy',
      'false',
    );
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function openCheckedSource(page: Page, baseURL: string, width: number) {
  await page.setViewportSize({ width, height: 1000 });
  const apiUrl = new URL(baseURL!).origin,
    config = { apiUrl, publishableKey: 'sb_publishable_withdraw_browser' },
    server = await nativePaymentTestServer(
      apiUrl,
      config.publishableKey,
      apiUrl,
    ),
    url = new URL('app/native-withdraw-verification.mjs', baseURL!).href,
    body = await nativePaymentQueueBrowserModule(),
    name = 'mise-local:' + new URL('app/', baseURL!).pathname,
    errors: string[] = [],
    tokens: string[] = [];
  let financialRequests = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route(url, (route) =>
    route.fulfill({ contentType: 'text/javascript', body }),
  );
  const backend = async (route: import('@playwright/test').Route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (
      path === '/functions/v1/native-payment' &&
      request.postDataJSON()?.command?.type === 'payment.record'
    )
      financialRequests++;
    const response = await server.handle(
      new Request(request.url(), {
        method: request.method(),
        headers: request.headers(),
        ...(request.postData() ? { body: request.postData() } : {}),
      }),
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    if (path === '/functions/v1/native-payment-conflict' && response.ok) {
      const value = JSON.parse(bytes.toString('utf8'));
      if (value.state === 'review') tokens.push(value.token);
    }
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: bytes,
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
            name: 'Original withdrawal shop',
            phone: '01712345482',
          });
          let item = await db.captureInbox({
            title: 'Original বাংলা',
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
            JSON.stringify({
              paymentText: true,
              cloudSync: true,
              exports: true,
            }),
          );
          return {
            itemId: item.id,
            outletId: setup.outlet.id,
            text: item.text,
            jwt: f.sdk.access,
          };
        } finally {
          db.close();
        }
      },
      { url, name, config, base: new URL('app/', baseURL!).pathname },
    );
    const socket = await installRealtimeFixture(page, seed.jwt);
    await page.goto('app/inbox/' + seed.itemId);
    await page
      .getByRole('button', { name: 'Review payment', exact: true })
      .click();
    const payment = page.getByRole('dialog', {
      name: 'Review shared payment',
      exact: true,
    });
    await expect(
      payment.getByLabel('Amount received (BDT)', { exact: true }),
    ).toBeEnabled();
    await payment
      .getByLabel('Amount received (BDT)', { exact: true })
      .fill('15.25');
    await payment.locator('.payment-checked').getByRole('checkbox').check();
    await payment
      .getByRole('button', { name: 'Save checked details', exact: true })
      .click();
    await expect(payment.locator('.payment-saved')).toBeVisible();
    return {
      url,
      name,
      body,
      errors,
      tokens,
      server,
      seed,
      socket,
      payment,
      financialRequests: () => financialRequests,
    };
  } catch (error) {
    await server.close();
    throw error;
  }
}

async function resumeOriginals(
  page: Page,
  url: string,
  name: string,
  socket: Awaited<ReturnType<typeof installRealtimeFixture>>,
) {
  const beforeNavigation = await page.evaluate(
    async ({ url, name }) => {
      const m = await import(url),
        db = new m.MiseDatabase(name);
      try {
        return (await db.syncSessions.get('active')).requested;
      } finally {
        db.close();
      }
    },
    { url, name },
  );
  await page.goto('app/settings/sync');
  // Initialize this page's actual queue observer while paused. Resume and
  // the real SDK subscription each request a read; both must be confirmed.
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ url, name, beforeNavigation }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              const state = await db.syncSessions.get('active');
              return state.paused && state.requested > beforeNavigation;
            } finally {
              db.close();
            }
          },
          { url, name, beforeNavigation },
        ),
      { timeout: 30000, intervals: [100] },
    )
    .toBe(true);
  const requestedBeforeResume = await page.evaluate(
    async ({ url, name }) => {
      const m = await import(url),
        db = new m.MiseDatabase(name);
      try {
        return (await db.syncSessions.get('active')).requested;
      } finally {
        db.close();
      }
    },
    { url, name },
  );
  const completed = page.waitForResponse(completedRead);
  await page.getByRole('button', { name: 'Resume sync', exact: true }).click();
  await completed;
  // The download is followed by original-source verification and the
  // canonical writer. Await that transaction, not merely its HTTP page.
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ url, name, requestedBeforeResume }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              const state = await db.syncSessions.get('active');
              const idle =
                !!state &&
                !state.paused &&
                !state.lease &&
                !state.readId &&
                !state.problem &&
                state.lastConfirmedAt !== null &&
                state.requested >= requestedBeforeResume + 2 &&
                state.requested === state.confirmed;
              const observation = window as unknown as {
                miseWithdrawalIdle?: { token: string; at: number };
              };
              if (!idle) {
                delete observation.miseWithdrawalIdle;
                return false;
              }
              const token =
                state.sessionId +
                ':' +
                state.requested +
                ':' +
                state.lastConfirmedAt;
              if (observation.miseWithdrawalIdle?.token !== token) {
                observation.miseWithdrawalIdle = {
                  token,
                  at: performance.now(),
                };
                return false;
              }
              // A scheduled 500ms follow-up may still own an earlier hint.
              // Require the real idle transaction to survive that scheduler.
              return (
                performance.now() - observation.miseWithdrawalIdle.at >= 600
              );
            } finally {
              db.close();
            }
          },
          { url, name, requestedBeforeResume },
        ),
      { timeout: 30000, intervals: [100] },
    )
    .toBe(true);
  await expect(page.getByText('Synced', { exact: true }).first()).toBeVisible();
  expect(socket.joins.length).toBeGreaterThan(0);
  expect(socket.joins.every((join) => join.tokenMatches)).toBe(true);
}

for (const width of [360, 390, 768, 1024, 1440])
  test(
    'original withdrawal reconciles once and a pending backup restores without sends at ' +
      width +
      'px',
    async ({ page, browser, baseURL }) => {
      test.setTimeout(90000);
      const {
        url,
        name,
        body,
        errors,
        tokens,
        server,
        seed,
        socket,
        payment,
        financialRequests,
      } = await openCheckedSource(page, baseURL!, width);
      let coldContext:
        Awaited<ReturnType<typeof browser.newContext>> | undefined;
      try {
        await payment
          .getByRole('combobox', { name: 'Record against', exact: true })
          .selectOption('counter');
        await payment
          .getByRole('button', { name: 'Review new payment', exact: true })
          .click();
        await payment
          .getByLabel('This money was received and is not already recorded', {
            exact: true,
          })
          .check();
        await payment
          .getByRole('button', { name: 'Record received money', exact: true })
          .click();
        await expect(
          payment.getByRole('button', {
            name: 'Review original undo',
            exact: true,
          }),
        ).toBeVisible();
        // Later ordinary money must survive disposition of this one approval.
        await cash(page, '7');
        await page.goto('app/settings/sync');
        const queue = page.getByRole('region', {
            name: 'Original payment queue',
          }),
          original = queue
            .getByRole('listitem')
            .filter({ hasText: 'Record confirmed money' });
        await original
          .getByRole('button', { name: /^Review original approval / })
          .click();
        const review = page.getByRole('dialog', {
            name: 'Review original approval',
            exact: true,
          }),
          withdraw = review.getByRole('button', {
            name: 'Withdraw this approval',
            exact: true,
          });
        await expect(
          review.getByRole('region', { name: 'Current server record' }),
        ).toBeVisible();
        await expect(withdraw).toBeDisabled();
        expect(tokens.length).toBeGreaterThan(0);
        for (const token of tokens)
          expect(await review.textContent()).not.toContain(token);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
          [],
        );
        const reviewMetrics = {
          ...(await page.evaluate(() => ({
            width: innerWidth,
            height: document.documentElement.scrollHeight,
            scrollWidth: document.documentElement.scrollWidth,
            overflow: document.documentElement.scrollWidth > innerWidth,
          }))),
          actions: await review
            .locator('.sheet-actions button')
            .evaluateAll((buttons) =>
              buttons.map((button) => {
                const rect = button.getBoundingClientRect();
                return {
                  label: button.textContent,
                  width: rect.width,
                  height: rect.height,
                  clientWidth: button.clientWidth,
                  scrollWidth: button.scrollWidth,
                  clientHeight: button.clientHeight,
                  scrollHeight: button.scrollHeight,
                };
              }),
            ),
        };
        expect(reviewMetrics.overflow).toBe(false);
        expect(reviewMetrics.actions).toHaveLength(3);
        for (const action of reviewMetrics.actions) {
          const label = action.label ?? 'Original approval action';
          expect(action.height, label).toBe(44);
          expect(action.scrollWidth, label).toBeLessThanOrEqual(
            action.clientWidth,
          );
          expect(action.scrollHeight, label).toBeLessThanOrEqual(
            action.clientHeight,
          );
        }
        await page.screenshot({
          path: 'qa/screens/m41-withdrawal-review-' + width + '.png',
          fullPage: true,
        });
        await review.screenshot({
          path: 'qa/screens/m41-withdrawal-dialog-' + width + '.png',
        });
        await review
          .getByLabel(
            'I checked this original approval and want to withdraw it',
            { exact: true },
          )
          .check();
        await withdraw.click();
        await expect(review.getByRole('status')).toContainText(
          'Original approval withdrawn.',
        );
        await review
          .getByText('Copy approval details', { exact: true })
          .click();
        const details = await review
          .getByLabel('Original approval details', { exact: true })
          .inputValue();
        for (const token of tokens) expect(details).not.toContain(token);
        await review
          .getByRole('button', { name: 'Back to saved queue', exact: true })
          .click();
        const before = await page.evaluate(
          async ({ url, name }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              return {
                sales: (await db.sales.toArray())
                  .map((s: { amount: number }) => s.amount)
                  .sort((a: number, b: number) => a - b),
                rows: (await db.nativePaymentActions.toArray()).map(
                  (r: { id: string; withdrawalReceipt?: unknown }) => ({
                    id: r.id,
                    withdrawn: !!r.withdrawalReceipt,
                  }),
                ),
              };
            } finally {
              db.close();
            }
          },
          { url, name },
        );
        expect(before.sales).toEqual([700, 1525]);
        const commandId = before.rows.find(
          (r: { withdrawn: boolean }) => r.withdrawn,
        )!.id;
        expect(
          (
            await server.sql.query(
              'select id from public.sales where outlet_id=$1',
              [seed.outletId],
            )
          ).rows,
        ).toHaveLength(0);
        expect(
          (
            await server.sql.query(
              'select command_id from private.native_payment_withdrawals where command_id=$1',
              [commandId],
            )
          ).rows,
        ).toHaveLength(1);
        const pendingBytes = await downloadBackup(page),
          pending = await parsePaymentObservationBackup(
            pendingBytes.toString('utf8'),
          );
        expect(
          pending.evidence.current.tables.sales
            .map((s) => s.amount)
            .sort((a, b) => a - b),
        ).toEqual([700, 1525]);
        const observed = pending.observations.facts.find(
          (f) => f.id === commandId,
        )!;
        expect(observed.observed.withdrawalReceipt?.commandId).toBe(commandId);
        expect(observed.invocation.command.type).toBe('payment.record');
        for (const token of tokens)
          expect(pendingBytes.toString('utf8')).not.toContain(token);
        // The normal sync writer, rather than the withdrawal response, removes
        // the attempted money after checking the genuine original closure.
        await resumeOriginals(page, url, name, socket);
        const reconciled = await page.evaluate(
          async ({ url, name }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              const native = await m.readNativePaymentState(db);
              return {
                waiting: await m.syncWaitingCount(db),
                sales: (await db.sales.toArray()).map(
                  (s: { amount: number }) => s.amount,
                ),
                withdrawals: native.projection.withdrawals.map(
                  (w: { receipt: { commandId: string } }) =>
                    w.receipt.commandId,
                ),
                originals: await db.nativePaymentActions.count(),
                text: (await db.inboxItems.toArray())[0].text,
              };
            } finally {
              db.close();
            }
          },
          { url, name },
        );
        expect(reconciled).toEqual({
          waiting: 0,
          sales: [700],
          withdrawals: [commandId],
          originals: 2,
          text: seed.text,
        });
        expect(
          (
            await server.sql.query(
              'select amount from public.sales where outlet_id=$1',
              [seed.outletId],
            )
          ).rows,
        ).toEqual([{ amount: 700 }]);
        expect(financialRequests()).toBe(0);
        const canonicalBytes = await downloadBackup(page);
        expect(JSON.parse(canonicalBytes.toString('utf8')).formatVersion).toBe(
          3,
        );
        // An independent unconfigured browser restores the pending file entirely
        // offline; historical observations confer no SDK or outgoing authority.
        const pendingBrowser = await restoreOffline(
          browser,
          baseURL!,
          url,
          body,
          width,
          pendingBytes,
          errors,
        );
        coldContext = pendingBrowser.context;
        const cold = pendingBrowser.page;
        await cold.goto('app/inbox/' + seed.itemId);
        await expect(
          cold.getByRole('region', {
            name: 'Imported payment history',
            exact: true,
          }),
        ).toContainText('Backup records an original approval withdrawal.');
        await cold.reload();
        await expect(
          cold.getByRole('region', {
            name: 'Imported payment history',
            exact: true,
          }),
        ).toContainText('Backup records an original approval withdrawal.');
        const restored = await cold.evaluate(
          async ({ url, name }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              return {
                nativeActions: await db.nativePaymentActions.count(),
                outbox: await db.outbox.count(),
                binding: await db.cloudState.count(),
                sessions: await db.syncSessions.count(),
                native: await db.nativePaymentState.count(),
                observations: await db.paymentObservations.count(),
                sales: (await db.sales.toArray())
                  .map((s: { amount: number }) => s.amount)
                  .sort((a: number, b: number) => a - b),
                text: (await db.inboxItems.toArray())[0].text,
              };
            } finally {
              db.close();
            }
          },
          { url, name },
        );
        expect(restored).toEqual({
          nativeActions: 0,
          outbox: 0,
          binding: 0,
          sessions: 0,
          native: 0,
          observations: 1,
          sales: [700, 1525],
          text: seed.text,
        });
        expect(
          (await new AxeBuilder({ page: cold }).analyze()).violations,
        ).toEqual([]);
        const restoredMetrics = await cold.evaluate(() => ({
          width: innerWidth,
          height: document.documentElement.scrollHeight,
          scrollWidth: document.documentElement.scrollWidth,
          overflow: document.documentElement.scrollWidth > innerWidth,
        }));
        expect(restoredMetrics.overflow).toBe(false);
        await cold.screenshot({
          path: 'qa/screens/m41-withdrawal-restored-' + width + '.png',
          fullPage: true,
        });
        await cold
          .getByRole('region', {
            name: 'Imported payment history',
            exact: true,
          })
          .screenshot({
            path: 'qa/screens/m41-withdrawal-history-' + width + '.png',
          });
        await writeFile(
          'qa/screens/m41-withdrawal-metrics-' + width + '.json',
          JSON.stringify({
            width,
            review: reviewMetrics,
            restored: restoredMetrics,
          }) + '\n',
        );
        const repeated = await parsePaymentObservationBackup(
          (await downloadBackup(cold)).toString('utf8'),
        );
        expect(repeated.observations.facts).toEqual(pending.observations.facts);
        expect(repeated.observations.copies).toEqual(
          pending.observations.copies,
        );
        expect(repeated.evidence.current.tables.sales).toEqual(
          pending.evidence.current.tables.sales,
        );
        await coldContext.close();
        coldContext = undefined;
        const canonicalBrowser = await restoreOffline(
          browser,
          baseURL!,
          url,
          body,
          width,
          canonicalBytes,
          errors,
        );
        coldContext = canonicalBrowser.context;
        const canonicalCold = canonicalBrowser.page;
        await canonicalCold.goto('app/inbox/' + seed.itemId);
        const canonicalRestored = await canonicalCold.evaluate(
          async ({ url, name }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              const native = await m.readNativePaymentState(db);
              return {
                mode: native.state.mode,
                withdrawals: native.projection.withdrawals.map(
                  (w: { receipt: { commandId: string } }) =>
                    w.receipt.commandId,
                ),
                nativeActions: await db.nativePaymentActions.count(),
                outbox: await db.outbox.count(),
                binding: await db.cloudState.count(),
                sessions: await db.syncSessions.count(),
                canonical: await db.syncCanonical.count(),
                observations: await db.paymentObservations.count(),
                sales: (await db.sales.toArray()).map(
                  (s: { amount: number }) => s.amount,
                ),
                text: (await db.inboxItems.toArray())[0].text,
              };
            } finally {
              db.close();
            }
          },
          { url, name },
        );
        expect(canonicalRestored).toEqual({
          mode: 'restored',
          withdrawals: [commandId],
          nativeActions: 0,
          outbox: 0,
          binding: 0,
          sessions: 0,
          canonical: 0,
          observations: 0,
          sales: [700],
          text: seed.text,
        });
        const canonicalAgain = await parseNativePaymentBackup(
          (await downloadBackup(canonicalCold)).toString('utf8'),
        );
        expect(
          canonicalAgain.projection.withdrawals!.map(
            (w) => w.receipt.commandId,
          ),
        ).toEqual([commandId]);
        expect(
          canonicalAgain.current.tables.sales.map((s) => s.amount),
        ).toEqual([700]);
        expect(financialRequests()).toBe(0);
        expect(errors).toEqual([]);
      } catch (error) {
        const diagnostic = await page
          .evaluate(
            async ({ url, name }) => {
              const m = await import(url),
                db = new m.MiseDatabase(name);
              try {
                return {
                  sessions: await db.syncSessions.toArray(),
                  canonical: await db.syncCanonical.toArray(),
                  outbox: await db.outbox.toArray(),
                };
              } finally {
                db.close();
              }
            },
            { url, name },
          )
          .catch(() => null);
        await test.info().attach('withdrawal-sync-diagnostic.json', {
          body: Buffer.from(
            JSON.stringify({
              diagnostic,
              server: server.lastError(),
              financialRequests: financialRequests(),
            }),
          ),
          contentType: 'application/json',
        });
        throw error;
      } finally {
        await coldContext?.close();
        await page.context().setOffline(false);
        await server.close();
      }
    },
  );
async function openReviewCopy(page: Page, original: string, width?: number) {
  await page.goto('app/inbox/' + original);
  await page
    .getByRole('button', { name: 'Review payment', exact: true })
    .click();
  const sheet = page.getByRole('dialog', {
    name: 'Review shared payment',
    exact: true,
  });
  const copy = sheet.getByRole('region', { name: 'Withdrawn payment details' });
  const button = copy.getByRole('button', {
    name: 'Open review copy',
    exact: true,
  });
  await expect(copy.getByRole('heading')).toHaveText(
    'These payment details were withdrawn',
  );
  await expect(
    sheet.getByRole('button', { name: 'Save checked details', exact: true }),
  ).toHaveCount(0);
  for (const name of ['Use manual customer payment', 'Copy full original'])
    await expect(
      sheet.getByRole('button', { name, exact: true }),
    ).toBeEnabled();
  await expect(button).toBeDisabled();
  const consent = copy.getByLabel('I want to review a separate copy', {
    exact: true,
  });
  await expect(consent).not.toBeChecked();
  if (width) {
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      await button.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        clipped:
          el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
      })),
    ).toEqual({ height: 44, clipped: false });
    await sheet.screenshot({
      path: 'qa/screens/m41-replacement-review-' + width + '.png',
    });
  }
  await consent.check();
  await button.click();
  await expect(sheet).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Payment', exact: true }),
  ).toBeVisible();
  const id = new URL(page.url()).pathname.split('/').at(-1)!;
  expect(id).toBeTruthy();
  expect(id).not.toBe(original);
  return id;
}

async function readCopyState(
  page: Page,
  url: string,
  name: string,
  originalId: string,
  id: string,
) {
  return page.evaluate(
    async ({ url, name, originalId, id }) => {
      const m = await import(url),
        db = new m.MiseDatabase(name);
      try {
        const original = await db.inboxItems.get(originalId),
          copy = await db.inboxItems.get(id);
        const native = await m.readNativePaymentState(db);
        return {
          items: await db.inboxItems.count(),
          exact:
            original.title === copy.title &&
            original.text === copy.text &&
            original.url === copy.url &&
            original.createdAt === copy.createdAt,
          kind: copy.kind,
          payments: native.projection.payments.length,
          withdrawn: native.projection.withdrawals.map(
            (w: { invocation: { command: { inboxId: string } } }) =>
              w.invocation.command.inboxId,
          ),
          approvals: await db.nativePaymentActions.count(),
          sales: await db.sales.count(),
          binding: await db.cloudState.count(),
          queue: (await db.outbox.toArray()).flatMap(
            (r: {
              commands: { type: string; id: string; itemId?: string }[];
            }) =>
              r.commands.map((c) =>
                c.type === 'inbox.capture'
                  ? { type: c.type, itemId: c.itemId }
                  : { type: c.type, id: c.id },
              ),
          ),
        };
      } finally {
        db.close();
      }
    },
    { url, name, originalId, id },
  );
}

for (const width of [360, 390, 768, 1024, 1440])
  test(
    'a withdrawn capture opens one separate unchecked review online and offline at ' +
      width +
      'px',
    async ({ page, browser, baseURL }) => {
      test.setTimeout(90000);
      const {
        url,
        name,
        body,
        errors,
        server,
        seed,
        socket,
        financialRequests,
      } = await openCheckedSource(page, baseURL!, width);
      let cold: Awaited<ReturnType<typeof restoreOffline>> | undefined;
      try {
        await page.goto('app/settings/sync');
        const row = page
          .getByRole('region', { name: 'Original payment queue' })
          .getByRole('listitem')
          .filter({ hasText: 'Save checked payment' });
        await row
          .getByRole('button', { name: /^Review original approval / })
          .click();
        const dialog = page.getByRole('dialog', {
          name: 'Review original approval',
          exact: true,
        });
        await dialog
          .getByLabel(
            'I checked this original approval and want to withdraw it',
            { exact: true },
          )
          .check();
        await dialog
          .getByRole('button', { name: 'Withdraw this approval', exact: true })
          .click();
        await expect(dialog.getByRole('status')).toContainText(
          'Original approval withdrawn.',
        );
        await dialog
          .getByRole('button', { name: 'Back to saved queue', exact: true })
          .click();
        await resumeOriginals(page, url, name, socket);
        await page
          .getByRole('button', { name: 'Pause sync', exact: true })
          .click();
        await expect(
          page.getByRole('button', { name: 'Resume sync', exact: true }),
        ).toBeEnabled();
        const bytes = await downloadBackup(page);
        const canonical = await parseNativePaymentBackup(
          bytes.toString('utf8'),
        );
        expect(canonical.projection.payments).toEqual([]);
        expect(
          canonical.projection.withdrawals!.map(
            (w) => w.invocation.command.type,
          ),
        ).toEqual(['payment.capture']);
        // The real backup action queues its own audit before any review.
        // Keep that exact command ahead of the single new Inbox capture.
        const beforeCopy = await page.evaluate(
          async ({ url, name }) => {
            const m = await import(url),
              db = new m.MiseDatabase(name);
            try {
              return (await db.outbox.toArray()).flatMap(
                (r: { commands: { type: string; id: string }[] }) =>
                  r.commands.map(({ type, id }) => ({ type, id })),
              );
            } finally {
              db.close();
            }
          },
          { url, name },
        );
        expect(beforeCopy).toEqual([
          { type: 'export.prepare', id: expect.any(String) },
        ]);
        const id = await openReviewCopy(page, seed.itemId, width);
        expect(await openReviewCopy(page, seed.itemId)).toBe(id);
        const expected = {
          items: 2,
          exact: true,
          kind: 'unclassified',
          payments: 0,
          withdrawn: [seed.itemId],
          sales: 0,
        };
        expect(await readCopyState(page, url, name, seed.itemId, id)).toEqual({
          ...expected,
          approvals: 1,
          binding: 1,
          queue: [...beforeCopy, { type: 'inbox.capture', itemId: id }],
        });
        await page
          .getByRole('button', { name: 'Payment', exact: true })
          .click();
        const fresh = page.getByRole('dialog', {
          name: 'Review shared payment',
          exact: true,
        });
        await expect(
          fresh.getByRole('heading', {
            name: 'Review payment text',
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          fresh.locator('.payment-checked').getByRole('checkbox'),
        ).not.toBeChecked();
        await expect(
          fresh.getByRole('button', {
            name: 'Save checked details',
            exact: true,
          }),
        ).toBeDisabled();
        await expect(
          fresh.getByLabel('Amount received (BDT)', { exact: true }),
        ).toBeEnabled();
        cold = await restoreOffline(
          browser,
          baseURL!,
          url,
          body,
          width,
          bytes,
          errors,
        );
        expect(await openReviewCopy(cold.page, seed.itemId)).toBe(id);
        expect(
          await readCopyState(cold.page, url, name, seed.itemId, id),
        ).toEqual({
          ...expected,
          approvals: 0,
          binding: 0,
          queue: [],
        });
        expect(
          (
            await server.sql.query(
              'select id from public.sales where outlet_id=$1',
              [seed.outletId],
            )
          ).rows,
        ).toEqual([]);
        expect(financialRequests()).toBe(0);
        expect(errors).toEqual([]);
      } finally {
        await cold?.context.close();
        await server.close();
      }
    },
  );
