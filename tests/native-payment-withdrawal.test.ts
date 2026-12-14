import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { nativeCanonicalHarness } from './fixtures/native-canonical-harness';
import { newInboxId } from '../packages/core/inbox';
import { literalToken } from '../packages/core/literal-token';
import { parseNativePaymentOutbox } from '../packages/core/native-payment-outbox';
import { nativePaymentOriginalStageRequest } from '../packages/core/native-payment-originals';
import {
  parseNativePaymentConflictRequest,
  parseNativePaymentConflictResult,
} from '../packages/core/native-payment-conflict';
import {
  createNativePaymentBackup,
  parseNativePaymentBackup,
} from '../packages/core/native-payment-backup';
import { readNativePaymentState } from '../apps/web/src/data/native-payment-state';
import { MiseDatabase } from '../apps/web/src/data/db';
import {
  openSavedPaymentSource,
  savedPaymentReceipt,
  recordSavedPayment,
} from '../apps/web/src/data/payment-capture';
import { paymentInvocationHash } from '../packages/core/payment-invocations';
import { decodeNativeSyncRecord } from '../packages/core/native-sync-records';
import {
  projectNativePaymentCanonical,
  type NativePaymentOriginalLoader,
} from '../packages/core/native-payment-canonical';
import { createNativeCanonicalOriginals } from '../apps/web/src/data/native-canonical-originals';
import { operatorAccountHash } from '../packages/core/operators';
import { copySdkSubject } from './fixtures/original-copy-sdk';
const config = {
    apiUrl: 'https://native-withdrawal.test',
    publishableKey: 'sb_publishable_withdrawal_test',
  },
  origin = 'https://shop.test',
  harness = nativeCanonicalHarness(config, origin);
let server: Awaited<ReturnType<typeof harness.start>>;
beforeAll(async () => {
  server = await harness.start();
}, 30000);
afterEach(async () => harness.cleanup());
afterAll(async () => harness.close());
type Fixture = Awaited<ReturnType<typeof harness.fixture>>;
async function prepareWithdrawal(
  f: Fixture,
  type: 'payment.capture' | 'payment.record' = 'payment.record',
) {
  const row = (await f.db.nativePaymentActions.toArray())
    .map(parseNativePaymentOutbox)
    .find((r) => r.original.invocation.command.type === type)!;
  expect(row.nativeReceipt).toBeNull();
  expect(row.seal).not.toBeNull();
  const original = (await f.db.nativePaymentActions.toArray()).map(
      (r) => r.original,
    ),
    source = nativePaymentOriginalStageRequest(
      row.original.invocation,
      row.copyReceipt ??
        (await f.db.nativePaymentActions.toArray()).find((r) => r.copyReceipt)!
          .copyReceipt!,
      row.seal!.ref,
    );
  // The copy was genuinely retained by normal delivery before its held request.
  const stage = await f.bridge(
    config.apiUrl + '/functions/v1/native-original-copy',
    {
      method: 'POST',
      headers: {
        Origin: origin,
        Authorization: 'Bearer ' + f.sdk.access,
        'Content-Type': 'application/json',
        'X-Mise-Original-Action': 'payment-stage',
        'X-Mise-Original-Id': row.id,
        'X-Mise-Original-Outlet': f.setup.outlet.id,
      },
      body: JSON.stringify(source),
    },
  );
  expect(stage.status, server.lastError()).toBe(200);
  const request = parseNativePaymentConflictRequest({
    id: newInboxId(),
    invocation: row.original.invocation,
    source,
  });
  const call = (body: unknown) =>
    f.bridge(config.apiUrl + '/functions/v1/native-payment-conflict', {
      method: 'POST',
      headers: {
        Origin: origin,
        Authorization: 'Bearer ' + f.sdk.access,
        'Content-Type': 'application/json',
        'X-Mise-Native-Payment': f.setup.outlet.id,
      },
      body: JSON.stringify(body),
    });
  const prepared = await call({ op: 'prepare', request });
  expect(prepared.status, server.lastError()).toBe(200);
  const view = parseNativePaymentConflictResult(await prepared.json(), request);
  if (view.state !== 'review')
    throw Error('Actual current withdrawal review missing.');
  const finish = () =>
    call({
      op: 'withdraw',
      request,
      decision: {
        id: view.id,
        commandId: view.commandId,
        requestHash: view.requestHash,
        snapshotHash: view.snapshotHash,
        token: view.token,
        confirmed: true,
      },
    });
  return { row, request, original, finish };
}
async function withdraw(
  f: Fixture,
  type: 'payment.capture' | 'payment.record' = 'payment.record',
) {
  const { row, request, original, finish } = await prepareWithdrawal(f, type),
    response = await finish();
  expect(response.status, server.lastError()).toBe(200);
  const result = parseNativePaymentConflictResult(
    await response.json(),
    request,
  );
  if (result.state !== 'withdrawn') throw Error('Original withdrawal missing.');
  expect(
    (await f.db.nativePaymentActions.toArray()).map((r) => r.original),
  ).toEqual(original);
  return { row, request, receipt: result.receipt };
}
function load(f: Fixture): NativePaymentOriginalLoader {
  return (link) =>
    link.format === 'mise-native-payment-withdrawal'
      ? f.sources.readWithdrawal(link.commandId)
      : f.sources.read(link.id);
}
it('exposes only authenticated invoker withdrawal-source entry points and keeps retained tables private', async () => {
  const functions = (
    await server.sql.query<{
      nspname: string;
      prosecdef: boolean;
      hardened: boolean;
      anon: boolean;
      authenticated: boolean;
      service: boolean;
    }>(
      "select n.nspname,p.prosecdef,coalesce(p.proconfig @> array['search_path=\"\"'],false) hardened,has_function_privilege('anon',p.oid,'EXECUTE') anon,has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated,has_function_privilege('service_role',p.oid,'EXECUTE') service from pg_proc p join pg_namespace n on p.pronamespace=n.oid where p.proname='payment_withdrawal_original' order by n.nspname",
    )
  ).rows;
  expect(functions).toEqual([
    {
      nspname: 'private',
      prosecdef: true,
      hardened: true,
      anon: false,
      authenticated: true,
      service: false,
    },
    {
      nspname: 'public',
      prosecdef: false,
      hardened: true,
      anon: false,
      authenticated: true,
      service: false,
    },
  ]);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    expect(
      (
        await server.sql.query<{ granted: boolean }>(
          "select has_table_privilege($1,'private.native_payment_withdrawals','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') granted",
          [role],
        )
      ).rows[0].granted,
    ).toBe(false);
  }
});
it('the real shared feed and complete cold backup retain withdrawn effects as evidence separately from accepted metadata and current money', async () => {
  const f = await harness.fixture('counter', false, 'record'),
    before = literalToken(await f.db.sales.toArray()),
    w = await withdraw(f),
    d = await harness.download(f),
    v = await d.read();
  expect(v.native.withdrawals).toEqual([
    { invocation: w.row.original.invocation, receipt: w.receipt },
  ]);
  expect(v.native.actions).toHaveLength(1);
  expect(v.native.payments[0].revision).toBe(1);
  expect(v.native.payments[0].postings ?? []).toEqual([]);
  expect(v.current.tables.sales).toEqual([]);
  expect(literalToken(await f.db.sales.toArray())).toBe(before);
  expect(
    v.records.filter((r) => r.table === 'native_payment_withdrawals'),
  ).toHaveLength(1);
  const locator = await f.sources.inspectWithdrawal(w.row.id);
  expect(locator).toEqual(w.receipt);
  const source = await f.sources.readWithdrawal(w.row.id);
  expect(source.decoded.current.tables.sales).toHaveLength(1);
  expect(source.decoded.current.tables.inboxItems[0].text).toBe(f.item.text);
  const file = await createNativePaymentBackup(v.current, v.records, load(f)),
    decoded = await parseNativePaymentBackup(JSON.stringify(file));
  expect(decoded.projection.withdrawals).toEqual(v.native.withdrawals);
  expect(decoded.current.tables.sales).toEqual([]);
  expect(decoded.projection.originals).toEqual(v.native.originals);
  const cold = new MiseDatabase('withdrawal-cold-' + newInboxId());
  harness.stores.push(cold);
  const text = JSON.stringify(file);
  await cold.restoreBackup(text, await cold.previewRestore(text));
  expect((await readNativePaymentState(cold))!.projection.withdrawals).toEqual(
    v.native.withdrawals,
  );
  expect(await cold.sales.count()).toBe(0);
  expect(await cold.outbox.count()).toBe(0);
  expect(await cold.nativePaymentActions.count()).toBe(0);
  expect(await cold.cloudState.count()).toBe(0);
  expect(await cold.syncSessions.count()).toBe(0);
  const setup = (await cold.setup())!,
    review = await openSavedPaymentSource(cold, f.item.id, {
      businessId: setup.business.id,
      outletId: setup.outlet.id,
      actorId: setup.owner.id,
    }),
    shown = await savedPaymentReceipt(cold, review);
  expect(shown?.payment.revision).toBe(1);
  expect(shown?.payment.postings ?? []).toEqual([]);
  expect(shown?.inspection.postings).toEqual([]);
}, 30000);

it('rolls closure and its nonfinancial feed capture back together, then preserves the original retry', async () => {
  const f = await harness.fixture('counter', false, 'record'),
    p = await prepareWithdrawal(f);
  await server.sql.exec(
    "create function private.test_withdrawal_feed_failure() returns trigger language plpgsql as $$begin if new.table_name='native_payment_withdrawals' then raise exception 'controlled feed failure';end if;return new;end$$; create trigger test_withdrawal_feed_failure before insert on private.sync_changes for each row execute function private.test_withdrawal_feed_failure()",
  );
  try {
    expect((await p.finish()).status).toBe(503);
    expect(
      (
        await server.sql.query(
          'select id from private.native_payment_withdrawals where command_id=$1',
          [p.row.id],
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await server.sql.query(
          "select id from private.sync_changes where table_name='native_payment_withdrawals' and record_id=$1",
          [p.row.id],
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await server.sql.query(
          'select id from private.native_payment_conflict_tickets where id=$1',
          [p.request.id],
        )
      ).rows,
    ).toHaveLength(1);
    expect(
      (
        await server.sql.query(
          'select id from public.sales where outlet_id=$1',
          [f.setup.outlet.id],
        )
      ).rows,
    ).toHaveLength(0);
  } finally {
    await server.sql.exec(
      'drop trigger test_withdrawal_feed_failure on private.sync_changes;drop function private.test_withdrawal_feed_failure()',
    );
  }
  expect((await p.finish()).status, server.lastError()).toBe(200);
  expect(
    (await (await harness.download(f)).read()).native.withdrawals,
  ).toHaveLength(1);
}, 30000);

it('retains a removed withdrawal as an explicit metadata failure instead of an empty canonical replacement', async () => {
  const f = await harness.fixture('counter', false, 'record'),
    w = await withdraw(f),
    first = await (await harness.download(f)).read(),
    file = await createNativePaymentBackup(
      first.current,
      first.records,
      load(f),
    );
  await server.sql.query(
    'delete from private.native_payment_withdrawals where command_id=$1',
    [w.row.id],
  );
  const next = await harness.download(f, first);
  await expect(next.read()).rejects.toMatchObject({
    reason: 'metadata-removed',
    actionId: w.row.id,
  });
  expect(
    (await parseNativePaymentBackup(JSON.stringify(file))).projection
      .withdrawals,
  ).toEqual(first.native.withdrawals);
  expect(await f.db.sales.count()).toBe(1);
  expect(await f.db.nativePaymentActions.count()).toBe(2);
}, 30000);

it('backfills real earlier withdrawals into the stream without accepting their effects or changing financial functions', async () => {
  const old = nativeCanonicalHarness(config, origin),
    prior = await old.start('20261214125016');
  try {
    const f = await old.fixture('counter', false, 'record'),
      w = await withdraw(f);
    const query =
      "select p.oid::text,pg_get_functiondef(p.oid) body,p.proacl::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('private','public') and p.proname in ('admit_native_payment_write','prepare_native_payment_write','finish_native_payment_write') order by p.oid";
    const before = (await prior.sql.query(query)).rows;
    expect(
      (
        await prior.sql.query(
          "select id from private.sync_changes where table_name='native_payment_withdrawals'",
        )
      ).rows,
    ).toHaveLength(0);
    await prior.sql.exec(
      readFileSync(
        'supabase/migrations/20261214125017_native_payment_withdrawal_projection.sql',
        'utf8',
      ),
    );
    expect((await prior.sql.query(query)).rows).toEqual(before);
    expect(
      (
        await prior.sql.query(
          "select id from private.sync_changes where table_name='native_payment_withdrawals' and record_id=$1",
          [w.row.id],
        )
      ).rows,
    ).toHaveLength(1);
    const v = await (await old.download(f)).read();
    expect(v.native.withdrawals?.[0].receipt).toEqual(w.receipt);
    expect(v.current.tables.sales).toEqual([]);
    expect(v.native.actions).toHaveLength(1);
  } finally {
    await old.cleanup();
    await old.close();
  }
}, 30000);
it('a withdrawn capture and its separately withdrawn dependent approval produce no accepted payment or money', async () => {
  const f = await harness.fixture('counter', false, 'capture'),
    captured = await withdraw(f, 'payment.capture'),
    money = await withdraw(f),
    v = await (await harness.download(f)).read();
  expect(v.native.payments).toEqual([]);
  expect(v.native.actions).toEqual([]);
  expect(v.native.events).toEqual([]);
  expect(v.native.withdrawals?.map((w) => w.receipt.commandId).sort()).toEqual(
    [captured.row.id, money.row.id].sort(),
  );
  expect(v.current.tables.sales).toEqual([]);
  expect(await f.db.sales.count()).toBe(1);
  const parsed = await parseNativePaymentBackup(
    JSON.stringify(
      await createNativePaymentBackup(v.current, v.records, load(f)),
    ),
  );
  expect(parsed.projection.withdrawals).toEqual(v.native.withdrawals);
  expect(parsed.projection.payments).toEqual([]);
  expect(parsed.current.tables.sales).toEqual([]);
  const cold = new MiseDatabase('withdrawn-capture-identity-' + newInboxId());
  harness.stores.push(cold);
  const text = JSON.stringify(parsed.wire);
  await cold.restoreBackup(text, await cold.previewRestore(text));
  const setup = (await cold.setup())!,
    review = await openSavedPaymentSource(cold, f.item.id, {
      businessId: setup.business.id,
      outletId: setup.outlet.id,
      actorId: setup.owner.id,
    });
  await expect(
    recordSavedPayment(cold, review, {
      checked: true,
      amount: 1525,
      currency: 'BDT',
      method: 'cash',
      methodName: 'Cash',
      reference: 'Separately checked replacement',
      receivedAt: f.item.createdAt,
    }),
  ).rejects.toThrow('withdrawn');
  expect(await cold.sales.count()).toBe(0);
  expect(await cold.payments.count()).toBe(0);
  expect(await cold.nativePaymentActions.count()).toBe(0);
  expect(await cold.outbox.count()).toBe(0);
  expect((await readNativePaymentState(cold))!.projection.withdrawals).toEqual(
    v.native.withdrawals,
  );
}, 30000);
it('current SDK canonical loading inspects the exact withdrawal before reading or reusing its original copy', async () => {
  const f = await harness.fixture('counter', false, 'record'),
    w = await withdraw(f),
    events: string[] = [],
    send: typeof fetch = (url, init = {}) => {
      const op = new Headers(init.headers).get('X-Mise-Original-Action');
      if (op) events.push(op);
      return f.bridge(url, init);
    };
  const reader = createNativeCanonicalOriginals(
    config,
    {
      scope: f.options.authScope,
      accountHash: await operatorAccountHash(f.sdk.saved.user.id),
      targetHash: f.targetHash,
      getAuth: () => f.sdk.auth.commandAuthorization(),
      assertCurrent: (v) => f.sdk.auth.assertCommandAuthorization(v),
    },
    {
      businessId: f.setup.business.id,
      outletId: f.setup.outlet.id,
      actorId: f.setup.owner.id,
    },
    send,
  );
  harness.sessions.push(reader);
  const first = await reader.load(w.receipt);
  expect(first.link).toEqual(w.receipt);
  expect(events).toContain('payment-withdrawal-read');
  events.length = 0;
  expect((await reader.load(w.receipt)).portable).toEqual(first.portable);
  expect(events).toEqual(['payment-withdrawal-inspect']);
  await server.sql.query('delete from auth.sessions where id=$1', [
    copySdkSubject(101),
  ]);
  await expect(reader.load(w.receipt)).rejects.toThrow();
  await server.sql.query('insert into auth.sessions values($1,$2,null)', [
    copySdkSubject(101),
    copySdkSubject(1),
  ]);
}, 30000);
it('actual manager reads preserve the origin and complete evidence after the origin Auth account and personal copy pool are deleted', async () => {
  const f = await harness.fixture('counter', false, 'record'),
    w = await withdraw(f),
    manager = await harness.manager(f);
  await server.sql.query('delete from auth.users where id=$1', [
    copySdkSubject(1),
  ]);
  try {
    const source = await manager.sources.readWithdrawal(w.row.id);
    expect(source.link.actorId).toBe(f.setup.owner.id);
    expect(source.decoded.current.tables.inboxItems[0].text).toBe(f.item.text);
    const v = await (await harness.download(manager)).read();
    expect(v.native.withdrawals?.[0].receipt).toEqual(w.receipt);
    expect(v.current.tables.sales).toEqual([]);
    await server.sql.query(
      'delete from public.member_outlets where member_id=$1',
      [manager.managerId],
    );
    await expect(manager.sources.readWithdrawal(w.row.id)).rejects.toThrow();
  } finally {
    await server.sql.query(
      'insert into auth.users(id,phone,phone_confirmed_at) values($1,$2,now())',
      [copySdkSubject(1), '8801712345481'],
    );
    await server.sql.query('insert into auth.sessions values($1,$2,null)', [
      copySdkSubject(101),
      copySdkSubject(1),
    ]);
  }
}, 30000);
it('rejects changed original locators and missing full source nodes before constructing a canonical withdrawal', async () => {
  const f = await harness.fixture('counter', false, 'record'),
    w = await withdraw(f),
    v = await (await harness.download(f)).read();
  for (const change of [
    { request_hash: 'f'.repeat(64) },
    { actor_id: newInboxId() },
    {
      intent_json: literalToken({
        ...w.request.invocation,
        paymentHash: 'f'.repeat(64),
      }),
    },
    {
      record_json: literalToken({
        ...w.receipt,
        financial: { kind: 'record' },
      }),
    },
  ]) {
    const row = structuredClone(
      v.records.find((r) => r.table === 'native_payment_withdrawals')!.row!,
    );
    Object.assign(row, change);
    expect(() =>
      decodeNativeSyncRecord('native_payment_withdrawals', row, {
        businessId: f.setup.business.id,
        outletId: f.setup.outlet.id,
      }),
    ).toThrow();
  }
  const records = structuredClone(v.records),
    r = records.find((r) => r.table === 'native_payment_withdrawals')!;
  const receipt = {
    ...w.receipt,
    ref: { ...w.receipt.ref, root: 'f'.repeat(64) },
  };
  r.row!.record_json = literalToken(receipt);
  r.rowHash = paymentInvocationHash(r.row);
  await expect(
    projectNativePaymentCanonical(
      records,
      v.current,
      { businessId: f.setup.business.id, outletId: f.setup.outlet.id },
      load(f),
    ),
  ).rejects.toThrow();
  await expect(
    projectNativePaymentCanonical(
      v.records,
      v.current,
      { businessId: f.setup.business.id, outletId: f.setup.outlet.id },
      async (locator) => {
        const original = await load(f)(locator);
        if (original.portable.formatVersion !== 2)
          throw Error('The complete shared original is required.');
        original.portable.values = original.portable.values.slice(1);
        return original;
      },
    ),
  ).rejects.toThrow();
}, 30000);
