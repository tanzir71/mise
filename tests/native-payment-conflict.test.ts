import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { MiseDatabase } from '../apps/web/src/data/db';
import { prepareNativeOwnerQueue } from './fixtures/native-payment-owner';
import { nativePaymentTestServer } from './fixtures/native-payment-server';
import { copySdkSubject, createCopySdk } from './fixtures/original-copy-sdk';
import { newInboxId } from '../packages/core/inbox';
import { literalToken } from '../packages/core/literal-token';
import { parseNativePaymentOutbox } from '../packages/core/native-payment-outbox';
import {
  paymentInvocationHash,
  type NativePaymentInvocation,
} from '../packages/core/payment-invocations';
import {
  nativePaymentWriteFields,
  nativePaymentWritePlan,
  nativePaymentHeader,
} from '../packages/core/payment-backend';
import { nativePaymentCommandBase } from '../packages/core/payment-native-commands';
import { editPaymentCommand } from '../packages/core/payment-records';
import type { Payment } from '../packages/core/models';
import {
  parseNativePaymentConflictRequest,
  parseNativePaymentConflictResult,
  parseNativePaymentWithdrawalReceipt,
  type NativePaymentConflictView,
} from '../packages/core/native-payment-conflict';
import { createNativePaymentConflictHandler } from '../supabase/functions/_shared/native-payment-conflict-handler';
import { NativePaymentDenied } from '../supabase/functions/_shared/native-payment-handler';
const config = {
    apiUrl: 'https://native-conflict.test',
    publishableKey: 'sb_publishable_conflict_test',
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
async function fixture() {
  const db = new MiseDatabase('native-conflict-' + newInboxId());
  cleanup.push(() => db.delete());
  const setup = await db.saveSetup({
      businessType: 'corner_shop',
      marketCode: 'BD',
      name: 'Installation payment review',
      phone: '01712345482',
    }),
    item = await db.captureInbox({ text: 'Received Tk 15.25\0\ud800 বাংলা' });
  await server.seed(await db.readBackup());
  let holdMoney = true,
    held = false;
  const send: typeof fetch = async (url, init = {}) => {
    if (
      new URL(String(url)).pathname === '/functions/v1/native-payment' &&
      JSON.parse(String(init.body)).command.type === 'payment.record' &&
      holdMoney
    ) {
      held = true;
      throw new TypeError(
        'Controlled original request has not reached the handler.',
      );
    }
    const headers = new Headers(init.headers);
    headers.set('Origin', origin);
    return server.handle(new Request(url, { ...init, headers }));
  };
  const owner = await prepareNativeOwnerQueue(
    db,
    setup,
    item,
    config,
    '/app/' + setup.business.id,
    send,
  );
  cleanup.push(async () => {
    owner.session.stop();
    await owner.sdk.auth.dispose();
    await owner.journal.delete();
  });
  await expect(owner.session.deliver()).rejects.toThrow('unconfirmed');
  expect(held, server.lastError()).toBe(true);
  const rows = (await db.nativePaymentActions.toArray()).map(
      parseNativePaymentOutbox,
    ),
    row = rows.find(
      (r) => r.original.invocation.command.type === 'payment.record',
    )!,
    capture = rows.find(
      (r) => r.original.invocation.command.type === 'payment.capture',
    )!;
  expect(row.copyReceipt).not.toBeNull();
  expect(row.seal).not.toBeNull();
  expect(capture.nativeReceipt).not.toBeNull();
  const request = parseNativePaymentConflictRequest({
    id: newInboxId(),
    invocation: row.original.invocation,
    source: {
      copyId: row.seal!.copyId,
      ref: row.seal!.ref,
      requestHash: paymentInvocationHash(row.original.invocation),
      paymentHash: row.original.invocation.paymentHash,
    },
  });
  const headers = {
    'Content-Type': 'application/json',
    Origin: origin,
    Authorization: 'Bearer ' + owner.sdk.access,
    [nativePaymentHeader]: setup.outlet.id,
  };
  async function call(body: unknown, extra: Record<string, string> = {}) {
    return server.handle(
      new Request(config.apiUrl + '/functions/v1/native-payment-conflict', {
        method: 'POST',
        headers: { ...headers, ...extra },
        body: JSON.stringify(body),
      }),
    );
  }
  async function prepare(input = request) {
    const response = await call({ op: 'prepare', request: input });
    expect(response.status, server.lastError()).toBe(200);
    return parseNativePaymentConflictResult(await response.json(), input);
  }
  async function view(input = request) {
    const result = await prepare(input);
    expect(result.state).toBe('review');
    if (result.state !== 'review') throw Error();
    return result;
  }
  function decision(v: NativePaymentConflictView) {
    return {
      id: v.id,
      commandId: v.commandId,
      requestHash: v.requestHash,
      snapshotHash: v.snapshotHash,
      token: v.token,
      confirmed: true as const,
    };
  }
  async function rpc(
    name: string,
    args: Record<string, unknown>,
    service = false,
  ) {
    return server.rpc(config.apiUrl + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: service ? 'sb_secret_test_only' : config.publishableKey,
        ...(!service ? { Authorization: 'Bearer ' + owner.sdk.access } : {}),
      },
      body: JSON.stringify(args),
    });
  }
  async function prepareMoney() {
    const invocation = request.invocation,
      c = invocation.command,
      ticket = newInboxId();
    const response = await rpc('prepare_native_payment_write', {
      p_id: c.id,
      p_ticket_id: ticket,
      p_type: c.type,
      p_outlet_id: c.outletId,
      p_plan: nativePaymentWritePlan(invocation),
      p_hash: paymentInvocationHash(invocation),
      p_occurred_at: c.occurredAt,
    });
    expect(response.status, server.lastError()).toBe(200);
    return nativePaymentWriteFields(await response.json(), invocation, ticket);
  }
  async function changePayment(id = newInboxId(), status = 200) {
    const before = capture.original.changes.find((r) => r.table === 'payments')!
        .after as Payment,
      at = Date.now(),
      input = {
        checked: true as const,
        amount: before.amount,
        currency: before.currency,
        method: before.method,
        methodName: before.methodName,
        reference: 'Another checked device',
        receivedAt: before.receivedAt,
      },
      command = {
        ...nativePaymentCommandBase(setup, item, before, id, at),
        type: 'payment.edit' as const,
        input,
      },
      invocation: NativePaymentInvocation = {
        command,
        paymentHash: paymentInvocationHash(
          editPaymentCommand(before, before.revision, input, setup, id, at)
            .payment,
        ),
      };
    const response = await server.handle(
      new Request(config.apiUrl + '/functions/v1/native-payment', {
        method: 'POST',
        headers,
        body: JSON.stringify(invocation),
      }),
    );
    expect(response.status, server.lastError()).toBe(status);
    return invocation;
  }
  return {
    ...owner,
    db,
    setup,
    item,
    request,
    row,
    call,
    prepare,
    view,
    decision,
    rpc,
    prepareMoney,
    changePayment,
    release: () => {
      holdMoney = false;
    },
  };
}
async function finances(outlet: string) {
  return (
    await server.sql.query<{
      sales: number;
      entries: number;
      actions: number;
      closed: number;
    }>(
      `select (select count(*)::int from public.sales where outlet_id=$1) sales,(select count(*)::int from public.credit_entries where outlet_id=$1) entries,(select count(*)::int from private.native_payment_actions where outlet_id=$1) actions,(select count(*)::int from private.native_payment_withdrawals where outlet_id=$1) closed`,
      [outlet],
    )
  ).rows[0];
}
it('withdraws the current exact approval without executing money, retaining immutable local originals and original-copy bytes', async () => {
  const f = await fixture(),
    local = literalToken(await f.db.nativePaymentActions.toArray()),
    money = literalToken(await f.db.sales.toArray()),
    v = await f.view();
  expect(v.canRetryOriginal).toBe(true);
  expect(v.sourceMatches).toBe(true);
  expect(v.current.payment?.revision).toBe(1);
  expect(JSON.stringify(v)).not.toContain('contextJson');
  expect(JSON.stringify(v)).not.toContain(f.item.text);
  const response = await f.call({
    op: 'withdraw',
    request: f.request,
    decision: f.decision(v),
  });
  expect(response.status, server.lastError()).toBe(200);
  const result = parseNativePaymentConflictResult(
    await response.json(),
    f.request,
  );
  expect(result.state).toBe('withdrawn');
  if (result.state !== 'withdrawn') throw Error();
  expect(result.receipt.retention.copy.id).toBe(f.request.source.copyId);
  expect(await finances(f.setup.outlet.id)).toEqual({
    sales: 0,
    entries: 0,
    actions: 1,
    closed: 1,
  });
  expect(literalToken(await f.db.nativePaymentActions.toArray())).toBe(local);
  expect(literalToken(await f.db.sales.toArray())).toBe(money);
  expect(
    (
      await server.sql.query(
        'select id from private.payment_original_copies where id=$1',
        [f.request.source.copyId],
      )
    ).rows,
  ).toHaveLength(1);
  expect(await f.prepare()).toEqual(result);
  expect(await f.prepare({ ...f.request, id: newInboxId() })).toEqual(result);
  const retry = await f.call({
    op: 'withdraw',
    request: f.request,
    decision: f.decision(v),
  });
  expect(await retry.json()).toEqual(result);
  f.release();
  await expect(f.session.deliver()).rejects.toThrow();
  expect(await finances(f.setup.outlet.id)).toEqual({
    sales: 0,
    entries: 0,
    actions: 1,
    closed: 1,
  });
}, 30000);
it('blocks a genuine prepared finish and a new delayed preparation after durable withdrawal', async () => {
  const f = await fixture(),
    fields = await f.prepareMoney(),
    v = await f.view();
  const closed = await f.call({
    op: 'withdraw',
    request: f.request,
    decision: f.decision(v),
  });
  expect(closed.status, server.lastError()).toBe(200);
  const delayed = await f.rpc('finish_native_payment_write', fields, true);
  expect(delayed.status).toBe(409);
  f.release();
  await expect(f.session.deliver()).rejects.toThrow();
  expect(await finances(f.setup.outlet.id)).toEqual({
    sales: 0,
    entries: 0,
    actions: 1,
    closed: 1,
  });
}, 30000);
it('returns the genuine immutable accepted receipt if money commits before withdrawal', async () => {
  const f = await fixture(),
    v = await f.view(),
    fields = await f.prepareMoney(),
    accepted = await f.rpc('finish_native_payment_write', fields, true);
  expect(accepted.status, server.lastError()).toBe(200);
  const receipt = await accepted.json();
  const response = await f.call({
    op: 'withdraw',
    request: f.request,
    decision: f.decision(v),
  });
  expect(response.status, server.lastError()).toBe(200);
  expect(await response.json()).toEqual({ state: 'applied', receipt });
  expect(await f.prepare()).toEqual({ state: 'applied', receipt });
  expect(await finances(f.setup.outlet.id)).toEqual({
    sales: 1,
    entries: 0,
    actions: 2,
    closed: 0,
  });
  f.release();
  await f.session.deliver();
  expect((await finances(f.setup.outlet.id)).sales).toBe(1);
}, 30000);
it('reviews a genuine native conflict against current metadata without rebasing the original approval', async () => {
  const f = await fixture(),
    original = literalToken(f.request),
    edit = await f.changePayment();
  f.release();
  await expect(f.session.deliver()).rejects.toThrow();
  expect((await f.db.nativePaymentActions.get(f.row.id))!.state).toBe('review');
  const v = await f.view();
  expect(v.canRetryOriginal).toBe(false);
  expect(v.current.payment?.revision).toBe(2);
  expect(v.current.payment?.reference).toBe('Another checked device');
  const response = await f.call({
    op: 'withdraw',
    request: f.request,
    decision: f.decision(v),
  });
  expect(response.status, server.lastError()).toBe(200);
  expect(literalToken(f.request)).toBe(original);
  expect((await finances(f.setup.outlet.id)).sales).toBe(0);
  expect(
    (
      await server.sql.query<{ id: string }>(
        'select id from private.native_payment_actions where id=$1',
        [edit.command.id],
      )
    ).rows,
  ).toHaveLength(1);
}, 30000);
it('rejects a changed full snapshot, then rotates the one-minute review token before accepting a new decision', async () => {
  const f = await fixture(),
    old = await f.view();
  await f.changePayment();
  expect(
    (
      await f.call({
        op: 'withdraw',
        request: f.request,
        decision: f.decision(old),
      })
    ).status,
  ).toBe(409);
  const fresh = await f.view();
  expect(fresh.snapshotHash).not.toBe(old.snapshotHash);
  expect(fresh.token).not.toBe(old.token);
  expect(
    (
      await f.call({
        op: 'withdraw',
        request: f.request,
        decision: f.decision(old),
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await f.call({
        op: 'withdraw',
        request: f.request,
        decision: f.decision(fresh),
      })
    ).status,
  ).toBe(200);
}, 30000);

it('reviews an actual archived source and withdraws only its original approval while retaining current sorting and local money', async () => {
  const f = await fixture(),
    original = literalToken(await f.db.nativePaymentActions.toArray()),
    money = literalToken(await f.db.sales.toArray());
  const archived = await server.handle(
    new Request(config.apiUrl + '/functions/v1/commands', {
      method: 'POST',
      headers: {
        Origin: origin,
        Authorization: 'Bearer ' + f.sdk.access,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: newInboxId(),
        type: 'inbox.change',
        itemId: f.item.id,
        outletId: f.setup.outlet.id,
        occurredAt: Date.now(),
        revision: f.item.revision,
        change: { archived: true },
      }),
    }),
  );
  expect(archived.status, server.lastError()).toBe(200);
  f.release();
  await expect(f.session.deliver()).rejects.toMatchObject({ kind: 'review' });
  const v = await f.view();
  expect(v.canRetryOriginal).toBe(false);
  expect(v.sourceMatches).toBe(false);
  expect(v.current.source).toEqual({
    id: f.item.id,
    revision: f.item.revision + 1,
    archived: true,
  });
  expect(
    (
      await f.call({
        op: 'withdraw',
        request: f.request,
        decision: f.decision(v),
      })
    ).status,
  ).toBe(200);
  const rows = await f.db.nativePaymentActions.toArray();
  expect(rows.map((r) => r.original)).toEqual(
    JSON.parse(original).map((r: { original: unknown }) => r.original),
  );
  expect(literalToken(await f.db.sales.toArray())).toBe(money);
  expect((await finances(f.setup.outlet.id)).sales).toBe(0);
  expect(
    (
      await server.sql.query<{ archived: boolean }>(
        'select archived from public.inbox_items where id=$1',
        [f.item.id],
      )
    ).rows[0].archived,
  ).toBe(true);
}, 30000);
it.each(['expired', 'session', 'role', 'copy', 'snapshot'] as const)(
  'fails closed for %s at the withdrawal boundary without touching finance',
  async (kind) => {
    const f = await fixture(),
      v = await f.view();
    if (kind === 'expired')
      await server.sql.query(
        'update private.native_payment_conflict_tickets set expires_at=0 where id=$1',
        [v.id],
      );
    if (kind === 'session')
      await server.sql.query('delete from auth.sessions where id=$1', [
        copySdkSubject(101),
      ]);
    if (kind === 'role')
      await server.sql.query(
        "update public.members set role='kitchen' where id=$1",
        [f.setup.owner.id],
      );
    const request =
        kind === 'copy'
          ? {
              ...f.request,
              source: { ...f.request.source, copyId: newInboxId() },
            }
          : f.request,
      decision = {
        ...f.decision(v),
        ...(kind === 'snapshot' ? { snapshotHash: 'f'.repeat(64) } : {}),
      };
    const response = await f.call({ op: 'withdraw', request, decision });
    expect(response.status).toBe(
      kind === 'role' || kind === 'session' ? 403 : 409,
    );
    expect((await finances(f.setup.outlet.id)).sales).toBe(0);
    expect((await finances(f.setup.outlet.id)).closed).toBe(0);
    if (kind === 'role')
      await server.sql.query(
        "update public.members set role='owner' where id=$1",
        [f.setup.owner.id],
      );
    if (kind === 'session')
      await server.sql.query(
        'insert into auth.sessions(id,user_id) values($1,$2)',
        [copySdkSubject(101), copySdkSubject(1)],
      );
  },
  30000,
);
it('uses forced private RLS and grants only authenticated invoker entry points', async () => {
  const tables = (
    await server.sql.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      "select relname,relrowsecurity,relforcerowsecurity from pg_class where oid in ('private.native_payment_withdrawals'::regclass,'private.native_payment_conflict_tickets'::regclass)",
    )
  ).rows;
  expect(tables).toHaveLength(2);
  expect(tables.every((t) => t.relrowsecurity && t.relforcerowsecurity)).toBe(
    true,
  );
  for (const role of ['anon', 'authenticated', 'service_role'])
    for (const table of tables) {
      const allowed = (
        await server.sql.query<{ allowed: boolean }>(
          "select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') allowed",
          [role, 'private.' + table.relname],
        )
      ).rows[0].allowed;
      expect(allowed).toBe(false);
    }
  const functions = (
    await server.sql.query<{
      proname: string;
      prosecdef: boolean;
      anon: boolean;
      service: boolean;
      authenticated: boolean;
      proconfig: string[];
    }>(
      "select p.proname,p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'EXECUTE') anon,has_function_privilege('service_role',p.oid,'EXECUTE') service,has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated from pg_proc p join pg_namespace n on p.pronamespace=n.oid where n.nspname='public' and p.proname in ('prepare_native_payment_conflict','withdraw_native_payment_conflict')",
    )
  ).rows;
  expect(functions).toHaveLength(2);
  expect(
    functions.every(
      (f) =>
        !f.prosecdef &&
        !f.anon &&
        !f.service &&
        f.authenticated &&
        f.proconfig.includes('search_path=""'),
    ),
  ).toBe(true);
});
it('denies unauthorised admission before reading any body', async () => {
  let pulled = 0;
  const handler = createNativePaymentConflictHandler({
    origins: new Set([origin]),
    store: {
      admit: async () => {
        throw new NativePaymentDenied();
      },
      prepare: async () => {
        throw Error();
      },
      withdraw: async () => {
        throw Error();
      },
    },
  });
  const request = new Request(config.apiUrl, {
    method: 'POST',
    headers: {
      Origin: origin,
      Authorization: 'Bearer a.b.c',
      'Content-Type': 'application/json',
      [nativePaymentHeader]: newInboxId(),
    },
    body: new ReadableStream({
      pull() {
        pulled++;
      },
    }),
    duplex: 'half',
  } as RequestInit);
  // ReadableStream may prefetch one chunk; only explicit body consumption matters.
  Object.defineProperty(request, 'body', {
    get() {
      throw Error('Body read before admission');
    },
  });
  expect((await handler(request)).status).toBe(403);
  expect(pulled).toBeLessThanOrEqual(1);
});
it('rejects a forged withdrawal receipt and altered original protocol fields', async () => {
  const f = await fixture(),
    v = await f.view(),
    response = await f.call({
      op: 'withdraw',
      request: f.request,
      decision: f.decision(v),
    }),
    result = await response.json();
  expect(result.state).toBe('withdrawn');
  for (const change of [
    { commandId: newInboxId() },
    { requestHash: 'f'.repeat(64) },
    { paymentHash: 'f'.repeat(64) },
    { reviewHash: null },
    { at: -1 },
    { financial: { kind: 'record' } },
    {
      retention: {
        ...result.receipt.retention,
        copy: { ...result.receipt.retention.copy, id: newInboxId() },
      },
    },
  ])
    expect(() =>
      parseNativePaymentWithdrawalReceipt(
        { ...result.receipt, ...change },
        f.request,
      ),
    ).toThrow();
  for (const request of [
    { ...f.request, id: f.request.invocation.command.id },
    {
      ...f.request,
      source: { ...f.request.source, requestHash: 'f'.repeat(64) },
    },
    { ...f.request, extra: true },
  ])
    expect(() => parseNativePaymentConflictRequest(request)).toThrow();
  expect(
    (
      await f.call({
        op: 'withdraw',
        request: f.request,
        decision: { ...f.decision(v), confirmed: false },
      })
    ).status,
  ).toBe(400);
}, 30000);

it('rolls the closure and ticket cleanup back together when durable storage fails', async () => {
  const f = await fixture(),
    v = await f.view(),
    prepared = await f.prepareMoney();
  await server.sql.exec(
    "create function private.test_withdrawal_quota() returns trigger language plpgsql as $$begin raise exception 'controlled storage failure';end$$; create trigger test_withdrawal_quota before insert on private.native_payment_withdrawals for each row execute function private.test_withdrawal_quota()",
  );
  try {
    expect(
      (
        await f.call({
          op: 'withdraw',
          request: f.request,
          decision: f.decision(v),
        })
      ).status,
    ).toBe(503);
    expect(await finances(f.setup.outlet.id)).toEqual({
      sales: 0,
      entries: 0,
      actions: 1,
      closed: 0,
    });
    expect(
      (
        await server.sql.query(
          'select id from private.native_payment_conflict_tickets where id=$1',
          [v.id],
        )
      ).rows,
    ).toHaveLength(1);
  } finally {
    await server.sql.exec(
      'drop trigger test_withdrawal_quota on private.native_payment_withdrawals;drop function private.test_withdrawal_quota()',
    );
  }
  const accepted = await f.rpc('finish_native_payment_write', prepared, true);
  expect(accepted.status, server.lastError()).toBe(200);
  expect((await finances(f.setup.outlet.id)).sales).toBe(1);
}, 30000);

it('bounds active review tickets and still permits original same-id recovery', async () => {
  await server.sql.exec('truncate private.native_payment_conflict_tickets');
  const f = await fixture(),
    v = await f.view();
  const ids = Array.from({ length: 99 }, () => newInboxId());
  await server.sql.query(
    `insert into private.native_payment_conflict_tickets select x.id::public.ulid,t.command_id,t.business_id,t.outlet_id,t.actor_id,t.auth_user_id,t.session_id,t.request_hash,t.intent_json,t.copy_id,t.ref,t.snapshot_hash,sha256(convert_to(x.id,'UTF8')),t.created_at,t.expires_at from private.native_payment_conflict_tickets t cross join unnest($1::text[]) x(id) where t.id=$2`,
    [ids, v.id],
  );
  expect(
    (
      await server.sql.query<{ count: number }>(
        'select count(*)::int count from private.native_payment_conflict_tickets',
      )
    ).rows[0].count,
  ).toBe(100);
  const tooMany = await f.call({
    op: 'prepare',
    request: { ...f.request, id: newInboxId() },
  });
  expect(tooMany.status).toBe(503);
  expect(server.lastError()).toContain('PT429');
  const again = await f.view();
  expect(again.id).toBe(v.id);
  expect(again.token).not.toBe(v.token);
  await server.sql.query(
    'delete from private.native_payment_conflict_tickets where id=any($1::text[])',
    [ids],
  );
}, 30000);

it('keeps the immutable withdrawal identity distinct from later native payment actions', async () => {
  const f = await fixture(),
    v = await f.view();
  expect(
    (
      await f.call({
        op: 'withdraw',
        request: f.request,
        decision: f.decision(v),
      })
    ).status,
  ).toBe(200);
  await f.changePayment(v.id, 409);
  expect(await finances(f.setup.outlet.id)).toEqual({
    sales: 0,
    entries: 0,
    actions: 1,
    closed: 1,
  });
}, 30000);

it('recovers a lost withdrawal in a fresh actual SDK sign-in and denies recovery after that live session is removed', async () => {
  const f = await fixture(),
    v = await f.view(),
    response = await f.call({
      op: 'withdraw',
      request: f.request,
      decision: f.decision(v),
    });
  expect(response.status, server.lastError()).toBe(200);
  const result = await response.json(),
    session = copySdkSubject(333);
  await server.sql.query(
    'insert into auth.sessions(id,user_id) values($1,$2)',
    [session, copySdkSubject(1)],
  );
  const sdk = await createCopySdk(
    config,
    '/app/' + f.setup.business.id,
    (url, init) => server.handle(new Request(url, init)),
    1,
    undefined,
    session,
  );
  cleanup.push(() => sdk.auth.dispose());
  const auth = await sdk.auth.commandAuthorization();
  const headers = { Authorization: 'Bearer ' + auth.jwt };
  expect(
    await (await f.call({ op: 'prepare', request: f.request }, headers)).json(),
  ).toEqual(result);
  await server.sql.query('delete from auth.sessions where id=$1', [session]);
  expect(
    (await f.call({ op: 'prepare', request: f.request }, headers)).status,
  ).toBe(403);
  expect(await finances(f.setup.outlet.id)).toEqual({
    sales: 0,
    entries: 0,
    actions: 1,
    closed: 1,
  });
}, 30000);

it.each(['type', 'source', 'clock', 'payment', 'ref'] as const)(
  'rejects malformed %s through the direct authenticated RPC as well as HTTP',
  async (kind) => {
    const f = await fixture(),
      input = structuredClone(f.request) as unknown as {
        invocation: { command: Record<string, unknown>; paymentHash: string };
        source: Record<string, unknown>;
      },
      c = input.invocation.command;
    if (kind === 'type') c.type = 'arbitrary-payment';
    if (kind === 'source') c.source = { revision: 1 };
    if (kind === 'clock') delete c.occurredAt;
    if (kind === 'payment') c.paymentId = newInboxId();
    if (kind === 'ref')
      input.source.ref = { ...f.request.source.ref, root: null };
    input.source.requestHash = paymentInvocationHash(input.invocation);
    const response = await f.rpc('prepare_native_payment_conflict', {
      p_id: newInboxId(),
      p_outlet_id: f.setup.outlet.id,
      p_invocation_json: literalToken(input.invocation),
      p_source: input.source,
    });
    expect(response.status, server.lastError()).toBe(400);
    expect((await finances(f.setup.outlet.id)).closed).toBe(0);
  },
  30000,
);

it('upgrades an existing database without changing protected financial function identities, bodies or grants', async () => {
  const old = await nativePaymentTestServer(
    config.apiUrl,
    config.publishableKey,
    origin,
    '20261210025651',
  );
  try {
    const query =
      "select p.oid::text,n.nspname,p.proname,pg_get_functiondef(p.oid) body,p.proacl::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('private','public') and p.proname in ('admit_native_payment_write','prepare_native_payment_write','finish_native_payment_write','native_payment_write_context') order by n.nspname,p.proname";
    const before = (await old.sql.query(query)).rows;
    expect(before).toHaveLength(7);
    await old.sql.exec(
      readFileSync(
        'supabase/migrations/20261210025652_native_payment_conflict_closure.sql',
        'utf8',
      ),
    );
    expect((await old.sql.query(query)).rows).toEqual(before);
  } finally {
    await old.close();
  }
}, 30000);
