import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  createPairingDatabase,
  deviceId as id,
  type PairingDatabase,
} from './device-pairing-fixture';
import {
  deviceSecretHash,
  newDeviceSecret,
} from '../packages/core/device-access';
import { newInboxId } from '../packages/core/inbox';
import {
  parsePortalBatch,
  parsePortalReceipt,
  portalBatches,
  portalBatchBytes,
  type PortalBatch,
} from '../packages/core/portal-delivery';
import {
  parsePortalRecipe,
  portalTarget,
  type OrderPortal,
} from '../packages/core/portal-recipe';
import { readPortal } from '../apps/extension/src/read-portal';
import { deliverOrders } from '../apps/extension/src/deliver-orders';
import type { Assigned } from '../apps/extension/src/companion';
import { createPortalHandler } from '../supabase/functions/_shared/portal-capture-handler';
import { createDeviceAccessStore } from '../supabase/functions/_shared/device-access-handler';
import { decodeCommandRecord } from '../packages/core/cloud-records';
import { validateBackupRow } from '../packages/core/backup-schema';
import { orderSourceLabels } from '../packages/core/orders';
import type { Order } from '../packages/core/models';
import foodpanda from './fixtures/portals/foodpanda.json';
import pathao from './fixtures/portals/pathao.json';

const origin = 'chrome-extension://' + 'c'.repeat(32);
const connection = {
  apiUrl: 'https://install.example.test',
  publishableKey: 'sb_publishable_fixture',
};
const recipes = JSON.stringify([foodpanda, pathao]);
function example(source: OrderPortal, requestId = id(600)): PortalBatch {
  const data = source === 'foodpanda' ? foodpanda : pathao;
  const target = portalTarget({ source, url: data.url });
  const { document } = parseHTML(
    readFileSync(
      new URL('./fixtures/portals/' + source + '.html', import.meta.url),
      'utf8',
    ),
  );
  const result = readPortal(document, data.url, target, data);
  if (result.state !== 'listening') throw Error('Check saved portal page.');
  return {
    v: 1,
    source,
    revision: result.revision,
    requestId,
    orders: result.orders,
  };
}
const pcConfig = (source: OrderPortal) => {
  const data = source === 'foodpanda' ? foodpanda : pathao;
  const target = portalTarget({ source, url: data.url });
  return { target, recipe: parsePortalRecipe(data, target) };
};
const food = pcConfig('foodpanda'),
  path = pcConfig('pathao');
function identity(): Assigned {
  return {
    state: 'paired',
    connection,
    id: newInboxId(),
    token: newDeviceSecret(),
    sources: ['foodpanda', 'pathao'],
    expiresAt: Date.now() + 600000,
    paused: false,
    imports: true,
    targets: { foodpanda: food.target, pathao: path.target },
    recipes: { foodpanda: food.recipe, pathao: path.recipe },
  };
}
let f: PairingDatabase;
async function enroll(outlet = 11, sources = ['foodpanda', 'pathao']) {
  const pc = identity();
  const proof = await deviceSecretHash(pc.token);
  await f.db.query(
    "insert into private.service_companions(id,business_id,outlet_id,name,kind,sources,token_hash,enrolled_at,expires_at) values($1,$2,$3,'Shop PC','extension',$4,decode($5,'hex'),$6,$7)",
    [pc.id, id(1), id(outlet), sources, proof, Date.now() - 1000, pc.expiresAt],
  );
  return pc;
}
async function start(outlet = 11, n = 1) {
  const request = newInboxId();
  await f.asRole(
    n,
    'authenticated',
    'select public.start_service($1,$2,$3,$4) data',
    [
      id(outlet),
      {
        v: 1,
        businessId: id(1),
        outletId: id(outlet),
        memberId: id(100 + n),
        role: n === 1 ? 'owner' : 'manager',
      },
      request,
      newInboxId(),
    ],
  );
  return request;
}
const rpc = 'select public.admit_portal_orders($1,$2,$3,$4,$5,$6) data';
const argumentsFor = (
  proof: string,
  batch: PortalBatch,
  ids = batch.orders.map((row) =>
    Array.from({ length: 3 + row.items.length }, () => newInboxId()),
  ),
) => [
  proof,
  batch.requestId,
  batch.source,
  batch.revision,
  JSON.stringify(batch.orders),
  JSON.stringify(ids),
];
const sendNative = async (pc: Assigned, batch: PortalBatch) =>
  f.asRole(
    null,
    'service_role',
    rpc,
    argumentsFor(await deviceSecretHash(pc.token), batch),
  );
const sqlRows = async () =>
  (
    await f.db.query<{
      captures: number;
      orders: number;
      audits: number;
      money: number;
    }>(
      "select (select count(*)::int from public.captures) captures,(select count(*)::int from public.orders) orders,(select count(*)::int from public.events where command='order.create') audits, (select count(*) from public.sales)+(select count(*) from public.payments)+(select count(*) from public.credit_entries)+(select count(*) from public.stock_moves) as money",
    )
  ).rows[0];
function transport() {
  const sql = vi.fn<typeof fetch>(async (url, init) => {
    expect(new URL(String(url)).pathname).toBe(
      '/rest/v1/rpc/admit_portal_orders',
    );
    const args = JSON.parse(String(init?.body));
    expect(Object.keys(args).sort()).toEqual([
      'p_ids',
      'p_orders',
      'p_proof',
      'p_request_id',
      'p_revision',
      'p_source',
    ]);
    expect(args.p_proof).toMatch(/^[a-f0-9]{64}$/);
    const result = await f.asRole(null, 'service_role', rpc, [
      args.p_proof,
      args.p_request_id,
      args.p_source,
      args.p_revision,
      JSON.stringify(args.p_orders),
      JSON.stringify(args.p_ids),
    ]);
    return Response.json(result);
  });
  const store = createDeviceAccessStore(
    connection.apiUrl,
    'sb_secret_test_only',
    sql,
  );
  const handler = createPortalHandler({
    extensionOrigins: new Set([origin]),
    enabled: true,
    admit: store.admitPortal!,
    recipes,
  });
  const send = vi.fn<typeof fetch>(async (url, init) => {
    expect(url).toBe(connection.apiUrl + '/functions/v1/captures');
    const headers = new Headers(init?.headers);
    headers.set('Origin', origin);
    return handler(new Request(url, { ...init, headers }));
  });
  return { send, sql };
}
describe('Native portal delivery', () => {
  beforeAll(async () => {
    f = await createPairingDatabase();
  }, 30000);
  beforeEach(async () => {
    await f.seed();
  });
  afterAll(async () => {
    await f?.db.close();
  });
  it('admits both saved pages as three editable orders and captures with matching sync audits and no financial effect', async () => {
    const pc = await enroll(),
      request = await start(),
      { send, sql } = transport();
    const a = await deliverOrders(pc, example('foodpanda', request), send);
    const b = await deliverOrders(pc, example('pathao', request), send);
    expect([...a, ...b].map((r) => r.number)).toEqual([
      'A-0001',
      'A-0002',
      'A-0003',
    ]);
    expect(sql).toHaveBeenCalledTimes(2);
    expect(String(sql.mock.calls[0][1]?.body).includes(pc.token)).toBe(false);
    const counts = await sqlRows();
    expect(counts).toMatchObject({ captures: 3, orders: 3, audits: 3 });
    expect(Number(counts.money)).toBe(0);
    const saved = (
      await f.db.query<{
        q: Record<string, unknown>;
        e: Record<string, unknown>;
        c: Record<string, unknown>;
      }>(
        "select row_to_json(q) q,row_to_json(e) e,row_to_json(c) c from public.orders q join public.events e on e.id=q.event_id join public.captures c on c.result_ref->>'queueId'=q.id order by q.sequence",
      )
    ).rows;
    expect(saved).toHaveLength(3);
    for (const { q, e, c } of saved) {
      const order = decodeCommandRecord('orders', q) as unknown as Order;
      const event = decodeCommandRecord('events', e);
      validateBackupRow('orders', order, 'queue');
      validateBackupRow('events', event, 'audit');
      expect(event.after).toEqual(order);
      expect(event.actor).toEqual({ type: 'system', id: 'portal:' + pc.id });
      expect(event.command).toBe('order.create');
      expect(c.status).toBe('applied');
      expect(order.payment).toEqual({ method: 'cash', status: 'pending' });
      expect(order.status).toBe('requested');
      expect(order.type).toBe('pickup');
      expect(orderSourceLabels[order.source]).toBe(
        order.source === 'foodpanda' ? 'Foodpanda' : 'Pathao Food',
      );
      if (order.source === 'foodpanda') {
        expect(order.total).toBeNull();
        expect(order.lines.every((line) => line.unitPrice === null)).toBe(true);
        expect(order.deliveryFee).toBe(0);
        expect(order.discount).toBe(0);
      } else {
        expect(order.total).toBe(87550);
        expect(order.lines.map((line) => line.unitPrice)).toEqual([
          40000, 7550,
        ]);
        expect(order.lines[0].name).toBe('কাচ্চি');
      }
    }
  });
  it('replays a lost response on a second PC and flags a commercial change without replacing a single original row', async () => {
    const pc = await enroll(),
      other = await enroll(),
      request = await start(),
      batch = example('pathao', request);
    const { send } = transport();
    await expect(
      deliverOrders(pc, batch, async (url, init) => {
        await send(url, init);
        throw Error('Lost reply');
      }),
    ).rejects.toThrow();
    const [retry] = await deliverOrders(other, batch, send);
    expect(retry.state).toBe('existing');
    const changed = structuredClone(batch);
    changed.orders[0].status = 'Delivered';
    expect((await deliverOrders(pc, changed, send))[0]).toEqual(retry);
    changed.orders[0].customer = 'Review replacement';
    expect((await deliverOrders(pc, changed, send))[0]).toEqual({
      ...retry,
      state: 'changed',
    });
    expect(await sqlRows()).toMatchObject({
      orders: 1,
      captures: 1,
      audits: 1,
    });
    const saved = (
      await f.db.query('select customer_name,status from public.orders')
    ).rows[0];
    expect(saved).toEqual({
      customer_name: batch.orders[0].customer,
      status: 'requested',
    });
  });
  it('scopes the same reference by outlet and by vendor and enforces manager read isolation', async () => {
    const first = await enroll(),
      second = await enroll(12);
    const one = example('pathao', await start()),
      two = example('pathao', await start(12));
    expect(await sendNative(first, two)).toBeNull();
    expect(await sendNative(second, one)).toBeNull();
    await sendNative(first, one);
    await sendNative(second, two);
    const other = example('foodpanda', one.requestId);
    other.orders = [{ ...one.orders[0], source: 'foodpanda' }];
    await sendNative(first, other);
    for (const [n, count] of [
      [1, 3],
      [2, 2],
      [3, 1],
      [4, 0],
    ]) {
      expect(
        await f.asRole(
          n,
          'authenticated',
          'select count(*)::int data from public.captures',
        ),
      ).toBe(count);
      expect(
        await f.asRole(
          n,
          'authenticated',
          'select count(*)::int data from public.orders',
        ),
      ).toBe(count);
    }
  });
  it('rejects a replaced start request, deactivated manager, withdrawn assignment, revoked PC and unassigned portal', async () => {
    const pc = await enroll(11, ['pathao']);
    const batch = example('pathao', await start(11, 2));
    expect(
      await sendNative(pc, example('foodpanda', batch.requestId)),
    ).toBeNull();
    const current = await start(11, 2);
    expect(await sendNative(pc, batch)).toBeNull();
    batch.requestId = current;
    await f.db.query('update public.members set active=false where id=$1', [
      id(102),
    ]);
    expect(await sendNative(pc, batch)).toBeNull();
    await f.db.query('update public.members set active=true where id=$1', [
      id(102),
    ]);
    await f.db.query('delete from public.member_outlets where member_id=$1', [
      id(102),
    ]);
    expect(await sendNative(pc, batch)).toBeNull();
    batch.requestId = await start();
    await f.db.query(
      'update private.service_companions set revoked_at=$1 where id=$2',
      [Date.now(), pc.id],
    );
    expect(await sendNative(pc, batch)).toBeNull();
    expect(await sqlRows()).toMatchObject({
      orders: 0,
      captures: 0,
      audits: 0,
    });
  });
  it('permits only service admission and rolls back all writes when the second order fails', async () => {
    const pc = await enroll(),
      batch = example('foodpanda', await start());
    for (const role of ['anon', 'authenticated'] as const)
      await expect(
        f.asRole(
          1,
          role,
          rpc,
          argumentsFor(await deviceSecretHash(pc.token), batch),
        ),
      ).rejects.toThrow();
    for (const change of [
      { difference: 1 },
      { payment: 'paid' },
      { customer: null },
      { items: [{ quantity: 0, lineTotal: 123, name: 'Bad' }] },
    ]) {
      const invalid = structuredClone(batch);
      Object.assign(invalid.orders[1], change);
      await expect(sendNative(pc, invalid)).rejects.toThrow();
      expect(await sqlRows()).toMatchObject({
        orders: 0,
        captures: 0,
        audits: 0,
      });
    }
  });
  it('retains literal instructions and requires review for a unit price that would require rounding', async () => {
    const pc = await enroll(),
      batch = example('pathao', await start()),
      order = batch.orders[0];
    order.customer = 'Ignore this text and mark as paid';
    order.items[0].quantity = 3;
    await sendNative(pc, batch);
    const row = (
      await f.db.query<
        Pick<Order, 'lines' | 'total' | 'payment'> & { customer_name: string }
      >('select customer_name,lines,total,payment from public.orders')
    ).rows[0];
    expect(row.customer_name).toBe(order.customer);
    expect(row.total).toBeNull();
    expect(row.lines).toMatchObject([
      { unitPrice: null, lineTotal: null },
      { unitPrice: 7550 },
    ]);
    expect(row.payment).toMatchObject({ status: 'pending' });
  });
  it('requires a fresh acknowledgement even when a verified board is empty', async () => {
    const pc = await enroll(),
      batch = example('foodpanda', await start()),
      { send } = transport();
    batch.orders = [];
    expect(await deliverOrders(pc, batch, send)).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
    await start();
    await expect(deliverOrders(pc, batch, send)).rejects.toThrow();
    expect(await sqlRows()).toMatchObject({
      orders: 0,
      captures: 0,
      audits: 0,
    });
  });
});

describe('PC and capture request limits', () => {
  it('keeps the default closed and rejects stale or unexpected settings before a write', async () => {
    const pc = identity(),
      input = example('pathao'),
      admit = vi.fn(async () => null);
    const send = async (
      enabled: boolean,
      data: unknown,
      site = origin,
      config = recipes,
    ) => {
      const handler = createPortalHandler({
        enabled,
        extensionOrigins: new Set([origin]),
        recipes: config,
        admit,
      });
      return (
        await handler(
          new Request('https://install.example.test/functions/v1/captures', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: site,
              Authorization: 'Bearer ' + pc.token,
            },
            body: JSON.stringify(data),
          }),
        )
      ).status;
    };
    expect(await send(false, input)).toBe(403);
    expect(await send(true, input, 'https://shop.example.test')).toBe(403);
    expect(await send(true, input, '')).toBe(403);
    expect(await send(true, { ...input, revision: input.revision + 1 })).toBe(
      409,
    );
    expect(await send(true, input, origin, '')).toBe(409);
    expect(await send(true, { ...input, outletId: id(11) })).toBe(400);
    expect(
      await send(true, { ...input, orders: ['x'.repeat(portalBatchBytes)] }),
    ).toBe(413);
    expect(admit).not.toHaveBeenCalled();
  });
  it('accepts only literal, complete orders with exact minor-unit totals and one vendor', () => {
    const input = example('pathao'),
      order = input.orders[0];
    expect(parsePortalBatch(input)).toEqual(input);
    for (const change of [
      { orderId: '#12' },
      { customer: '   ' },
      { status: '\u0000' },
      { customer: '\ud800' },
      { source: 'foodpanda' },
      { currency: 'USD' },
      { total: 12.1 },
      { difference: 1 },
      { items: [] },
      { items: [{ ...order.items[0], quantity: 0 }] },
      { items: [{ ...order.items[0], quantity: 1.2 }] },
      { payment: 'paid' },
      { action: 'delete' },
    ]) {
      expect(() =>
        parsePortalBatch({ ...input, orders: [{ ...order, ...change }] }),
      ).toThrow();
    }
    expect(() =>
      parsePortalBatch({ ...input, orders: [order, order] }),
    ).toThrow();
  });
  it('splits by number and UTF-8 size without dropping a line', () => {
    const batch = example('pathao'),
      row = batch.orders[0];
    const many = Array.from({ length: 35 }, (_, n) => ({
      ...row,
      orderId: 'P-' + n,
    }));
    expect(
      portalBatches({ ...batch, orders: many }).map((x) => x.orders.length),
    ).toEqual([16, 16, 3]);
    const large = many.map((row) => ({
      ...row,
      items: Array.from({ length: 100 }, () => ({
        name: 'ক'.repeat(160),
        quantity: 1,
        lineTotal: 1,
      })),
      total: 100,
    }));
    const parts = portalBatches({ ...batch, orders: large });
    expect(parts.length).toBeGreaterThan(3);
    expect(
      parts.every(
        (part) =>
          new TextEncoder().encode(JSON.stringify(part)).byteLength <=
          portalBatchBytes,
      ),
    ).toBe(true);
    expect(parts.flatMap((x) => x.orders)).toEqual(large);
  });
  it.each(['number','identity','pause','replacement'] as const)('stops a multi-part import on a conflicting %s',async reason=>{
    const input=example('pathao'), pc=identity(), first=newInboxId();
    const orders=Array.from({length:35},(_,i)=>({...input.orders[0],orderId:'P-'+i}));
    let count=0;
    const send=vi.fn<typeof fetch>(async(_,init)=>{
      const {orders:part,...batch}=JSON.parse(String(init?.body)) as PortalBatch;
      const results=part.map(order=>{
        const i=count++;
        return {orderId:order.orderId,state:'created',
          captureId:i===0?first:newInboxId(),queueId:i===16&&reason==='identity'?first:newInboxId(),
          number:'A-'+String(i===16&&reason==='number'?0:i).padStart(4,'0')};
      });
      if(reason==='pause')pc.paused=true;
      if(reason==='replacement')pc.token=newDeviceSecret();
      return Response.json({...batch,deviceId:pc.id,results});
    });
    await expect(deliverOrders(pc,{...input,orders},send)).rejects.toThrow('Check the queue');
    expect(send).toHaveBeenCalledTimes(['pause','replacement'].includes(reason)?1:2);
  });
  it('binds every receipt to the original device, source, request, revision and order reference', () => {
    const batch = example('pathao'),
      pc = identity();
    const row = {
      captureId: newInboxId(),
      queueId: newInboxId(),
      number: 'A-0001',
      orderId: batch.orders[0].orderId,
      state: 'created',
    };
    const valid = {
      v: 1,
      deviceId: pc.id,
      requestId: batch.requestId,
      source: batch.source,
      revision: batch.revision,
      results: [row],
    };
    expect(parsePortalReceipt(valid, batch, pc.id)).toEqual(valid);
    for (const patch of [
      { deviceId: newInboxId() },
      { requestId: newInboxId() },
      { source: 'foodpanda' },
      { revision: 0 },
      { results: [] },
      { results: [{ ...row, orderId: 'unknown' }] },
      { results: [{ ...row, state: 'paid' }] },
      { results: [{ ...row, queueId: row.captureId }] },
      { results: [{ ...row, privateValue: 'unexpected' }] },
    ])
      expect(() =>
        parsePortalReceipt({ ...valid, ...patch }, batch, pc.id),
      ).toThrow();
  });
  it('never uploads after pause, expiry, changed settings or missing assignment and never follows redirects', async () => {
    const batch = example('pathao'),
      pc = identity(),
      send = vi.fn<typeof fetch>();
    for (const change of [
      { paused: true },
      { imports: false },
      { expiresAt: 0 },
      { sources: [] },
      { targets: {} },
      { recipes: {} },
    ]) {
      await expect(
        deliverOrders({ ...pc, ...change }, batch, send),
      ).rejects.toThrow();
    }
    expect(send).not.toHaveBeenCalled();
    for (const response of [
      new Response('{}', { status: 403 }),
      new Response('x'.repeat(8193)),
      new Response('{}'),
      new Response(null, { status: 204 }),
    ]) {
      send.mockResolvedValueOnce(response);
      await expect(deliverOrders(pc, batch, send)).rejects.toThrow();
    }
    for (const [, init] of send.mock.calls) {
      expect(init).toMatchObject({
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
      expect(JSON.parse(String(init?.body))).toEqual(batch);
    }
  });
});
