import 'fake-indexeddb/auto';
import {
  openSavedPaymentSource,
  recordSavedPayment,
  compareSavedPaymentMoney,
  recordSavedPaymentMoney,
} from '../apps/web/src/data/payment-capture';
import {
  openSavedImage,
  recordImageInvoice,
} from '../apps/web/src/data/image-capture';
import { inboxImageFile } from './inbox-fixture';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { MiseDatabase } from '../apps/web/src/data/db';
import {
  readActivity,
  undoActivity,
  type ActivityRow,
} from '../apps/web/src/data/activity';
import { selectLocalOperator } from '../apps/web/src/data/operator-state';
import { CloudUploadJournal } from '../apps/web/src/data/cloud-upload';
import { beginLocalUpload } from '../apps/web/src/data/local-outbox';
import { creditBalance, defaultCreditTerms } from '../packages/core/khata';
import { nextOrderStatuses } from '../packages/core/orders';
import { newSupplierMessageId } from '../packages/core/supplier-drafts';
import { closingPreview } from '../packages/core/today';
import { newClosingId } from '../packages/core/closing';
import { reviewShopLink } from '../packages/core/shop-links';
import { orderFixture } from './order-fixture';
import { stockInput } from './stock-fixture';
import { uploadId } from './cloud-upload-fixture';
import { activityLabel } from '../packages/core/activity';

const connections: (MiseDatabase | CloudUploadJournal)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(connections.splice(0).map((s) => s.delete()));
});
async function boot(bound = false) {
  const db = new MiseDatabase('activity-' + randomUUID());
  connections.push(db);
  const setup = await db.saveSetup({
    name: 'Review kitchen',
    phone: '01712345482',
    marketCode: 'BD',
    businessType: 'corner_shop',
  });
  if (bound) {
    const journal = new CloudUploadJournal('activity-upload-' + randomUUID());
    connections.push(journal);
    await beginLocalUpload(
      db,
      await journal.prepare(db, uploadId()),
      'a'.repeat(64),
    );
  }
  const list = async () => (await readActivity(db, setup, 60)).events;
  const current = async (name: string) => {
    const event = (await list()).find((row) => row.command === name);
    expect(event?.confirmation, name).toBeTruthy();
    return event!;
  };
  const undo = async (row: ActivityRow) => undoActivity(db, setup, row);
  return { db, setup, list, current, undo };
}
async function customer(db: MiseDatabase) {
  const customer = await db.saveCustomer(
    {
      name: 'Karim',
      phone: '01712345483',
      nickname: '',
      address: '',
      notes: '',
      tags: [],
    },
    { credit: { ...defaultCreditTerms, allowed: true, limit: 100000 } },
  );
  const account = (await db.creditAccounts
    .where('customerId')
    .equals(customer.id)
    .first())!;
  await db.recordCreditSale({
    expression: '100',
    customerId: customer.id,
    accountId: account.id,
  });
  return { customer, account };
}
it('reverses a status, payment, refund and cancellation with their own checked commands', async () => {
  const { db, current, undo, list } = await boot(true);
  let order = await db.saveOrder(orderFixture().input);
  const previous = order.status;
  order = await db.changeOrderStatus(
    order.id,
    nextOrderStatuses(order)[0],
    order.revision,
  );
  const change = await current('order.status');
  expect(change.detail).toContain(' → ');
  await undo(change);
  expect((await db.orders.get(order.id))!.status).toBe(previous);
  await expect(undo(change)).rejects.toThrow();
  order = await db.settleOrder(
    order.id,
    { method: 'cash', given: 5000 },
    (await db.orders.get(order.id))!.revision,
  );
  await undo(await current('order.payment'));
  order = (await db.orders.get(order.id))!;
  expect(order.payment.status).toBe('pending');
  order = await db.settleOrder(
    order.id,
    { method: 'cash', given: 5000 },
    order.revision,
  );
  order = await db.changeOrderStatus(order.id, 'cancelled', order.revision);
  const refund = await db.refundOrder(
    order.id,
    { amount: 500, method: 'cash' },
    order.revision,
  );
  await undo(await current('refund.record'));
  expect((await db.orderRefunds.get(refund.id))?.voidedAt).toBeDefined();
  await undo(await current('order.cancel'));
  expect((await db.orders.get(order.id))!.status).toBe(previous);
  expect(
    (await list()).find((r) => r.command === 'order.create')?.confirmation,
  ).toBeNull();
  const queue = (await db.outbox.toArray()).flatMap((e) =>
    e.commands.map((c) => c.type),
  );
  expect(queue).toEqual(
    expect.arrayContaining([
      'order.payment-undo',
      'order.status-undo',
      'order.refund-undo',
    ]),
  );
});
it('bounds the reply reversal to the sent mark, preserves its message, and permits only one confirmation across two tabs', async () => {
  const { db, setup, current, undo } = await boot(true);
  const original = await db.prepareHandoff({
    source: { kind: 'shop', id: setup.outlet.id },
    purpose: 'shop-link',
    text: 'Private message',
    template: 'Text',
    target: 'whatsapp',
    phone: '+8801712345483',
    part: 1,
    parts: 1,
  });
  await db.changeHandoff(original.id, original.progress.revision, {
    type: 'sent',
  });
  const first = await current('handoff.sent'),
    second = await current('handoff.sent');
  expect(JSON.stringify(first)).not.toContain('Private message');
  await expect(undo({ ...first })).rejects.toThrow();
  const attempts = await Promise.allSettled([undo(first), undo(second)]);
  expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
  const latest = await db.readHandoff(original.id);
  expect(latest.progress.sentAt).toBeUndefined();
  expect(latest.draft).toEqual(original.draft);
  expect(
    (await db.events.where('command').equals('handoff.undo-sent').first())
      ?.undoOf,
  ).toBe(first.id);
});
it('restores a khata balance and rejects an expired or already reversed entry', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { db, current, list, undo } = await boot(true),
    { account } = await customer(db);
  await db.recordCreditPayment(account.id, 2500, 'cash');
  const money = async () =>
    creditBalance(account, await db.creditEntries.toArray());
  expect(await money()).toBe(7500);
  await undo(await current('khata.payment'));
  expect(await money()).toBe(10000);
  expect(
    (await list()).find((r) => r.command === 'khata.payment')?.confirmation,
  ).toBeNull();
  vi.setSystemTime(Date.now() + 1000);
  await db.recordCreditPayment(account.id, 1200, 'cash');
  const row = await current('khata.payment');
  vi.setSystemTime(Date.now() + 600001);
  await expect(undo(row)).rejects.toThrow();
  expect(await money()).toBe(8800);
  expect(
    (await list()).filter(
      (r) => r.command === 'khata.payment' && r.confirmation,
    ),
  ).toHaveLength(0);
});
it('a later count invalidates an open review and undo never rewrites history', async () => {
  const { db, current, undo, list } = await boot(true);
  let stock = await db.saveStockItem(stockInput);
  stock = await db.adjustStock({
    id: stock.id,
    revision: stock.revision,
    quantity: 3,
    reason: 'used',
  });
  const first = await current('stock.used');
  stock = await db.adjustStock({
    id: stock.id,
    revision: stock.revision,
    quantity: 18,
    reason: 'count',
  });
  await expect(undo(first)).rejects.toThrow();
  expect(
    (await list()).find((r) => r.id === first.id)?.confirmation,
  ).toBeNull();
  await undo(await current('stock.count'));
  await undo(await current('stock.used'));
  expect((await db.stockItems.get(stock.id))?.onHand).toBe(stockInput.onHand);
  expect(await db.events.get(first.id)).toBeDefined();
  expect(await db.events.where('command').equals('stock.undo').count()).toBe(2);
});
it('ties a review to the source, selected member, connection generation and issuing database', async () => {
  const { db, current, setup, undo } = await boot();
  const sale = await db.recordSale({
    expression: '75',
    method: 'cash',
    given: 10000,
  });
  const first = await current('sale.record');
  const other = await boot();
  await expect(other.undo(first)).rejects.toThrow();
  const selected = await db.operatorState.get('active');
  await selectLocalOperator(
    db,
    {
      businessId: setup.business.id,
      outletId: setup.outlet.id,
      actorId: setup.owner.id,
    },
    selected?.revision ?? null,
  );
  await expect(undo(first)).rejects.toThrow();
  const second = await current('sale.record');
  const journal = new CloudUploadJournal('activity-rebind-' + randomUUID());
  connections.push(journal);
  await beginLocalUpload(
    db,
    await journal.prepare(db, uploadId()),
    'b'.repeat(64),
  );
  await expect(undo(second)).rejects.toThrow();
  expect((await db.sales.get(sale.id))?.voidedAt).toBeUndefined();
  await undo(await current('sale.record'));
  expect((await db.sales.get(sale.id))?.voidedAt).toBeDefined();
});
it('will not reuse a review after an event changes or expose rows from a different outlet', async () => {
  const { db, current, undo, setup, list } = await boot();
  const sale = await db.recordSale({ expression: '25', method: 'cash' });
  const row = await current('sale.record'),
    event = (await db.events.get(row.id))!;
  await db.events.add({
    ...event,
    id: 'unrelated',
    outletId: 'another-outlet',
  });
  expect((await list()).some((e) => e.id === 'unrelated')).toBe(false);
  await db.events.update(row.id, {
    actor: { id: 'someone-else', type: 'member' },
  });
  await expect(undo(row)).rejects.toThrow();
  expect((await db.sales.get(sale.id))?.voidedAt).toBeUndefined();
  await expect(
    readActivity(db, { ...setup, owner: { ...setup.owner, id: 'another' } }),
  ).rejects.toThrow();
});
it('queues one catalogue inverse, restores the old link and reopens the reviewed closing', async () => {
  const { db, current, undo, setup } = await boot(true);
  const item = (await db.items.toArray())[0];
  await db.setItemAvailable(item.id, !item.available);
  const original = await current('catalogue.availability');
  await undo(original);
  expect((await db.items.get(item.id))?.available).toBe(item.available);
  expect(
    (await db.outbox.toArray())
      .flatMap((e) => e.commands)
      .some((c) => c.type === 'catalogue.undo' && c.undoOf === original.id),
  ).toBe(true);
  const items = await db.items.toArray(),
    categories = await db.categories.toArray();
  const input = {
    phone: '01812345482',
    hours: '9 am–11 pm',
    deliveryNote: '',
    mode: 'menu' as const,
    itemIds: items.map((i) => i.id),
  };
  await db.generateShopLink(
    input,
    reviewShopLink({ setup, items, categories }, input.itemIds),
    'https://shop.test/app/',
  );
  await undo(await current('shopLink.generate'));
  expect((await db.setup())?.outlet.shopLink).toBe(setup.outlet.shopLink);
  const preview = closingPreview(await db.readToday());
  const closing = await db.closeDay({
    id: newClosingId(),
    day: preview.summary.day,
    fingerprint: preview.fingerprint,
    countedCash: preview.summary.expectedCash,
    addDifference: false,
    note: '',
  });
  await undo(await current('closing.record'));
  expect((await db.dayClosings.get(closing.id))?.voidedAt).toBeDefined();
});
it('keeps supplier records separate from supplier messages', async () => {
  const { db, current, undo } = await boot();
  const supplier = await db.saveSupplier({
    name: 'Fresh supplier',
    phone: '01712345484',
    note: '',
  });
  const stock = await db.saveStockItem({
    ...stockInput,
    supplierId: supplier.id,
  });
  const purchase = await db.recordPurchase({
    supplierId: supplier.id,
    supplierName: supplier.name,
    reference: 'INV-1',
    lines: [
      {
        stockItemId: stock.id,
        name: stock.name,
        unit: stock.unit,
        qty: 1,
        unitPrice: 12345,
      },
    ],
    paid: 'cash',
    note: '',
  });
  const message = await db.recordSupplierMessage({
    id: newSupplierMessageId(),
    supplierId: supplier.id,
    supplierName: supplier.name,
    phone: supplier.phone,
    text: 'Ready?',
    channel: 'manual',
    stockItemIds: [stock.id],
    part: 1,
    parts: 1,
  });
  await undo(await current('supplier.sent'));
  expect((await db.supplierMessages.get(message.id))?.voidedAt).toBeDefined();
  expect((await db.purchases.get(purchase.id))?.voidedAt).toBeUndefined();
  await undo(await current('purchase.record'));
  expect((await db.purchases.get(purchase.id))?.voidedAt).toBeDefined();
});
it('leaves a linked money posting and grouped image invoice in their original review flows', async () => {
  const { db, setup, list } = await boot();
  const destination = {
    businessId: setup.business.id,
    outletId: setup.outlet.id,
    actorId: setup.owner.id,
  };
  const item = await db.captureInbox({
    title: 'Original payment',
    text: 'You have received Tk 910. TrxID TESTFINANCE',
    files: [inboxImageFile()],
  });
  const source = await openSavedPaymentSource(db, item.id, destination, {
    sender: 'bKash',
  });
  await recordSavedPayment(db, source, {
    checked: true,
    amount: 91000,
    currency: 'BDT',
    method: 'wallet',
    methodName: 'bKash',
    reference: 'TESTFINANCE',
    receivedAt: Date.now(),
  });
  const checked = await compareSavedPaymentMoney(db, source, {
    kind: 'counter',
    who: 'Counter customer',
  });
  await recordSavedPaymentMoney(db, source, checked, true);
  const invoice = await db.captureInbox({
    title: 'Original invoice',
    text: 'Original supplier note',
    files: [inboxImageFile()],
  });
  const photo = await openSavedImage(
    db,
    invoice.id,
    invoice.images[0].id,
    destination,
  );
  await recordImageInvoice(db, photo, {
    supplierName: 'Rahim Traders',
    reference: 'INV 7',
    paid: 'due',
    note: 'Counted by hand',
    counted: true,
    lines: [
      {
        name: 'Chicken',
        unit: 'kg',
        qty: 2.5,
        unitPrice: 24000,
        stock: { type: 'new' },
      },
    ],
  });
  const rows = await list();
  for (const name of ['sale.record', 'purchase.record', 'stock.received']) {
    const row = rows.find((r) => r.command === name);
    expect(row?.confirmation, name).toBeNull();
  }
  expect(JSON.stringify(rows)).not.toContain('TESTFINANCE');
  expect(JSON.stringify(rows)).not.toContain('Original supplier note');
});

it('paginates outlet history without treating unrecognized commands as actions', async () => {
  const { db, setup } = await boot();
  const sample = (await db.events.toArray())[0];
  await db.events.bulkAdd(
    Array.from({ length: 42 }, (_, i) => ({
      ...sample,
      id: 'test' + i,
      command: 'custom.unknown',
      actor: {
        type: i % 2 ? ('system' as const) : ('agent' as const),
        id: 'reviewed',
      },
      at: sample.at + i + 1,
    })),
  );
  const page = await readActivity(db, setup, 12);
  expect(page.more).toBe(true);
  expect(page.events).toHaveLength(12);
  expect(
    page.events.every(
      (r) => r.confirmation === null && ['Mise', 'Agent'].includes(r.actor),
    ),
  ).toBe(true);
  expect((await readActivity(db, setup, 60)).more).toBe(false);
  expect(activityLabel('constructor')).toBe('Constructor');
});
