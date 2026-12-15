const names: Record<string, string> = {
  'public_shop.publish': 'Published shop link',
  'public_link.create': 'Created customer link',
  'customer.khata.more-time': 'Customer asked for more time',
  'customer.khata.question': 'Customer questioned an entry',
  'stock.item-create': 'Added stock item',
  'sale.record': 'Recorded sale',
  'staff.check-in': 'Recorded check-in',
  'staff.link.issue': 'Created staff link',
  'staff.create': 'Added team member',
  'staff.update': 'Updated team member',
  'staff.pin-set': 'Updated staff PIN',
  'staff_pin.set': 'Updated staff PIN',
  'order.status': 'Updated order status',
  'khata.opening-balance': 'Recorded opening balance',
  'customer.create': 'Added customer',
  'order.create': 'Created order',
  'khata.create': 'Opened khata',
  'catalogue.create': 'Added a catalogue item',
  'catalogue.update': 'Edited a catalogue item',
  'catalogue.delete': 'Deleted a catalogue item',
  'catalogue.remove-sample': 'Removed a sample item',
  'catalogue.availability': 'Changed item availability',
  'catalogue.availability.undo': 'Restored item availability',
  'closing.record': 'Closed the day',
  'closing.undo': 'Reopened the day',
  'customer.update': 'Updated a customer',
  'customer.archive': 'Archived a customer',
  'customer.restore': 'Restored a customer',
  'export.prepare': 'Prepared an export',
  'handoff.prepare': 'Prepared a message',
  'handoff.sent': 'Marked a reply sent',
  'handoff.undo-sent': 'Removed the sent mark',
  'handoff.open': 'Opened a message',
  'handoff.copy': 'Copied a message',
  'handoff.failed': 'Could not open the message',
  'handoff.copy-failed': 'Could not copy the message',
  'inbox.capture': 'Saved an Inbox item',
  'inbox.classify': 'Sorted an Inbox item',
  'inbox.archive': 'Archived an Inbox item',
  'inbox.reopen': 'Reopened an Inbox item',
  'khata.payment': 'Recorded a khata payment',
  'khata.charge': 'Added to khata',
  'khata.settings': 'Updated khata terms',
  'khata.wording': 'Updated khata messages',
  'khata.undo': 'Reversed a khata entry',
  'khata.call-sent': 'Logged a call',
  'khata.reminder-sent': 'Logged a khata reminder',
  'khata.receipt-sent': 'Logged a khata receipt',
  'order.update': 'Updated an order',
  'order.cancel': 'Cancelled an order',
  'order.status-undo': 'Restored an order status',
  'order.payment': 'Recorded an order payment',
  'order.payment-undo': 'Reversed an order payment',
  'order.refund': 'Adjusted the refund due',
  'order.refund-undo': 'Restored the refund due',
  'order.note': 'Added an order note',
  'order.message-sent': 'Logged an order message',
  'order.warning-settings': 'Updated the order warning time',
  'refund.record': 'Recorded a refund',
  'refund.undo': 'Reversed a refund',
  'purchase.record': 'Recorded a purchase',
  'purchase.undo': 'Voided a purchase',
  'sale.undo': 'Voided a sale',
  'setup.create': 'Set up shop',
  'setup.update': 'Updated shop settings',
  'shopLink.generate': 'Created a shop link',
  'shopLink.undo': 'Restored shop link settings',
  'stock.item-update': 'Edited a stock item',
  'stock.received': 'Received stock',
  'stock.used': 'Used stock',
  'stock.count': 'Counted stock',
  'stock.waste': 'Recorded waste',
  'stock.undo': 'Reversed a stock movement',
  'stock.archive': 'Archived a stock item',
  'stock.restore': 'Restored a stock item',
  'supplier.create': 'Added a supplier',
  'supplier.update': 'Updated a supplier',
  'supplier.archive': 'Archived a supplier',
  'supplier.restore': 'Restored a supplier',
  'supplier.sent': 'Marked a supplier message sent',
  'supplier.sent-undo': 'Removed a supplier sent mark',
};
export function activityLabel(command: string) {
  if (Object.hasOwn(names, command)) return names[command];
  const label = command
    .replace(/[._-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2');
  return label.charAt(0).toUpperCase() + label.slice(1);
}
export function activityIcon(command: string) {
  const group = command.split('.')[0];
  if (group === 'handoff' || group === 'inbox' || command.endsWith('-sent'))
    return 'message';
  if (['stock', 'supplier', 'purchase', 'catalogue'].includes(group))
    return 'package';
  if (['order', 'sale', 'khata', 'refund', 'payment'].includes(group))
    return 'receipt';
  if (['customer', 'staff'].includes(group)) return 'users';
  return 'activity';
}
