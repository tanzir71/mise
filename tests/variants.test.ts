import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { MiseDatabase } from '../apps/web/src/data/db';
import { readVariants, addVariant } from '../apps/web/src/data/variants';
import { readLedger } from '../apps/web/src/data/payouts';
import { reviewReturns, decideReturn } from '../apps/web/src/data/shop-returns';
import {
  variantDetails,
  variants,
  variantRequirements,
} from '../packages/core/variants';
import { orderFixture } from './order-fixture';
import type { Item, Order, OrderStatus } from '../packages/core/models';
import { CloudUploadJournal } from '../apps/web/src/data/cloud-upload';
import {
  assertLocalUploadCoverage,
  beginLocalUpload,
} from '../apps/web/src/data/local-outbox';
import { uploadId } from './cloud-upload-fixture';

const databases: MiseDatabase[] = [];
const input = {
  product: 'Cotton kurti',
  colour: 'Black',
  size: 'M',
  price: '1850',
  category: 'Kurtis',
  opening: 4,
  low: 1,
};
async function shop() {
  const db = new MiseDatabase('variant-' + randomUUID());
  databases.push(db);
  await db.saveSetup({
    marketCode: 'BD',
    businessType: 'online_shop',
    name: 'Variant test',
    phone: '01711222482',
  });
  const { outlet } = (await db.setup())!;
  const add = (size: string, opening = 4) =>
    addVariant(db, outlet.id, { ...input, size, opening });
  const read = async () => (await readVariants(db, outlet.id)).variants;
  const draft = (item: Item, qty: number, delivery = true) => ({
    ...orderFixture('online_shop').input,
    type: delivery ? ('delivery' as const) : ('pickup' as const),
    address: delivery ? 'Mirpur 10' : '',
    lines: [
      {
        itemId: item.id,
        name: item.name,
        unit: item.unit,
        unitPrice: item.price,
        qty,
      },
    ],
  });
  async function advance(o: Order, ...steps: OrderStatus[]) {
    for (const step of steps)
      o = await db.changeOrderStatus(o.id, step, o.revision);
    return o;
  }
  return { db, add, read, advance, draft, outlet };
}
afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.delete()));
});
test('validates individual options and stores the exact price in minor units', () => {
  expect(variantDetails({ ...input, price: '৳১,৮৫০.৫০' }, 'BDT')).toMatchObject(
    { price: 185050, name: 'Cotton kurti · Black · M' },
  );
  expect(() =>
    variantDetails({ ...input, colour: '', size: '' }, 'BDT'),
  ).toThrow(/colour/);
  expect(() => variantDetails({ ...input, opening: 0.5 }, 'BDT')).toThrow(
    /whole/,
  );
  expect(() => variantDetails({ ...input, product: 'Tee · X' }, 'BDT')).toThrow(
    /dots/,
  );
});
test('holds only the chosen option on confirmation, edits by difference and releases on cancellation', async () => {
  const { db, add, read, draft, advance } = await shop(),
    first = await add('M');
  await add('L', 8);
  await expect(add('m')).rejects.toThrow(/already/);
  const current = async () =>
    (await read()).find((v) => v.item.id === first.item.id)!;
  let order = await db.saveOrder(draft(first.item, 2));
  order = await advance(order, 'to_confirm');
  expect((await current()).held).toBe(0);
  order = await advance(order, 'confirmed');
  expect(await current()).toMatchObject({ held: 2, available: 2 });
  expect((await read()).find((v) => v.size === 'L')!.available).toBe(8);
  order = await db.saveOrder(draft(first.item, 3), {
    id: order.id,
    revision: order.revision,
  });
  expect(await current()).toMatchObject({ held: 3, available: 1 });
  await expect(
    db.saveOrder(draft(first.item, 5), {
      id: order.id,
      revision: order.revision,
    }),
  ).rejects.toThrow(/Not enough/);
  order = await advance(order, 'cancelled');
  expect(await current()).toMatchObject({ held: 0, available: 4 });
  await db.undoOrderStatus(order.id, order.revision);
  expect(await current()).toMatchObject({ held: 3, available: 1 });
});
test('resists concurrent overselling and aggregates repeated lines from one order', async () => {
  const { db, add, read, draft, advance } = await shop(),
    { item } = await add('S', 3);
  const first = await advance(await db.saveOrder(draft(item, 2)), 'to_confirm'),
    second = await advance(await db.saveOrder(draft(item, 2)), 'to_confirm');
  const results = await Promise.allSettled([
    advance(first, 'confirmed'),
    advance(second, 'confirmed'),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect((await read())[0]).toMatchObject({ held: 2, available: 1 });
  const { stock } = (await read())[0];
  expect(() =>
    variantRequirements(
      { ...first, lines: [...first.lines, ...first.lines] },
      [stock],
      [],
    ),
  ).toThrow(/Not enough/);
  expect(variants('other', [stock], [item], [first])).toEqual([]);
});
test('does not reverse an order when the original dispatch movement is missing',async()=>{
  const {db,add,draft,advance,read}=await shop(), {item}=await add('L',5);
  const order=await advance(await db.saveOrder(draft(item,2)),
    'to_confirm','confirmed','packed','booked','with_courier');
  const used=(await db.stockMoves.toArray()).find(m=>m.reason==='used')!;
  await db.stockMoves.delete(used.id);
  await expect(db.undoOrderStatus(order.id,order.revision)).rejects.toThrow(/original dispatch/);
  expect(await db.orders.get(order.id)).toEqual(order);
  expect((await read())[0]).toMatchObject({held:0,stock:{onHand:3}});
  await db.stockMoves.add(used);
  await db.undoOrderStatus(order.id,order.revision);
  expect((await read())[0]).toMatchObject({held:2,stock:{onHand:5}});
});
test('dispatch consumes the hold once and an actual returned unit can be restocked once', async () => {
  const { db, add, read, draft, advance, outlet } = await shop(),
    { item } = await add('L', 3);
  let order = await advance(
    await db.saveOrder(draft(item, 2)),
    'to_confirm',
    'confirmed',
    'packed',
    'booked',
  );
  expect((await read())[0]).toMatchObject({
    held: 2,
    available: 1,
    stock: { onHand: 3 },
  });
  order = await advance(order, 'with_courier');
  expect((await read())[0]).toMatchObject({
    held: 0,
    available: 1,
    stock: { onHand: 1 },
  });
  const used = (await db.stockMoves.toArray()).find(
    (m) => m.reason === 'used',
  )!;
  await expect(db.undoStockMove(used.id, used.revision)).rejects.toThrow(
    /Orders/,
  );
  order = await db.undoOrderStatus(order.id, order.revision);
  expect((await read())[0]).toMatchObject({
    held: 2,
    available: 1,
    stock: { onHand: 3 },
  });
  order = await advance(order, 'with_courier', 'returning', 'returned');
  expect((await read())[0].available).toBe(1);
  const row = (await reviewReturns(db, outlet.id)).rows[0];
  expect(row.order.id).toBe(order.id);
  const stock = (await read())[0].stock;
  await decideReturn(db, row, { kind: 'restock', stock, confirmed: true });
  expect((await read())[0]).toMatchObject({
    held: 0,
    available: 3,
    stock: { onHand: 3 },
  });
  await expect(
    decideReturn(db, row, { kind: 'restock', stock, confirmed: true }),
  ).rejects.toThrow();
  expect((await readLedger(db, outlet.id)).payouts.size).toBe(0);
});

test('sales picked up at the shop reduce stock once, and the option survives backup and restore', async () => {
  const { db, add, draft, advance, outlet } = await shop(),
    { item } = await add('XL');
  await advance(
    await db.saveOrder(draft(item, 1, false)),
    'to_confirm',
    'confirmed',
    'packed',
    'delivered',
  );
  const backup = await db.readBackup(),
    restored = new MiseDatabase('restored-variants-' + randomUUID());
  databases.push(restored);
  await restored.open();
  await restored.restoreBackup(backup, await restored.previewRestore(backup));
  expect((await readVariants(restored, outlet.id)).variants[0]).toMatchObject({
    size: 'XL',
    held: 0,
    available: 3,
    stock: { onHand: 3 },
  });
  expect(await db.sales.count()).toBe(0);
});
test('keeps catalogue and stock creation together during upload and tracks reserved units across reopen', async () => {
  const { db, add, draft, read, advance } = await shop();
  const journal = new CloudUploadJournal('options-' + randomUUID()),
    target = 'b'.repeat(64);
  try {
    const plan = await journal.prepare(db, uploadId());
    await beginLocalUpload(db, plan, target);
    const { item } = await add('S');
    const queued = await db.outbox.toArray();
    expect(queued).toHaveLength(1);
    expect(queued[0].commands.map((c) => c.type)).toEqual([
      'catalogue.create',
      'stock.create',
    ]);
    const o = await advance(
      await db.saveOrder(draft(item, 3)),
      'to_confirm',
      'confirmed',
    );
    db.close();
    await db.open();
    expect((await read())[0]).toMatchObject({ held: 3, available: 1 });
    await advance(o, 'packed', 'booked', 'with_courier');
    expect((await read())[0]).toMatchObject({ held: 0, available: 1 });
    expect(
      (await db.outbox.toArray()).some(
        (g) =>
          g.commands.some((c) => c.type === 'order.status') &&
          g.commands.some((c) => c.type === 'stock.batch'),
      ),
    ).toBe(true);
    await assertLocalUploadCoverage(db, plan, target);
  } finally {
    await journal.delete();
  }
});

test('blocks removal, unsafe relabelling or archiving a held option and leaves the order actionable', async () => {
  const { db, add, draft, advance, read } = await shop(),
    { item, stock } = await add('M');
  const o = await advance(
    await db.saveOrder(draft(item, 1)),
    'to_confirm',
    'confirmed',
  );
  await expect(db.deleteItem(item.id)).rejects.toThrow(/option/);
  await expect(
    db.saveStockItem(
      { ...stock, name: 'Different product' },
      { id: stock.id, revision: stock.revision },
    ),
  ).rejects.toThrow(/option/);
  await expect(
    db.archiveStockItem(stock.id, true, stock.revision),
  ).rejects.toThrow(/active order/);
  expect((await read())[0]).toMatchObject({ held: 1, available: 3 });
  await advance(o, 'cancelled');
  await expect(
    db.archiveStockItem(stock.id, true, stock.revision),
  ).rejects.toThrow(/unavailable/);
  await db.setItemAvailable(item.id, false);
  await db.archiveStockItem(stock.id, true, stock.revision);
  expect(await read()).toEqual([]);
});
test('prevents an order from reclaiming stock someone else reserved during cancellation', async () => {
  const { db, add, draft, advance, read } = await shop(),
    { item } = await add('M', 1);
  const first = await advance(
    await db.saveOrder(draft(item, 1)),
    'to_confirm',
    'confirmed',
    'cancelled',
  );
  await advance(await db.saveOrder(draft(item, 1)), 'to_confirm', 'confirmed');
  await expect(db.undoOrderStatus(first.id, first.revision)).rejects.toThrow(
    /Not enough/,
  );
  expect((await read())[0]).toMatchObject({ held: 1, available: 0 });
  expect((await db.orders.get(first.id))?.status).toBe('cancelled');
});
test('shows common clothing sizes in order on the product matrix', async () => {
  const { add, read } = await shop();
  for (const size of ['M', 'XL', 'S', 'L']) await add(size);
  expect((await read()).map((v) => v.size)).toEqual(['S', 'M', 'L', 'XL']);
});
