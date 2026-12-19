import { commerceRecord } from './commerce-records';
import type { Order } from '@mise/core/models';
import { bookedParcels } from './parcels';
import type { MiseDatabase } from './db';
import { dayKey } from '@mise/core/today';
import {
  readStatement,
  reconcile,
  payoutIssue,
  readPayouts,
  checkStatement,
  payoutNote,
  payoutAction,
  type Ledger,
  type Selection,
  type PayoutSource,
  type Payout,
} from '@mise/core/payouts';

export async function readLedger(
  db: MiseDatabase,
  outletId: string,
): Promise<Ledger> {
  return db.transaction(
    'r',
    [db.orders, db.orderNotes, db.events, db.members],
    async () => {
      const [orders, notes, events, members] = await Promise.all([
        db.orders
          .where('outletId')
          .equals(outletId)
          .filter(
            (o) => o.businessType === 'online_shop' && o.currency === 'BDT',
          )
          .toArray(),
        db.orderNotes.where('outletId').equals(outletId).toArray(),
        db.events
          .where('command')
          .anyOf(['order.status', 'order.status-undo'])
          .filter((e) => e.outletId === outletId)
          .toArray(),
        db.members.toArray(),
      ]);
      const shipments = bookedParcels(notes, events, outletId);
      const reviewers = new Set(
        members
          .filter(
            (m) =>
              m.outletIds.includes(outletId) &&
              ['owner', 'manager'].includes(m.role),
          )
          .map((m) => m.id),
      );
      const payouts = readPayouts(
        notes.filter((n) => reviewers.has(n.createdBy)),
        shipments,
        outletId,
        orders,
      );
      return { orders, shipments, payouts, outletId };
    },
  );
}
async function authorized(db: MiseDatabase, outletId: string) {
  const setup = await db.setup();
  if (
    !setup ||
    setup.outlet.id !== outletId ||
    setup.business.businessType !== 'online_shop' ||
    setup.business.marketCode !== 'BD' ||
    !['owner', 'manager'].includes(setup.owner.role)
  )
    throw Error('Open Money as the owner or manager of this shop.');
  return setup;
}
interface Review {
  orderId: string;
  revision: number;
  eventId: string;
}
export async function recordStatement(
  db: MiseDatabase,
  outletId: string,
  source: PayoutSource,
  raw: string,
  cols: Selection,
  reviewed: Review[],
) {
  source = structuredClone(source);
  reviewed = structuredClone(reviewed);
  const rows = readStatement(raw, cols);
  await db.transaction('rw', db.tables, async () => {
    const setup = await authorized(db, outletId);
    checkStatement(source, dayKey(Date.now(), setup.outlet.timezone));
    const ledger = await readLedger(db, outletId);
    if (
      [...ledger.payouts.values()].some(
        (p) =>
          p.carrier === source.carrier &&
          p.reference.toLowerCase() === source.reference.toLowerCase(),
      )
    )
      throw Error(
        'This payout reference is already recorded. Review the saved statement first.',
      );
    const review = reconcile(source, rows, ledger);
    if (
      reviewed.length !== review.length ||
      review.some(
        ({ order, payout }, i) =>
          !payout ||
          !order ||
          order.id !== reviewed[i].orderId ||
          order.revision !== reviewed[i].revision ||
          order.eventId !== reviewed[i].eventId,
      )
    )
      throw Error(
        'An order changed or a row is unmatched. Check every parcel before saving.',
      );
    for (const { payout, order } of review)
      await db.addOrderNote(order!.id, payoutNote(payout!), order!.revision, commerceRecord);
  });
}
export async function reviewPayout(
  db: MiseDatabase,
  order: Order,
  source: Payout,
  choice: 'accept' | 'withdraw',
) {
  if (choice !== 'accept' && choice !== 'withdraw') throw Error('Review the current payout first.');
  order = structuredClone(order);
  source = structuredClone(source);
  await db.transaction('rw', db.tables, async () => {
    await authorized(db, order.outletId);
    const ledger = await readLedger(db, order.outletId),
      live = ledger.orders.find((o) => o.id === order.id),
      p = ledger.payouts.get(order.id),
      s = ledger.shipments.get(order.id);
    if (
      !live ||
      !p ||
      !s ||
      order.revision !== live.revision ||
      order.eventId !== live.eventId ||
      payoutNote(p) !== payoutNote(source)
    )
      throw Error('Review the current payout first.');
    if (choice === 'accept' && (p.accepted || !payoutIssue(s, p)))
      throw Error('No unresolved difference on this parcel.');
    await db.addOrderNote(live.id, payoutAction(p, choice), live.revision, commerceRecord);
  });
}
