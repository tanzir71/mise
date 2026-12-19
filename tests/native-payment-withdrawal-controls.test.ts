import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { nativeCanonicalHarness } from './fixtures/native-canonical-harness';
import { createNativePaymentOutboxSession } from '../apps/web/src/data/native-payment-session';
import { parseNativePaymentOutbox } from '../packages/core/native-payment-outbox';
import { nativePaymentCanonicalCoverage } from '../packages/core/native-payment-coverage';
import { projectNativePaymentWorking } from '../packages/core/native-payment-working';
import { sharedJsonReader } from '../packages/core/shared-json';
import { paymentArchiveMaxExpandedBytes } from '../packages/core/payment-archive';
import {
  parsePaymentObservationBackup,
  createPaymentObservationGraph,
  createPaymentObservationBackup,
  createPaymentObservationBackupFromFacts,
  readPaymentObservationBase,
} from '../packages/core/payment-observation-backup';
import {
  readPaymentObservations,
  assertOriginalPaymentNotWithdrawn,
} from '../apps/web/src/data/payment-observations';
import { MiseDatabase } from '../apps/web/src/data/db';
import { CloudUploadJournal } from '../apps/web/src/data/cloud-upload';
import { beginLocalUpload } from '../apps/web/src/data/local-outbox';
import { prepareCloudUpload } from '../packages/core/cloud-upload';
import {
  prepareSyncWaitingProof,
  assertSyncWaitingProof,
  syncWaitingCount,
} from '../apps/web/src/data/native-payment-sync-source';
import { newInboxId } from '../packages/core/inbox';
import { createNativePaymentBackup } from '../packages/core/native-payment-backup';
import { readNativePaymentState } from '../apps/web/src/data/native-payment-state';
import Dexie from 'dexie';
import { paymentInvocationHash } from '../packages/core/payment-invocations';
const config = {
    apiUrl: 'https://withdrawal-controls.test',
    publishableKey: 'sb_publishable_controls_test',
  },
  h = nativeCanonicalHarness(config, 'https://shop.test');
let server: Awaited<ReturnType<typeof h.start>>;
beforeAll(async () => {
  server = await h.start();
}, 30000);

it('the observation container also restores a genuine native base without converting historical observations into outgoing commands', async () => {
  const p = await pendingBackup(),
    read = await (await h.download(p.f)).read(),
    native = await createNativePaymentBackup(
      read.current,
      read.records,
      (link) =>
        link.format === 'mise-native-payment-withdrawal'
          ? p.f.sources.readWithdrawal(link.commandId)
          : p.f.sources.read(link.id),
    ),
    file = await createPaymentObservationBackup(
      native,
      p.decoded.observations.wire,
    ),
    cold = coldDatabase(),
    text = JSON.stringify(file),
    preview = await cold.previewRestore(text);
  await cold.restoreBackup(text, preview);
  expect((await readNativePaymentState(cold))!.state.mode).toBe('restored');
  expect(
    (await readNativePaymentState(cold))!.projection.withdrawals![0].receipt,
  ).toEqual(p.receipt);
  expect((await readPaymentObservations(cold))!.facts).toEqual(
    p.decoded.observations.facts,
  );
  expect(await cold.sales.count()).toBe(0);
  expect(await cold.nativePaymentActions.count()).toBe(0);
  expect(await cold.outbox.count()).toBe(0);
  expect(await cold.cloudState.count()).toBe(0);
  expect(await cold.syncSessions.count()).toBe(0);
  const again = await parsePaymentObservationBackup(
    JSON.stringify((await cold.readCompleteBackup()).portable),
  );
  expect(again.observations.facts).toEqual(p.decoded.observations.facts);
  expect(again.native).not.toBeNull();
  expect(again.evidence.current.tables.sales).toEqual([]);
}, 30000);

it('an earlier observation cannot contradict the same original outcome in its native base, even if a caller omits comparison context', async () => {
  const f = await h.fixture('counter'),
    row = await original(f),
    read = await (await h.download(f)).read(),
    native = await createNativePaymentBackup(
      read.current,
      read.records,
      (link) =>
        link.format === 'mise-native-payment-withdrawal'
          ? f.sources.readWithdrawal(link.commandId)
          : f.sources.read(link.id),
    ),
    base = await readPaymentObservationBase(native),
    action = read.native.actions.find(
      (a) => a.invocation.command.id === row.id,
    )!,
    source = (await f.options.journal.localSource(row.seal!.copyId))!,
    c = row.original.invocation.command,
    fake = {
      format: 'mise-native-payment-withdrawal',
      version: 1,
      id: newInboxId(),
      commandId: c.id,
      businessId: c.businessId,
      outletId: c.outletId,
      actorId: c.actorId,
      requestHash: paymentInvocationHash(row.original.invocation),
      paymentHash: row.original.invocation.paymentHash,
      ref: row.seal!.ref,
      retention: action.source.retention,
      reviewHash: 'a'.repeat(64),
      at: Math.max(Date.now(), action.source.retention.retainedAt),
    },
    fact = {
      id: row.id,
      version: 2,
      invocation: row.original.invocation,
      changes: row.original.changes,
      source: row.seal!.ref,
      observed: {
        copyId: source.plan.manifest.id,
        copyReceipt: row.copyReceipt,
        nativeReceipt: null,
        withdrawalRequested: true,
        withdrawalReceipt: fake,
        review: null,
      },
    };
  const { parseNativePaymentWorkingFact } =
    await import('../packages/core/native-payment-working-facts');
  const graph = createPaymentObservationGraph(
    { ...base.evidence, knownOutcomes: [] },
    [parseNativePaymentWorkingFact(fact)],
    [source.plan],
  );
  await expect(createPaymentObservationBackup(native, graph)).rejects.toThrow(
    'observed payment outcomes',
  );
  await expect(
    createPaymentObservationBackupFromFacts(
      native,
      [parseNativePaymentWorkingFact(fact)],
      [source.plan],
    ),
  ).rejects.toThrow('observed payment outcomes');
}, 30000);

it('a genuine schema33 journal upgrades without changing any old rows or copy namespace and continues its original SDK delivery once', async () => {
  const f = await h.fixture('counter', false, 'record'),
    name = f.db.name,
    tables = f.db.tables.filter((t) => !['cancelledUploads','paymentObservations'].includes(t.name)),
    names = tables.map((t) => t.name),
    saved = await Promise.all(tables.map((t) => t.toArray())),
    schema = Object.fromEntries(
      tables.map((t) => [
        t.name,
        [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(','),
      ]),
    );
  f.session.stop();
  f.sources.stop();
  await f.db.delete();
  const old = new Dexie(name);
  old.version(33).stores(schema);
  await old.open();
  for (const [i, table] of names.entries())
    if (saved[i].length) await old.table(table).bulkAdd(saved[i]);
  old.close();
  const upgraded = new MiseDatabase(name),
    index = h.stores.indexOf(f.db);
  if (index >= 0) h.stores[index] = upgraded;
  else h.stores.push(upgraded);
  await upgraded.open();
  expect(upgraded.verno).toBe(35);
  expect(await upgraded.cancelledUploads.count()).toBe(0);
  expect(await upgraded.paymentObservations.count()).toBe(0);
  expect(
    await Promise.all(names.map((n) => upgraded.table(n).toArray())),
  ).toEqual(saved);
  f.release();
  const session = await createNativePaymentOutboxSession(upgraded, f.options);
  h.sessions.push(session);
  await session.deliver();
  await session.deliver();
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toHaveLength(1);
  expect(
    (await upgraded.nativePaymentActions.toArray()).every(
      (r) => r.state === 'applied',
    ),
  ).toBe(true);
}, 30000);
afterEach(async () => h.cleanup());
afterAll(async () => h.close());
type Fixture = Awaited<ReturnType<typeof h.fixture>>;
async function original(f: Fixture) {
  return (await f.db.nativePaymentActions.toArray())
    .map(parseNativePaymentOutbox)
    .find((r) => r.original.invocation.command.type === 'payment.record')!;
}
async function readView(f: Fixture, session = f.session) {
  const row = await original(f),
    v = await session.reviewConflict(row.id, row.originalHash);
  if (v.state !== 'review') throw Error('Current original review missing.');
  return v;
}
it('requires the real SDK-issued current view and explicit consent, retains an independent closure and keeps all local money/source unchanged', async () => {
  const f = await h.fixture('counter', false, 'record'),
    before = (await f.db.readBackup()).tables,
    view = await readView(f);
  expect(view.canRetryOriginal).toBe(true);
  await expect(f.session.withdrawOriginal(view, false)).rejects.toThrow();
  await expect(
    f.session.withdrawOriginal(structuredClone(view), true),
  ).rejects.toThrow();
  expect((await original(f)).withdrawalRequested).toBe(false);
  const closed = await f.session.withdrawOriginal(view, true);
  expect(closed.state).toBe('withdrawn');
  const row = await original(f);
  expect(row).toMatchObject({
    version: 2,
    state: 'withdrawn',
    nativeReceipt: null,
    withdrawalRequested: true,
  });
  expect(row.withdrawalReceipt).toEqual(
    closed.state === 'withdrawn' ? closed.receipt : null,
  );
  expect((await f.db.readBackup()).tables).toEqual(before);
  expect(
    (
      await server.sql.query('select id from public.sales where outlet_id=$1', [
        f.setup.outlet.id,
      ])
    ).rows,
  ).toEqual([]);
});
it.each(['before', 'after'] as const)(
  'keeps a durable financial hold when the withdrawal reply is lost %s arrival and never resends that financial approval',
  async (point) => {
    const f = await h.fixture('counter', false, 'record');
    f.session.stop();
    let lost = true;
    const financial: string[] = [];
    const send: typeof fetch = async (url, init) => {
      const path = new URL(String(url)).pathname,
        body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      if (path === '/functions/v1/native-payment')
        financial.push(body.command.type);
      const losing =
        lost &&
        path === '/functions/v1/native-payment-conflict' &&
        body.op === 'withdraw';
      if (losing && point === 'before') {
        lost = false;
        throw new TypeError('Stopped before arrival.');
      }
      const response = await f.options.send(url, init);
      if (losing) {
        lost = false;
        throw new TypeError('Original response lost after commit.');
      }
      return response;
    };
    const session = await createNativePaymentOutboxSession(f.db, {
      ...f.options,
      send,
    });
    h.sessions.push(session);
    const view = await readView(f, session),
      before = (await f.db.readBackup()).tables;
    await expect(session.withdrawOriginal(view, true)).rejects.toThrow();
    expect(await original(f)).toMatchObject({
      state: 'review',
      withdrawalRequested: true,
      withdrawalReceipt: null,
      nativeReceipt: null,
    });
    const heldFile = await parsePaymentObservationBackup(
      JSON.stringify((await f.db.readCompleteBackup()).portable),
    );
    expect(
      heldFile.observations.facts.find((fact) => fact.id === view.commandId)!
        .observed,
    ).toMatchObject({
      withdrawalRequested: true,
      withdrawalReceipt: null,
      nativeReceipt: null,
    });
    session.stop();
    f.release();
    financial.length = 0;
    const resumed = await createNativePaymentOutboxSession(f.db, {
      ...f.options,
      send,
    });
    h.sessions.push(resumed);
    if (point === 'after') {
      const result = await resumed.deliver();
      expect(result.blockedEntryId).toBeNull();
      expect(await original(f)).toMatchObject({
        state: 'withdrawn',
        nativeReceipt: null,
      });
    } else {
      await expect(resumed.deliver()).rejects.toMatchObject({ kind: 'review' });
      expect(await original(f)).toMatchObject({
        state: 'review',
        withdrawalReceipt: null,
      });
    }
    expect(financial.filter((t) => t === 'payment.record')).toEqual([]);
    expect((await f.db.readBackup()).tables).toEqual(before);
    expect(
      (
        await server.sql.query(
          'select id from public.sales where outlet_id=$1',
          [f.setup.outlet.id],
        )
      ).rows,
    ).toEqual([]);
  },
);
it('requires exact canonical closure and full attempted source before covering retained groups, without installing attempted money', async () => {
  const f = await h.fixture('counter', false, 'record'),
    view = await readView(f);
  await f.session.withdrawOriginal(view, true);
  f.release();
  await f.session.deliver();
  const read = await (await h.download(f)).read(),
    rows = (await f.db.nativePaymentActions.toArray()).map(
      parseNativePaymentOutbox,
    ),
    queue = await f.db.outbox.toArray(),
    binding = (await f.db.cloudState.get('binding'))!,
    target = { ...read.scope, targetHash: f.targetHash };
  expect(
    nativePaymentCanonicalCoverage(
      rows,
      queue,
      target,
      binding.uploadId,
      read.native,
    ),
  ).toEqual(new Set(queue.map((q) => q.id)));
  const working = projectNativePaymentWorking(
    read.native,
    rows,
    queue,
    (await f.db.readBackup()).tables.inboxItems,
  );
  expect(working.payments[0].revision).toBe(1);
  expect(working.payments[0].postings ?? []).toEqual([]);
  expect(read.current.tables.sales).toEqual([]);
  expect(await f.db.sales.count()).toBe(1);
  const missing = structuredClone(read.native);
  missing.withdrawals = [];
  expect(() =>
    nativePaymentCanonicalCoverage(
      rows,
      queue,
      target,
      binding.uploadId,
      missing,
    ),
  ).toThrow();
  const swapped = structuredClone(read.native);
  swapped.withdrawals![0].receipt.reviewHash = 'a'.repeat(64);
  expect(() =>
    nativePaymentCanonicalCoverage(
      rows,
      queue,
      target,
      binding.uploadId,
      swapped,
    ),
  ).toThrow();
});

it('a complete backup before the first canonical sync retains the unique observed withdrawal evidence', async () => {
  const f = await h.fixture('counter', false, 'record'),
    view = await readView(f),
    closed = await f.session.withdrawOriginal(view, true);
  if (closed.state !== 'withdrawn')
    throw Error('Actual original closure required.');
  expect(await f.db.nativePaymentState.count()).toBe(0);
  const file = (await f.db.readCompleteBackup()).portable,
    expanded =
      'values' in file && 'root' in file
        ? sharedJsonReader(
            new Map(file.values.map((n) => [n.digest, n.json])),
          ).read(file.root, paymentArchiveMaxExpandedBytes)
        : file;
  // This unique server review identity is absent from the earlier source and
  // cannot be recovered offline if the complete backup omits its observation.
  expect(JSON.stringify(expanded)).toContain(closed.receipt.reviewHash);
});

async function pendingBackup() {
  const f = await h.fixture('counter', false, 'record'),
    view = await readView(f),
    closed = await f.session.withdrawOriginal(view, true);
  if (closed.state !== 'withdrawn') throw Error('Actual closure required.');
  const file = (await f.db.readCompleteBackup()).portable;
  if (file.formatVersion !== 5)
    throw Error('Complete historical observation backup required.');
  const text = JSON.stringify(file),
    decoded = await parsePaymentObservationBackup(text);
  return { f, file, text, decoded, receipt: closed.receipt };
}
function coldDatabase() {
  const db = new MiseDatabase('payment-observation-cold-' + newInboxId());
  h.stores.push(db);
  return db;
}
it('cold restore and another complete export keep exact observed financial/withdrawal outcomes and all source data with zero outgoing authority', async () => {
  const p = await pendingBackup(),
    cold = coldDatabase();
  expect(p.decoded.native).toBeNull();
  expect(p.decoded.workingFacts).toBeNull();
  expect(p.decoded.observations.facts).toHaveLength(2);
  const before = (await p.f.db.readBackup()).tables;
  await cold.restoreBackup(p.text, await cold.previewRestore(p.text));
  const observed = await readPaymentObservations(cold);
  expect(observed!.facts).toEqual(p.decoded.observations.facts);
  expect(observed!.copies).toEqual(p.decoded.observations.copies);
  const restored = (await cold.readBackup()).tables;
  for (const name of [
    'sales',
    'payments',
    'inboxItems',
    'customers',
    'creditEntries',
  ] as const)
    expect(restored[name]).toEqual(before[name]);
  for (const table of [
    cold.outbox,
    cold.nativePaymentActions,
    cold.cloudState,
    cold.syncSessions,
    cold.nativePaymentState,
    cold.nativePaymentValues,
    cold.nativePaymentWorkingFacts,
  ])
    expect(await table.count()).toBe(0);
  expect(await cold.paymentObservations.count()).toBe(1);
  await expect(
    assertOriginalPaymentNotWithdrawn(cold, p.receipt.commandId),
  ).rejects.toThrow('withdrawn');
  await expect(
    assertOriginalPaymentNotWithdrawn(cold, newInboxId()),
  ).resolves.toBeUndefined();
  const again = await parsePaymentObservationBackup(
    JSON.stringify((await cold.readCompleteBackup()).portable),
  );
  expect(again.observations.facts).toEqual(observed!.facts);
  expect(again.observations.copies).toEqual(observed!.copies);
  for (const fact of again.observations.facts)
    expect(Object.keys(fact).sort()).toEqual([
      'changes',
      'id',
      'invocation',
      'observed',
      'source',
      'version',
    ]);
  expect(again.native).toBeNull();
  expect(again.evidence.current.tables.sales).toEqual(before.sales);
}, 30000);
it('restored observations independently require the complete export and cannot certify an empty queue or arm an upload', async () => {
  const p = await pendingBackup(),
    cold = coldDatabase();
  const originalProof = await prepareSyncWaitingProof(cold);
  const journal = new CloudUploadJournal('observation-upload-' + newInboxId());
  try {
    await cold.restoreBackup(p.text, await cold.previewRestore(p.text));
    const observed = await cold.paymentObservations.get('active');
    expect(observed).toBeDefined();
    expect((await cold.readCompleteBackup()).portable.formatVersion).toBe(5);
    await expect(cold.readPortableBackup()).rejects.toThrow(
      'Use the complete backup',
    );
    await expect(prepareSyncWaitingProof(cold)).rejects.toThrow();
    await expect(
      cold.transaction('r', cold.tables, () =>
        assertSyncWaitingProof(cold, originalProof),
      ),
    ).rejects.toThrow();
    expect(await syncWaitingCount(cold)).toBeGreaterThan(0);
    // A restored history cannot be spliced into a connected owner's
    // delivery or treated as another approval from that SDK session.
    const originalRows = await p.f.db.nativePaymentActions.toArray();
    await p.f.db.paymentObservations.add(observed!);
    await expect(p.f.session.assertCurrent()).rejects.toThrow();
    await expect(p.f.session.deliver()).rejects.toThrow();
    expect(await p.f.db.nativePaymentActions.toArray()).toEqual(originalRows);
    expect(await p.f.db.paymentObservations.get('active')).toEqual(observed);
    // Even a stale, previously valid owner upload cannot send this desk's
    // observed history after damage to the supporting original archive.
    const blank = coldDatabase();
    await blank.saveSetup({
      businessType: 'corner_shop',
      marketCode: 'BD',
      name: 'Original offline shop',
      phone: '01712345482',
    });
    const plan = await prepareCloudUpload(
      await blank.readBackup(),
      newInboxId(),
    );
    await cold.paymentOriginalBases.clear();
    await cold.paymentOriginalNodes.clear();
    await cold.paymentOriginalValues.clear();
    await expect(journal.prepare(cold, newInboxId())).rejects.toThrow(
      'Native payment history',
    );
    await expect(beginLocalUpload(cold, plan, 'a'.repeat(64))).rejects.toThrow(
      'Native payment history',
    );
    await expect(cold.readCompleteBackup()).rejects.toThrow();
    expect(await cold.paymentObservations.get('active')).toEqual(observed);
    expect(await cold.cloudState.count()).toBe(0);
    expect(await cold.outbox.count()).toBe(0);
    expect(await journal.uploads.count()).toBe(0);
  } finally {
    await journal.delete();
  }
}, 60000);

it('an observation quota failure aborts the complete restore, including source, money, originals and audit', async () => {
  const p = await pendingBackup(),
    cold = coldDatabase();
  await cold.saveSetup({
    businessType: 'corner_shop',
    marketCode: 'BD',
    name: 'Existing local shop',
    phone: '01712345482',
  });
  const before = (await cold.readBackup()).tables,
    preview = await cold.previewRestore(p.text),
    fail = () => {
      throw new DOMException('Observation store full.', 'QuotaExceededError');
    };
  cold.paymentObservations.hook('creating', fail);
  try {
    await expect(cold.restoreBackup(p.text, preview)).rejects.toThrow(
      'Observation store full.',
    );
  } finally {
    cold.paymentObservations.hook('creating').unsubscribe(fail);
  }
  expect((await cold.readBackup()).tables).toEqual(before);
  for (const table of [
    cold.paymentObservations,
    cold.paymentOriginalBases,
    cold.paymentOriginalNodes,
    cold.paymentOriginalValues,
    cold.nativePaymentState,
    cold.nativePaymentValues,
    cold.nativePaymentActions,
    cold.outbox,
  ])
    expect(await table.count()).toBe(0);
}, 30000);
it('changed observed history invalidates a reviewed source and a reviewed destination, and missing copy nodes fail before restore', async () => {
  const p = await pendingBackup(),
    cold = coldDatabase(),
    preview = await cold.previewRestore(p.text),
    facts = structuredClone(p.decoded.observations.facts);
  const fact = facts.find((f) => f.observed.withdrawalReceipt)!;
  fact.observed.withdrawalReceipt!.reviewHash = 'b'.repeat(64);
  const base = await readPaymentObservationBase(p.decoded.base),
    changedGraph = createPaymentObservationGraph(
      base.evidence,
      facts,
      p.decoded.observations.copies,
    ),
    changed = JSON.stringify(
      await createPaymentObservationBackup(p.decoded.base, changedGraph),
    );
  await expect(cold.restoreBackup(changed, preview)).rejects.toThrow(
    'selected backup changed',
  );
  expect(await cold.businesses.count()).toBe(0);
  const damaged = structuredClone(p.file);
  damaged.values.pop();
  await expect(cold.previewRestore(JSON.stringify(damaged))).rejects.toThrow();
  expect(await cold.paymentObservations.count()).toBe(0);
  await cold.restoreBackup(p.text, await cold.previewRestore(p.text));
  const next = await cold.previewRestore(p.text),
    before = (await cold.readBackup()).tables;
  await cold.paymentObservations.put(changedGraph);
  await expect(cold.restoreBackup(p.text, next)).rejects.toThrow(
    'data changed after the preview',
  );
  expect((await cold.readBackup()).tables).toEqual(before);
  expect((await readPaymentObservations(cold))!.wire.root).toBe(
    changedGraph.root,
  );
}, 30000);
