import 'fake-indexeddb/auto';
import { beforeAll, afterAll, afterEach, it, expect, vi } from 'vitest';
import Dexie from 'dexie';
import { MiseDatabase } from '../apps/web/src/data/db';
import { OriginalCopyJournal } from '../apps/web/src/data/original-copies';
import { nativePaymentCopyJournalName } from '../apps/web/src/data/native-payment-review-session';
import { createNativePaymentOutboxSession } from '../apps/web/src/data/native-payment-session';
import { runSyncCycle } from '../apps/web/src/data/sync-cycle';
import {
  requestSync,
  pauseSyncSession,
} from '../apps/web/src/data/sync-session';
import { createSyncRuntime } from '../apps/web/src/data/sync-runtime';
import { syncWaitingCount } from '../apps/web/src/data/native-payment-sync-source';
import { readCanonicalState } from '../apps/web/src/data/cloud-canonical-state';
import { assertCanonicalState } from '../apps/web/src/data/cloud-canonical-state';
import { CloudUploadJournal } from '../apps/web/src/data/cloud-upload';
import { beginLocalUpload } from '../apps/web/src/data/local-outbox';
import { prepareCloudUpload } from '../packages/core/cloud-upload';
import { readNativePaymentState } from '../apps/web/src/data/native-payment-state';
import { readRetainedPaymentOriginals } from '../apps/web/src/data/payment-original-retention';
import { backupFile } from '../apps/web/src/data/export-files';
import {
  parseNativePaymentWorkingBackup,
  createNativePaymentWorkingFactsGraph,
} from '../packages/core/native-payment-working-backup';
import { paymentOriginalReader } from '../packages/core/payment-originals';
import {
  recordSavedPayment,
  startReplacementPaymentReview,
  compareSavedPaymentMoney,
  recordSavedPaymentMoney,
  compareSavedPaymentMoneyUndo,
  undoSavedPaymentMoney,
  openSavedPaymentSource,
  savedPaymentReceipt,
  editSavedPayment,
  recoverSavedPaymentMoneyAction,
  setSavedPaymentVoided,
} from '../apps/web/src/data/payment-capture';
import { readPaymentWorkingRecords } from '../apps/web/src/data/payment-working-records';
import {
  capturePaymentCommand,
  paymentCandidates,
} from '../packages/core/payment-records';
import {
  previewPaymentMoney,
  previewPaymentMoneyUndo,
} from '../packages/core/payment-finance';
import { nativePaymentCommandBase } from '../packages/core/payment-native-commands';
import {
  paymentInvocationHash,
  nativePaymentId,
} from '../packages/core/payment-invocations';
import {
  createNativePaymentAccess,
  type NativePaymentAccess,
} from '../apps/web/src/data/native-payment-access';
import { recordNativePaymentWorkingCommand } from '../apps/web/src/data/native-payment-outbox';
import { inboxSnapshot } from '../packages/core/inbox';
import { backupToken } from '../packages/core/backup';
import { newInboxId } from '../packages/core/inbox';
import { literalToken } from '../packages/core/literal-token';
import { readPaymentReviewFrame } from '../apps/web/src/data/payment-review';
import { inboxImageFile } from './inbox-fixture';
import { openConfiguredPaymentSource } from '../apps/web/src/data/payment-review-session';
import {
  prepareSyncWaitingProof,
  assertSyncWaitingProof,
} from '../apps/web/src/data/native-payment-sync-source';
import { saveCloudConnection } from '../packages/core/cloud-connection';
import { nativePaymentTestServer } from './fixtures/native-payment-server';
import { uploadNativePaymentFixture } from './fixtures/native-payment-upload';
import * as canonicalWriter from '../apps/web/src/data/cloud-sync-apply';
import { readNativePaymentQueue } from '../apps/web/src/data/native-payment-review';
import { openNativePaymentConflictReview } from '../apps/web/src/data/native-payment-review-session';
const config = {
    apiUrl: 'https://native-reconcile.test',
    publishableKey: 'sb_publishable_reconcile_test',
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
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
afterAll(async () => {
  await server?.close();
});
async function fixture(capture = true, image = false) {
  const db = new MiseDatabase('native-reconcile-' + newInboxId());
  cleanup.push(() => db.delete());
  const setup = await db.saveSetup({
      businessType: 'corner_shop',
      marketCode: 'BD',
      name: 'End-user native sync',
      phone: '01712345482',
    }),
    item = await db.captureInbox({
      text: 'Received Tk 15.25\0\ud800 বাংলা',
      ...(image ? { files: [inboxImageFile()] } : {}),
    }),
    scope = '/app/' + setup.business.id;
  const actions: string[] = [];
  const send: typeof fetch = (url, init = {}) => {
    const headers = new Headers(init.headers);
    const action = headers.get('X-Mise-Original-Action');
    if (action) actions.push(action);
    headers.set('Origin', origin);
    return server.handle(new Request(url, { ...init, headers }));
  };
  const f = await uploadNativePaymentFixture(db, config, scope, send);
  const journal = new OriginalCopyJournal(nativePaymentCopyJournalName(db)),
    session = await createNativePaymentOutboxSession(db, {
      config,
      authScope: scope,
      auth: f.sdk.auth,
      storage: f.sdk.storage,
      journal,
      send,
    }),
    frame = await readPaymentReviewFrame(db, setup, item.id),
    opened = await openConfiguredPaymentSource(
      db,
      setup,
      item.id,
      frame.key,
      {},
      { storage: f.sdk.storage, auth: f.sdk.auth, send, base: '/app/' },
    ),
    review = opened.review;
  cleanup.push(async () => {
    opened.stop();
    session.stop();
    await f.sdk.auth.dispose();
    await journal.delete();
    await f.journal.delete();
  });
  if (capture) {
    await recordSavedPayment(db, review, {
      checked: true,
      amount: 1525,
      currency: 'BDT',
      method: 'cash',
      methodName: 'Cash',
      reference: 'Original canonical receipt',
      receivedAt: item.createdAt,
    });
    await recordSavedPaymentMoney(
      db,
      review,
      await compareSavedPaymentMoney(db, review, {
        kind: 'counter',
        who: 'Original buyer',
      }),
      true,
    );
  }
  return {
    ...f,
    db,
    setup,
    item,
    session,
    copies: journal,
    send,
    scope,
    review,
    actions,
  };
}
it('a real initial upload and original native queue reach one accepted cursor without legacy receipts or repeated money', async () => {
  const f = await fixture();
  await f.db.saveCustomer({
    name: 'After native payment',
    nickname: '',
    phone: '',
    address: '',
    notes: '',
    tags: [],
  });
  const original = (await f.db.nativePaymentActions.toArray()).map((r) => [
      r.id,
      r.original,
      r.originalHash,
    ]),
    markers = (await f.db.outbox.toArray()).filter(
      (r) => r.status === 'retained',
    ),
    money = literalToken(await f.db.sales.toArray());
  await requestSync(f.db, true);
  const completed = await runSyncCycle(f.db, {
    config,
    scope: f.scope,
    auth: f.sdk.auth,
    storage: f.sdk.storage,
    journal: f.journal,
    send: f.send,
  });
  expect(
    completed,
    JSON.stringify(await f.db.syncSessions.get('active')) +
      ' ' +
      server.lastError(),
  ).toBe(true);
  const canonical = await readCanonicalState(f.db),
    native = await readNativePaymentState(f.db),
    state = (await f.db.syncSessions.get('active'))!;
  expect(native!.projection.payments).toHaveLength(1);
  expect(native!.projection.actions).toHaveLength(2);
  expect(await f.db.payments.count()).toBe(0);
  expect(literalToken(await f.db.sales.toArray())).toBe(money);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(1);
  expect(await f.db.customers.count()).toBe(1);
  expect(await syncWaitingCount(f.db)).toBe(0);
  expect(state.confirmed).toBe(state.requested);
  expect(state.lastConfirmedAt).not.toBeNull();
  expect(canonical.base.snapshot.cursor).toBeTruthy();
  expect(f.actions).toContain('read');
  expect(f.actions).toContain('payment-inspect');
  expect(f.actions).not.toContain('payment-read');
  expect(
    (await f.db.nativePaymentActions.toArray()).map((r) => [
      r.id,
      r.original,
      r.originalHash,
    ]),
  ).toEqual(original);
  expect(
    (await f.db.outbox.toArray()).filter((r) => r.status === 'retained'),
  ).toEqual(markers);
  expect(
    (await f.db.nativePaymentActions.toArray()).every(
      (r) => r.state === 'applied',
    ),
  ).toBe(true);
  await f.db.recordSale({
    expression: '3',
    method: 'cash',
    who: 'Ordinary cash after native adoption',
  });
  await requestSync(f.db, true);
  expect(
    await runSyncCycle(f.db, {
      config,
      scope: f.scope,
      auth: f.sdk.auth,
      storage: f.sdk.storage,
      journal: f.journal,
      send: f.send,
    }),
  ).toBe(true);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(2);
  expect(await syncWaitingCount(f.db)).toBe(0);
}, 60000);

it('normal sync retires a withdrawn financial approval while keeping a later ordinary cash sale', async () => {
  const f = await fixture(),
    original = (await f.db.nativePaymentActions.toArray()).find(
      (r) => r.original.invocation.command.type === 'payment.record',
    )!;
  await f.db.recordSale({
    expression: '7',
    method: 'cash',
    who: 'Later ordinary cash',
  });
  const queue = await readNativePaymentQueue(f.db, f.setup),
    owner = await openNativePaymentConflictReview(
      f.db,
      {
        setup: f.setup,
        config,
        auth: f.sdk.auth,
        storage: f.sdk.storage,
        authScope: f.scope,
        expectedToken: queue.token,
        send: f.send,
      },
      original.id,
    );
  try {
    if (owner.result.state !== 'review')
      throw Error('Expected the current original review.');
    await owner.withdraw(owner.result, true);
  } finally {
    await owner.close();
  }
  expect(
    (await f.db.sales.toArray()).map((s) => s.amount).sort((a, b) => a - b),
  ).toEqual([700, 1525]);
  const backup = await f.db.readCompleteBackup();
  await f.db.recordPreparedExport({
    outletId: f.setup.outlet.id,
    actorId: f.setup.owner.id,
    format: 'json',
    datasets: [],
    rows: Object.values(backup.current.tables).reduce(
      (sum, rows) => sum + rows.length,
      0,
    ),
    filename: 'pending-withdrawal.json',
    capturedAt: backup.current.exportedAt,
    from: null,
    to: null,
    includePhones: true,
  });
  await requestSync(f.db, true);
  const adoption = vi.spyOn(canonicalWriter, 'adoptOwnerUpload');
  try {
    const result = await runSyncCycle(f.db, {
      config,
      scope: f.scope,
      auth: f.sdk.auth,
      storage: f.sdk.storage,
      journal: f.journal,
      send: f.send,
    });
    // Preserve the real writer's rejection in diagnostics instead of hiding it
    // behind the public retry state returned by the controller.
    if (!result && adoption.mock.results.length)
      await adoption.mock.results[0].value;
    expect(
      result,
      JSON.stringify(await f.db.syncSessions.get('active')) +
        ' ' +
        server.lastError(),
    ).toBe(true);
  } finally {
    adoption.mockRestore();
  }
  expect((await f.db.sales.toArray()).map((s) => s.amount)).toEqual([700]);
  expect(
    (await readNativePaymentState(f.db))!.projection.withdrawals!.map(
      (w) => w.receipt.commandId,
    ),
  ).toEqual([original.id]);
  expect(await syncWaitingCount(f.db)).toBe(0);
  expect(
    (
      await server.sql.query(
        'select amount from public.sales where outlet_id=$1',
        [f.setup.outlet.id],
      )
    ).rows,
  ).toEqual([{ amount: 700 }]);
  expect(
    (await f.db.nativePaymentActions.get(original.id))!.withdrawalReceipt,
  ).not.toBeNull();
}, 60000);

it('the runtime wakes for new original work without treating uncertain canonical presentation as another local command', async () => {
  const f = await fixture();
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  await pauseSyncSession(f.db);
  const initial = (await f.db.syncSessions.get('active'))!.requested,
    runtime = createSyncRuntime(f.db, {
      config,
      scope: f.scope,
      auth: f.sdk.auth,
      storage: f.sdk.storage,
      journal: f.journal,
      send: f.send,
      online: () => true,
    });
  try {
    await vi.waitFor(async () =>
      expect(
        (await f.db.syncSessions.get('active'))!.requested,
      ).toBeGreaterThan(initial),
    );
    const before = (await f.db.syncSessions.get('active'))!.requested,
      node = (await f.db.nativePaymentValues.toArray())[0],
      sequence = (await f.db.cloudState.get('binding'))!.sequence;
    await f.db.nativePaymentValues.delete(node.digest);
    // A receipt refresh writes the same original journal row. Its observed
    // waiting count may be uncertain while another canonical proof changes.
    await f.db.nativePaymentActions.put(
      (await f.db.nativePaymentActions.toArray())[0],
    );
    expect(await syncWaitingCount(f.db)).toBeGreaterThan(0);
    // Let the actual 100ms observer debounce finish while the shop stays paused.
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect((await f.db.syncSessions.get('active'))!.requested).toBe(before);
    await f.db.nativePaymentValues.put(node);
    await f.db.recordSale({ expression: '7', method: 'cash' });
    expect((await f.db.cloudState.get('binding'))!.sequence).toBe(sequence + 1);
    await vi.waitFor(async () =>
      expect(
        (await f.db.syncSessions.get('active'))!.requested,
      ).toBeGreaterThan(before),
    );
    expect((await f.db.syncSessions.get('active'))!.paused).toBe(true);
  } finally {
    await runtime.stop();
  }
}, 30000);

it('prepared original corruption is rechecked between local preparation and leased delivery without sending or changing money', async () => {
  const f = await fixture();
  await f.session.prepare();
  const before = backupToken(await f.db.readBackup()),
    prepared = OriginalCopyJournal.prototype.prepared;
  let changed = false,
    nativeCalls = 0,
    repair: (() => Promise<unknown>) | undefined;
  const fault = vi
    .spyOn(OriginalCopyJournal.prototype, 'prepared')
    .mockImplementation(async function (
      this: OriginalCopyJournal,
      ...args: Parameters<typeof prepared>
    ) {
      const result = await prepared.apply(this, args);
      if (
        result &&
        !changed &&
        this.name === nativePaymentCopyJournalName(f.db)
      ) {
        const value = (await this.values.toArray())[0];
        if (!value) throw Error('Expected the complete prepared copy.');
        changed = true;
        repair = () => f.copies.values.put(value);
        await this.values.put({ ...value, json: 'changed stored bytes' });
      }
      return result;
    });
  try {
    await requestSync(f.db, true);
    const send: typeof fetch = (url, init) => {
      if (new URL(String(url)).pathname === '/functions/v1/native-payment')
        nativeCalls++;
      return f.send(url, init);
    };
    expect(
      await runSyncCycle(f.db, {
        config,
        scope: f.scope,
        auth: f.sdk.auth,
        storage: f.sdk.storage,
        journal: f.journal,
        send,
      }),
    ).toBe(false);
    expect(changed).toBe(true);
    expect(nativeCalls).toBe(0);
    expect(backupToken(await f.db.readBackup())).toBe(before);
    expect(
      (await f.db.nativePaymentActions.toArray()).every(
        (r) => !r.nativeReceipt,
      ),
    ).toBe(true);
    expect(
      (
        await server.sql.query(
          'select id from public.sales where outlet_id=$1',
          [f.setup.outlet.id],
        )
      ).rows,
    ).toEqual([]);
  } finally {
    fault.mockRestore();
    await repair?.();
  }
}, 60000);

it('verified delivered bytes remain private and cannot outlive their actual connection', async () => {
  const f = await fixture();
  await f.session.deliver();
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  const link = (await readNativePaymentState(f.db))!.projection.actions[0]
      .source,
    first = (await f.session.readDeliveredOriginal(link))!;
  expect(first).not.toBeNull();
  first.portable.exportedAt++;
  const second = (await f.session.readDeliveredOriginal(link))!;
  expect(second.portable.exportedAt).not.toBe(first.portable.exportedAt);
  expect(
    await f.session.readDeliveredOriginal({
      ...link,
      linkedAt: link.linkedAt + 1,
    }),
  ).toBeNull();
  saveCloudConnection(f.sdk.storage, {
    ...config,
    apiUrl: 'https://changed-installation.test',
  });
  await expect(f.session.readDeliveredOriginal(link)).rejects.toThrow();
  saveCloudConnection(f.sdk.storage, config);
  await expect(f.session.readDeliveredOriginal(link)).rejects.toThrow();
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(1);
}, 60000);
it('cached delivered source cannot bypass a fresh backend original inspection after revocation', async () => {
  const f = await fixture();
  let inspected = false;
  const send: typeof fetch = async (url, init) => {
    if (
      new Headers(init?.headers).get('X-Mise-Original-Action') ===
      'payment-inspect'
    ) {
      inspected = true;
      await server.sql.query(
        'update public.members set active=false where id=$1',
        [f.setup.owner.id],
      );
    }
    return f.send(url, init);
  };
  await requestSync(f.db, true);
  expect(await cycle(f, send)).toBe(false);
  expect(inspected).toBe(true);
  expect(await f.db.syncCanonical.count()).toBe(0);
  expect(await f.db.payments.count()).toBe(1);
  expect(await syncWaitingCount(f.db)).toBeGreaterThan(0);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(1);
}, 60000);

const cycle = (
  f: Awaited<ReturnType<typeof fixture>>,
  send = f.send,
  signal?: AbortSignal,
) =>
  runSyncCycle(
    f.db,
    {
      config,
      scope: f.scope,
      auth: f.sdk.auth,
      storage: f.sdk.storage,
      journal: f.journal,
      send,
    },
    signal,
  );

async function workingFixture() {
  const f = await fixture();
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  const access = await createNativePaymentAccess(f.db, {
    config,
    authScope: f.scope,
    auth: f.sdk.auth,
    storage: f.sdk.storage,
    journal: f.copies,
    send: f.send,
  });
  cleanup.push(async () => {
    access.stop();
  });
  return { ...f, access };
}

async function withdrawOriginal(
  f: Awaited<ReturnType<typeof fixture>>,
  id: string,
) {
  const queue = await readNativePaymentQueue(f.db, f.setup);
  const owner = await openNativePaymentConflictReview(
    f.db,
    {
      setup: f.setup,
      config,
      auth: f.sdk.auth,
      storage: f.sdk.storage,
      authScope: f.scope,
      expectedToken: queue.token,
      send: f.send,
    },
    id,
  );
  try {
    if (owner.result.state !== 'review')
      throw Error('Expected a checked original review.');
    expect((await owner.withdraw(owner.result, true)).state).toBe('withdrawn');
  } finally {
    await owner.close();
  }
}

async function withdrawnSource(image = false) {
  const f = await fixture(false, image);
  const checked = {
    checked: true as const,
    amount: 1525,
    currency: 'BDT' as const,
    method: 'cash' as const,
    methodName: 'Cash',
    reference: 'Withdrawn capture',
    receivedAt: f.item.createdAt,
  };
  const first = await recordSavedPayment(f.db, f.review, checked);
  await withdrawOriginal(f, first.payment.eventId);
  const before = await readPaymentReviewFrame(f.db, f.setup, f.item.id);
  expect(before.withdrawnCapture).toBeNull();
  await expect(
    startReplacementPaymentReview(f.db, f.review, 'pending', true),
  ).rejects.toThrow();
  await requestSync(f.db, true);
  const done = await cycle(f);
  expect(
    done,
    JSON.stringify(await f.db.syncSessions.get('active')) + server.lastError(),
  ).toBe(true);
  const setup = (await f.db.setup())!;
  const frame = await readPaymentReviewFrame(f.db, setup, f.item.id);
  expect(frame.withdrawnCapture).toBeTruthy();
  const review = await f.session.review(f.item.id);
  expect(await savedPaymentReceipt(f.db, review)).toBeNull();
  return {
    ...f,
    setup,
    review,
    first,
    checked,
    token: frame.withdrawnCapture!,
  };
}

it('a replacement review creates one fresh source across two tabs and syncs only the newly checked payment', async () => {
  const f = await withdrawnSource(true);
  const db2 = new MiseDatabase(f.db.name);
  cleanup.push(async () => db2.close());
  const secondSession = await createNativePaymentOutboxSession(db2, {
    config,
    authScope: f.scope,
    auth: f.sdk.auth,
    storage: f.sdk.storage,
    journal: f.copies,
    send: f.send,
  });
  cleanup.push(async () => secondSession.stop());
  const other = await secondSession.review(f.item.id);
  const [id, again] = await Promise.all([
    startReplacementPaymentReview(f.db, f.review, f.token, true),
    startReplacementPaymentReview(db2, other, f.token, true),
  ]);
  expect(id).toBe(again);
  expect(id).not.toBe(f.item.id);
  const source = (await f.db.inboxItems.get(id))!;
  expect(source.kind).toBe('unclassified');
  expect(source.createdAt).toBe(f.item.createdAt);
  expect(source.text).toBe(f.item.text);
  expect(source.images[0].id).not.toBe(f.item.images[0].id);
  expect(await source.images[0].blob.arrayBuffer()).toEqual(
    await f.item.images[0].blob.arrayBuffer(),
  );
  expect(await f.db.inboxItems.count()).toBe(2);
  expect(await f.db.sales.count()).toBe(0);
  expect((await readPaymentWorkingRecords(f.db, f.setup)).payments).toEqual([]);
  expect(
    (await f.db.outbox.toArray()).flatMap((q) => q.commands).map((c) => c.type),
  ).toEqual(['inbox.capture']);
  expect(await f.db.nativePaymentActions.count()).toBe(1);
  const fresh = await f.session.review(id);
  const replacement = await recordSavedPayment(f.db, fresh, {
    ...f.checked,
    amount: 1535,
  });
  expect(replacement.payment.id).not.toBe(f.first.payment.id);
  expect(replacement.payment.eventId).not.toBe(f.first.payment.eventId);
  expect(replacement.payment.amount).toBe(1535);
  await requestSync(f.db, true);
  const done = await cycle(f);
  expect(
    done,
    JSON.stringify(await f.db.syncSessions.get('active')) + server.lastError(),
  ).toBe(true);
  const native = (await readNativePaymentState(f.db))!.projection;
  expect(native.withdrawals!.map((w) => w.receipt.commandId)).toEqual([
    f.first.payment.eventId,
  ]);
  expect(native.payments.map((p) => p.id)).toEqual([replacement.payment.id]);
  expect(await syncWaitingCount(f.db)).toBe(0);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toEqual([]);
}, 60000);

it('a replacement review rejects stale consent, copied capabilities and changed image bytes, and rolls back a failed audit', async () => {
  const f = await withdrawnSource(true);
  const before = await f.db.readBackup();
  const queued = await f.db.outbox.toArray();
  await expect(
    startReplacementPaymentReview(f.db, f.review, f.token, false),
  ).rejects.toThrow('Confirm');
  await expect(
    startReplacementPaymentReview(
      f.db,
      structuredClone(f.review),
      f.token,
      true,
    ),
  ).rejects.toThrow();
  await expect(
    startReplacementPaymentReview(f.db, f.review, f.token + 'x', true),
  ).rejects.toThrow();
  const fail = () => {
    throw Error('audit quota');
  };
  f.db.events.hook('creating', fail);
  try {
    await expect(
      startReplacementPaymentReview(f.db, f.review, f.token, true),
    ).rejects.toThrow('audit quota');
  } finally {
    f.db.events.hook('creating').unsubscribe(fail);
  }
  expect(backupToken(await f.db.readBackup())).toBe(backupToken(before));
  expect(await f.db.outbox.toArray()).toEqual(queued);
  const item = (await f.db.inboxItems.get(f.item.id))!;
  const image = item.images[0],
    bytes = new Uint8Array(await image.blob.arrayBuffer());
  bytes[bytes.length - 1] ^= 1;
  image.blob = new Blob([bytes], { type: image.type });
  await f.db.inboxItems.put(item);
  await expect(
    startReplacementPaymentReview(f.db, f.review, f.token, true),
  ).rejects.toThrow();
  expect(await f.db.inboxItems.count()).toBe(1);
  expect(await f.db.sales.count()).toBe(0);
}, 60000);

it('a replacement review reopens the sorted copy and refuses an altered audit or archived original', async () => {
  const f = await withdrawnSource();
  const text = await backupFile(
    (await f.db.readCompleteBackup()).portable,
  ).text();
  const cold = coldWorkingDatabase();
  await cold.restoreBackup(text, await cold.previewRestore(text));
  const setup = (await cold.setup())!;
  const frame = await readPaymentReviewFrame(cold, setup, f.item.id);
  const saved = await openSavedPaymentSource(
    cold,
    f.item.id,
    frame.destination,
  );
  const open = () =>
    startReplacementPaymentReview(cold, saved, frame.withdrawnCapture!, true);
  const id = await open();
  const sorted = await cold.changeInbox(id, 1, { kind: 'payment' });
  expect(await open()).toBe(id);
  expect(await cold.inboxItems.get(id)).toEqual(sorted);
  const event = (await cold.events.toArray()).find(
    (e) => e.command === 'inbox.capture' && e.inboxId === id,
  )!;
  await cold.events.put({ ...event, after: null });
  await expect(open()).rejects.toThrow();
  await cold.events.put(event);
  await cold.changeInbox(f.item.id, frame.item.revision, { archived: true });
  await expect(open()).rejects.toThrow();
  const archived = await openSavedPaymentSource(
    cold,
    f.item.id,
    frame.destination,
  );
  await expect(
    startReplacementPaymentReview(
      cold,
      archived,
      frame.withdrawnCapture!,
      true,
    ),
  ).rejects.toThrow();
  expect(await cold.inboxItems.count()).toBe(2);
  expect(await cold.sales.count()).toBe(0);
  expect(await cold.nativePaymentActions.count()).toBe(0);
  expect(await cold.outbox.count()).toBe(0);
}, 60000);

it.each([false, true])(
  'a replacement review after cold restore remains local and cannot revive the withdrawn approval (image %s)',
  async (image) => {
    const f = await withdrawnSource(image);
    const text = await backupFile(
      (await f.db.readCompleteBackup()).portable,
    ).text();
    const cold = coldWorkingDatabase();
    await cold.restoreBackup(text, await cold.previewRestore(text));
    const setup = (await cold.setup())!;
    const frame = await readPaymentReviewFrame(cold, setup, f.item.id);
    const saved = await openSavedPaymentSource(
      cold,
      f.item.id,
      frame.destination,
    );
    await expect(recordSavedPayment(cold, saved, f.checked)).rejects.toThrow(
      /withdrawn/,
    );
    const id = await startReplacementPaymentReview(
      cold,
      saved,
      frame.withdrawnCapture!,
      true,
    );
    expect(
      await startReplacementPaymentReview(
        cold,
        saved,
        frame.withdrawnCapture!,
        true,
      ),
    ).toBe(id);
    expect(await cold.inboxItems.count()).toBe(2);
    expect(await cold.nativePaymentActions.count()).toBe(0);
    expect(await cold.cloudState.count()).toBe(0);
    expect(await cold.outbox.count()).toBe(0);
    expect(await cold.sales.count()).toBe(0);
    const fresh = await openSavedPaymentSource(cold, id, frame.destination);
    const recorded = await recordSavedPayment(cold, fresh, f.checked);
    expect(recorded.payment.id).not.toBe(f.first.payment.id);
    expect(await cold.outbox.count()).toBe(0);
    expect(
      (await cold.nativePaymentActions.toArray()).map((a) => a.state),
    ).toEqual(['local']);
  },
  60000,
);
it('a replacement review for withdrawn money requires new consent on the accepted source and delivers once', async () => {
  const f = await fixture();
  const retired = (await f.db.nativePaymentActions.toArray()).find(
    (r) => r.original.invocation.command.type === 'payment.record',
  )!;
  await f.db.recordSale({
    expression: '7',
    method: 'cash',
    who: 'Independent sale',
  });
  await withdrawOriginal(f, retired.id);
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  const setup = (await f.db.setup())!;
  const frame = await readPaymentReviewFrame(f.db, setup, f.item.id);
  expect(frame.withdrawnCapture).toBeNull();
  expect(frame.withdrawnRecording).toBe(true);
  const opened = await openConfiguredPaymentSource(
    f.db,
    setup,
    f.item.id,
    frame.key,
    {},
    {
      storage: f.sdk.storage,
      auth: f.sdk.auth,
      send: f.send,
      base: '/app/',
    },
  );
  cleanup.push(async () => opened.stop());
  const { review } = opened;
  const comparison = await compareSavedPaymentMoney(f.db, review, {
    kind: 'counter',
    who: 'Checked buyer',
  });
  const id = newInboxId();
  await expect(
    recordSavedPaymentMoney(f.db, review, comparison, false, id),
  ).rejects.toThrow('Confirm');
  await expect(
    recordSavedPaymentMoney(f.db, review, comparison, true, retired.id),
  ).rejects.toThrow();
  expect((await f.db.sales.toArray()).map((s) => s.amount)).toEqual([700]);
  expect(await syncWaitingCount(f.db)).toBe(0);
  const recorded = await recordSavedPaymentMoney(
    f.db,
    review,
    comparison,
    true,
    id,
  );
  const again = await recordSavedPaymentMoney(
    f.db,
    review,
    comparison,
    true,
    id,
  );
  expect(again.payment).toEqual(recorded.payment);
  expect(again.payment.postings).toHaveLength(1);
  expect(again.payment.inboxId).toBe(f.item.id);
  expect(await f.db.inboxItems.count()).toBe(1);
  for (let attempt = 0; attempt < 2; attempt++) {
    await requestSync(f.db, true);
    const synced = await cycle(f);
    expect(
      synced,
      JSON.stringify(await f.db.syncSessions.get('active')) +
        server.lastError(),
    ).toBe(true);
    expect(await syncWaitingCount(f.db)).toBe(0);
    const native = (await readNativePaymentState(f.db))!.projection;
    expect(native.withdrawals!.map((w) => w.receipt.commandId)).toEqual([
      retired.id,
    ]);
    expect(native.payments[0].postings).toHaveLength(1);
    expect(
      (
        await server.sql.query(
          'select amount from public.sales where outlet_id=$1 order by amount',
          [setup.outlet.id],
        )
      ).rows,
    ).toEqual([{ amount: 700 }, { amount: 1525 }]);
  }
}, 60000);

async function workingUndoInput(f: Awaited<ReturnType<typeof workingFixture>>) {
  const setup = (await f.db.setup())!,
    data = await readPaymentWorkingRecords(f.db, setup),
    source = (await f.db.inboxItems.get(f.item.id))!,
    payment = data.payments[0],
    comparison = previewPaymentMoneyUndo(payment, data.records);
  return {
    ...nativePaymentCommandBase(setup, source, payment, newInboxId()),
    type: 'payment.record-undo' as const,
    comparisonHash: paymentInvocationHash(JSON.parse(comparison.fingerprint)),
    confirmedUndo: true as const,
  };
}

it('a native working undo keeps the actual accepted preimage and retries its original result without repeating money', async () => {
  const f = await workingFixture(),
    before = (await readNativePaymentState(f.db))!,
    command = await workingUndoInput(f),
    original = before.projection.payments[0],
    result = await recordNativePaymentWorkingCommand(f.db, command, f.access),
    snapshot = literalToken([
      await f.db.sales.toArray(),
      await f.db.events.toArray(),
      await f.db.outbox.toArray(),
      await f.db.nativePaymentActions.toArray(),
    ]);
  expect(result.recovered).toBe(false);
  expect(result.action.state).toBe('pending');
  expect(
    result.action.original.changes.find((c) => c.table === 'payments')!.before,
  ).toEqual(original);
  expect(result.payment.revision).toBe(original.revision + 1);
  expect((await f.db.sales.toArray())[0].voidedAt).toBeDefined();
  expect(await f.db.payments.count()).toBe(0);
  expect(
    (await f.db.events.toArray()).some((e) => e.command.startsWith('payment.')),
  ).toBe(false);
  expect(
    (await readPaymentWorkingRecords(f.db, (await f.db.setup())!)).payments,
  ).toEqual([result.payment]);
  const retry = await recordNativePaymentWorkingCommand(
    f.db,
    command,
    f.access,
  );
  expect(retry.recovered).toBe(true);
  expect(retry.action).toEqual(result.action);
  expect(
    literalToken([
      await f.db.sales.toArray(),
      await f.db.events.toArray(),
      await f.db.outbox.toArray(),
      await f.db.nativePaymentActions.toArray(),
    ]),
  ).toBe(snapshot);
  expect((await readNativePaymentState(f.db))!.wire).toEqual(before.wire);
  expect(await syncWaitingCount(f.db)).toBeGreaterThan(0);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(1);
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  expect((await readNativePaymentState(f.db))!.projection.payments).toEqual([
    result.payment,
  ]);
  expect(await syncWaitingCount(f.db)).toBe(0);
  expect((await f.db.nativePaymentActions.get(command.id))!.originalHash).toBe(
    result.action.originalHash,
  );
}, 60000);

it('metadata-only working changes share their original transaction with actual financial undo', async () => {
  const f = await workingFixture(),
    command = await workingUndoInput(f),
    count = await f.db.outbox.count();
  await f.db.transaction('rw', f.db.tables, async () => {
    const undone = await recordNativePaymentWorkingCommand(
        f.db,
        command,
        f.access,
      ),
      setup = (await f.db.setup())!,
      source = (await f.db.inboxItems.get(f.item.id))!;
    const voided = await recordNativePaymentWorkingCommand(
      f.db,
      {
        ...nativePaymentCommandBase(
          setup,
          source,
          undone.payment,
          newInboxId(),
        ),
        type: 'payment.void',
      },
      f.access,
    );
    expect(voided.action.original.group.id).toBe(
      undone.action.original.group.id,
    );
    expect(voided.action.original.group.index).toBe(1);
    expect(voided.action.original.marker!.entryId).toBe(
      undone.action.original.marker!.entryId,
    );
    expect(
      voided.action.original.changes.every(
        (c) => c.table === 'payments' || c.table === 'events',
      ),
    ).toBe(true);
  });
  expect(await f.db.outbox.count()).toBe(count + 1);
  expect(
    (await readPaymentWorkingRecords(f.db, (await f.db.setup())!)).payments[0]
      .voidedAt,
  ).toBeDefined();
  expect(await f.db.payments.count()).toBe(0);
}, 60000);

it('a genuinely new payment can be captured and financially recorded after canonical history without copying native metadata into ordinary tables', async () => {
  const f = await workingFixture(),
    setup = (await f.db.setup())!,
    source = await f.db.captureInbox({
      text: 'Received Tk 25.00, another transfer',
    }),
    accepted = (await readNativePaymentState(f.db))!;
  let id = '';
  await f.db.transaction('rw', f.db.tables, async () => {
    const captured = await recordNativePaymentWorkingCommand(
        f.db,
        {
          ...nativePaymentCommandBase(
            setup,
            source,
            null,
            nativePaymentId(source.id, 'capture'),
          ),
          type: 'payment.capture',
          input: {
            checked: true,
            amount: 2500,
            currency: 'BDT',
            method: 'cash',
            methodName: 'Cash',
            reference: 'Another genuine working source',
            receivedAt: source.createdAt,
          },
          context: {
            receivedAt: source.createdAt,
            timeZone: setup.outlet.timezone,
            currency: setup.outlet.currency,
            market: setup.business.marketCode,
          },
          kind: 'sms',
        },
        f.access,
      ),
      data = await readPaymentWorkingRecords(f.db, setup),
      target = { kind: 'counter' as const, who: 'Second actual buyer' },
      preview = previewPaymentMoney(
        captured.payment,
        data.records,
        data.payments,
        target,
      );
    const recorded = await recordNativePaymentWorkingCommand(
      f.db,
      {
        ...nativePaymentCommandBase(
          setup,
          source,
          captured.payment,
          newInboxId(),
        ),
        type: 'payment.record',
        target,
        targetHash: paymentInvocationHash(
          JSON.parse(preview.target.fingerprint),
        ),
        note: '',
        confirmedNewMoney: true,
      },
      f.access,
    );
    id = recorded.payment.id;
    expect(recorded.action.original.group.index).toBe(1);
    expect(recorded.action.original.marker!.entryId).toBe(
      captured.action.original.marker!.entryId,
    );
  });
  const data = await readPaymentWorkingRecords(f.db, setup);
  expect(data.payments).toHaveLength(2);
  expect(
    data.payments.find((p) => p.id === id)!.postings![0].money.amount,
  ).toBe(2500);
  expect(data.records.sales.map((s) => s.amount).sort((a, b) => a - b)).toEqual(
    [1525, 2500],
  );
  expect(await f.db.payments.count()).toBe(0);
  expect((await readNativePaymentState(f.db))!.wire).toEqual(accepted.wire);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(1);
  const pendingText = await backupFile(
      (await f.db.readCompleteBackup()).portable,
    ).text(),
    pending = await parseNativePaymentWorkingBackup(pendingText, {
      fresh: true,
    }),
    cold = coldWorkingDatabase();
  expect(pending.facts.facts).toHaveLength(2);
  await cold.restoreBackup(pendingText, await cold.previewRestore(pendingText));
  expect(
    (await readPaymentWorkingRecords(cold, (await cold.setup())!)).payments,
  ).toEqual(data.payments);
  expect(await cold.sales.toArray()).toEqual(await f.db.sales.toArray());
  expect(await cold.nativePaymentActions.count()).toBe(0);
  expect(await cold.outbox.count()).toBe(0);
  expect(await cold.cloudState.count()).toBe(0);
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  expect(
    (await readNativePaymentState(f.db))!.projection.payments,
  ).toHaveLength(2);
  expect(await syncWaitingCount(f.db)).toBe(0);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(2);
}, 60000);

it('a native working journal quota failure rolls back money, metadata and the shared sequence together', async () => {
  const f = await workingFixture(),
    command = await workingUndoInput(f),
    before = literalToken([
      await f.db.sales.toArray(),
      await f.db.events.toArray(),
      await f.db.outbox.toArray(),
      await f.db.cloudState.toArray(),
      await f.db.nativePaymentActions.toArray(),
    ]);
  const quota = () => {
    throw new DOMException('Working journal full', 'QuotaExceededError');
  };
  f.db.nativePaymentActions.hook('creating', quota);
  try {
    await expect(
      recordNativePaymentWorkingCommand(f.db, command, f.access),
    ).rejects.toThrow('Working journal full');
  } finally {
    f.db.nativePaymentActions.hook('creating').unsubscribe(quota);
  }
  expect(
    literalToken([
      await f.db.sales.toArray(),
      await f.db.events.toArray(),
      await f.db.outbox.toArray(),
      await f.db.cloudState.toArray(),
      await f.db.nativePaymentActions.toArray(),
    ]),
  ).toBe(before);
  expect(
    (await readPaymentWorkingRecords(f.db, (await f.db.setup())!)).payments[0]
      .revision,
  ).toBe(2);
}, 60000);

it('stale working approvals and serialized capabilities cannot create another native effect', async () => {
  const f = await workingFixture(),
    command = await workingUndoInput(f);
  await expect(
    recordNativePaymentWorkingCommand(f.db, command, {} as NativePaymentAccess),
  ).rejects.toThrow();
  await recordNativePaymentWorkingCommand(f.db, command, f.access);
  const before = literalToken([
    await f.db.sales.toArray(),
    await f.db.outbox.toArray(),
    await f.db.nativePaymentActions.toArray(),
  ]);
  await expect(
    recordNativePaymentWorkingCommand(
      f.db,
      { ...command, id: newInboxId() },
      f.access,
    ),
  ).rejects.toThrow();
  await expect(
    recordNativePaymentWorkingCommand(
      f.db,
      { ...command, occurredAt: command.occurredAt + 1 },
      f.access,
    ),
  ).rejects.toThrow('original native action');
  expect(
    literalToken([
      await f.db.sales.toArray(),
      await f.db.outbox.toArray(),
      await f.db.nativePaymentActions.toArray(),
    ]),
  ).toBe(before);
}, 60000);

it('a missing native working action cannot hide its retained metadata marker', async () => {
  const f = await workingFixture(),
    result = await recordNativePaymentWorkingCommand(
      f.db,
      await workingUndoInput(f),
      f.access,
    );
  await f.db.nativePaymentActions.delete(result.action.id);
  await expect(
    readPaymentWorkingRecords(f.db, (await f.db.setup())!),
  ).rejects.toThrow('original working actions');
  expect((await f.db.sales.toArray())[0].voidedAt).toBeDefined();
  expect(await syncWaitingCount(f.db)).toBeGreaterThan(0);
}, 60000);

async function pendingWorkingBackup(delivered: boolean | 'prepared' = false) {
  const f = await workingFixture(),
    result = await recordNativePaymentWorkingCommand(
      f.db,
      await workingUndoInput(f),
      f.access,
    );
  if (delivered === 'prepared') await f.session.prepare();
  else if (delivered) await f.session.deliver();
  const portable = (await f.db.readCompleteBackup()).portable,
    text = await backupFile(portable).text(),
    decoded = await parseNativePaymentWorkingBackup(text, { fresh: true });
  return { f, result, text, decoded };
}
function coldWorkingDatabase() {
  const db = new MiseDatabase('working-cold-' + newInboxId());
  cleanup.push(() => db.delete());
  return db;
}

it('a pending working undo cold-restores complete sources and actual money without restoring outgoing commands or connection authority', async () => {
  const { f, result, text, decoded } = await pendingWorkingBackup(),
    cold = coldWorkingDatabase();
  expect(decoded.wire.formatVersion).toBe(4);
  expect(decoded.facts.working.payments).toEqual([result.payment]);
  expect(decoded.facts.facts).toHaveLength(1);
  expect(decoded.facts.facts[0].observed).toEqual({
    copyId: null,
    copyReceipt: null,
    nativeReceipt: null,
    review: null,
  });
  expect(decoded.native.current.tables.sales).toEqual(
    await f.db.sales.toArray(),
  );
  for (const key of [
    'marker',
    'targetHash',
    'accountHash',
    'uploadId',
    'originalHash',
  ])
    expect(text).not.toContain('"' + key + '"');
  const review = await cold.previewRestore(text);
  expect(review.counts.payments).toBe(1);
  await cold.restoreBackup(text, review);
  const restored = await readPaymentWorkingRecords(cold, (await cold.setup())!);
  expect(restored.payments).toEqual([result.payment]);
  expect(restored.records.sales).toEqual(await f.db.sales.toArray());
  expect(await cold.inboxItems.get(f.item.id)).toEqual(
    await f.db.inboxItems.get(f.item.id),
  );
  expect(await cold.payments.count()).toBe(0);
  expect(await cold.nativePaymentActions.count()).toBe(0);
  expect(await cold.nativePaymentWorkingFacts.count()).toBe(1);
  expect(await cold.outbox.count()).toBe(0);
  expect(await cold.cloudState.count()).toBe(0);
  expect((await readNativePaymentState(cold))!.state.mode).toBe('restored');
  const again = await parseNativePaymentWorkingBackup(
    await backupFile((await cold.readCompleteBackup()).portable).text(),
    { fresh: true },
  );
  expect(again.facts.facts).toEqual(decoded.facts.facts);
  expect(again.native.current.tables.sales).toEqual(
    decoded.native.current.tables.sales,
  );
}, 60000);

it('a complete pending backup preserves actually observed original copies and native receipts without turning them into restored delivery', async () => {
  const { f, result, text, decoded } = await pendingWorkingBackup(true),
    row = (await f.db.nativePaymentActions.get(result.action.id))!,
    cold = coldWorkingDatabase();
  expect(row.copyReceipt).not.toBeNull();
  expect(row.nativeReceipt).not.toBeNull();
  expect(decoded.facts.facts[0].observed.copyReceipt).toEqual(row.copyReceipt);
  expect(decoded.facts.facts[0].observed.nativeReceipt).toEqual(
    row.nativeReceipt,
  );
  expect(decoded.facts.copies).toHaveLength(1);
  expect(decoded.facts.copies[0].nodes.length).toBeGreaterThan(0);
  await cold.restoreBackup(text, await cold.previewRestore(text));
  expect(
    (await readPaymentWorkingRecords(cold, (await cold.setup())!)).payments,
  ).toEqual([result.payment]);
  expect(await cold.nativePaymentActions.count()).toBe(0);
  expect(await cold.outbox.count()).toBe(0);
  expect(await cold.syncSessions.count()).toBe(0);
  expect(await cold.cloudState.count()).toBe(0);
}, 60000);

it('working-fact restore is atomic on storage failure and a changed native destination invalidates its original preview', async () => {
  const { text } = await pendingWorkingBackup(),
    cold = coldWorkingDatabase(),
    review = await cold.previewRestore(text),
    before = backupToken(await cold.readBackup()),
    quota = () => {
      throw new DOMException('Working facts full', 'QuotaExceededError');
    };
  cold.nativePaymentWorkingFacts.hook('creating', quota);
  try {
    await expect(cold.restoreBackup(text, review)).rejects.toThrow(
      'Working facts full',
    );
  } finally {
    cold.nativePaymentWorkingFacts.hook('creating').unsubscribe(quota);
  }
  expect(backupToken(await cold.readBackup())).toBe(before);
  expect(await cold.nativePaymentWorkingFacts.count()).toBe(0);
  expect(await cold.nativePaymentState.count()).toBe(0);
  await cold.restoreBackup(text, review);
  const metadataReview = await cold.previewRestore(text),
    setup = (await cold.setup())!,
    item = (await cold.inboxItems.toArray())[0],
    local = await openSavedPaymentSource(cold, item.id, {
      businessId: setup.business.id,
      outletId: setup.outlet.id,
      actorId: setup.owner.id,
    }),
    saved = (await savedPaymentReceipt(cold, local))!,
    beforeMetadata = backupToken(await cold.readBackup());
  await setSavedPaymentVoided(
    cold,
    local,
    { id: newInboxId(), revision: saved.payment.revision },
    true,
  );
  expect(backupToken(await cold.readBackup())).toBe(beforeMetadata);
  await expect(cold.restoreBackup(text, metadataReview)).rejects.toThrow(
    'data changed after the preview',
  );
  const next = await cold.previewRestore(text),
    graph = (await cold.nativePaymentWorkingFacts.get('active'))!;
  await cold.nativePaymentWorkingFacts.put({ ...graph, root: '0'.repeat(64) });
  await expect(cold.restoreBackup(text, next)).rejects.toThrow();
  expect((await cold.nativePaymentWorkingFacts.get('active'))!.root).toBe(
    '0'.repeat(64),
  );
  const altered = JSON.parse(text);
  altered.values[0].json += ' ';
  await expect(
    parseNativePaymentWorkingBackup(altered, { fresh: true }),
  ).rejects.toThrow();
}, 60000);

it('a prepared but unacknowledged copy remains complete historical evidence, and missing copy bytes cannot produce an incomplete export', async () => {
  const { f, result, decoded } = await pendingWorkingBackup('prepared'),
    row = (await f.db.nativePaymentActions.get(result.action.id))!;
  expect(row.seal).not.toBeNull();
  expect(row.copyReceipt).toBeNull();
  expect(decoded.facts.facts[0].observed.copyId).toBe(row.seal!.copyId);
  expect(decoded.facts.facts[0].observed.copyReceipt).toBeNull();
  expect(decoded.facts.copies).toHaveLength(1);
  await f.copies.copies.delete(row.seal!.copyId);
  await expect(f.db.readCompleteBackup()).rejects.toThrow(
    'complete original working payment',
  );
  expect(await f.db.nativePaymentActions.get(result.action.id)).toEqual(row);
}, 60000);

it('historical working facts independently block original upload, plain export and connected confirmation when their supporting archive is absent', async () => {
  const { f, text } = await pendingWorkingBackup(),
    cold = coldWorkingDatabase();
  await cold.restoreBackup(text, await cold.previewRestore(text));
  const ordinary = await cold.readBackup(),
    plan = await prepareCloudUpload(ordinary, newInboxId()),
    facts = (await cold.nativePaymentWorkingFacts.get('active'))!;
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  const canonical = await readCanonicalState(f.db),
    proof = await prepareSyncWaitingProof(f.db);
  expect(
    await f.db.transaction('r', f.db.tables, () =>
      assertSyncWaitingProof(f.db, proof),
    ),
  ).toBe(0);
  await f.db.nativePaymentWorkingFacts.put(facts);
  await expect(readCanonicalState(f.db)).rejects.toThrow();
  await expect(
    f.db.transaction('r', f.db.tables, () =>
      assertCanonicalState(f.db, canonical),
    ),
  ).rejects.toThrow();
  await expect(
    f.db.transaction('r', f.db.tables, () =>
      assertSyncWaitingProof(f.db, proof),
    ),
  ).rejects.toThrow();
  await cold.nativePaymentState.clear();
  await cold.nativePaymentValues.clear();
  await cold.paymentOriginalBases.clear();
  await cold.paymentOriginalNodes.clear();
  await cold.paymentOriginalValues.clear();
  const journal = new CloudUploadJournal('working-fact-upload-' + newInboxId());
  cleanup.push(() => journal.delete());
  await expect(journal.prepare(cold, newInboxId())).rejects.toThrow(
    'Native payment',
  );
  await expect(beginLocalUpload(cold, plan, 'a'.repeat(64))).rejects.toThrow(
    'Native payment',
  );
  await expect(cold.readPortableBackup()).rejects.toThrow(
    'Use the complete backup',
  );
  await expect(prepareSyncWaitingProof(cold)).rejects.toThrow();
  expect(await syncWaitingCount(cold)).toBeGreaterThan(0);
  await expect(
    readPaymentReviewFrame(cold, (await cold.setup())!, f.item.id),
  ).rejects.toThrow();
  expect(await cold.nativePaymentWorkingFacts.get('active')).toEqual(facts);
  expect(backupToken(await cold.readBackup())).toBe(backupToken(ordinary));
  expect(await cold.outbox.count()).toBe(0);
  expect(await cold.cloudState.count()).toBe(0);
  expect(await journal.uploads.count()).toBe(0);
}, 60000);

it('an actual schema-32 accepted shop upgrades without changing any original financial, audit or private queue rows', async () => {
  const f = await workingFixture(),
    name = 'working-33-upgrade-' + newInboxId(),
    old = new Dexie(name),
    tables = f.db.tables.filter(
      (t) =>
        !['cancelledUploads', 'nativePaymentWorkingFacts', 'paymentObservations'].includes(t.name),
    );
  old
    .version(32)
    .stores(
      Object.fromEntries(
        tables.map((t) => [
          t.name,
          [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(
            ',',
          ),
        ]),
      ),
    );
  await old.open();
  try {
    for (const table of tables)
      await old.table(table.name).bulkAdd(await table.toArray());
  } finally {
    old.close();
  }
  const next = new MiseDatabase(name);
  cleanup.push(() => next.delete());
  await next.open();
  expect(next.verno).toBe(35);
  expect(await next.cancelledUploads.count()).toBe(0);
  expect(await next.nativePaymentWorkingFacts.count()).toBe(0);
  expect(await next.paymentObservations.count()).toBe(0);
  for (const table of tables)
    expect(await next.table(table.name).toArray()).toEqual(
      await table.toArray(),
    );
  expect(
    (await readPaymentWorkingRecords(next, (await next.setup())!)).payments,
  ).toEqual((await readNativePaymentState(f.db))!.projection.payments);
}, 60000);

it('existing saved-source controls record and recover accepted-history undo through the actual configured SDK path', async () => {
  const f = await workingFixture(),
    frame = await readPaymentReviewFrame(f.db, f.setup, f.item.id),
    opened = await openConfiguredPaymentSource(
      f.db,
      f.setup,
      f.item.id,
      frame.key,
      {},
      { storage: f.sdk.storage, auth: f.sdk.auth, send: f.send, base: '/app/' },
    );
  cleanup.push(async () => {
    opened.stop();
  });
  expect(frame.nativeEligible).toBe(true);
  const comparison = await compareSavedPaymentMoneyUndo(f.db, opened.review),
    id = newInboxId(),
    undone = await undoSavedPaymentMoney(
      f.db,
      opened.review,
      comparison,
      true,
      id,
    ),
    before = backupToken(await f.db.readBackup());
  expect(undone.payment.postings![0].undo).toBeDefined();
  expect(undone.inspection.postings[0].target).toMatchObject({
    kind: 'counter',
    who: 'Original buyer',
  });
  expect(
    (await undoSavedPaymentMoney(f.db, opened.review, comparison, true, id))
      .payment,
  ).toEqual(undone.payment);
  expect(backupToken(await f.db.readBackup())).toBe(before);
  expect(
    (await recoverSavedPaymentMoneyAction(
      f.db,
      opened.review,
      { id, revision: comparison.revision },
      'undo',
    ))!.event.id,
  ).toBe(id);
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  expect((await savedPaymentReceipt(f.db, opened.review))!.payment).toEqual(
    undone.payment,
  );
}, 60000);

it('a restored unbound shop can use actual local review and record new money without acquiring a connected permit', async () => {
  const { f, text } = await pendingWorkingBackup(),
    cold = coldWorkingDatabase();
  await cold.restoreBackup(text, await cold.previewRestore(text));
  const setup = (await cold.setup())!,
    frame = await readPaymentReviewFrame(cold, setup, f.item.id),
    review = await openSavedPaymentSource(cold, f.item.id, frame.destination);
  expect(frame.blocked).toBe(false);
  expect(frame.nativeEligible).toBe(false);
  const original = (await savedPaymentReceipt(cold, review))!.payment,
    fields = {
      checked: true as const,
      amount: original.amount,
      currency: original.currency,
      method: original.method,
      methodName: original.methodName,
      reference: 'Changed local reference',
      receivedAt: original.receivedAt,
    },
    editId = newInboxId(),
    edited = await editSavedPayment(
      cold,
      review,
      { id: editId, revision: original.revision },
      fields,
    );
  expect(edited.payment.reference).toBe(fields.reference);
  expect(
    (
      await editSavedPayment(
        cold,
        review,
        { id: editId, revision: original.revision },
        fields,
      )
    ).payment,
  ).toEqual(edited.payment);
  const comparison = await compareSavedPaymentMoney(cold, review, {
      kind: 'counter',
      who: 'After restore',
    }),
    id = newInboxId(),
    recorded = await recordSavedPaymentMoney(
      cold,
      review,
      comparison,
      true,
      id,
    );
  expect(recorded.payment.postings).toHaveLength(2);
  expect(recorded.inspection.postings[1].target).toMatchObject({
    kind: 'counter',
    who: 'After restore',
  });
  expect(await cold.sales.count()).toBe(2);
  expect((await cold.nativePaymentActions.get(id))!.original.marker).toBeNull();
  expect((await cold.nativePaymentActions.get(id))!.state).toBe('local');
  expect(await cold.outbox.count()).toBe(0);
  expect(await cold.cloudState.count()).toBe(0);
  expect(
    (await recordSavedPaymentMoney(cold, review, comparison, true, id)).payment,
  ).toEqual(recorded.payment);
  const nextText = await backupFile(
      (await cold.readCompleteBackup()).portable,
    ).text(),
    second = coldWorkingDatabase();
  await second.restoreBackup(nextText, await second.previewRestore(nextText));
  expect(
    (await readPaymentWorkingRecords(second, (await second.setup())!)).payments,
  ).toEqual([recorded.payment]);
  expect(await second.sales.toArray()).toEqual(await cold.sales.toArray());
  expect(await second.nativePaymentActions.count()).toBe(0);
  expect(await second.outbox.count()).toBe(0);
}, 60000);

it('rehashing a working graph cannot replace the actual original financial effects', async () => {
  const { decoded } = await pendingWorkingBackup(),
    facts = structuredClone(decoded.facts.facts),
    sale = facts[0].changes.find((c) => c.table === 'sales')!;
  (sale.after as { who: string }).who = 'A substituted buyer';
  expect(() =>
    createNativePaymentWorkingFactsGraph(
      decoded.native,
      decoded.facts.source.tables.payments.length
        ? decoded.facts.facts[0].source.root
        : '',
      facts,
      decoded.facts.copies,
    ),
  ).toThrow();
}, 60000);

it('local preparation retains the same approvals without HTTP delivery, a lease or backend money', async () => {
  const f = await fixture(),
    before = (await f.db.nativePaymentActions.toArray()).map((r) => [
      r.id,
      r.originalHash,
    ]),
    calls = f.actions.slice();
  await f.session.prepare();
  expect(f.actions).toEqual(calls);
  expect((await f.db.syncSessions.get('active'))!.lease).toBeNull();
  expect(
    (await f.db.nativePaymentActions.toArray()).map((r) => [
      r.id,
      r.originalHash,
    ]),
  ).toEqual(before);
  expect(
    (await f.db.nativePaymentActions.toArray()).every(
      (r) => r.seal && !r.copyReceipt && !r.nativeReceipt,
    ),
  ).toBe(true);
  expect(await f.copies.copies.count()).toBe(1);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(0);
}, 60000);
it('a queued native writer cannot deadlock complete original snapshot preparation', async () => {
  const f = await fixture(),
    prepare = f.copies.prepare.bind(f.copies);
  let queued: Promise<unknown> | undefined,
    committed = false;
  const spy = vi
    .spyOn(f.copies, 'prepare')
    .mockImplementationOnce((...args) => {
      queued = Dexie.ignoreTransaction(() =>
        f.db.transaction('rw', f.db.cloudState, async () => {
          await f.db.cloudState.get('binding');
          committed = true;
        }),
      );
      expect(committed).toBe(false);
      return prepare(...args);
    });
  try {
    await f.session.prepare();
    await queued;
  } finally {
    spy.mockRestore();
  }
  expect(committed).toBe(true);
  expect(await f.copies.copies.count()).toBe(1);
  expect(
    (await f.db.nativePaymentActions.toArray()).every(
      (r) => r.seal && !r.copyReceipt && !r.nativeReceipt,
    ),
  ).toBe(true);
}, 60000);
it('a selection changed after snapshot capture cannot commit a private original copy', async () => {
  const f = await fixture(),
    prepare = f.copies.prepare.bind(f.copies),
    selection = (await f.db.operatorState.get('active'))!;
  const spy = vi
    .spyOn(f.copies, 'prepare')
    .mockImplementationOnce(async (...args) => {
      await f.db.operatorState.put({
        ...selection,
        revision: selection.revision + 1,
      });
      return prepare(...args);
    });
  try {
    await expect(f.session.prepare()).rejects.toThrow();
  } finally {
    spy.mockRestore();
  }
  expect(await f.copies.copies.count()).toBe(0);
  expect(await f.copies.values.count()).toBe(0);
  expect(
    (await f.db.nativePaymentActions.toArray()).every(
      (r) => !r.nativeReceipt && !r.copyReceipt,
    ),
  ).toBe(true);
}, 60000);
it('a lost actual money response retries the original invocation and confirms one financial receipt', async () => {
  const f = await fixture();
  let lost = false;
  const send: typeof fetch = async (url, init) => {
    const response = await f.send(url, init);
    if (
      !lost &&
      new URL(String(url)).pathname === '/functions/v1/native-payment' &&
      JSON.parse(String(init?.body)).command.type === 'payment.record' &&
      response.ok
    ) {
      lost = true;
      throw Error('Lost original money response');
    }
    return response;
  };
  await requestSync(f.db, true);
  expect(await cycle(f, send)).toBe(false);
  expect(lost).toBe(true);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(1);
  expect(await f.db.syncCanonical.count()).toBe(0);
  expect(await syncWaitingCount(f.db)).toBeGreaterThan(0);
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(1);
  expect(await syncWaitingCount(f.db)).toBe(0);
  expect(
    (await f.db.outbox.toArray())
      .filter((r) => r.status === 'retained')
      .every((r) => !r.commands.length && !r.receipts.length),
  ).toBe(true);
}, 60000);
it('an interrupted owner after backend money commit preserves unconfirmed originals and recovers on the same queue', async () => {
  const f = await fixture(),
    controller = new AbortController();
  let interrupted = false;
  const send: typeof fetch = async (url, init) => {
    const response = await f.send(url, init);
    if (
      !interrupted &&
      new URL(String(url)).pathname === '/functions/v1/native-payment' &&
      JSON.parse(String(init?.body)).command.type === 'payment.record' &&
      response.ok
    ) {
      interrupted = true;
      controller.abort();
    }
    return response;
  };
  const original = literalToken(
    (await f.db.nativePaymentActions.toArray()).map((r) => r.original),
  );
  await requestSync(f.db, true);
  expect(await cycle(f, send, controller.signal)).toBe(false);
  expect(await f.db.syncCanonical.count()).toBe(0);
  expect(await syncWaitingCount(f.db)).toBeGreaterThan(0);
  expect(
    literalToken(
      (await f.db.nativePaymentActions.toArray()).map((r) => r.original),
    ),
  ).toBe(original);
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(1);
}, 60000);
it('a failed canonical writer preserves both planes and accepts the same completed native queue on retry', async () => {
  const f = await fixture(),
    before = literalToken(await f.db.sales.toArray());
  const reject = () => {
    throw new DOMException('Synthetic disk quota', 'QuotaExceededError');
  };
  f.db.nativePaymentState.hook('creating', reject);
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(false);
  expect(await f.db.syncCanonical.count()).toBe(0);
  expect(await f.db.nativePaymentValues.count()).toBe(0);
  expect(await f.db.payments.count()).toBe(1);
  expect(literalToken(await f.db.sales.toArray())).toBe(before);
  f.db.nativePaymentState.hook('creating').unsubscribe(reject);
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  expect(await f.db.payments.count()).toBe(0);
  expect(await syncWaitingCount(f.db)).toBe(0);
}, 60000);
it('a stale or serialized waiting proof cannot confirm changed originals or an altered accepted base', async () => {
  const f = await fixture();
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  const proof = await prepareSyncWaitingProof(f.db),
    row = (await f.db.nativePaymentActions.toArray())[0];
  await expect(
    f.db.transaction('rw', f.db.tables, () =>
      assertSyncWaitingProof(f.db, { ...proof }),
    ),
  ).rejects.toThrow();
  await f.db.nativePaymentActions.update(row.id, {
    originalHash: '0'.repeat(64),
  });
  await expect(
    f.db.transaction('rw', f.db.tables, () =>
      assertSyncWaitingProof(f.db, proof),
    ),
  ).rejects.toThrow();
  expect(await syncWaitingCount(f.db)).toBeGreaterThan(0);
  await f.db.nativePaymentActions.put(row);
  const current = await prepareSyncWaitingProof(f.db),
    base = (await f.db.syncCanonical.get('active'))!;
  await f.db.syncCanonical.put({
    ...base,
    snapshot: { ...base.snapshot, cursor: 'changed accepted cursor' },
  });
  await expect(
    f.db.transaction('rw', f.db.tables, () =>
      assertSyncWaitingProof(f.db, current),
    ),
  ).rejects.toThrow();
  expect(await syncWaitingCount(f.db)).toBeGreaterThan(0);
}, 60000);
it('a checked private copy still rejects changed stored bytes and owns each returned manifest', async () => {
  const f = await fixture();
  await f.session.prepare();
  const row = (await f.copies.copies.toArray())[0],
    identity = f.session.identity,
    first = (await f.copies.prepared(row.id, identity, () => {}))!;
  first.id = newInboxId();
  expect((await f.copies.prepared(row.id, identity, () => {}))!.id).toBe(
    row.id,
  );
  const value = (await f.copies.values.toArray())[0];
  await f.copies.values.put({ ...value, json: 'changed original bytes' });
  await expect(f.copies.prepared(row.id, identity, () => {})).rejects.toThrow();
  await f.copies.values.put(value);
  expect((await f.copies.prepared(row.id, identity, () => {}))!.id).toBe(
    row.id,
  );
}, 60000);
it('a checked archive still validates actual stored bytes and returns independent original nodes', async () => {
  const f = await fixture();
  await f.session.prepare();
  const current = await f.db.readBackup(),
    first = await readRetainedPaymentOriginals(f.db, current),
    original = first.nodes[0].json;
  const source = paymentOriginalReader(
      first.bases[0],
      (key) => first.nodes.find((n) => n.digest === key)?.json,
    ),
    ref = (await f.db.nativePaymentActions.toArray())[0].seal!.ref,
    originalText = source.read(ref).source.text;
  source.snapshot.tables.inboxItems[0].text = 'mutated snapshot';
  expect(source.read(ref).source.text).toBe(originalText);
  Object.assign(first.nodes[0], { json: 'mutated returned original' });
  expect(
    (await readRetainedPaymentOriginals(f.db, current)).nodes[0].json,
  ).toBe(original);
  const value = (await f.db.paymentOriginalValues.toArray())[0];
  await f.db.paymentOriginalValues.put({
    ...value,
    json: 'changed stored bytes',
  });
  await expect(readRetainedPaymentOriginals(f.db, current)).rejects.toThrow();
  await f.db.paymentOriginalValues.put(value);
  expect(
    (await readRetainedPaymentOriginals(f.db, current)).nodes[0].json,
  ).toBe(original);
}, 60000);
it('an exact native file review survives failed writes but cannot restore a changed file', async () => {
  const f = await fixture();
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  const wire = await backupFile(
      (await f.db.readCompleteBackup()).portable,
    ).text(),
    cold = new MiseDatabase('native-reviewed-file-' + newInboxId());
  cleanup.push(() => cold.delete());
  const review = await cold.previewRestore(wire),
    reject = (_key: unknown, row: { who?: string }) => {
      row.who = 'mutated failed write';
      throw new DOMException('Native restore quota', 'QuotaExceededError');
    };
  cold.sales.hook('creating', reject);
  try {
    await expect(cold.restoreBackup(wire, review)).rejects.toThrow(
      'Native restore quota',
    );
  } finally {
    cold.sales.hook('creating').unsubscribe(reject);
  }
  expect(await cold.sales.count()).toBe(0);
  expect(await cold.nativePaymentValues.count()).toBe(0);
  await cold.restoreBackup(wire, review);
  expect(await cold.sales.toArray()).toEqual(await f.db.sales.toArray());
  expect(
    (await readNativePaymentState(cold))!.projection.payments,
  ).toHaveLength(1);
  const next = await cold.previewRestore(wire),
    changed = JSON.parse(wire);
  changed.values[0].json = 'changed native source';
  await expect(
    cold.restoreBackup(JSON.stringify(changed), next),
  ).rejects.toThrow();
  expect(
    (await readNativePaymentState(cold))!.projection.payments,
  ).toHaveLength(1);
  expect(await cold.nativePaymentActions.count()).toBe(0);
  expect(await cold.outbox.count()).toBe(0);
}, 60000);
it('accepted metadata supports an actual current undo comparison without replacing money or granting a write', async () => {
  const f = await fixture();
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  const setup = (await f.db.setup())!,
    before = backupToken(await f.db.readBackup()),
    accepted = (await readNativePaymentState(f.db))!,
    context = await readPaymentWorkingRecords(f.db, setup),
    sale = (await f.db.sales.toArray())[0],
    // A comparison is read-only. The plain source deliberately has no SDK
    // capability; the configured path is independently covered above.
    plain = await openSavedPaymentSource(f.db, f.item.id, {
      businessId: setup.business.id,
      outletId: setup.outlet.id,
      actorId: setup.owner.id,
    }),
    preview = await compareSavedPaymentMoneyUndo(f.db, plain);
  expect(context.local.payments).toHaveLength(0);
  expect(context.payments).toEqual(accepted.projection.payments);
  expect(context.records.sales).toEqual([sale]);
  expect(context.records.events).toEqual(
    expect.arrayContaining(accepted.projection.events),
  );
  expect(preview.preview.receiptId).toBe(sale.id);
  expect(preview.preview.alreadyUndone).toBe(false);
  await expect(
    undoSavedPaymentMoney(f.db, plain, preview, true),
  ).rejects.toThrow('Native payment sync');
  expect(backupToken(await f.db.readBackup())).toBe(before);
  context.payments[0].reference = 'Caller changed its own comparison';
  context.records.events[0].command = 'Caller changed its own event';
  expect((await readPaymentWorkingRecords(f.db, setup)).payments).toEqual(
    accepted.projection.payments,
  );
  await f.db.undoSale(sale.id);
  const reversed = await readPaymentWorkingRecords(f.db, setup),
    actual = (await f.db.sales.get(sale.id))!;
  expect(actual.voidedAt).toBeDefined();
  expect(reversed.records.sales).toEqual([actual]);
  expect(
    (await compareSavedPaymentMoneyUndo(f.db, f.review)).preview.alreadyUndone,
  ).toBe(true);
  expect((await readNativePaymentState(f.db))!.wire).toEqual(accepted.wire);
}, 60000);

it('current comparisons retain accepted reference and receipt reservations for a genuinely new source', async () => {
  const f = await fixture();
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  const setup = (await f.db.setup())!,
    item = await f.db.captureInbox({ text: 'Another received Tk 15.25' }),
    context = await readPaymentWorkingRecords(f.db, setup),
    accepted = context.payments[0],
    change = capturePaymentCommand(
      {
        checked: true,
        amount: accepted.amount,
        currency: accepted.currency,
        method: accepted.method,
        methodName: accepted.methodName,
        reference: accepted.reference,
        receivedAt: item.createdAt,
      },
      setup,
      inboxSnapshot(item),
      {
        receivedAt: item.createdAt,
        timeZone: setup.outlet.timezone,
        currency: setup.outlet.currency,
        market: setup.business.marketCode,
      },
      { paymentId: newInboxId(), eventId: newInboxId() },
    );
  expect(() =>
    previewPaymentMoney(change.payment, context.records, context.payments, {
      kind: 'counter',
      who: 'Another buyer',
    }),
  ).toThrow('reference');
  const distinct = capturePaymentCommand(
    {
      checked: true,
      amount: accepted.amount,
      currency: accepted.currency,
      method: accepted.method,
      methodName: accepted.methodName,
      reference: 'A different actual reference',
      receivedAt: item.createdAt,
    },
    setup,
    inboxSnapshot(item),
    {
      receivedAt: item.createdAt,
      timeZone: setup.outlet.timezone,
      currency: setup.outlet.currency,
      market: setup.business.marketCode,
    },
    { paymentId: newInboxId(), eventId: newInboxId() },
  ).payment;
  const receipt = accepted.association!;
  expect(
    paymentCandidates(distinct, context.records, []).candidates.some(
      (c) => c.kind === receipt.kind && c.id === receipt.id,
    ),
  ).toBe(true);
  expect(
    paymentCandidates(
      distinct,
      context.records,
      context.payments,
    ).candidates.some((c) => c.kind === receipt.kind && c.id === receipt.id),
  ).toBe(false);
  expect(
    previewPaymentMoney(distinct, context.records, context.payments, {
      kind: 'counter',
      who: 'Another buyer',
    }).target.kind,
  ).toBe('counter');
  expect(await f.db.payments.count()).toBe(0);
  expect(await f.db.sales.count()).toBe(1);
}, 60000);

it('working payment reads reject stale setup and changed accepted graph bytes', async () => {
  const f = await fixture();
  await requestSync(f.db, true);
  expect(await cycle(f)).toBe(true);
  const setup = (await f.db.setup())!,
    stale = structuredClone(setup);
  stale.outlet.name += ' changed';
  await expect(readPaymentWorkingRecords(f.db, stale)).rejects.toThrow(
    'current shop',
  );
  const node = (await f.db.nativePaymentValues.toArray())[0];
  await f.db.nativePaymentValues.put({ ...node, json: node.json + ' ' });
  await expect(readPaymentWorkingRecords(f.db, setup)).rejects.toThrow();
  await f.db.nativePaymentValues.put(node);
  expect((await readPaymentWorkingRecords(f.db, setup)).payments).toHaveLength(
    1,
  );
  expect(await f.db.payments.count()).toBe(0);
  expect(await f.db.sales.count()).toBe(1);
}, 60000);

it('configuration and account proof changes never grant a connected payment write capability', async () => {
  const f = await fixture(false),
    frame = await readPaymentReviewFrame(f.db, f.setup, f.item.id),
    connection = {
      storage: f.sdk.storage,
      auth: f.sdk.auth,
      send: f.send,
      base: '/app/',
    };
  const aborted = new AbortController();
  aborted.abort();
  await expect(
    openConfiguredPaymentSource(
      f.db,
      f.setup,
      f.item.id,
      frame.key,
      {},
      connection,
      aborted.signal,
    ),
  ).rejects.toThrow();
  await expect(
    openConfiguredPaymentSource(
      f.db,
      f.setup,
      f.item.id,
      frame.key + 'stale',
      {},
      connection,
    ),
  ).rejects.toThrow();
  saveCloudConnection(f.sdk.storage, {
    ...config,
    apiUrl: 'https://changed-installation.test',
  });
  await expect(
    openConfiguredPaymentSource(
      f.db,
      f.setup,
      f.item.id,
      frame.key,
      {},
      connection,
    ),
  ).rejects.toThrow();
  saveCloudConnection(f.sdk.storage, config);
  await f.sdk.auth.close();
  await expect(
    openConfiguredPaymentSource(
      f.db,
      f.setup,
      f.item.id,
      frame.key,
      {},
      connection,
    ),
  ).rejects.toThrow();
  expect(await f.db.nativePaymentActions.count()).toBe(0);
  expect(await f.db.payments.count()).toBe(0);
  expect(await f.db.sales.count()).toBe(0);
}, 60000);
