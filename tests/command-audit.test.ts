import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { MiseDatabase } from '../apps/web/src/data/db';
import { CloudUploadJournal } from '../apps/web/src/data/cloud-upload';
import { beginLocalUpload } from '../apps/web/src/data/local-outbox';
import {
  assertShopAudit,
  requiredShopEvents,
  shopAuditRegistry,
} from '../packages/core/command-audit';
import { withOutboxIntent } from '../apps/web/src/data/outbox-capture';
import { creditBalance, defaultCreditTerms } from '../packages/core/khata';
import { defaultCreditMessaging } from '../packages/core/khata-messages';
import { closingPreview } from '../packages/core/today';
import { newClosingId } from '../packages/core/closing';
import { reviewShopLink } from '../packages/core/shop-links';
import { newSupplierMessageId } from '../packages/core/supplier-drafts';
import { nextOrderStatuses } from '../packages/core/orders';
import {
  parseShopCommand,
  type ShopCommand,
} from '../packages/core/shop-commands';
import { newInboxId } from '../packages/core/inbox';
import { replayOtherPending } from '../packages/core/pending-replay';
import { decodeProposedCommandRecord } from '../packages/core/cloud-records';
import type { AuditEvent } from '../packages/core/models';
import { orderFixture } from './order-fixture';
import { stockInput } from './stock-fixture';
import { uploadId } from './cloud-upload-fixture';

const profile = {
  name: 'Audit shop',
  phone: '01712345482',
  marketCode: 'BD',
  businessType: 'corner_shop',
} as const;
async function catalogue(db: MiseDatabase) {
  const sample = await db.items.filter((i) => i.isSample).first();
  await db.removeSample(sample!.id);
  const input = {
    name: 'Tea bags',
    nameLocal: '',
    unit: 'packet',
    price: 2000,
    category: 'Tea',
    available: true,
    oftenBought: false,
  };
  const item = await db.saveItem(input);
  await db.saveItem({ ...input, price: 2100 }, item.id);
  await db.setItemAvailable(item.id, false);
  // The cloud command has no local button. Exercise the real replay projection
  // against the saved availability change and decode its proposed database row.
  const original = await db.readBackup(),
    setup = (await db.setup())!;
  const change = original.tables.events.find(
    (e) => e.command === 'catalogue.availability',
  )!;
  const c = parseShopCommand({
    id: newInboxId(),
    type: 'catalogue.undo',
    outletId: setup.outlet.id,
    occurredAt: Date.now(),
    undoOf: change.id,
  });
  if (c.type !== 'catalogue.undo')
    throw new Error('Expected an availability undo.');
  const replay = await replayOtherPending(
    original,
    c,
    setup.owner,
    c.occurredAt,
  );
  const undo = decodeProposedCommandRecord('events', replay.records[1]);
  expect(undo.undoOf).toBe(change.id);
  await db.deleteItem(item.id);
  return { c, event: undo };
}
async function finances(db: MiseDatabase) {
  const sale = await db.recordSale({
    expression: '75',
    method: 'cash',
    given: 10000,
  });
  await db.undoSale(sale.id);
  const input = {
    name: 'Karim',
    nickname: '',
    phone: '01712345483',
    address: '',
    notes: '',
    tags: [],
  };
  const customer = await db.saveCustomer(input);
  await db.saveCustomer({ ...input, name: 'Karim Ali' }, { id: customer.id });
  await db.archiveCustomer(customer.id);
  await db.archiveCustomer(customer.id, false);
  const current = await db.creditAccounts
    .where('customerId')
    .equals(customer.id)
    .first();
  const account = await db.saveCreditTerms(
    customer.id,
    { ...defaultCreditTerms, allowed: true, limit: 100000 },
    current!.id,
  );
  await db.recordCreditSale({
    expression: '100',
    customerId: customer.id,
    accountId: account.id,
  });
  await db.recordCommunication(
    account.id,
    'reminder',
    'Reminder sent',
    'manual',
  );
  const payment = await db.recordCreditPayment(account.id, 2000, 'cash');
  expect(creditBalance(account, await db.creditEntries.toArray())).toBe(8000);
  await db.undoCreditEntry(payment.id);
  expect(creditBalance(account, await db.creditEntries.toArray())).toBe(10000);
  await db.saveCreditMessaging(structuredClone(defaultCreditMessaging));
}
async function orders(db: MiseDatabase) {
  const body = orderFixture().input;
  let order = await db.saveOrder(body);
  order = await db.saveOrder(
    { ...body, name: 'Updated order' },
    { id: order.id, revision: order.revision },
  );
  await db.addOrderNote(order.id, 'Pick up at 3', order.revision);
  order = (await db.orders.get(order.id))!;
  await db.recordOrderCommunication(
    order.id,
    { purpose: 'message', channel: 'manual', text: 'Confirmed' },
    order.revision,
  );
  await db.saveOrderWarning(25);
  order = (await db.orders.get(order.id))!;
  const firstStatus = order.status;
  order = await db.changeOrderStatus(
    order.id,
    nextOrderStatuses(order)[0],
    order.revision,
  );
  expect(order.status).not.toBe(firstStatus);
  order = await db.undoOrderStatus(order.id, order.revision);
  expect(order.status).toBe(firstStatus);
  order = await db.settleOrder(
    order.id,
    { method: 'cash', given: 5000 },
    order.revision,
  );
  const saleId = order.payment.saleId!;
  order = await db.undoOrderPayment(order.id, order.revision);
  expect(order.payment.status).toBe('pending');
  const sale = (await db.sales.get(saleId))!;
  expect(
    (await db.events.toArray()).some(
      (e) => e.command === 'sale.undo' && e.undoOf === sale.eventId,
    ),
  ).toBe(true);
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
  await db.undoOrderRefund(refund.id);
  expect((await db.orders.get(order.id))!.payment.cancellation?.refundDue).toBe(
    order.payment.cancellation?.refundDue,
  );
  expect(
    (await db.events.toArray()).some(
      (e) => e.command === 'refund.undo' && e.undoOf === refund.eventId,
    ),
  ).toBe(true);
}
async function inventory(db: MiseDatabase) {
  const supplierInput = {
    name: 'Fresh supplier',
    phone: '01712345484',
    note: '',
  };
  let supplier = await db.saveSupplier(supplierInput);
  supplier = await db.saveSupplier(
    { ...supplierInput, note: 'Deliver today' },
    { id: supplier.id, revision: supplier.revision },
  );
  supplier = await db.archiveSupplier(supplier.id, true, supplier.revision);
  supplier = await db.archiveSupplier(supplier.id, false, supplier.revision);
  const input = { ...stockInput, supplierId: supplier.id };
  let stock = await db.saveStockItem(input);
  stock = await db.saveStockItem(
    { ...input, target: 42 },
    { id: stock.id, revision: stock.revision },
  );
  stock = await db.adjustStock({
    id: stock.id,
    revision: stock.revision,
    reason: 'used',
    quantity: 1,
    source: 'quick_update',
  });
  const move = await db.stockMoves
    .where('stockItemId')
    .equals(stock.id)
    .and((m) => m.reason === 'used')
    .first();
  expect(stock.onHand).toBe(input.onHand - 1);
  stock = await db.undoStockMove(move!.id, stock.revision);
  expect(stock.onHand).toBe(input.onHand);
  stock = await db.archiveStockItem(stock.id, true, stock.revision);
  stock = await db.archiveStockItem(stock.id, false, stock.revision);
  const other = await db.saveStockItem({
    ...stockInput,
    name: 'Rice',
    nameLocal: '',
    aliases: [],
  });
  await db.applyStockBatch(
    [stock, other].map((s) => ({
      id: s.id,
      revision: s.revision,
      reason: 'received',
      quantity: 1,
    })),
  );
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
  await db.undoPurchase(purchase.id);
  const message = await db.recordSupplierMessage({
    id: newSupplierMessageId(),
    supplierId: supplier.id,
    supplierName: supplier.name,
    phone: supplier.phone,
    text: 'Ready for delivery?',
    channel: 'manual',
    stockItemIds: [stock.id],
    part: 1,
    parts: 1,
  });
  await db.undoSupplierMessage(message.id);
}
async function contacts(db: MiseDatabase) {
  const setup = (await db.setup())!,
    items = await db.items.toArray(),
    categories = await db.categories.toArray();
  const input = {
    phone: '01812345482',
    hours: '9 am–11 pm',
    deliveryNote: '',
    mode: 'menu' as const,
    itemIds: items.map((i) => i.id),
  };
  const link = await db.generateShopLink(
    input,
    reviewShopLink({ setup, items, categories }, input.itemIds),
    'https://shop.test/app/',
  );
  await db.undoShopLink(link.id);
  const item = await db.captureInbox({
    title: 'Incoming order',
    text: '1 bag',
    url: '',
    files: [],
  });
  await db.changeInbox(item.id, item.revision, { archived: true });
  const reply = await db.prepareHandoff({
    source: { kind: 'shop', id: setup.outlet.id },
    purpose: 'shop-link',
    text: 'Our shop',
    template: 'Our shop',
    target: 'whatsapp',
    phone: '+8801712345483',
    part: 1,
    parts: 1,
  });
  const sent = await db.changeHandoff(reply.id, reply.progress.revision, {
    type: 'sent',
  });
  const undone = await db.changeHandoff(reply.id, sent.progress.revision, {
    type: 'undo-sent',
  });
  expect(sent.progress.status).toBe('sent');
  expect(undone.progress.status).toBe(reply.progress.status);
  expect(undone.draft).toEqual(reply.draft);
}
it('records every shop command with its actual actor and before and after values', async () => {
  const db = new MiseDatabase('audit-' + randomUUID()),
    journal = new CloudUploadJournal('audit-journal-' + randomUUID());
  try {
    const setup = await db.saveSetup(profile);
    const snapshot = await journal.prepare(db, uploadId());
    await beginLocalUpload(db, snapshot, 'a'.repeat(64));
    await db.saveSetup({ ...profile, name: 'Renamed shop' });
    const undo = await catalogue(db);
    await finances(db);
    await orders(db);
    await inventory(db);
    await contacts(db);
    await db.recordPreparedExport({
      outletId: setup.outlet.id,
      actorId: setup.owner.id,
      format: 'json',
      datasets: [],
      rows: 8,
      filename: 'backup.json',
      capturedAt: Date.now(),
      from: null,
      to: null,
      includePhones: true,
    });
    const closing = closingPreview(await db.readToday());
    const day = await db.closeDay({
      id: newClosingId(),
      day: closing.summary.day,
      fingerprint: closing.fingerprint,
      countedCash: closing.summary.expectedCash,
      addDifference: false,
      note: '',
    });
    await db.undoDayClosing(day.id);
    const records: { c: ShopCommand; event: unknown }[] = [undo];
    for (const row of await db.outbox.toArray())
      for (const c of row.commands) {
        const written = row.changes.filter(
          (change) => change.table === 'events' && change.key === c.id,
        );
        expect(written, c.type).toHaveLength(1);
        const event = await db.events.get(c.id);
        expect(event, c.type).toEqual(written[0].after);
        records.push({ c, event });
      }
    for (const { c, event } of records) {
      const e = event as AuditEvent;
      assertShopAudit(requiredShopEvents(c)[0], event);
      expect(e, c.type).toMatchObject({
        id: c.id,
        outletId: c.outletId,
        actor: { type: 'member', id: setup.owner.id },
        command: expect.any(String),
        at: expect.any(Number),
      });
      expect(e, c.type).toHaveProperty('before');
      expect(e, c.type).toHaveProperty('after');
    }
    expect([...new Set(records.map((r) => r.c.type))].sort()).toEqual(
      Object.keys(shopAuditRegistry).sort(),
    );
    const events = await db.events.toArray();
    for (const [inverse, original] of [
      ['order.status-undo', 'order.status'],
      ['khata.undo', 'khata.payment'],
      ['stock.undo', 'stock.used'],
      ['handoff.undo-sent', 'handoff.sent'],
    ]) {
      const source = events.find((e) => e.command === original);
      expect(source, original).toBeDefined();
      expect(events.find((e) => e.command === inverse)?.undoOf, inverse).toBe(
        source!.id,
      );
    }
  } finally {
    await db.delete();
    await journal.delete();
  }
}, 30000);

it('checks every stock movement in one batch even when the primary event was saved', async () => {
  const db = new MiseDatabase('audit-stock-' + randomUUID());
  try {
    await db.saveSetup(profile);
    const first = await db.saveStockItem(stockInput),
      second = await db.saveStockItem({
        ...stockInput,
        name: 'Rice',
        nameLocal: '',
        aliases: [],
      });
    const before = await db.readBackup();
    db.events.hook('creating', (_id, e) => {
      if (e.stockItemId === second.id) e.stockItemId = first.id;
    });
    await expect(
      db.applyStockBatch([
        { id: first.id, revision: first.revision, reason: 'used', quantity: 1 },
        {
          id: second.id,
          revision: second.revision,
          reason: 'received',
          quantity: 1,
        },
      ]),
    ).rejects.toThrow(/audit event/);
    expect((await db.readBackup()).tables).toEqual(before.tables);
  } finally {
    await db.delete();
  }
});

it.each([false, true])(
  'rolls back the entire catalogue batch when its second audit is damaged (sync enabled %s)',
  async (bound) => {
    const db = new MiseDatabase('audit-group-' + randomUUID()),
      journal = new CloudUploadJournal('audit-group-journal-' + randomUUID());
    try {
      await db.saveSetup(profile);
      if (bound)
        await beginLocalUpload(
          db,
          await journal.prepare(db, uploadId()),
          'a'.repeat(64),
        );
      const original = await db.readBackup(),
        items = ['One', 'Two', 'Three'].map((name) => ({
          name,
          nameLocal: '',
          unit: 'packet',
          price: 100,
          category: 'Audit test',
          available: true,
          oftenBought: false,
        }));
      let written = 0;
      function damage(_key: unknown, event: AuditEvent) {
        if (event.command === 'catalogue.create' && ++written === 2)
          event.after = undefined;
      }
      db.events.hook('creating', damage);
      await expect(db.addItems(items)).rejects.toThrow(/audit event/);
      db.events.hook('creating').unsubscribe(damage);
      expect(written).toBe(3);
      expect((await db.readBackup()).tables).toEqual(original.tables);
      expect(await db.outbox.count()).toBe(0);
      await db.addItems(items);
      expect((await db.events.count()) - original.tables.events.length).toBe(3);
      expect(await db.outbox.count()).toBe(bound ? 1 : 0);
    } finally {
      await db.delete();
      await journal.delete();
    }
  },
);

it.each([
  'missing',
  'actor',
  'outlet',
  'command',
  'before',
  'after',
  'old',
] as const)(
  'aborts an incomplete audit (%s) with the edit and queued command',
  async (invalid) => {
    const db = new MiseDatabase('audit-failure-' + randomUUID()),
      journal = new CloudUploadJournal('audit-failure-journal-' + randomUUID());
    try {
      const setup = await db.saveSetup(profile),
        item = (await db.items.toArray())[0];
      const at = Date.now(),
        command: ShopCommand = {
          id: newInboxId(),
          type: 'catalogue.availability',
          itemId: item.id,
          outletId: setup.outlet.id,
          available: !item.available,
          occurredAt: at,
        };
      const event: AuditEvent = {
        id: command.id,
        outletId: setup.outlet.id,
        command: command.type,
        actor: { type: 'member', id: setup.owner.id },
        at,
        before: item,
        after: { ...item, available: command.available },
      };
      if (invalid === 'old') await db.events.add(event);
      if (invalid === 'actor') event.actor.id = '';
      if (invalid === 'outlet') event.outletId = newInboxId();
      if (invalid === 'command') event.command = 'catalogue.delete';
      if (invalid === 'before' || invalid === 'after')
        event[invalid] = undefined;
      if (invalid !== 'old')
        await beginLocalUpload(
          db,
          await journal.prepare(db, uploadId()),
          'a'.repeat(64),
        );
      const count = await db.events.count();
      await expect(
        db.transaction('rw', db.tables, () =>
          withOutboxIntent(db, command, async () => {
            await db.items.update(item.id, { available: command.available });
            if (invalid !== 'missing' && invalid !== 'old')
              await db.events.add(event);
          }),
        ),
      ).rejects.toThrow(/audit event/);
      expect(await db.items.get(item.id)).toEqual(item);
      expect(await db.events.count()).toBe(count);
      expect(await db.outbox.count()).toBe(0);
    } finally {
      await db.delete();
      await journal.delete();
    }
  },
);
