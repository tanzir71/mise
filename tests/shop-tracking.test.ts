import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { MiseDatabase } from '../apps/web/src/data/db';
import { saveBookings, readParcels } from '../apps/web/src/data/parcels';
import { importTracking } from '../apps/web/src/data/tracking';
import { couriers, emptyShipping } from '../packages/core/parcels';
import {
  trackingHeaders,
  trackingReview,
  statusValues,
  type StatusMapping,
} from '../packages/core/tracking';
import { orderFixture } from './order-fixture';
import { CloudUploadJournal } from '../apps/web/src/data/cloud-upload';
import {
  assertLocalUploadCoverage,
  beginLocalUpload,
} from '../apps/web/src/data/local-outbox';
import { uploadId } from './cloud-upload-fixture';

const dbs: MiseDatabase[] = [];
afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});
const file =
  'Consignment ID,Current Status\r\nIN-01,Out for delivery\r\nIN-02,Sent back';
const map: StatusMapping = {
  id: 0,
  status: 1,
  values: new Map([
    ['Out for delivery', 'with_courier'],
    ['Sent back', 'returning'],
    ['Delivered', 'delivered'],
    ['Skip this', 'ignore'],
  ]),
};
async function fixture() {
  const db = new MiseDatabase('tracking-' + randomUUID());
  dbs.push(db);
  await db.saveSetup({
    marketCode: 'BD',
    businessType: 'online_shop',
    name: 'Shop',
    phone: '01711222482',
  });
  const { outlet } = (await db.setup())!;
  const packed = async () => {
    let o = await db.saveOrder({
      ...orderFixture('online_shop').input,
      type: 'delivery',
      address: 'Mirpur 10',
    });
    for (const step of ['to_confirm', 'confirmed', 'packed'] as const)
      o = await db.changeOrderStatus(o.id, step, o.revision);
    return o;
  };
  const a = await packed(),
    b = await packed(),
    options = { ...emptyShipping, fee: '10' };
  const carrier = couriers[0];
  await saveBookings(db, carrier, [
    { order: a, tracking: 'IN-01', options },
    { order: b, tracking: 'IN-02', options },
  ]);
  const preview = async (raw = file) =>
    trackingReview(
      raw,
      carrier,
      outlet.id,
      map,
      await db.orders.toArray(),
      await readParcels(db, outlet.id),
    );
  return { db, a, b, outlet, carrier, preview };
}
test('requires explicit mappings, distinct columns and unique consignment IDs', () => {
  const { rows, id, status } = trackingHeaders(file);
  expect([id, status]).toEqual([0, 1]);
  expect(statusValues(rows, status)).toEqual(['Out for delivery', 'Sent back']);
  const read = (raw: string, columns = map) =>
    trackingReview(raw, 'RedX', 'outlet', columns, [], new Map());
  expect(() => read(file, { ...map, values: new Map() })).toThrow(/meaning/);
  expect(() => read(file, { ...map, id: 1 })).toThrow(/column/);
  expect(() => read(file.replace('IN-02', 'in-01'))).toThrow(/once/);
  expect(() => read(file.replace('Sent back', '=mark_paid()'))).toThrow(
    /meaning/,
  );
  expect(() =>
    read(
      file +
        '\n' +
        Array.from({ length: 199 }, (_, i) => i + ',Sent back').join('\n'),
    ),
  ).toThrow(/200/);
});
test.each(couriers)(
  'never matches an unrelated outlet for %s',
  async (carrier) => {
    const { db, outlet } = await fixture();
    const row = trackingReview(
      file,
      carrier,
      'other',
      map,
      await db.orders.toArray(),
      await readParcels(db, outlet.id),
    );
    expect(
      row.every((r) => r.reason === 'No matching booking' && !r.order),
    ).toBe(true);
  },
);
test('stale last rows stop the whole report before any parcel changes', async () => {
  const { db, a, b, outlet, carrier, preview } = await fixture();
  const reviewed = await preview();
  await db.addOrderNote(b.id, 'Check again', reviewed[1].order!.revision);
  await expect(
    importTracking(db, outlet.id, file, carrier, map, reviewed),
  ).rejects.toThrow(/changed/);
  expect((await db.orders.get(a.id))!.status).toBe('booked');
});
test('advances eligible parcels once and leaves physical returns, payments and unknown IDs alone', async () => {
  const { db, a, b, outlet, carrier, preview } = await fixture();
  const journal = new CloudUploadJournal('track-' + randomUUID()),
    target = 'b'.repeat(64);
  try {
    const plan = await journal.prepare(db, uploadId());
    await beginLocalUpload(db, plan, target);
    const raw = file + '\nIN-03,Delivered\nIN-04,Skip this',
      reviewed = await preview(raw);
    expect(reviewed[2].reason).toEqual('No matching booking');
    expect(reviewed[3].reason).toEqual('Skipped by you');
    expect(
      await importTracking(db, outlet.id, raw, carrier, map, reviewed),
    ).toBe(2);
    expect((await db.orders.get(a.id))?.status).toBe('with_courier');
    expect((await db.orders.get(b.id))?.status).toBe('returning');
    expect((await db.outbox.toArray())[0].commands.map((c) => c.type)).toEqual([
      'order.status',
      'order.status',
      'order.status',
    ]);
    await assertLocalUploadCoverage(db, plan, target);
    expect(
      (await preview()).every((r) => r.reason === 'Already up to date'),
    ).toBe(true);
    await expect(
      importTracking(db, outlet.id, file, carrier, map, reviewed),
    ).rejects.toThrow(/changed/);
    const final = file.replace('Out for delivery', 'Delivered');
    await importTracking(
      db,
      outlet.id,
      final,
      carrier,
      map,
      await preview(final),
    );
    expect((await db.orders.get(a.id))?.status).toBe('delivered');
    expect((await preview())[0].reason).toBe('Check in Orders');
    expect((await db.orders.get(a.id))?.payment).toEqual(a.payment);
    expect(await db.sales.count()).toBe(0);
  } finally {
    await journal.delete();
  }
});
