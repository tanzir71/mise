import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { MiseDatabase } from '../apps/web/src/data/db';
import {
  readLedger,
  recordStatement,
  reviewPayout,
} from '../apps/web/src/data/payouts';
import { saveBookings } from '../apps/web/src/data/parcels';
import { couriers, emptyShipping } from '../packages/core/parcels';
import {
  checkStatement,
  claimMessage,
  readStatement,
  statementHeaders,
  reconcile,
  expectedPayout,
  payoutIssue,
  payoutNote,
} from '../packages/core/payouts';
import { orderFixture } from './order-fixture';
import type { Order } from '../packages/core/models';
import { CloudUploadJournal } from '../apps/web/src/data/cloud-upload';
import {
  assertLocalUploadCoverage,
  beginLocalUpload,
} from '../apps/web/src/data/local-outbox';
import { uploadId } from './cloud-upload-fixture';

const source = { carrier: couriers[0], day: '2025-04-02', reference: 'BANK-2' };
const header = 'Consignment ID,Net Payout,Fees,COD',
  columns = statementHeaders(header.split(','));
const csv = (...rows: string[]) => [header, ...rows].join('\r\n');
const exact = csv('PT-01,14.50,10.50,25');
const reviewed = (o: Order) => ({
  orderId: o.id,
  eventId: o.eventId,
  revision: o.revision,
});
const databases: MiseDatabase[] = [];
async function boot() {
  const db = new MiseDatabase('payouts-' + randomUUID());
  databases.push(db);
  await db.saveSetup({
    marketCode: 'BD',
    businessType: 'online_shop',
    name: 'Payout test',
    phone: '01711222482',
  });
  return db;
}
afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.delete()));
});
async function ship(
  db: MiseDatabase,
  tracking = 'PT-01',
  state: 'delivered' | 'returned' | 'booked' = 'delivered',
  fee = '10.50',
) {
  let o = await db.saveOrder({
    ...orderFixture('online_shop').input,
    type: 'delivery',
    address: 'Mirpur 10',
  });
  for (const step of ['to_confirm', 'confirmed', 'packed'] as const)
    o = await db.changeOrderStatus(o.id, step, o.revision);
  await saveBookings(db, source.carrier, [
    { order: o, tracking, options: { ...emptyShipping, weight: '0.55', fee } },
  ]);
  o = (await db.orders.get(o.id))!;
  if (state === 'booked') return o;
  o = await db.changeOrderStatus(o.id, 'with_courier', o.revision);
  if (state === 'returned')
    o = await db.changeOrderStatus(o.id, 'returning', o.revision);
  return db.changeOrderStatus(o.id, state, o.revision);
}
test('reads decimal taka, quoted lakh grouping, signed deductions, leading zeroes and explicitly omitted columns', () => {
  expect(columns).toEqual({ id: 0, net: 1, fee: 2, gross: 3 });
  expect(
    readStatement(
      csv('0008,"৳১,১২,৮৪০.০৫",10,112850.05', 'A-9,-0.50,0.50,0'),
      columns,
    ),
  ).toEqual([
    { tracking: '0008', net: 11284005, fee: 1000, gross: 11285005 },
    { tracking: 'A-9', net: -50, fee: 50, gross: 0 },
  ]);
  const cols = statementHeaders(['Tracking Number', 'Net BDT']);
  expect(readStatement('Tracking Number,Net BDT\nPT-01,12', cols)[0]).toEqual({
    tracking: 'PT-01',
    net: 1200,
    fee: null,
    gross: null,
  });
  expect(statementHeaders(['ID', 'Payout', 'Net paid']).net).toBe(-1);
});
test.each([
  '=1+2',
  '1e3',
  '12.345',
  '0.2.3',
  '-+2',
  '',
  'NaN',
  '1000000000000',
])('rejects unsupported net %s', (net) => {
  expect(() => readStatement(csv('PT-01,' + net + ',0,2'), columns)).toThrow();
});
test('rejects ambiguous columns, reused IDs, negative fees and oversized statements', () => {
  expect(() => readStatement(exact, { ...columns, id: 1 })).toThrow(/distinct/);
  expect(() => readStatement(csv('PT-1,1,0,1', 'pt-1,2,0,2'), columns)).toThrow(
    /Repeated/,
  );
  expect(() => readStatement(csv('PT-01,15,-5,10'), columns)).toThrow();
  expect(() =>
    readStatement(
      csv(...Array.from({ length: 501 }, (_, i) => 'ID-' + i + ',1,0,1')),
      columns,
    ),
  ).toThrow(/500/);
});
test('checks dates and references before saving', () => {
  for (const day of ['2025-02-29', '2025-04-03', '2025-4-2'])
    expect(() => checkStatement({ ...source, day }, source.day)).toThrow();
  for (const reference of ['', '@ref', '001\nnet', 'a'.repeat(65)])
    expect(() =>
      checkStatement({ ...source, reference }, source.day),
    ).toThrow();
});
test('uses the carrier, booking and outlet and never reconciles a parcel that is still travelling', async () => {
  const db = await boot(),
    o = await ship(db, 'PT-01', 'booked'),
    ledger = await readLedger(db, o.outletId),
    rows = readStatement(exact, columns);
  expect(reconcile(source, rows, ledger)[0].issue).toBe(
    'Check delivery status',
  );
  expect(reconcile({ ...source, carrier: 'RedX' }, rows, ledger)[0].issue).toBe(
    'No matching parcel',
  );
  expect(
    reconcile(source, rows, { ...ledger, outletId: 'different' })[0].issue,
  ).toBe('No matching parcel');
  const duplicate = { ...o, id: 'duplicate' };
  ledger.orders.push(duplicate);
  ledger.shipments.set(duplicate.id, ledger.shipments.get(o.id)!);
  expect(reconcile(source, rows, ledger)[0].issue).toBe('Duplicate local ID');
  await expect(
    recordStatement(db, o.outletId, source, exact, columns, [reviewed(o)]),
  ).rejects.toThrow(/unmatched/);
});
test('compares COD and fee separately, preserves an unknown quote and keeps buyer details out of claims', async () => {
  const db = await boot(),
    o = await ship(db),
    ledger = await readLedger(db, o.outletId);
  const {
    shipment: s,
    payout: p,
    issue,
  } = reconcile(source, readStatement(exact, columns), ledger)[0];
  expect(issue).toBe('');
  expect(expectedPayout(s!, 'delivered')).toBe(1450);
  expect(payoutIssue(s!, { ...p!, fee: 1100 })).toBe('Fees differ');
  expect(payoutIssue(s!, { ...p!, gross: 0 })).toBe('Collection differs');
  expect(payoutIssue(s!, { ...p!, net: 1451 })).toBe('Extra payment');
  expect(payoutIssue(s!, { ...p!, net: 1449 })).toBe('Short payout');
  expect(payoutIssue({ ...s!, fee: null }, p!)).toBe('No fee on file');
  expect(claimMessage(s!, p!)).toContain('৳14.50');
  expect(claimMessage(s!, p!)).not.toContain(o.customer.name);
  expect(claimMessage(s!, p!)).not.toContain(o.address);
});
test('checks every reviewed revision and rolls back a stale or unmatched final row', async () => {
  const db = await boot(),
    a = await ship(db),
    b = await ship(db, 'PT-02');
  const reviewedOrders = [a, b].map(reviewed);
  await expect(
    recordStatement(
      db,
      a.outletId,
      source,
      exact + '\nBAD-1,14.50,10.50,25',
      columns,
      reviewedOrders,
    ),
  ).rejects.toThrow(/unmatched/);
  await db.addOrderNote(b.id, 'New information', b.revision);
  await expect(
    recordStatement(
      db,
      a.outletId,
      source,
      exact + '\nPT-02,14.50,10.50,25',
      columns,
      reviewedOrders,
    ),
  ).rejects.toThrow(/changed/);
  expect(await db.orders.get(a.id)).toEqual(a);
  expect((await readLedger(db, a.outletId)).payouts.size).toBe(0);
});
test('preserves a return deduction and a delivered shortfall, rejects duplicate statements, permits explicit review and withdrawal', async () => {
  const db = await boot(),
    a = await ship(db),
    b = await ship(db, 'PT-02', 'returned'),
    before = await db.sales.count();
  const rows = csv('PT-01,14,10.50,25', 'PT-02,-10.50,10.50,0');
  await recordStatement(
    db,
    a.outletId,
    source,
    rows,
    columns,
    [a, b].map(reviewed),
  );
  const ledger = await readLedger(db, a.outletId);
  const back = ledger.payouts.get(b.id)!,
    short = ledger.payouts.get(a.id)!;
  expect(ledger.payouts.size).toBe(2);
  expect(back.net).toBe(-1050);
  expect(payoutIssue(ledger.shipments.get(b.id)!, back)).toBe('');
  expect(short.net).toBe(1400);
  expect((await db.orders.get(a.id))!.payment).toEqual(a.payment);
  await expect(
    recordStatement(
      db,
      a.outletId,
      { ...source, reference: 'bank-2' },
      rows,
      columns,
      [a, b].map(reviewed),
    ),
  ).rejects.toThrow(/already/);
  await expect(reviewPayout(db, a, short, 'accept')).rejects.toThrow(/current/);
  await expect(
    reviewPayout(db, (await db.orders.get(b.id))!, back, 'accept'),
  ).rejects.toThrow(/unresolved/);
  await reviewPayout(db, (await db.orders.get(a.id))!, short, 'accept');
  const accepted = (await readLedger(db, a.outletId)).payouts.get(a.id)!;
  expect(accepted.accepted).toBe(true);
  await reviewPayout(db, (await db.orders.get(a.id))!, accepted, 'withdraw');
  expect([...(await readLedger(db, a.outletId)).payouts.keys()]).toEqual([
    b.id,
  ]);
  expect(await db.sales.count()).toBe(before);
});
test('restores only a valid booking review and records an ordinary order note in the sync queue', async () => {
  const db = await boot(),
    o = await ship(db),
    journal = new CloudUploadJournal('money-' + randomUUID()),
    target = 'b'.repeat(64);
  try {
    const plan = await journal.prepare(db, uploadId());
    await beginLocalUpload(db, plan, target);
    await recordStatement(db, o.outletId, source, exact, columns, [
      reviewed(o),
    ]);
    const queued = await db.outbox.toArray();
    expect(queued.flatMap((q) => q.commands.map((c) => c.type))).toEqual([
      'order.note',
    ]);
    await assertLocalUploadCoverage(db, plan, target);
    const backup = await db.readBackup(),
      restored = new MiseDatabase('restore-money-' + randomUUID());
    databases.push(restored);
    await restored.open();
    await restored.restoreBackup(backup, await restored.previewRestore(backup));
    const ledger = await readLedger(restored, o.outletId),
      p = ledger.payouts.get(o.id)!;
    expect(p.net).toBe(1450);
    expect(backup.tables.orderNotes.some((n) => n.text === payoutNote(p))).toBe(
      true,
    );
    expect((await restored.orders.get(o.id))!.payment).toEqual(o.payment);
  } finally {
    await journal.delete();
  }
});
test('pins reviewed statement inputs and accepts a concurrent duplicate only once',async()=>{
  const db=await boot(), o=await ship(db), copy={...source};
  const first=recordStatement(db,o.outletId,copy,exact,columns,[reviewed(o)]);
  copy.reference='CHANGED';
  const next=recordStatement(db,o.outletId,source,exact,columns,[reviewed(o)]);
  const results=await Promise.allSettled([first,next]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const p=(await readLedger(db,o.outletId)).payouts.get(o.id)!;
  expect(p.reference).toBe(source.reference);
  const current=(await db.orders.get(o.id))!;
  await expect(db.addOrderNote(o.id,'  '+payoutNote(p),current.revision)).rejects.toThrow(/review/);
  expect(await db.orders.get(o.id)).toEqual(current);
});
test('a corrected delivery does not silently reinstate an old statement', async () => {
  const db = await boot(),
    o = await ship(db);
  await recordStatement(db, o.outletId, source, exact, columns, [reviewed(o)]);
  const saved = (await db.orders.get(o.id))!;
  const travelling = await db.undoOrderStatus(o.id, saved.revision);
  expect((await readLedger(db, o.outletId)).payouts.size).toBe(0);
  const correct = await db.changeOrderStatus(
    o.id,
    'delivered',
    travelling.revision,
  );
  expect((await readLedger(db, o.outletId)).payouts.size).toBe(0);
  await recordStatement(db, o.outletId, source, exact, columns, [
    reviewed(correct),
  ]);
  expect((await readLedger(db, o.outletId)).payouts.get(o.id)?.outcome).toBe(
    correct.statusEventId,
  );
});
