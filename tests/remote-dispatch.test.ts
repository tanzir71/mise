import { it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import {
  remoteOperatorFixture,
  request,
  type RemoteFixture,
} from './remote-operator-fixture';
import { projectShopChange } from '../supabase/functions/_shared/operator-shop';
import { fingerprint } from './remote-operator-fixture';
import { shopData, orderArgs } from './remote-shop-fixture';
import {
  supplierArgs,
  bookingArgs,
  paymentArgs,
  observation,
} from './remote-dispatch-fixture';
let f: RemoteFixture;
beforeAll(async () => {
  f = await remoteOperatorFixture();
}, 30000);
beforeEach(async () => {
  await f.reset();
  await f.call('start_shift', request());
});
afterAll(async () => {
  await f?.db.close();
});
async function order() {
  const args = { ...orderArgs(f.chat), phone: '+8801712345678' };
  const plan = projectShopChange(await f.call('create_order', args));
  const result = await f.finish(fingerprint(f.key), 'create_order', args, plan);
  const ref = { ...request(), orderId: String(result.recordId), revision: 1 };
  await f.finish(
    fingerprint(f.key),
    'confirm_order',
    ref,
    projectShopChange(await f.call('confirm_order', ref)),
  );
  return ref.orderId;
}
it('binds a supplier draft to the quote, stock link and recipient and withdraws an untouched task', async () => {
  await shopData(f, { supplier: 'ask' });
  const args = supplierArgs();
  expect((await f.call('next_tasks')).supplierItems).toMatchObject([
    { supplierId: args.supplierId, itemId: args.itemId },
  ]);
  for (const illegal of [
    { quantity: 3 },
    { unitPrice: 0 },
    { itemRevision: 2 },
    { itemId: f.other },
    { supplierId: f.other },
    { currency: 'USD' },
    { message: 'send now' },
  ])
    await expect(
      f.call('draft_supplier_order', { ...args, ...illegal }),
    ).rejects.toThrow();
  expect((await f.call('draft_supplier_order', args)).state).toBe('waiting');
  const [review] = (await f.read()).tasks;
  expect(JSON.stringify(review)).toContain('8.00');
  await f.callRaw(f.change(review, 'allow'));
  await expect(
    f.call('draft_supplier_order', { ...args, quantity: 1 }),
  ).rejects.toThrow();
  const draft = await f.call('draft_supplier_order', args);
  expect(draft.state).toBe('draft');
  expect(await f.call('draft_supplier_order', args)).toMatchObject({
    ...draft,
    replayed: true,
  });
  const task = (await f.read()).tasks.find((t) => t.id === draft.taskId);
  expect(task?.preparedJson).toContain('2 kg of Rice');
  expect(task?.mode).toBe('message');
  expect(
    (await f.call('undo', { ...request(), originalId: args.requestId })).state,
  ).toBe('withdrawn');
  expect((await f.db.query('select id from public.purchases')).rows).toEqual(
    [],
  );
  expect(
    (await f.db.query('select id from public.supplier_messages')).rows,
  ).toEqual([]);
});
it('queues one manual booking for a confirmed delivery without claiming dispatch or overwriting status', async () => {
  await shopData(f, { order: 'alone', status: 'alone', courier: 'alone' });
  const orderId = await order();
  const args = bookingArgs(orderId, 2);
  for (const invalid of [
    { revision: 1 },
    { fee: 1001 },
    { carrier: ' ' },
    { currency: 'USD' },
    { orderId: f.other },
  ])
    await expect(
      f.call('book_courier', { ...args, ...invalid }),
    ).rejects.toThrow();
  const answer = await f.call('book_courier', args);
  expect(answer.state).toBe('manual_booking');
  expect(await f.call('book_courier', args)).toMatchObject({
    ...answer,
    replayed: true,
  });
  await expect(
    f.call('book_courier', { ...args, ...request() }),
  ).rejects.toThrow();
  const [task] = (await f.read()).tasks;
  expect(task.preparedJson).toContain('Road 8');
  await f.callRaw(f.change(task, 'sent', JSON.parse(task.preparedJson)));
  await expect(
    f.call('undo', { ...request(), originalId: args.requestId }),
  ).rejects.toThrow();
  expect(
    (await f.db.query('select status,revision from public.orders')).rows,
  ).toEqual([{ status: 'confirmed', revision: 2 }]);
});
it('links an observation once, never posts money, and reopens the original task on undo', async () => {
  await shopData(f, { payment: 'alone' });
  const args = await paymentArgs(f);
  const money = async () =>
    JSON.stringify(
      (await f.db.query('select row_to_json(s) data from public.sales s')).rows,
    );
  const before = await money();
  const credit = async () =>
    JSON.stringify(
      (
        await f.db.query(
          'select row_to_json(c) data from public.credit_entries c order by c.id',
        )
      ).rows,
    );
  const balances = async () =>
    JSON.stringify(
      (
        await f.db.query(
          'select row_to_json(c) data from public.credit_accounts c order by c.id',
        )
      ).rows,
    );
  const entries = await credit(),
    accounts = await balances();
  for (const invalid of [
    { targetFingerprint: '0'.repeat(64) },
    { fingerprint: '1'.repeat(64) },
    { targetId: f.other },
    { revision: 1 },
    { amount: 1 },
    { targetKind: 'order' },
  ])
    await expect(
      f.call('match_payment', { ...args, ...invalid }),
    ).rejects.toThrow();
  const match = await f.call('match_payment', args);
  expect(match).toMatchObject({ state: 'matched', revision: 1 });
  expect(await f.call('match_payment', args)).toMatchObject({
    ...match,
    replayed: true,
  });
  expect((await f.call('next_tasks')).payments).toEqual([]);
  const second = await observation(f);
  const queue = await f.call('next_tasks');
  expect(queue.payments).toMatchObject([{ id: second, targets: [] }]);
  const [other] = queue.payments as { fingerprint: string }[];
  await expect(
    f.call('match_payment', {
      ...args,
      ...request(),
      paymentId: second,
      fingerprint: other.fingerprint,
    }),
  ).rejects.toThrow();
  expect(await money()).toBe(before);
  expect(await credit()).toBe(entries);
  expect(await balances()).toBe(accounts);
  const undo = { ...request(), originalId: args.requestId };
  expect(await f.call('undo', undo)).toMatchObject({
    state: 'undone',
    revision: 2,
  });
  expect((await f.call('next_tasks')).payments).toHaveLength(2);
  expect(await money()).toBe(before);
  expect(await credit()).toBe(entries);
  expect(await balances()).toBe(accounts);
  expect(
    (
      await f.db.query(
        "select actor_type,command from public.events where command in ('payment-source.link','payment-source.undo') order by at",
      )
    ).rows,
  ).toEqual([
    { actor_type: 'agent', command: 'payment-source.link' },
    { actor_type: 'agent', command: 'payment-source.undo' },
  ]);
});
it('rejects a voided receipt even after review, and does not offer a wrong amount', async () => {
  await shopData(f, { payment: 'ask' });
  const args = await paymentArgs(f);
  expect((await f.call('match_payment', args)).state).toBe('waiting');
  const task = (await f.read()).tasks.find((t) => t.source === 'operator')!;
  await f.callRaw(f.change(task, 'allow'));
  await f.db.query(
    "update public.sales set voided_at=updated_at,void_reason='undo' where id=$1",
    [args.targetId],
  );
  await expect(f.call('match_payment', args)).rejects.toThrow();
  await f.sale('9');
  expect((await f.call('next_tasks')).payments).toMatchObject([
    { id: args.paymentId, targets: [] },
  ]);
});

it('keeps legacy settings, limited keys and paused outlets from performing new work', async () => {
  await shopData(f, { supplier: 'alone', courier: 'alone' });
  const payment = await paymentArgs(f);
  await expect(f.call('match_payment', payment)).rejects.toThrow();
  const limited = 'k'.repeat(43);
  await f.issue(1, ['ping', 'start_shift', 'end_shift', 'next_tasks'], limited);
  const token = fingerprint(limited);
  await f.execute(token, 'start_shift', request());
  expect(await f.execute(token, 'next_tasks', {})).toMatchObject({
    payments: [],
    supplierItems: [],
    stock: [],
    orders: [],
  });
  await expect(
    f.execute(token, 'draft_supplier_order', supplierArgs()),
  ).rejects.toThrow();
  await f.db.query(
    "update private.operator_rules set settings=jsonb_set(settings,'{paused}','true') where outlet_id=$1",
    [f.outlet],
  );
  await expect(
    f.call('draft_supplier_order', supplierArgs()),
  ).rejects.toThrow();
});
it('rejects a changed supplier link and a stale handover without consuming approval', async () => {
  await shopData(f, { supplier: 'ask' });
  const args = supplierArgs();
  expect((await f.call('draft_supplier_order', args)).state).toBe('waiting');
  const [task] = (await f.read()).tasks;
  await f.callRaw(f.change(task, 'allow'));
  await f.db.query(
    'update public.stock_items set supplier_id=null where id=$1',
    [args.itemId],
  );
  await expect(f.call('draft_supplier_order', args)).rejects.toThrow();
  expect((await f.call('next_tasks')).holds).toMatchObject([
    { id: args.requestId, state: 'ready' },
  ]);
  await f.call('hand_over', {
    ...request(),
    holdId: args.requestId,
    note: 'Contact supplier.',
  });
  await expect(f.call('draft_supplier_order', args)).rejects.toThrow();
});
