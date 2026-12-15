import type {
  AuditEvent,
  SetupSnapshot,
  Item,
  Order,
  StockMove,
} from '@mise/core/models';
import type { MiseDatabase } from './db';
import { literalToken } from '@mise/core/literal-token';
import { captureBindingToken } from './inbox';
import { withOutboxIntent } from './outbox-capture';
import { itemAvailabilityCommand } from '@mise/core/catalogue';
import { orderStatusLabels, undoOrderStatusCommand } from '@mise/core/orders';
import {
  undoOrderCancellationCommand,
  undoOrderPaymentCommand,
  undoOrderRefundCommand,
} from '@mise/core/order-payments';
import { undoStockMoveCommand } from '@mise/core/stock';
import { undoCreditEntryCommand } from '@mise/core/khata';
import { undoSaleCommand } from '@mise/core/sales';
import { undoCreditSaleCommand } from '@mise/core/credit-sales';
import { undoClosingCommand } from '@mise/core/closing';
import { undoSupplierMessageCommand } from '@mise/core/supplier-drafts';
import { undoPurchaseCommand } from '@mise/core/purchases';
import { undoDatabasePurchase } from './purchases';
import { undoShopLinkCommand } from '@mise/core/shop-links';
import { undoDatabaseShopLink } from './shop-links';
import { changeHandoffCommand } from '@mise/core/handoff';
import { changeDatabaseHandoff, readDatabaseHandoff } from './handoff';
import { activityLabel } from '@mise/core/activity';
import { formatMoney } from '@mise/core/money';

export interface ActivityRow {
  id: string;
  command: string;
  orderId: string | null;
  at: number;
  actor: string;
  actorType: AuditEvent['actor']['type'];
  title: string;
  detail: string;
  confirmation: string | null;
}
type Proof = {
  db: MiseDatabase;
  source: string;
  context: string;
  state: string;
  id: string;
};
const reviews = new WeakMap<ActivityRow, Proof>();
const stale = () =>
  new Error('This action or shop changed. Review the latest activity.');
const amount = (minor: number, currency: string) =>
  formatMoney(minor, currency);
const target = (event: AuditEvent) =>
  (event.after as { id?: string } | null)?.id;
const match = (a: unknown, b: unknown) => literalToken(a) === literalToken(b);
const plan = (
  state: unknown,
  detail: string,
  confirmation: string,
  run: () => Promise<unknown>,
) => ({ state: literalToken(state), detail, confirmation, run });
async function context(db: MiseDatabase, expected: SetupSnapshot) {
  const [setup, selection, binding] = await Promise.all([
    db.setup(),
    db.operatorState.get('active'),
    db.cloudState.get('binding'),
  ]);
  if (
    !setup ||
    !['owner', 'manager'].includes(setup.owner.role) ||
    setup.outlet.id !== expected.outlet.id ||
    setup.owner.id !== expected.owner.id ||
    setup.business.id !== expected.business.id ||
    setup.owner.role !== expected.owner.role
  )
    throw stale();
  return {
    setup,
    token: literalToken([
      setup,
      selection ?? null,
      captureBindingToken(binding),
    ]),
  };
}
async function money(db: MiseDatabase, setup: SetupSnapshot, order: Order) {
  const sale = order.payment.saleId
    ? await db.sales.get(order.payment.saleId)
    : undefined;
  const ledger = sale?.creditAccountId
    ? await db.readCreditLedger(sale.creditAccountId)
    : undefined;
  return { sale, context: { ledger, setup } };
}
// Preview through the same domain rules as the writer. At confirmation the
// complete plan is recalculated under the shop write lock. Event snapshots
// are never replayed as edits, and UI callers cannot supply a replacement ID.
async function inverse(
  db: MiseDatabase,
  setup: SetupSnapshot,
  e: AuditEvent,
  at: number,
) {
  if (e.outletId !== setup.outlet.id || e.undoOf || e.paymentId || e.at > at)
    return;
  const id = target(e);
  if (
    e.command === 'order.status' ||
    e.command === 'order.cancel' ||
    e.command === 'order.payment'
  ) {
    if (!e.orderId || id !== e.orderId) return;
    const order = await db.orders.get(e.orderId);
    if (!order || order.outletId !== e.outletId) return;
    const detail = description(e) || 'Order ' + order.number;
    if (e.command === 'order.payment') {
      const prior = (e.after as Order).payment;
      if (
        !prior ||
        (!prior.saleId && order.eventId !== e.id) ||
        prior.at !== order.payment.at ||
        prior.saleId !== order.payment.saleId ||
        prior.status !== order.payment.status
      )
        return;
      const { sale, context } = await money(db, setup, order);
      undoOrderPaymentCommand(order, sale, context, order.revision, at);
      return plan(
        [order, sale, context.ledger],
        detail,
        'Return this order to unpaid and reverse its payment record?',
        () => db.undoOrderPayment(order.id, order.revision),
      );
    }
    if (order.statusEventId !== e.id) return;
    if (order.status === 'cancelled') {
      const { sale, context } = await money(db, setup, order);
      undoOrderCancellationCommand(order, e, sale, context, order.revision, at);
      return plan(
        [order, sale, context.ledger],
        detail,
        'Restore the previous order status and reverse the cancellation?',
        () => db.undoOrderStatus(order.id, order.revision),
      );
    }
    const previous = undoOrderStatusCommand(
      order,
      e,
      setup,
      order.revision,
      at,
    ).order;
    return plan(
      order,
      detail,
      'Return this order to ' + orderStatusLabels[previous.status] + '?',
      () => db.undoOrderStatus(order.id, order.revision),
    );
  }
  if (e.command === 'refund.record' && id && e.orderId) {
    const [refund, order] = await Promise.all([
      db.orderRefunds.get(id),
      db.orders.get(e.orderId),
    ]);
    if (
      !refund ||
      !order ||
      refund.eventId !== e.id ||
      refund.outletId !== setup.outlet.id
    )
      return;
    const { context } = await money(db, setup, order);
    undoOrderRefundCommand(order, refund, context, order.revision, at);
    return plan(
      [order, refund, context.ledger],
      'Order ' + order.number + ' · ' + amount(refund.amount, refund.currency),
      'Restore the amount due? This changes the record only. No money moves.',
      () => db.undoOrderRefund(refund.id, order.revision),
    );
  }
  if (e.command === 'sale.record' && id && !e.orderId) {
    const sale = await db.sales.get(id);
    if (
      !sale ||
      sale.outletId !== e.outletId ||
      sale.eventId !== e.id ||
      sale.orderId ||
      sale.closingId
    )
      return;
    const ledger = sale.creditAccountId
      ? await db.readCreditLedger(sale.creditAccountId)
      : undefined;
    if (ledger) {
      const charge = ledger.entries.find(
        (v) => v.saleId === sale.id && v.type === 'charge',
      );
      if (!charge) return;
      undoCreditSaleCommand(sale, charge, ledger, at);
    } else undoSaleCommand(sale, setup.owner.id, at);
    return plan(
      [sale, ledger],
      amount(sale.amount, sale.currency),
      ledger
        ? 'Void this sale and reverse its khata charge?'
        : 'Void this sale in the shop records? No money moves.',
      () => db.undoSale(id),
    );
  }
  if (
    (e.command === 'khata.payment' || e.command === 'khata.opening-balance') &&
    id
  ) {
    const entry = await db.creditEntries.get(id);
    if (
      !entry ||
      entry.outletId !== e.outletId ||
      entry.eventId !== e.id ||
      entry.saleId ||
      entry.refundId
    )
      return;
    const ledger = await db.readCreditLedger(entry.accountId);
    undoCreditEntryCommand(entry, ledger, at);
    return plan(
      ledger,
      ledger.customer.name + ' · ' + amount(entry.amount, entry.currency),
      'Add a reversing entry to this khata? The original stays in its history.',
      () => db.undoCreditEntry(entry.id),
    );
  }
  if (
    e.command.startsWith('stock.') &&
    e.stockItemId &&
    !e.command.startsWith('stock.item-')
  ) {
    const move = (e.after as { move?: StockMove } | null)?.move;
    if (
      !move ||
      move.stockItemId !== e.stockItemId ||
      move.eventId !== e.id ||
      move.note.startsWith('Image invoice ') ||
      e.command !== 'stock.' + move.reason
    )
      return;
    const [item, moves] = await Promise.all([
      db.stockItems.get(e.stockItemId),
      db.stockMoves.where('stockItemId').equals(e.stockItemId).toArray(),
    ]);
    if (
      !item ||
      item.outletId !== e.outletId ||
      !moves.some((m) => m.id === move.id && match(m, move))
    )
      return;
    const restored = undoStockMoveCommand(
      move,
      item.revision,
      { setup, items: [item], suppliers: [], moves },
      at,
    ).items[0];
    return plan(
      [item, moves],
      item.name + ' · ' + item.onHand + ' ' + item.unit,
      'Change the count to ' +
        restored.onHand +
        ' ' +
        item.unit +
        '? This reverses only this movement.',
      () => db.undoStockMove(move.id, item.revision),
    );
  }
  if (e.command === 'handoff.sent' && e.handoffId) {
    const current = await readDatabaseHandoff(db, e.handoffId);
    if (current.sentEventId !== e.id || current.outletId !== e.outletId) return;
    changeHandoffCommand(
      current,
      { type: 'undo-sent' },
      setup,
      current.progress.revision,
      undefined,
      at,
    );
    return plan(
      current,
      current.draft.purpose.replaceAll('-', ' '),
      'Remove the sent mark in Mise? A message already delivered in another app stays there.',
      () =>
        changeDatabaseHandoff(db, current.id, current.progress.revision, {
          type: 'undo-sent',
        }),
    );
  }
  if (e.command === 'supplier.sent' && id) {
    const saved = await db.supplierMessages.get(id);
    if (!saved || saved.outletId !== e.outletId || saved.eventId !== e.id)
      return;
    undoSupplierMessageCommand(saved, setup, at);
    return plan(
      saved,
      saved.supplierName,
      'Remove the sent mark? This cannot recall the supplier’s message.',
      () => db.undoSupplierMessage(id),
    );
  }
  if (e.command === 'purchase.record' && id) {
    const purchase = await db.purchases.get(id);
    if (
      !purchase ||
      purchase.eventId !== e.id ||
      purchase.outletId !== e.outletId ||
      purchase.note.startsWith('Mise image: ')
    )
      return;
    undoPurchaseCommand(purchase, setup, at);
    return plan(
      purchase,
      purchase.supplierName,
      'Void this purchase record? This does not move money or change stock.',
      () => undoDatabasePurchase(db, id),
    );
  }
  if (e.command === 'closing.record' && e.closingId && e.closingId === id) {
    const closing = await db.dayClosings.get(id);
    if (!closing || closing.eventId !== e.id || closing.outletId !== e.outletId)
      return;
    const sale = closing.addedSaleId
      ? await db.sales.get(closing.addedSaleId)
      : undefined;
    undoClosingCommand(closing, setup, sale, at);
    return plan(
      [closing, sale],
      closing.day,
      'Reopen this day and reverse any cash difference added at closing?',
      () => db.undoDayClosing(closing.id),
    );
  }
  if (e.command === 'shopLink.generate') {
    if (
      await db.events
        .where('command')
        .equals('shopLink.undo')
        .filter((v) => v.undoOf === e.id)
        .first()
    )
      return;
    undoShopLinkCommand(e, setup, at);
    return plan(
      setup.outlet,
      'Shop link',
      'Restore the previous shop link settings? Shared copies can still be opened.',
      () => undoDatabaseShopLink(db, e.id),
    );
  }
  if (e.command === 'catalogue.availability' && id) {
    const item = await db.items.get(id),
      before = e.before as Item | null;
    if (
      !item ||
      !before ||
      before.id !== id ||
      typeof before.available !== 'boolean' ||
      item.available === before.available ||
      item.outletId !== e.outletId ||
      !match(item, e.after)
    )
      return;
    if (
      await db.events
        .where('command')
        .equals('catalogue.availability.undo')
        .filter((v) => v.undoOf === e.id)
        .first()
    )
      return;
    return plan(
      item,
      item.name,
      'Make this item ' +
        (before.available ? 'available' : 'unavailable') +
        ' again?',
      async () => {
        const change = itemAvailabilityCommand(
          item,
          before.available,
          setup.owner.id,
        );
        const event = {
          ...change.event,
          command: 'catalogue.availability.undo',
          undoOf: e.id,
        };
        await withOutboxIntent(
          db,
          {
            type: 'catalogue.undo',
            id: event.id,
            outletId: item.outletId,
            occurredAt: event.at,
            undoOf: e.id,
          },
          async () => {
            await db.items.put(change.item);
            await db.events.add(event);
          },
        );
      },
    );
  }
}

// Keep a short human reference on completed rows too. Never display raw
// actions, message bodies, phone numbers, payment references or provider data.
function description(event: AuditEvent) {
  const value = event.after as {
    number?: string;
    name?: string;
    item?: { name?: string };
    move?: StockMove;
    amount?: number;
    currency?: string;
    supplierName?: string;
  } | null;
  if (!value) return '';
  const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 100) : '');
  if (event.command.startsWith('order.') && event.orderId) {
    if (
      ['order.status', 'order.cancel', 'order.status-undo'].includes(
        event.command,
      )
    ) {
      const from = (event.before as Order | null)?.status,
        to = (event.after as Order).status;
      if (
        from &&
        to &&
        Object.hasOwn(orderStatusLabels, from) &&
        Object.hasOwn(orderStatusLabels, to)
      ) {
        return [
          text(value.number),
          orderStatusLabels[from] + ' → ' + orderStatusLabels[to],
        ]
          .filter(Boolean)
          .join(' · ');
      }
    }
    return text(value.number) ? 'Order ' + text(value.number) : '';
  }
  if (event.command.startsWith('catalogue.'))
    return text(value.item?.name ?? value.name);
  if (event.command.startsWith('stock.')) {
    const name = text(value.item?.name ?? value.name);
    return value.move &&
      Number.isFinite(value.move.before) &&
      Number.isFinite(value.move.after)
      ? name +
          ' · ' +
          value.move.before +
          ' → ' +
          value.move.after +
          ' ' +
          text(value.move.unit)
      : name;
  }
  if (
    event.command.startsWith('supplier.') ||
    event.command.startsWith('purchase.')
  )
    return text(value.supplierName ?? value.name);
  if (
    /^(sale|khata|refund)\./.test(event.command) &&
    typeof value.amount === 'number' &&
    Number.isSafeInteger(value.amount) &&
    typeof value.currency === 'string' &&
    /^[A-Z]{3}$/.test(value.currency)
  )
    return amount(value.amount, value.currency);
  return '';
}
async function protectedReceipts(db: MiseDatabase, events: AuditEvent[]) {
  const linked = new Set<string>();
  if (
    events.some((e) =>
      ['order.payment', 'sale.record', 'khata.payment'].includes(e.command),
    )
  ) {
    await db.payments
      .where('outletId')
      .equals(events[0].outletId)
      .each((payment) => {
        for (const posting of payment.postings ?? [])
          for (const id of posting.receipt.eventIds) linked.add(id);
      });
  }
  return linked;
}
export async function readActivity(
  db: MiseDatabase,
  expected: SetupSnapshot,
  limit = 30,
  ids?: readonly string[],
) {
  return db.transaction('r', db.tables, async () => {
    const { setup, token } = await context(db, expected),
      at = Date.now();
    const rows = ids
      ? (await db.events.bulkGet([...ids])).filter(
          (e): e is AuditEvent => !!e && e.outletId === setup.outlet.id,
        )
      : await db.events
          .orderBy('at')
          .reverse()
          .filter((e) => e.outletId === setup.outlet.id)
          .limit(limit + 1)
          .toArray();
    const members = new Map(
      (
        await db.members.where('businessId').equals(setup.business.id).toArray()
      ).map((m) => [m.id, m.name]),
    );
    const linked = await protectedReceipts(db, rows.slice(0, limit));
    const events = await Promise.all(
      rows.slice(0, limit).map(async (e) => {
        const actor =
          e.actor.type === 'system'
            ? 'Mise'
            : e.actor.type === 'agent'
              ? 'Agent'
              : members.get(e.actor.id) || 'Member';
        // An ineligible, old or incomplete source stays readable. Domain checks
        // determine eligibility again when the user confirms the exact review.
        const action = linked.has(e.id)
          ? undefined
          : await inverse(db, setup, e, at).catch(() => undefined);
        const row: ActivityRow = Object.freeze({
          id: e.id,
          command: e.command,
          orderId: e.orderId ?? null,
          at: e.at,
          actor,
          actorType: e.actor.type,
          title: activityLabel(e.command),
          detail: linked.has(e.id)
            ? 'Review the original payment in Inbox'
            : (action?.detail ?? description(e)),
          confirmation: action?.confirmation ?? null,
        });
        if (action)
          reviews.set(row, {
            db,
            id: e.id,
            context: token,
            source: literalToken(e),
            state: action.state,
          });
        return row;
      }),
    );
    return { events, more: rows.length > limit };
  });
}
export async function undoActivity(
  db: MiseDatabase,
  expected: SetupSnapshot,
  row: ActivityRow,
) {
  const proof = reviews.get(row);
  if (!proof || proof.db !== db) throw stale();
  reviews.delete(row);
  await db.transaction('rw', db.tables, async () => {
    const { setup, token } = await context(db, expected);
    const event = await db.events.get(proof.id);
    if (
      !event ||
      token !== proof.context ||
      literalToken(event) !== proof.source
    )
      throw stale();
    if ((await protectedReceipts(db, [event])).has(event.id)) throw stale();
    const action = await inverse(db, setup, event, Date.now());
    if (
      !action ||
      action.state !== proof.state ||
      action.confirmation !== row.confirmation
    )
      throw stale();
    await action.run();
  });
}
