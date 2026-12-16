import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { MiseDatabase } from '../apps/web/src/data/db';
import { readParcels, saveBookings } from '../apps/web/src/data/parcels';
import { carrierCsv, parseCarrierCsv } from '../packages/core/carrier-csv';
import {
  couriers,
  emptyShipping,
  fillMerchantTemplate,
  merchantTemplate,
  parcelText,
  prepareParcel,
  trackingId,
} from '../packages/core/parcels';
import { orderFixture } from './order-fixture';
import type { Order } from '../packages/core/models';

const fixture = orderFixture('online_shop');
const order: Order = {
  ...fixture.order,
  status: 'packed',
  type: 'delivery',
  address: 'Mirpur 10, Dhaka',
};
const options = { ...emptyShipping, weight: '0.550', fee: '10.50' };
const parcel = prepareParcel(order, order.outletId, options);
const databases: MiseDatabase[] = [];
async function boot() {
  const db = new MiseDatabase('parcels-' + randomUUID());
  databases.push(db);
  await db.saveSetup({
    marketCode: 'BD',
    businessType: 'online_shop',
    name: 'Parcel test',
    phone: '01711222482',
  });
  return db;
}
afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.delete()));
});
async function packed(db: MiseDatabase) {
  let o = await db.saveOrder({
    ...fixture.input,
    type: 'delivery',
    address: 'Mirpur 10',
  });
  for (const step of ['to_confirm', 'confirmed', 'packed'] as const)
    o = await db.changeOrderStatus(o.id, step, o.revision);
  return o;
}
test('prepares a Bangladesh parcel with exact weight and subtracts a verified advance once', () => {
  expect(parcel).toMatchObject({
    cod: '25',
    grams: '550',
    phone: '01712345482',
    quantity: '2',
  });
  expect(parcelText(parcel)).toContain('Collect (BDT) · 25');
  expect(
    prepareParcel(order, order.outletId, { ...options, advance: '5.45' }).cod,
  ).toBe('19.55');
  expect(order.total).toBe(2500);
  const paid: Order = { ...order, payment: { method: 'cash', status: 'paid' } };
  expect(prepareParcel(paid, order.outletId, options).cod).toBe('0');
  expect(() =>
    prepareParcel(paid, order.outletId, { ...options, advance: '1' }),
  ).toThrow();
  for (const advance of ['25.01', '5.999', '-1'])
    expect(() =>
      prepareParcel(order, order.outletId, { ...options, advance }),
    ).toThrow();
  for (const weight of ['1.5551', '0', '0.000', '500kg', '-1'])
    expect(() =>
      prepareParcel(order, order.outletId, { ...options, weight }),
    ).toThrow();
});
test('rejects crossed shops, unknown wallet outcomes, pickups and incomplete deliveries', () => {
  for (const patch of [
    { outletId: 'elsewhere' },
    { type: 'pickup' },
    { status: 'confirmed' },
    { total: null },
    { currency: 'USD' },
    { address: ' ' },
    { customer: { name: 'Mina' } },
    { payment: { method: 'wallet', status: 'pending' } },
  ]) {
    expect(() =>
      prepareParcel({ ...order, ...patch } as Order, order.outletId, options),
    ).toThrow();
  }
  for (const value of ['', '=NOW()', 'SF 123', 'S\nF'])
    expect(() => trackingId(value)).toThrow();
});
test('round-trips strings without treating identifiers as numbers or sample buyers as real orders', () => {
  const raw =
    '\ufeffPhone,Name,Order ID,Address,COD,Weight (g),Zone,Comment\r\n01,"Sample, only",123,Example,250,100,South,Test\r\n';
  const columns = merchantTemplate(raw);
  expect(() => fillMerchantTemplate(columns, [parcel])).toThrow(/Choose/);
  columns[7].field = 'empty';
  expect(() => fillMerchantTemplate(columns, [parcel])).toThrow(/Zone/);
  const csv = fillMerchantTemplate(columns, [
    { ...parcel, zone: 'North', name: 'মিতা "Mita"' },
  ]);
  expect(csv).not.toContain('Sample');
  expect(parseCarrierCsv(csv)).toEqual([
    parseCarrierCsv(raw)[0],
    [
      '01712345482',
      'মিতা "Mita"',
      order.number,
      'Mirpur 10, Dhaka',
      '25',
      '550',
      'North',
      '',
    ],
  ]);
  expect(() => fillMerchantTemplate(columns, [parcel, parcel])).toThrow();
  expect(() => fillMerchantTemplate(columns.slice(1), [parcel])).toThrow(
    /Phone/,
  );
});
test('fails closed on malformed and executable CSV cells', () => {
  for (const value of [
    '',
    'A,A',
    'A,,B',
    'X,Y\r\n"abc',
    'X,Y\n1,2,3',
    'X,Y\n"a"x,b',
    'A,B\n123',
    'A,B\nA"B,B',
    '+Sum,Phone',
  ])
    expect(() => parseCarrierCsv(value)).toThrow();
  for (const value of [' =2+2', '@cell', '-2', '+2', 'x\nnew', '＝test'])
    expect(() => carrierCsv([['Text'], [value]])).toThrow();
  expect(parseCarrierCsv('A,B\n"two\nlines","x""y"')).toEqual([
    ['A', 'B'],
    ['two\nlines', 'x"y'],
  ]);
});
test.each(couriers)(
  'records %s IDs in order history, survives reload and removes a reversed booking from tracking',
  async (carrier) => {
    const db = await boot(),
      o = await packed(db);
    await saveBookings(db, carrier, [
      { order: o, tracking: 'ID-001', options },
    ]);
    db.close();
    await db.open();
    const saved = (await db.orders.get(o.id))!;
    expect(saved.status).toBe('booked');
    expect(saved.payment).toEqual(o.payment);
    expect((await readParcels(db, o.outletId)).get(o.id)).toMatchObject({
      carrier,
      tracking: 'ID-001',
      fee: 1050,
      cod: 2500,
      weight: '0.550',
    });
    expect(await db.orderNotes.count()).toBe(1);
    const undone = await db.undoOrderStatus(o.id, saved.revision);
    expect(undone.status).toBe('packed');
    expect((await readParcels(db, o.outletId)).size).toBe(0);
    await saveBookings(db, carrier, [
      { order: undone, tracking: 'ID-002', options },
    ]);
    expect((await readParcels(db, o.outletId)).get(o.id)?.tracking).toBe(
      'ID-002',
    );
  },
);
test('a duplicate or stale final row rolls back the entire group, preserving notes and payment history', async () => {
  const db = await boot(),
    first = await packed(db),
    second = await packed(db);
  const input = [
    { order: first, tracking: 'SF-1', options },
    { order: second, tracking: 'sf-1', options },
  ];
  await expect(saveBookings(db, 'Steadfast', input)).rejects.toThrow(
    /already booked/,
  );
  expect((await db.orders.get(first.id))?.status).toBe('packed');
  expect(await db.orderNotes.count()).toBe(0);
  await db.addOrderNote(second.id, 'Check address', second.revision);
  input[1].tracking = 'SF-2';
  await expect(saveBookings(db, 'Steadfast', input)).rejects.toThrow(/changed/);
  expect((await db.orders.get(first.id))?.status).toBe('packed');
  expect(await db.orderNotes.count()).toBe(1);
  input[1].order = (await db.orders.get(second.id))!;
  await saveBookings(db, 'Steadfast', input);
  expect((await readParcels(db, first.outletId)).size).toBe(2);
  expect(await db.sales.count()).toBe(0);
});

import { CloudUploadJournal } from '../apps/web/src/data/cloud-upload';
import {
  assertLocalUploadCoverage,
  beginLocalUpload,
} from '../apps/web/src/data/local-outbox';
import { uploadId } from './cloud-upload-fixture';
test('preserves booking history in the backup and captures the booking and note in the original order outbox', async () => {
  const db = await boot(),
    o = await packed(db);
  const journal = new CloudUploadJournal('parcel-journal-' + randomUUID()),
    target = 'b'.repeat(64);
  try {
    const plan = await journal.prepare(db, uploadId());
    await beginLocalUpload(db, plan, target);
    await saveBookings(db, 'Pathao Courier', [
      { order: o, tracking: 'PT-112', options },
    ]);
    const queued = await db.outbox.toArray();
    expect(queued).toHaveLength(1);
    expect(queued[0].status).toBe('pending');
    expect(queued[0].commands.map((c) => c.type)).toEqual([
      'order.status',
      'order.note',
    ]);
    await assertLocalUploadCoverage(db, plan, target);
    const backup = await db.readBackup();
    expect(backup.tables.orderNotes[0].text).toContain('PT-112');
    const restored = new MiseDatabase('restore-parcels-' + randomUUID());
    databases.push(restored);
    await restored.open();
    await restored.restoreBackup(backup, await restored.previewRestore(backup));
    expect((await readParcels(restored, o.outletId)).get(o.id)?.tracking).toBe(
      'PT-112',
    );
  } finally {
    await journal.delete();
  }
});
