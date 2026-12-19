import type { Shipment } from './parcels';
import { formatMoney, parseMoney } from './money';
import { normalisePhone } from './phone';
import type { Order, OrderStatus, SetupSnapshot } from './models';

export const shopStages = {
  new: 'New',
  confirm: 'To confirm',
  pack: 'To pack',
  ship: 'Book courier',
  booked: 'Booked',
  transit: 'With courier',
  delivered: 'Delivered',
  returning: 'Returning',
  returned: 'Returned',
} as const;
export type ShopStage = keyof typeof shopStages;
const stages: Partial<Record<OrderStatus, ShopStage>> = {
  new: 'new',
  to_confirm: 'confirm',
  confirmed: 'pack',
  packed: 'ship',
  booked: 'booked',
  with_courier: 'transit',
  delivered: 'delivered',
  returning: 'returning',
  returned: 'returned',
};
export function shopStage(order: Order) {
  return order.businessType === 'online_shop'
    ? stages[order.status]
    : undefined;
}
export const isCod = (order: Order) =>
  order.type === 'delivery' &&
  order.payment.method === 'cash' &&
  order.payment.status === 'pending';
type Outcome = { returned: boolean; sequence: number; count: number };
// A saved customer ID is the primary identity. A phone match is used only
// when the order has no saved customer. Never reuse another outlet's history.
export function buyerHistory(orders: Order[], outletId: string) {
  const history = new Map<string, Outcome[]>();
  for (const order of orders) {
    if (
      order.outletId !== outletId ||
      order.businessType !== 'online_shop' ||
      order.type !== 'delivery' ||
      !['delivered', 'returned'].includes(order.status)
    )
      continue;
    for (const key of [
      order.customer.id && 'id/' + order.customer.id,
      order.customer.phone && 'phone/' + order.customer.phone,
    ]) {
      if (!key) continue;
      const rows = history.get(key) ?? [];
      rows.push({
        returned: order.status === 'returned',
        sequence: order.sequence,
        count: 0,
      });
      history.set(key, rows);
    }
  }
  for (const rows of history.values()) {
    rows.sort((a, b) => a.sequence - b.sequence);
    let count = 0;
    for (const row of rows) row.count = row.returned ? ++count : count;
  }
  return (order: Order) => {
    const key = order.customer.id
      ? 'id/' + order.customer.id
      : order.customer.phone
        ? 'phone/' + order.customer.phone
        : '';
    const all =
      order.outletId === outletId && order.businessType === 'online_shop'
        ? (history.get(key) ?? [])
        : [];
    let total = 0,
      end = all.length;
    while (total < end) {
      const mid = Math.floor((total + end) / 2);
      if (all[mid].sequence < order.sequence) total = mid + 1;
      else end = mid;
    }
    const prior = all[total - 1]?.count ?? 0,
      returned = prior - (all[total - 4]?.count ?? 0);
    return {
      total,
      prior,
      recent: Math.min(total, 3),
      returned,
      flag: isCod(order) && returned >= 2,
    };
  };
}
export function orderRequest(
  order: Order,
  setup: SetupSnapshot,
  advance?: { amount: string; phone: string },
) {
  if (
    setup.business.businessType !== 'online_shop' ||
    order.outletId !== setup.outlet.id ||
    shopStage(order) !== 'confirm' ||
    order.total === null ||
    order.total < 0 ||
    order.currency !== setup.outlet.currency
  )
    throw Error('Review the current order and price before sending.');
  const value = formatMoney(order.total, order.currency);
  let en =
      'Please reply YES to confirm order ' +
      order.number +
      ' for ' +
      value +
      '.',
    bn =
      order.number +
      ' অর্ডারের মোট ' +
      value +
      '। নিশ্চিত করতে হ্যাঁ লিখে উত্তর দিন।';
  if (advance) {
    if (
      !isCod(order) ||
      setup.business.marketCode !== 'BD' ||
      order.currency !== 'BDT'
    )
      throw Error(
        'Use a Bangladesh cash-on-delivery order for a bKash request.',
      );
    const amount = parseMoney(advance.amount, order.currency),
      phone = normalisePhone(advance.phone, 'BD');
    if (amount === null || amount <= 0 || amount > order.total)
      throw Error(
        'Enter an advance greater than zero and no more than the order total.',
      );
    if (
      !phone ||
      !/^\+8801[3-9]\d{8}$/.test(phone) ||
      phone === order.customer.phone
    )
      throw Error('Enter the shop’s bKash receiving number.');
    const recipient = '0' + phone.slice(4),
      sum = formatMoney(amount, order.currency);
    en +=
      ' Please send an advance of ' +
      sum +
      ' to our bKash number ' +
      recipient +
      ' and reply with the transaction ID.';
    bn +=
      ' আমাদের বিকাশ নম্বর ' +
      recipient +
      ' এ ' +
      sum +
      ' অগ্রিম পাঠিয়ে ট্রানজ্যাকশন আইডি জানান।';
  }
  return [
    setup.business.languages.includes('bn') && bn,
    setup.business.languages.includes('en') && en,
  ]
    .filter(Boolean)
    .join('\n\n');
}
const parcelStatus = {
  booked: ['Booked with courier', 'কুরিয়ারে বুক করা হয়েছে'],
  transit: ['With courier', 'কুরিয়ারের কাছে আছে'],
  delivered: ['Delivered', 'ডেলিভারি হয়েছে'],
  returning: ['Returning', 'ফেরত আসছে'],
  returned: ['Returned', 'ফেরত এসেছে'],
} as const;

export function parcelMessage(order: Order, shipment: Shipment, setup: SetupSnapshot) {
  const stage = shopStage(order);
  if (!stage || !(stage in parcelStatus) || order.outletId !== setup.outlet.id)
    throw Error('Review the current parcel before sharing.');
  const [en,bn] = parcelStatus[stage as keyof typeof parcelStatus];
  const courier = shipment.carrier+' · '+shipment.tracking;
  return [
    setup.business.languages.includes('bn') && 'অর্ডার '+order.number+' · '+bn+'।\nপার্সেল নম্বর · '+courier,
    setup.business.languages.includes('en') && 'Order '+order.number+' · '+en+'.\nTracking reference · '+courier,
  ].filter(Boolean).join('\n\n');
}

export function shopOrderCsv(
  records: Order[],
  outlet: string,
  personal = false,
) {
  const field = (v: string | number | null | undefined) => {
    const value = String(v ?? '').replace(/[\r\n]+/g, ' ');
    return (
      '"' +
      (/^[\s\u0000-\u001f]*[=@+\-]/.test(value) ? "'" : '') +
      value.replaceAll('"', '""') +
      '"'
    );
  };
  if (
    !records.length ||
    records.some((r) => r.outletId !== outlet || !shopStage(r))
  )
    throw Error('Choose current orders from this outlet.');
  return (
    '\ufeff' +
    [
      [
        'Order',
        'Status',
        'Customer',
        'Phone',
        'Delivery address',
        'Currency',
        'Total',
        'Payment',
      ],
      ...records.map((r) => [
        r.number,
        shopStages[shopStage(r)!],
        r.customer.name,
        personal ? r.customer.phone : '',
        personal ? r.address : '',
        r.currency,
        r.total === null ? '' : formatMoney(r.total, r.currency),
        isCod(r) ? 'COD' : r.payment.status,
      ]),
    ]
      .map((row) => row.map(field).join(','))
      .join('\r\n') +
    '\r\n'
  );
}
