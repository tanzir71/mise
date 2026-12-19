import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { MiseDatabase } from '../apps/web/src/data/db';
import { reviewReturns, decideReturn } from '../apps/web/src/data/shop-returns';
import {
  returnLines,
  returnTargets,
  writeOffText,
} from '../packages/core/shop-returns';
import { orderFixture } from './order-fixture';
import { CloudUploadJournal } from '../apps/web/src/data/cloud-upload';
import {
  assertLocalUploadCoverage,
  beginLocalUpload,
} from '../apps/web/src/data/local-outbox';
import { uploadId } from './cloud-upload-fixture';

const databases: MiseDatabase[] = [];
async function fixture() {
  const db = new MiseDatabase('returns-' + randomUUID());
  databases.push(db);
  await db.saveSetup({
    marketCode: 'BD',
    businessType: 'online_shop',
    name: 'Test shop',
    phone: '01711222482',
  });
  const stock = await db.saveStockItem({
    name: 'Cotton shirt',
    unit: 'pcs',
    onHand: 4,
    target: 10,
    packSize: 1,
  });
  const input = orderFixture('online_shop').input;
  let o = await db.saveOrder({
    ...input,
    type: 'delivery',
    address: 'Mirpur 10',
    lines: [
      { name: 'Cotton shirt', unit: 'pc', qty: 2, unitPrice: 10000 },
      { name: 'Scarf', unit: 'pc', qty: 1, unitPrice: 5000 },
    ],
  });
  for (const s of [
    'to_confirm',
    'confirmed',
    'packed',
    'booked',
    'with_courier',
    'returning',
    'returned',
  ] as const)
    o = await db.changeOrderStatus(o.id, s, o.revision);
  const read = () => reviewReturns(db, o.outletId);
  const { rows } = await read();
  const receipt = { kind: 'restock' as const, stock, confirmed: true };
  return { db, stock, o, row: rows[0], read, receipt };
}
afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.delete()));
});
test('only the correct outlet and actually returned, available lines are eligible', async () => {
  const { o, stock, row } = await fixture();
  expect(returnLines('elsewhere', [o], [], [])).toEqual([]);
  expect(
    returnLines(o.outletId, [{ ...o, status: 'returning' }], [], []),
  ).toEqual([]);
  expect(
    returnLines(
      o.outletId,
      [{ ...o, lines: o.lines.map((l) => ({ ...l, unavailable: true })) }],
      [],
      [],
    ),
  ).toEqual([]);
  expect(
    returnTargets(row, [
      stock,
      { ...stock, unit: 'kg' },
      { ...stock, archivedAt: 2 },
      { ...stock, outletId: 'elsewhere' },
    ]),
  ).toEqual([stock]);
  expect(() => writeOffText(o, row.line, '   ')).toThrow(/reason/);
  expect(() => writeOffText(o, row.line, 'Broken\nReopen')).toThrow(/reason/);
});
test('keeps ordinary notes and generic Stock undo separate from the return decision',async()=>{
  const {db,row,receipt,o,stock,read}=await fixture();
  await expect(db.addOrderNote(o.id,writeOffText(o,row.line,'Broken'),o.revision)).rejects.toThrow(/review/);
  await expect(db.adjustStock({id:stock.id,revision:stock.revision,reason:'received',quantity:1,
    note:'Mise return · Restocked'})).rejects.toThrow(/review/);
  expect((await read()).rows[0].decision).toBeUndefined();
  await decideReturn(db,row,receipt);
  const saved=(await read()).rows[0];
  if(saved.decision?.kind!=='restock')throw Error('Expected restock');
  const after=(await db.stockItems.get(stock.id))!;
  await expect(db.undoStockMove(saved.decision.move.id,after.revision)).rejects.toThrow(/Money/);
  expect(await db.stockItems.get(stock.id)).toEqual(after);
  await decideReturn(db,saved,{kind:'reopen'});
  expect((await db.stockItems.get(stock.id))!.onHand).toBe(stock.onHand);
});
test('receives exactly one order line, guards against concurrent double restock and reopens with the original stock undo', async () => {
  const { db, stock, o, row, read, receipt } = await fixture();
  const settled = await Promise.allSettled([
    decideReturn(db, row, receipt),
    decideReturn(db, row, receipt),
  ]);
  expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect((await db.stockItems.get(stock.id))?.onHand).toBe(6);
  const { rows } = await read();
  await expect(
    db.undoOrderStatus(o.id, rows[0].order.revision),
  ).rejects.toThrow(/Reopen/);
  expect(rows[0].decision?.kind).toBe('restock');
  expect(rows[1].decision).toBeUndefined();
  await expect(
    decideReturn(db, rows[0], { kind: 'write-off', reason: 'Broken' }),
  ).rejects.toThrow(/already/);
  await decideReturn(db, rows[0], { kind: 'reopen' });
  expect((await db.stockItems.get(stock.id))?.onHand).toBe(4);
  expect((await read()).rows[0].decision).toBeUndefined();
  expect((await db.orders.get(o.id))?.payment).toEqual(o.payment);
  expect(await db.sales.count()).toBe(0);
});
test('prevents a stale stock write, a stale order and an unconfirmed physical receipt', async () => {
  const { db, stock, row, o, receipt } = await fixture();
  await expect(
    decideReturn(db, row, { ...receipt, confirmed: false }),
  ).rejects.toThrow(/Confirm/);
  await db.adjustStock({
    id: stock.id,
    revision: stock.revision,
    reason: 'received',
    quantity: 1,
  });
  await expect(decideReturn(db, row, receipt)).rejects.toThrow(/current stock/);
  await db.addOrderNote(o.id, 'Check the damage', o.revision);
  await expect(
    decideReturn(db, row, { kind: 'write-off', reason: 'Torn' }),
  ).rejects.toThrow(/changed/);
  expect((await db.stockItems.get(stock.id))?.onHand).toBe(5);
});
test('writes off damaged goods without deducting stock again, retains a reason and allows a fresh review', async () => {
  const { db, stock, row, read } = await fixture();
  await decideReturn(db, row, {
    kind: 'write-off',
    reason: 'Torn at the seam',
  });
  const { rows } = await read();
  expect(rows[0].decision).toMatchObject({
    kind: 'write-off',
    reason: 'Torn at the seam',
  });
  expect((await db.stockItems.get(stock.id))?.onHand).toBe(4);
  await decideReturn(db, rows[0], { kind: 'reopen' });
  expect((await read()).rows[0].decision).toBeUndefined();
  expect(await db.orderNotes.count()).toBe(2);
});
test('keeps receipt and review in one queued group and restores the disposition from a backup', async () => {
  const { db, row, receipt, o } = await fixture();
  const journal = new CloudUploadJournal('return-' + randomUUID()),
    target = 'b'.repeat(64);
  try {
    const plan = await journal.prepare(db, uploadId());
    await beginLocalUpload(db, plan, target);
    await decideReturn(db, row, receipt);
    const queued = await db.outbox.toArray();
    expect(queued).toHaveLength(1);
    expect(queued[0].commands.map((c) => c.type)).toEqual([
      'stock.adjust',
      'order.note',
    ]);
    await assertLocalUploadCoverage(db, plan, target);
    const backup = await db.readBackup(),
      restored = new MiseDatabase('restore-return-' + randomUUID());
    databases.push(restored);
    await restored.open();
    await restored.restoreBackup(backup, await restored.previewRestore(backup));
    expect(
      (await reviewReturns(restored, o.outletId)).rows[0].decision?.kind,
    ).toBe('restock');
  } finally {
    await journal.delete();
  }
});
test('later physical counts prevent reopening a stock receipt without leaving a partial order change', async () => {
  const { db, row, receipt, stock, read, o } = await fixture();
  await decideReturn(db, row, receipt);
  const snapshot = (await read()).rows[0];
  const live = (await db.stockItems.get(stock.id))!;
  await db.adjustStock({
    id: live.id,
    revision: live.revision,
    reason: 'count',
    quantity: 10,
  });
  await expect(decideReturn(db, snapshot, { kind: 'reopen' })).rejects.toThrow(
    /physical count/,
  );
  expect((await read()).rows[0].decision?.kind).toBe('restock');
  expect((await db.orders.get(o.id))?.revision).toBe(snapshot.order.revision);
  expect((await db.stockItems.get(stock.id))?.onHand).toBe(10);
});
