import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { nativeCanonicalHarness } from './fixtures/native-canonical-harness';
import { MiseDatabase } from '../apps/web/src/data/db';
import { newInboxId, inboxImageBytes } from '../packages/core/inbox';
import { parseNativePaymentOutbox } from '../packages/core/native-payment-outbox';
import { nativePaymentOriginalStageRequest } from '../packages/core/native-payment-originals';
import {
  parseNativePaymentConflictRequest,
  parseNativePaymentConflictResult,
} from '../packages/core/native-payment-conflict';
import { createNativeCanonicalOriginals } from '../apps/web/src/data/native-canonical-originals';
import { operatorAccountHash } from '../packages/core/operators';
import { reconstructNativeCanonicalRead } from '../packages/core/sync-canonical';
import {
  syncImageSource,
  syncImageSourceHash,
} from '../packages/core/sync-images';
import { readPaymentOriginalBasis } from '../packages/core/payment-originals';
import { creditBalance } from '../packages/core/khata';
import {
  createNativePaymentBackup,
  parseNativePaymentBackup,
} from '../packages/core/native-payment-backup';
import { readNativePaymentState } from '../apps/web/src/data/native-payment-state';
const config = {
    apiUrl: 'https://native-withdrawal-scale.test',
    publishableKey: 'sb_publishable_withdrawal_test',
  },
  origin = 'https://shop.test',
  h = nativeCanonicalHarness(config, origin);
let server: Awaited<ReturnType<typeof h.start>>;
beforeAll(async () => {
  server = await h.start();
}, 30000);
afterEach(async () => h.cleanup(), 10000);
afterAll(async () => h.close());
const sha = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');
it('all 5000 charges, million-code-unit original and image survive actual withdrawal, canonical reading and complete cold restore without recording the attempted collection', async () => {
  const started = performance.now(),
    stage = (name: string) =>
      console.log(
        JSON.stringify({
          stage: 'withdrawal-scale-' + name,
          elapsedMs: performance.now() - started,
        }),
      );
  const f = await h.fixture('credit', true, 'record');
  stage('original-held');
  const row = (await f.db.nativePaymentActions.toArray())
    .map(parseNativePaymentOutbox)
    .find((r) => r.original.invocation.command.type === 'payment.record')!;
  expect(row.copyReceipt).not.toBeNull();
  expect(row.nativeReceipt).toBeNull();
  expect(row.copyReceipt!.nodeBytes).toBeGreaterThan(20000000);
  const request = parseNativePaymentConflictRequest({
    id: newInboxId(),
    invocation: row.original.invocation,
    source: nativePaymentOriginalStageRequest(
      row.original.invocation,
      row.copyReceipt!,
      row.seal!.ref,
    ),
  });
  const call = (body: unknown) =>
    f.bridge(config.apiUrl + '/functions/v1/native-payment-conflict', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + f.sdk.access,
        'Content-Type': 'application/json',
        'X-Mise-Native-Payment': f.setup.outlet.id,
      },
      body: JSON.stringify(body),
    });
  const prepareStarted = performance.now(),
    prepared = await call({ op: 'prepare', request });
  expect(prepared.status, server.lastError()).toBe(200);
  const review = parseNativePaymentConflictResult(
    await prepared.json(),
    request,
  );
  if (review.state !== 'review')
    throw Error('Current original review missing.');
  expect(review.canRetryOriginal).toBe(true);
  expect(performance.now() - prepareStarted).toBeLessThan(20000);
  const response = await call({
    op: 'withdraw',
    request,
    decision: {
      id: review.id,
      commandId: review.commandId,
      requestHash: review.requestHash,
      snapshotHash: review.snapshotHash,
      token: review.token,
      confirmed: true,
    },
  });
  expect(response.status, server.lastError()).toBe(200);
  const result = parseNativePaymentConflictResult(
    await response.json(),
    request,
  );
  if (result.state !== 'withdrawn') throw Error('Actual withdrawal missing.');
  stage('withdrawn');
  const originals = createNativeCanonicalOriginals(
    config,
    {
      scope: f.options.authScope,
      targetHash: f.targetHash,
      accountHash: await operatorAccountHash(f.sdk.saved.user.id),
      getAuth: () => f.sdk.auth.commandAuthorization(),
      assertCurrent: (v) => f.sdk.auth.assertCommandAuthorization(v),
    },
    {
      businessId: f.setup.business.id,
      outletId: f.setup.outlet.id,
      actorId: f.setup.owner.id,
    },
    f.options.send,
  );
  h.sessions.push(originals);
  const d = await h.download(f),
    item = (await f.db.readBackup()).tables.inboxItems.find(
      (i) => i.id === f.item.id,
    )!,
    images = [];
  for (const r of d.records.filter(
    (r) => r.meta.table === 'inbox_images' && r.meta.operation === 'upsert',
  )) {
    const source = syncImageSource(d.state, r),
      image = item.images.find((i) => i.id === source.image.id)!;
    images.push({
      readId: d.state.id,
      imageId: image.id,
      source,
      sourceHash: await syncImageSourceHash(source),
      blob: new Blob([new Uint8Array(inboxImageBytes(image)).buffer], {
        type: image.type,
      }),
    });
  }
  expect(images).toHaveLength(1);
  const v = await reconstructNativeCanonicalRead(
    d.state,
    d.records,
    images,
    originals.load,
  );
  stage('canonical');
  expect(v.native.withdrawals).toEqual([
    { invocation: row.original.invocation, receipt: result.receipt },
  ]);
  expect(v.native.actions).toHaveLength(1);
  expect(v.native.payments[0].postings ?? []).toEqual([]);
  expect(v.current.tables.creditEntries).toHaveLength(5000);
  expect(
    creditBalance(
      v.current.tables.creditAccounts.find((a) => a.id === f.accountId)!,
      v.current.tables.creditEntries,
    ),
  ).toBe(500000);
  const pool = new Map(v.native.originals.nodes.map((n) => [n.digest, n.json])),
    snapshot = readPaymentOriginalBasis(v.native.originals.bases[0], (key) =>
      pool.get(key),
    );
  expect(
    snapshot.tables.creditEntries
      .filter((e) => e.sequence <= 5000)
      .sort((a, b) => a.sequence - b.sequence),
  ).toEqual(f.large!.entries);
  expect(snapshot.tables.customers[0].notes).toHaveLength(1000000);
  expect(sha(snapshot.tables.customers[0].notes)).toBe(sha(f.large!.largeNote));
  expect(
    snapshot.tables.inboxItems.find((i) => i.id === f.item.id)!.images,
  ).toEqual(item.images);
  expect(
    v.current.tables.inboxItems.find((i) => i.id === f.item.id)!.images,
  ).toEqual(item.images);
  const file = await createNativePaymentBackup(
      v.current,
      v.records,
      originals.load,
    ),
    text = JSON.stringify(file),
    decoded = await parseNativePaymentBackup(text);
  stage('complete-file');
  expect(decoded.projection.withdrawals).toEqual(v.native.withdrawals);
  expect(decoded.current.tables.creditEntries).toHaveLength(5000);
  const cold = new MiseDatabase('withdrawal-scale-cold-' + newInboxId());
  h.stores.push(cold);
  await cold.restoreBackup(text, await cold.previewRestore(text));
  stage('cold-restored');
  expect(
    (await cold.creditEntries.toArray()).sort(
      (a, b) => a.sequence - b.sequence,
    ),
  ).toEqual(f.large!.entries);
  expect(sha((await cold.customers.toArray())[0].notes)).toBe(
    sha(f.large!.largeNote),
  );
  expect((await cold.customers.toArray())[0].notes).toHaveLength(1000000);
  expect(
    (await cold.readBackup()).tables.inboxItems.find((i) => i.id === f.item.id)!
      .images,
  ).toEqual(item.images);
  expect((await readNativePaymentState(cold))!.projection.withdrawals).toEqual(
    v.native.withdrawals,
  );
  expect(await cold.nativePaymentActions.count()).toBe(0);
  expect(await cold.outbox.count()).toBe(0);
  expect(await cold.cloudState.count()).toBe(0);
  expect(await cold.syncCanonical.count()).toBe(0);
  expect(await cold.syncSessions.count()).toBe(0);
  expect(
    (
      await server.sql.query(
        'select id from public.credit_entries where outlet_id=$1',
        [f.setup.outlet.id],
      )
    ).rows,
  ).toHaveLength(5000);
  expect(await f.db.creditEntries.count()).toBe(5001);
  expect((await f.db.nativePaymentActions.get(row.id))!.original).toEqual(
    row.original,
  );
  stage('verified');
}, 600000);
