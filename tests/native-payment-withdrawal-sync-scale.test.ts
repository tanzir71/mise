import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { MiseDatabase } from '../apps/web/src/data/db';
import { newInboxId } from '../packages/core/inbox';
import { seedPaymentStorage } from './fixtures/payment-storage';
import { inboxImageFile } from './inbox-fixture';
import { nativePaymentTestServer } from './fixtures/native-payment-server';
import { uploadNativePaymentFixture } from './fixtures/native-payment-upload';
import { readPaymentReviewFrame } from '../apps/web/src/data/payment-review';
import { openConfiguredPaymentSource } from '../apps/web/src/data/payment-review-session';
import {
  recordSavedPayment,
  compareSavedPaymentMoney,
  recordSavedPaymentMoney,
} from '../apps/web/src/data/payment-capture';
import { readNativePaymentQueue } from '../apps/web/src/data/native-payment-review';
import {
  openNativePaymentConflictReview,
  nativePaymentCopyJournalName,
} from '../apps/web/src/data/native-payment-review-session';
import { OriginalCopyJournal } from '../apps/web/src/data/original-copies';
import { parsePaymentObservationBackup } from '../packages/core/payment-observation-backup';
import { parseNativePaymentBackup } from '../packages/core/native-payment-backup';
import { readNativePaymentState } from '../apps/web/src/data/native-payment-state';
import { readPaymentOriginalBasis } from '../packages/core/payment-originals';
import { readPaymentObservations } from '../apps/web/src/data/payment-observations';
import { backupFile } from '../apps/web/src/data/export-files';
import { creditBalance } from '../packages/core/khata';
import { requestSync } from '../apps/web/src/data/sync-session';
import { runSyncCycle } from '../apps/web/src/data/sync-cycle';
import { syncWaitingCount } from '../apps/web/src/data/native-payment-sync-source';

const config = {
    apiUrl: 'https://withdrawal-sync-scale.test',
    publishableKey: 'sb_publishable_scale_test',
  },
  origin = 'https://shop.test';
let server: Awaited<ReturnType<typeof nativePaymentTestServer>>;
const cleanup: (() => Promise<unknown>)[] = [];
beforeAll(async () => {
  server = await nativePaymentTestServer(
    config.apiUrl,
    config.publishableKey,
    origin,
  );
}, 30000);
afterEach(async () => {
  for (const release of cleanup.splice(0).reverse()) await release();
}, 10000);
afterAll(async () => {
  await server?.close();
});
const sha = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

it('full 5000-charge corpus survives SDK withdrawal, pending observation restore and actual canonical retirement without replaying money', async () => {
  const started = performance.now(),
    stage = (name: string) =>
      console.log(
        JSON.stringify({
          stage: 'withdrawal-sync-scale-' + name,
          elapsedMs: performance.now() - started,
        }),
      ),
    db = new MiseDatabase('withdrawal-sync-scale-' + newInboxId());
  cleanup.push(() => db.delete());
  const large = await seedPaymentStorage(db),
    setup = large.setup,
    item = await db.captureInbox({
      text: 'Received Tk 15.25\0\ud800 বাংলা',
      files: [inboxImageFile()],
    }),
    image = (await db.readBackup()).tables.inboxItems.find(
      (i) => i.id === item.id,
    )!.images,
    scope = '/app/' + setup.business.id;
  stage('source');
  let financialRequests = 0;
  const send: typeof fetch = async (url, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Origin', origin);
    if (
      new URL(String(url)).pathname === '/functions/v1/native-payment' &&
      JSON.parse(init.body as string).command.type === 'payment.record'
    )
      financialRequests++;
    const path = new URL(String(url)).pathname.split('/').at(-1)!,
      operation = headers.get('X-Mise-Original-Action'),
      watched =
        [
          'native-payment',
          'native-payment-conflict',
          'sync-read',
          'commands',
        ].includes(path) ||
        (!!operation && /payment|retain/.test(operation)),
      label = path + (operation ? ':' + operation : '');
    if (watched) stage('http-start:' + label);
    const response = await server.handle(
      new Request(url, { ...init, headers }),
    );
    if (watched) stage('http-end:' + label + ':' + response.status);
    return response;
  };
  const installed = await uploadNativePaymentFixture(db, config, scope, send),
    copies = new OriginalCopyJournal(nativePaymentCopyJournalName(db));
  cleanup.push(async () => {
    await installed.sdk.auth.dispose();
    await copies.delete();
    await installed.journal.delete();
  });
  stage('uploaded');
  const frame = await readPaymentReviewFrame(db, setup, item.id),
    opened = await openConfiguredPaymentSource(
      db,
      setup,
      item.id,
      frame.key,
      {},
      {
        storage: installed.sdk.storage,
        auth: installed.sdk.auth,
        send,
        base: '/app/',
      },
    );
  cleanup.push(async () => opened.stop());
  await recordSavedPayment(db, opened.review, {
    checked: true,
    amount: 1525,
    currency: 'BDT',
    method: 'cash',
    methodName: 'Cash',
    reference: 'Complete withdrawal original',
    receivedAt: item.createdAt,
  });
  await recordSavedPaymentMoney(
    db,
    opened.review,
    await compareSavedPaymentMoney(db, opened.review, {
      kind: 'credit',
      id: large.account.id,
    }),
    true,
  );
  stage('approved');
  expect(await db.creditEntries.count()).toBe(5001);
  const queue = await readNativePaymentQueue(db, setup),
    row = queue.rows.find((r) => r.label === 'Record confirmed money')!,
    originals = (await db.nativePaymentActions.toArray()).map((r) => [
      r.id,
      r.originalHash,
    ]),
    owner = await openNativePaymentConflictReview(
      db,
      {
        setup,
        config,
        auth: installed.sdk.auth,
        storage: installed.sdk.storage,
        authScope: scope,
        expectedToken: queue.token,
        send,
      },
      row.id,
    );
  cleanup.push(() => owner.close());
  stage('reviewed');
  if (owner.result.state !== 'review')
    throw Error('The actual current review is required.');
  const result = await owner.withdraw(owner.result, true);
  if (result.state !== 'withdrawn')
    throw Error('The actual nonfinancial closure is required.');
  await owner.close();
  stage('withdrawn');
  expect(await db.creditEntries.count()).toBe(5001);
  expect(
    (await db.nativePaymentActions.get(row.id))!.copyReceipt!.nodeBytes,
  ).toBeGreaterThan(20000000);
  expect(financialRequests).toBe(0);
  const pendingText = await backupFile(
      (await db.readCompleteBackup()).portable,
    ).text(),
    pending = await parsePaymentObservationBackup(pendingText),
    fact = pending.observations.facts.find((f) => f.id === row.id)!;
  stage('pending-file');
  expect(fact.observed.withdrawalReceipt).toEqual(result.receipt);
  expect(pending.evidence.current.tables.creditEntries).toHaveLength(5001);
  expect(pending.evidence.current.tables.customers[0].notes).toHaveLength(
    1000000,
  );
  expect(sha(pending.evidence.current.tables.customers[0].notes)).toBe(
    sha(large.largeNote),
  );
  const nodes = new Map(
      pending.evidence.originalNodes.map((n) => [n.digest, n.json]),
    ),
    original = readPaymentOriginalBasis(
      pending.evidence.originalBases.find((b) => b.root === fact.source!.root)!,
      (key) => nodes.get(key),
    );
  expect(
    original.tables.creditEntries
      .filter((e) => e.sequence <= 5000)
      .sort((a, b) => a.sequence - b.sequence),
  ).toEqual(large.entries);
  expect(
    original.tables.inboxItems.find((i) => i.id === item.id)!.images,
  ).toEqual(image);
  expect(sha(original.tables.customers[0].notes)).toBe(sha(large.largeNote));
  const pendingCold = new MiseDatabase(
    'withdrawal-pending-cold-' + newInboxId(),
  );
  cleanup.push(() => pendingCold.delete());
  await pendingCold.restoreBackup(
    pendingText,
    await pendingCold.previewRestore(pendingText),
  );
  const restored = await readPaymentObservations(pendingCold),
    pendingEntries = await pendingCold.creditEntries.toArray();
  expect(restored!.facts).toEqual(pending.observations.facts);
  expect(restored!.copies).toEqual(pending.observations.copies);
  expect(pendingEntries).toHaveLength(5001);
  expect(
    pendingEntries
      .filter((e) => e.sequence <= 5000)
      .sort((a, b) => a.sequence - b.sequence),
  ).toEqual(large.entries);
  expect(
    creditBalance(
      (await pendingCold.creditAccounts.get(large.account.id))!,
      pendingEntries,
    ),
  ).toBe(498475);
  expect((await pendingCold.customers.toArray())[0].notes).toHaveLength(
    1000000,
  );
  expect(sha((await pendingCold.customers.toArray())[0].notes)).toBe(
    sha(large.largeNote),
  );
  expect(
    (await pendingCold.readBackup()).tables.inboxItems.find(
      (i) => i.id === item.id,
    )!.images,
  ).toEqual(image);
  for (const table of [
    pendingCold.nativePaymentActions,
    pendingCold.outbox,
    pendingCold.cloudState,
    pendingCold.syncCanonical,
    pendingCold.syncSessions,
    pendingCold.nativePaymentState,
  ])
    expect(await table.count()).toBe(0);
  stage('pending-restored');
  const repeated = await parsePaymentObservationBackup(
    await backupFile((await pendingCold.readCompleteBackup()).portable).text(),
  );
  expect(repeated.observations.facts).toEqual(pending.observations.facts);
  expect(repeated.observations.copies).toEqual(pending.observations.copies);
  stage('pending-reexported');
  await requestSync(db, true);
  const controller = new AbortController(),
    running = runSyncCycle(
      db,
      {
        config,
        scope,
        auth: installed.sdk.auth,
        storage: installed.sdk.storage,
        journal: installed.journal,
        send,
      },
      controller.signal,
    );
  cleanup.push(async () => {
    controller.abort();
    await running.catch(() => {});
  });
  const synced = await running;
  expect(
    synced,
    JSON.stringify(await db.syncSessions.get('active')) +
      ' ' +
      server.lastError(),
  ).toBe(true);
  expect(await syncWaitingCount(db)).toBe(0);
  expect(await db.creditEntries.count()).toBe(5000);
  expect(
    (await db.nativePaymentActions.toArray()).map((r) => [
      r.id,
      r.originalHash,
    ]),
  ).toEqual(originals);
  expect(
    (await readNativePaymentState(db))!.projection.withdrawals!.map(
      (w) => w.receipt,
    ),
  ).toEqual([result.receipt]);
  expect(financialRequests).toBe(0);
  stage('synced');
  const canonicalText = await backupFile(
      (await db.readCompleteBackup()).portable,
    ).text(),
    canonical = await parseNativePaymentBackup(canonicalText, { fresh: true }),
    cold = new MiseDatabase('withdrawal-canonical-cold-' + newInboxId());
  cleanup.push(() => cold.delete());
  expect(canonical.projection.withdrawals!.map((w) => w.receipt)).toEqual([
    result.receipt,
  ]);
  await cold.restoreBackup(
    canonicalText,
    await cold.previewRestore(canonicalText),
  );
  const entries = await cold.creditEntries.toArray();
  expect(entries.sort((a, b) => a.sequence - b.sequence)).toEqual(
    large.entries,
  );
  expect(
    creditBalance((await cold.creditAccounts.get(large.account.id))!, entries),
  ).toBe(500000);
  expect((await cold.customers.toArray())[0].notes).toHaveLength(1000000);
  expect(sha((await cold.customers.toArray())[0].notes)).toBe(
    sha(large.largeNote),
  );
  expect(
    (await cold.readBackup()).tables.inboxItems.find((i) => i.id === item.id)!
      .images,
  ).toEqual(image);
  expect((await readNativePaymentState(cold))!.projection.withdrawals).toEqual(
    canonical.projection.withdrawals,
  );
  for (const table of [
    cold.nativePaymentActions,
    cold.outbox,
    cold.cloudState,
    cold.syncCanonical,
    cold.syncSessions,
  ])
    expect(await table.count()).toBe(0);
  expect(
    (
      await server.sql.query(
        'select id from public.credit_entries where outlet_id=$1',
        [setup.outlet.id],
      )
    ).rows,
  ).toHaveLength(5000);
  expect(financialRequests).toBe(0);
  stage('verified');
}, 600000);
