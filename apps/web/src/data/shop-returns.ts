import { commerceRecord } from './commerce-records';
import type { MiseDatabase } from './db';
import {
  returnLines,
  returnTargets,
  receiptText,
  writeOffText,
  undoWriteOffText,
  type ReturnLine,
} from '@mise/core/shop-returns';
import type { StockItem } from '@mise/core/models';

export async function reviewReturns(db: MiseDatabase, outletId: string) {
  return db.transaction(
    'r',
    [db.orders, db.orderNotes, db.stockItems, db.stockMoves],
    async () => {
      const [orders, notes, items, moves] = await Promise.all([
        db.orders
          .where('outletId')
          .equals(outletId)
          .filter(
            (o) => o.status === 'returned' && o.businessType === 'online_shop',
          )
          .toArray(),
        db.orderNotes
          .where('outletId')
          .equals(outletId)
          .filter((n) => n.text.startsWith('Mise return · '))
          .toArray(),
        db.stockItems.where('outletId').equals(outletId).toArray(),
        db.stockMoves
          .where('outletId')
          .equals(outletId)
          .filter((m) => !!m.undoOf || m.note.startsWith('Mise return · '))
          .toArray(),
      ]);
      return {
        outletId,
        rows: returnLines(outletId, orders, notes, moves),
        items,
      };
    },
  );
}
export type Disposition =
  | { kind: 'restock'; stock: StockItem; confirmed: boolean }
  | { kind: 'write-off'; reason: string }
  | { kind: 'reopen' };
export async function decideReturn(
  db: MiseDatabase,
  review: ReturnLine,
  action: Disposition,
) {
  review = structuredClone(review);
  action = structuredClone(action);
  const outletId = review.order.outletId;
  return db.transaction('rw', db.tables, async () => {
    const setup = await db.setup();
    if (
      !setup ||
      setup.outlet.id !== outletId ||
      setup.business.businessType !== 'online_shop' ||
      setup.business.marketCode !== 'BD' ||
      !['owner', 'manager'].includes(setup.owner.role)
    )
      throw Error('Review returns as the owner or manager of this shop.');
    const { rows, items } = await reviewReturns(db, outletId);
    const row = rows.find(
      (r) => r.order.id === review.order.id && r.line.id === review.line.id,
    );
    if (
      !row ||
      row.order.revision !== review.order.revision ||
      row.order.eventId !== review.order.eventId
    )
      throw Error('This return changed. Review the current order.');
    const { order, line, decision } = row;
    if (action.kind === 'reopen') {
      if (!decision || !review.decision)
        throw Error('This return is already open.');
      if (
        decision.kind === 'write-off' &&
        review.decision.kind === 'write-off' &&
        decision.note.id === review.decision.note.id
      ) {
        await db.addOrderNote(
          order.id,
          undoWriteOffText(decision.note),
          order.revision,
          commerceRecord,
        );
        return;
      }
      if (
        decision.kind === 'restock' &&
        review.decision.kind === 'restock' &&
        decision.move.id === review.decision.move.id
      ) {
        const stock = items.find((i) => i.id === decision.move.stockItemId);
        if (!stock) throw Error('Review the original stock item.');
        await db.undoStockMove(decision.move.id, stock.revision, undefined, commerceRecord);
        await db.addOrderNote(
          order.id,
          'Mise return · Reversed stock receipt · ' + decision.move.id,
          order.revision,
          commerceRecord,
        );
        return;
      }
      throw Error('Review the latest return decision.');
    }
    if (decision) throw Error('This return has already been reviewed.');
    if (action.kind === 'write-off') {
      await db.addOrderNote(
        order.id,
        writeOffText(order, line, action.reason),
        order.revision,
        commerceRecord,
      );
      return;
    }
    if (action.kind !== 'restock' || action.confirmed !== true)
      throw Error(
        'Confirm that these units are back at the shop and excluded from the count.',
      );
    const stock = returnTargets(row, items).find(
      (i) =>
        i.id === action.stock.id &&
        i.revision === action.stock.revision &&
        i.eventId === action.stock.eventId,
    );
    if (!stock) throw Error('Choose a current stock item with the same unit.');
    const saved = await db.adjustStock({
      id: stock.id,
      revision: stock.revision,
      reason: 'received',
      quantity: line.qty,
      note: receiptText(order, line),
    }, commerceRecord);
    await db.addOrderNote(
      order.id,
      'Mise return · Restocked ' +
        line.qty +
        ' ' +
        stock.unit +
        ' · ' +
        stock.name +
        '\nStock event ' +
        saved.eventId,
      order.revision,
      commerceRecord,
    );
  });
}
