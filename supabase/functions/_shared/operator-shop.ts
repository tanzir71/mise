import {
  decodeCommandRecord,
  encodeCommandRecord,
} from '../../../packages/core/cloud-records.ts';
import type {
  AuditEvent,
  Business,
  Item,
  Order,
  OrderStatus,
  Outlet,
  StockItem,
  StockMove,
} from '../../../packages/core/models.ts';
import {
  changeOrderStatusCommand,
  saveOrderCommand,
  undoOrderStatusCommand,
  orderStatusLabels,
} from '../../../packages/core/orders.ts';
import {
  adjustStockCommand,
  undoStockMoveCommand,
  type StockAdjustment,
} from '../../../packages/core/stock.ts';
import { formatMoney } from '../../../packages/core/money.ts';
import type { ShopSetup } from '../../../packages/core/shop-access.ts';

type Row = Record<string, unknown>;
interface Source {
  business: Row;
  outlet: Row;
  actor: string;
  op: string;
  original: null | { recordId: string; eventId: string; moveId?: string };
  order: Row | null;
  stock: Row | null;
  previous: Row | null;
  moves: Row[] | null;
  items: Row[];
  sequence: number;
  chat: { text: string };
  args: {
    type: 'pickup' | 'delivery';
    name: string;
    phone: string;
    address: string;
    deliveryFee: number;
    lines: Array<{ itemId: string; quantity: number; unitPrice: number }>;
    status: OrderStatus;
    quantity: number;
    reason: StockAdjustment['reason'];
    note: string;
  };
}
const decode = <T>(
  table: Parameters<typeof decodeCommandRecord>[0],
  row: Row,
) => decodeCommandRecord(table, row) as unknown as T;

// Called only for an authorized database snapshot. The public tool schema has
// no actor, branch, timestamps, event, plan, or writable record parameters.
export function projectShopChange(snapshot: Row) {
  if (
    snapshot.state !== 'project' ||
    typeof snapshot.contextJson !== 'string' ||
    typeof snapshot.fingerprint !== 'string' ||
    typeof snapshot.at !== 'number' ||
    !Number.isSafeInteger(snapshot.at)
  )
    throw Error('Invalid shop snapshot.');
  const at = snapshot.at;
  const { actor, op, args, original, ...src } = JSON.parse(
    snapshot.contextJson,
  ) as Source;
  const business = decode<Business>('businesses', src.business),
    outlet = decode<Outlet>('outlets', src.outlet);
  const setup: ShopSetup = {
    business,
    outlet,
    owner: {
      id: actor,
      businessId: business.id,
      active: true,
      outletIds: [outlet.id],
    },
  };
  const encode = (
    table: Parameters<typeof encodeCommandRecord>[0],
    row: unknown,
  ) => encodeCommandRecord(table, row, business.id).values;
  function audit(event: AuditEvent) {
    return encode('events', { ...event, actor: { type: 'agent', id: actor } });
  }
  const fingerprint = snapshot.fingerprint;
  if (op === 'update_stock' && src.stock) {
    const before = decode<StockItem>('stockItems', src.stock);
    const moves = (src.moves ?? []).map((m) =>
      decode<StockMove>('stockMoves', m),
    );
    const context = { setup, items: [before], moves, suppliers: [] };
    const move = moves.find(
      (m) =>
        m.id === original?.moveId &&
        m.eventId === original?.eventId &&
        m.createdBy === actor,
    );
    if (original && !move) throw Error('Missing original stock movement.');
    const change = move
      ? undoStockMoveCommand(move, before.revision, context, at)
      : adjustStockCommand(
          {
            id: before.id,
            revision: before.revision,
            quantity: args.quantity,
            reason: args.reason,
            note: args.note,
          },
          context,
          at,
        );
    const item = change.items[0],
      movement = change.moves[0];
    return {
      fingerprint,
      event: audit(change.events[0]),
      changed: encode('stockItems', item),
      movement: encode('stockMoves', movement),
      details: [
        movement.reason +
          ' · ' +
          before.onHand +
          ' → ' +
          item.onHand +
          ' ' +
          JSON.stringify(item.unit),
        JSON.stringify(movement.note),
      ].join('\n'),
    };
  }
  let result: { order: Order; event: AuditEvent };
  let details: string;
  if (op === 'create_order' && !original) {
    const items = src.items.map((i) => decode<Item>('items', i));
    const lines = args.lines.map((l, index) => {
      const item = items[index];
      if (
        item.id !== l.itemId ||
        item.price !== l.unitPrice ||
        !item.available ||
        item.outletId !== outlet.id
      )
        throw Error('Review catalogue.');
      return {
        itemId: item.id,
        name: item.name,
        unit: item.unit,
        qty: l.quantity,
        unitPrice: item.price,
      };
    });
    result = saveOrderCommand(
      {
        source: 'paste',
        sourceText: src.chat.text,
        name: args.name,
        phone: args.phone,
        type: args.type,
        address: args.address,
        table: '',
        lines,
        deliveryFee: args.deliveryFee,
        discount: 0,
        payment: { method: 'cash' },
      },
      { setup, items, sequence: src.sequence },
      null,
      0,
      at,
    );
    const { order } = result;
    details = [
      order.type + ' · cash pending',
      JSON.stringify(order.customer.name),
      order.customer.phone,
      JSON.stringify(order.address),
      ...lines.map(
        (l) =>
          l.qty +
          ' × ' +
          JSON.stringify(l.name) +
          ' (' +
          JSON.stringify(l.unit) +
          ') at ' +
          formatMoney(l.unitPrice, order.currency),
      ),
      'Delivery ' + formatMoney(order.deliveryFee, order.currency),
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    if (!src.order) throw Error('Missing order.');
    const before = decode<Order>('orders', src.order);
    if (original) {
      if (
        !src.previous ||
        original.recordId !== before.id ||
        original.eventId !== before.eventId
      )
        throw Error('Review current order.');
      const previous = decode<AuditEvent>('events', src.previous);
      if (op === 'create_order') {
        if (
          before.revision !== 1 ||
          before.createdBy !== actor ||
          previous.command !== 'order.create'
        )
          throw Error('Review order history.');
        result = changeOrderStatusCommand(
          before,
          'cancelled',
          setup,
          before.revision,
          at,
        );
        result.event.undoOf = previous.id;
      } else
        result = undoOrderStatusCommand(
          before,
          previous,
          setup,
          before.revision,
          at,
        );
    } else {
      const status =
        op === 'confirm_order'
          ? before.businessType === 'corner_shop'
            ? 'accepted'
            : 'confirmed'
          : args.status;
      if (
        op !== 'confirm_order' &&
        ['confirmed', 'accepted', 'cancelled', 'booked'].includes(status)
      )
        throw Error('Separate permission required.');
      result = changeOrderStatusCommand(
        before,
        status,
        setup,
        before.revision,
        at,
      );
    }
    details =
      orderStatusLabels[before.status] +
      ' → ' +
      orderStatusLabels[result.order.status];
  }
  const { order, event } = result;
  if (order.total == null) throw Error('Complete the order prices.');
  return {
    fingerprint,
    event: audit(event),
    changed: encode('orders', order),
    details:
      details +
      '\nTotal ' +
      formatMoney(order.total, order.currency) +
      ' ' +
      order.currency,
  };
}
