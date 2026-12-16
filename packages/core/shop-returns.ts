import type {
  Order,
  OrderLine,
  OrderNote,
  StockMove,
  StockItem,
} from './models';
import { activeStockMoves } from './stock';
import { variantId } from './variants';
import { stockUnit, stockAtoms } from './stock-quantity';

export type ReturnDecision =
  | { kind: 'restock'; move: StockMove }
  | { kind: 'write-off'; reason: string; note: OrderNote };
export type ReturnLine = {
  order: Order;
  line: OrderLine;
  decision?: ReturnDecision;
};
export const returnRef = (order: Order, line: OrderLine) =>
  'Mise return · ' + order.number + ' · ' + order.id + ' · ' + line.id;
export const receiptText = (order: Order, line: OrderLine) =>
  returnRef(order, line) + ' · Restocked';
export function writeOffText(order: Order, line: OrderLine, reason: string) {
  if (!reason.trim() || reason.trim().length > 240 || /[\r\n]/.test(reason))
    throw Error(
      'Give a reason for writing off this item in one line of up to 240 characters.',
    );
  return (
    returnRef(order, line) +
    ' · Wrote off ' +
    line.qty +
    ' ' +
    line.unit +
    ' · ' +
    line.name +
    '\n' +
    reason.trim()
  );
}
export const undoWriteOffText = (n: OrderNote) =>
  'Mise return · Reopened write-off · ' + n.id;
export function returnLines(
  outletId: string,
  orders: Order[],
  notes: OrderNote[],
  moves: StockMove[],
): ReturnLine[] {
  const receipts = new Map(
    activeStockMoves(moves)
      .filter(
        (m) =>
          m.outletId === outletId &&
          m.reason === 'received' &&
          m.delta > 0 &&
          m.note.startsWith('Mise return · '),
      )
      .map((m) => [m.note, m]),
  );
  const byOrder = new Map<string, OrderNote[]>();
  for (const n of notes)
    if (n.outletId === outletId && n.text.startsWith('Mise return · ')) {
      const entries = byOrder.get(n.orderId) ?? [];
      entries.push(n);
      byOrder.set(n.orderId, entries);
    }
  const rows: ReturnLine[] = [];
  for (const order of orders) {
    if (
      order.outletId !== outletId ||
      order.businessType !== 'online_shop' ||
      order.status !== 'returned' ||
      order.type !== 'delivery'
    )
      continue;
    const log = (byOrder.get(order.id) ?? []).sort(
      (a, b) => a.revision - b.revision,
    );
    for (const line of order.lines) {
      if (line.unavailable) continue;
      let decision: ReturnDecision | undefined;
      const receipt = receipts.get(receiptText(order, line));
      if (
        receipt &&
        stockUnit(receipt.unit) === stockUnit(line.unit) &&
        stockAtoms(receipt.delta) === stockAtoms(line.qty)
      ) {
        decision = { kind: 'restock', move: receipt };
      } else
        for (const note of log) {
          if (
            decision?.kind === 'write-off' &&
            note.text === undoWriteOffText(decision.note)
          ) {
            decision = undefined;
            continue;
          }
          const reason = note.text.split('\n').at(-1)!;
          if (
            !decision &&
            reason.trim() &&
            reason.length <= 240 &&
            !reason.includes('\r') &&
            note.text === writeOffText(order, line, reason)
          )
            decision = { kind: 'write-off', note, reason };
        }
      rows.push({ order, line, decision });
    }
  }
  return rows;
}
export function returnTargets(row: ReturnLine, items: StockItem[]) {
  const bound = row.line.itemId
    ? items.filter(
        (i) =>
          i.outletId === row.order.outletId && variantId(i) === row.line.itemId,
      )
    : [];
  return (bound.length ? bound : items).filter(
    (i) =>
      i.outletId === row.order.outletId &&
      i.archivedAt === undefined &&
      stockUnit(row.line.unit) === stockUnit(i.unit),
  );
}
