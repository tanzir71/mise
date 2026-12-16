import type { Order, OrderNote } from './models';
import { couriers, trackingId, type Courier, type Shipment } from './parcels';
import { parseMoney, formatMoney, moneyInputValue } from './money';
import { parseCarrierCsv } from './carrier-csv';

export interface PayoutSource {
  carrier: Courier;
  day: string;
  reference: string;
}
export type StatementItem = {
  tracking: string;
  net: number;
  fee: number | null;
  gross: number | null;
};
export interface Payout extends PayoutSource, StatementItem {
  booking: string;
  outcome: string;
  accepted: boolean;
  status: 'delivered' | 'returned';
  orderId: string;
}
export type Selection = { id: number; net: number; fee: number; gross: number };
export type ReviewItem = {
  row: StatementItem;
  issue: string;
  order?: Order;
  shipment?: Shipment;
  payout?: Payout;
  expected?: number | null;
};
export type Ledger = {
  orders: Order[];
  shipments: Map<string, Shipment>;
  payouts: Map<string, Payout>;
  outletId: string;
};
export function checkStatement(source: PayoutSource, today: string) {
  const date = Date.parse(source.day + 'T00:00:00Z');
  if (
    !couriers.includes(source.carrier) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(source.day) ||
    !Number.isFinite(date) ||
    new Date(date).toISOString().slice(0, 10) !== source.day ||
    source.day > today
  )
    throw Error('Check the courier and the statement date.');
  if (!/^[A-Za-z0-9][A-Za-z0-9./_-]{0,63}$/.test(source.reference))
    throw Error(
      'Enter the payout reference using letters, numbers, dots, dashes, slashes or underscores.',
    );
}
export function statementHeaders(header: string[]): Selection {
  const find = (names: string[]) => {
    const indices = header.flatMap((h, i) =>
      names.includes(h.toLowerCase().replace(/[\s_()./-]+/g, '')) ? [i] : [],
    );
    return indices.length === 1 ? indices[0] : -1;
  };
  return {
    id: find([
      'consignment',
      'consignmentid',
      'parcelid',
      'trackingid',
      'trackingcode',
      'trackingnumber',
      'consignmentno',
    ]),
    net: find([
      'net',
      'netbdt',
      'netamount',
      'netpayout',
      'netpaid',
      'payout',
      'paidout',
      'received',
      'amountpaid',
    ]),
    fee: find([
      'fee',
      'fees',
      'totalfees',
      'servicefee',
      'deliverycharge',
      'deduction',
      'deductions',
    ]),
    gross: find([
      'cod',
      'collected',
      'collectionamount',
      'cashcollected',
      'codcollected',
      'gross',
      'grossamount',
    ]),
  };
}
function taka(text: string, negative = false) {
  const s = text.trim(),
    minus = negative && /^[−-]/.test(s),
    value = parseMoney(minus ? s.slice(1).trim() : s, 'BDT');
  if (value === null || value > 1_000_000_000_000)
    throw Error(
      'Use taka amounts with at most two decimal places. Check the statement columns.',
    );
  return minus ? -value : value;
}
export function readStatement(raw: string, cols: Selection) {
  const [head, ...rows] = parseCarrierCsv(raw);
  const mapped = [cols.id, cols.net, cols.fee, cols.gross].filter(
    (i) => i !== -1,
  );
  if (
    !rows.length ||
    rows.length > 500 ||
    cols.id < 0 ||
    cols.net < 0 ||
    mapped.some((i) => !Number.isInteger(i) || i < 0 || i >= head.length) ||
    new Set(mapped).size !== mapped.length
  )
    throw Error(
      'Choose distinct columns for ID and net payout, with up to 500 rows.',
    );
  const seen = new Set<string>();
  return rows.map((cells, index) => {
    const id = trackingId(cells[cols.id]);
    if (seen.has(id.toUpperCase()))
      throw Error(
        'Repeated consignment ID on row ' +
          (index + 2) +
          '. Check the statement.',
      );
    seen.add(id.toUpperCase());
    return {
      tracking: id,
      net: taka(cells[cols.net], true),
      fee: cols.fee < 0 ? null : taka(cells[cols.fee]),
      gross: cols.gross < 0 ? null : taka(cells[cols.gross]),
    };
  });
}
export function expectedPayout(s: Shipment, status: Payout['status']) {
  return s.fee === null ? null : (status === 'returned' ? 0 : s.cod) - s.fee;
}
export function payoutIssue(
  s: Shipment,
  p: Pick<Payout, 'net' | 'fee' | 'gross' | 'status'>,
) {
  const expected = expectedPayout(s, p.status);
  if (p.gross !== null && p.gross !== (p.status === 'returned' ? 0 : s.cod))
    return 'Collection differs';
  if (p.fee !== null && p.fee !== s.fee && s.fee !== null) return 'Fees differ';
  if (expected === null) return 'No fee on file';
  return p.net < expected
    ? 'Short payout'
    : p.net > expected
      ? 'Extra payment'
      : '';
}
export function reconcile(
  source: PayoutSource,
  rows: StatementItem[],
  ledger: Ledger,
): ReviewItem[] {
  const orders = new Map(
    ledger.orders
      .filter(
        (o) =>
          o.outletId === ledger.outletId &&
          o.businessType === 'online_shop' &&
          o.currency === 'BDT',
      )
      .map((o) => [o.id, o]),
  );
  const targets = new Map<string, string | null>();
  for (const [key, parcel] of ledger.shipments) {
    if (parcel.carrier !== source.carrier || !orders.has(key)) continue;
    const id = parcel.tracking.toUpperCase();
    targets.set(id, targets.has(id) ? null : key);
  }
  return rows.map((row) => {
    const id = targets.get(row.tracking.toUpperCase());
    if (!id)
      return {
        row,
        issue: id === null ? 'Duplicate local ID' : 'No matching parcel',
      };
    const order = orders.get(id)!,
      shipment = ledger.shipments.get(id)!;
    if (order.status !== 'delivered' && order.status !== 'returned')
      return { row, order, shipment, issue: 'Check delivery status' };
    if (ledger.payouts.has(id))
      return { row, order, shipment, issue: 'Already recorded' };
    const payout: Payout = {
      ...source,
      ...row,
      tracking: shipment.tracking,
      orderId: id,
      booking: shipment.booking,
      outcome: order.statusEventId,
      accepted: false,
      status: order.status,
    };
    return {
      row,
      order,
      shipment,
      payout,
      expected: expectedPayout(shipment, order.status),
      issue: payoutIssue(shipment, payout),
    };
  });
}
export function claimMessage(s: Shipment, p: Payout) {
  const expected = expectedPayout(s, p.status);
  return (
    'Please check ' +
    s.carrier +
    ' consignment ' +
    s.tracking +
    ' in payout ' +
    p.reference +
    ' dated ' +
    p.day +
    '. ' +
    (p.status === 'returned'
      ? 'The parcel was returned. '
      : 'Cash due on delivery was ' + formatMoney(s.cod, 'BDT') + '. ') +
    (expected === null
      ? 'Please confirm your fee. '
      : 'We expected ' +
        formatMoney(expected, 'BDT') +
        ' after the quoted fee of ' +
        formatMoney(s.fee!, 'BDT') +
        '. ') +
    'The statement shows ' +
    formatMoney(p.net, 'BDT') +
    ' paid out.' +
    (p.fee === null ? '' : ' Stated fee ' + formatMoney(p.fee, 'BDT') + '.') +
    (p.gross === null
      ? ''
      : ' Stated collection ' + formatMoney(p.gross, 'BDT') + '.') +
    ' Please explain the difference and correct any error.'
  );
}

// Statements are review records only. The payment and sale commands remain
// separate. Original order notes are kept when a review is withdrawn.
const heading = 'Mise payout · ';
const display = (amount: number | null) =>
  amount === null
    ? 'n/a'
    : (amount < 0 ? '-' : '') + moneyInputValue(Math.abs(amount), 'BDT');
export function payoutNote(p: Payout) {
  return (
    heading +
    [p.carrier, p.reference, p.day, p.tracking, p.status].join(' · ') +
    '\nBDT · Net ' +
    display(p.net) +
    ' · Fee ' +
    display(p.fee) +
    ' · Collected ' +
    display(p.gross) +
    '\nBooking ' +
    p.booking +
    ' · Outcome ' +
    p.outcome
  );
}
export function readPayouts(
  notes: OrderNote[],
  shipments: Map<string, Shipment>,
  outletId: string,
  orders: Order[],
) {
  const byId = new Map(orders.map((o) => [o.id, o]));
  const results = new Map<string, Payout>();
  const records = notes
    .filter((n) => n.outletId === outletId && n.text.startsWith(heading))
    .sort((a, b) => a.revision - b.revision);
  for (const n of records) {
    const s = shipments.get(n.orderId),
      order = byId.get(n.orderId);
    if (!s || !order || order.outletId !== outletId) continue;
    const previous = results.get(n.orderId);
    if (previous) {
      if (n.text === payoutAction(previous, 'accept'))
        results.set(n.orderId, { ...previous, accepted: true });
      if (n.text === payoutAction(previous, 'withdraw'))
        results.delete(n.orderId);
      continue;
    }
    try {
      const [title, values, booking] = n.text.split('\n'),
        [, carrier, reference, day, tracking, status] = title.split(' · ');
      const match =
        /^BDT · Net (-?[\d.]+) · Fee (n\/a|[\d.]+) · Collected (n\/a|[\d.]+)$/.exec(
          values,
        );
      if (
        !match ||
        carrier !== s.carrier ||
        tracking !== s.tracking ||
        booking !==
          'Booking ' + s.booking + ' · Outcome ' + order.statusEventId ||
        status !== order.status ||
        !(status === 'delivered' || status === 'returned')
      )
        continue;
      const p: Payout = {
        carrier: s.carrier,
        reference,
        day,
        tracking,
        status,
        booking: s.booking,
        outcome: order.statusEventId,
        orderId: n.orderId,
        net: taka(match[1], true),
        fee: match[2] === 'n/a' ? null : taka(match[2]),
        gross: match[3] === 'n/a' ? null : taka(match[3]),
        accepted: false,
      };
      checkStatement(p, '9999-12-31');
      if (n.text === payoutNote(p)) results.set(n.orderId, p);
    } catch {
      /* Unrelated free-form order notes have no effect. */
    }
  }
  return results;
}
export function payoutAction(p: Payout, choice: 'accept' | 'withdraw') {
  return (
    heading +
    (choice === 'accept' ? 'Accepted difference' : 'Withdrawn') +
    ' · ' +
    p.reference +
    ' · ' +
    p.tracking +
    ' · ' +
    p.day +
    '\nBooking ' +
    p.booking +
    ' · Outcome ' +
    p.outcome
  );
}
