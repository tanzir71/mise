import type { ShopCommand } from './shop-commands';
import type { AuditEvent } from './models';

// A null entry has a payload-specific name resolved below. Every new shop
// command must choose a primary audit event before it can be queued.
export const shopAuditRegistry = {
  'catalogue.availability': 'catalogue.availability',
  'catalogue.create': 'catalogue.create',
  'catalogue.delete': 'catalogue.delete',
  'catalogue.remove-sample': 'catalogue.remove-sample',
  'catalogue.undo': 'catalogue.availability.undo',
  'catalogue.update': 'catalogue.update',
  'closing.record': 'closing.record',
  'closing.undo': 'closing.undo',
  'customer.archive': 'customer.archive',
  'customer.create': 'customer.create',
  'customer.restore': 'customer.restore',
  'customer.update': 'customer.update',
  'export.prepare': 'export.prepare',
  'handoff.change': null,
  'handoff.prepare': 'handoff.prepare',
  'inbox.capture': 'inbox.capture',
  'inbox.change': null,
  'khata.communication': null,
  'khata.payment': 'khata.payment',
  'khata.settings': null,
  'khata.undo': 'khata.undo',
  'khata.wording': 'khata.wording',
  'order.communication': null,
  'order.create': 'order.create',
  'order.note': 'order.note',
  'order.payment': 'order.payment',
  'order.payment-undo': 'order.payment-undo',
  'order.refund': 'order.refund',
  'order.refund-undo': 'order.refund-undo',
  'order.status': null,
  'order.status-undo': 'order.status-undo',
  'order.update': 'order.update',
  'order.warning-settings': 'order.warning-settings',
  'purchase.record': 'purchase.record',
  'purchase.undo': 'purchase.undo',
  'sale.credit': 'sale.record',
  'sale.record': 'sale.record',
  'sale.undo': 'sale.undo',
  'setup.update': 'setup.update',
  'shopLink.generate': 'shopLink.generate',
  'shopLink.undo': 'shopLink.undo',
  'stock.adjust': null,
  'stock.archive': 'stock.archive',
  'stock.batch': null,
  'stock.create': 'stock.item-create',
  'stock.restore': 'stock.restore',
  'stock.undo': 'stock.undo',
  'stock.update': 'stock.item-update',
  'supplier-message.record': 'supplier.sent',
  'supplier-message.undo': 'supplier.sent-undo',
  'supplier.archive': 'supplier.archive',
  'supplier.create': 'supplier.create',
  'supplier.restore': 'supplier.restore',
  'supplier.update': 'supplier.update',
} as const satisfies Record<ShopCommand['type'], string | null>;

export function shopAuditName(command: ShopCommand): string {
  switch (command.type) {
    case 'inbox.change':
      return 'kind' in command.change
        ? 'inbox.classify'
        : command.change.archived
          ? 'inbox.archive'
          : 'inbox.reopen';
    case 'handoff.change':
      return 'handoff.' + command.choice.type;
    case 'khata.settings':
      return command.accountId === null ? 'khata.create' : 'khata.settings';
    case 'khata.communication':
      return 'khata.' + command.input.purpose + '-sent';
    case 'order.communication':
      return 'order.' + command.input.purpose + '-sent';
    case 'order.status':
      return command.status === 'cancelled' ? 'order.cancel' : 'order.status';
    case 'stock.adjust':
      return 'stock.' + command.change.reason;
    case 'stock.batch':
      return 'stock.' + command.changes[0].reason;
    default:
      return shopAuditRegistry[command.type];
  }
}

type RequiredEvent = Pick<
  AuditEvent,
  'id' | 'outletId' | 'command' | 'stockItemId'
>;

// Stock batches share one command but each item has a distinct event. The
// command parser requires the first event to carry the command ID.
export function requiredShopEvents(c: ShopCommand): RequiredEvent[] {
  if (c.type === 'stock.batch')
    return c.changes.map((change) => ({
      id: change.eventId,
      outletId: c.outletId,
      command: 'stock.' + change.reason,
      stockItemId: change.id,
    }));
  return [{ id: c.id, outletId: c.outletId, command: shopAuditName(c) }];
}

// Check the persisted event, including the explicit null side of a
// creation or deletion. The authorizing domain still owns the actual change.
export function assertShopAudit(
  command: RequiredEvent,
  value: unknown,
): asserts value is AuditEvent {
  const e = value as Partial<AuditEvent> | null;
  if (
    !e ||
    e.id !== command.id ||
    e.outletId !== command.outletId ||
    e.command !== command.command ||
    (command.stockItemId !== undefined &&
      e.stockItemId !== command.stockItemId) ||
    !e.actor ||
    !['member', 'agent', 'system'].includes(e.actor.type) ||
    typeof e.actor.id !== 'string' ||
    !e.actor.id.trim() ||
    typeof e.at !== 'number' ||
    !Number.isSafeInteger(e.at) ||
    e.at < 0 ||
    e.before === undefined ||
    e.after === undefined ||
    (e.before === null && e.after === null)
  )
    throw new Error('Keep the complete audit event with its original command.');
}
