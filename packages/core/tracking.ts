import type { Order } from './models';
import { trackingId, couriers, type Courier, type Shipment } from './parcels';
import { parseCarrierCsv } from './carrier-csv';
export const transitStatuses = [
  'with_courier',
  'delivered',
  'returning',
] as const;
export type Transit = (typeof transitStatuses)[number];
export type StatusMapping = {
  id: number;
  status: number;
  values: Map<string, Transit | 'ignore'>;
};
export type TrackingReview = {
  tracking: string;
  reported: string;
  order?: Order;
  booking?: string;
  steps: Transit[];
  reason: string;
};
export function trackingHeaders(file: string) {
  const [head, ...rows] = parseCarrierCsv(file);
  if (!rows.length || rows.length > 200)
    throw Error('Choose a status report with one to 200 parcels.');
  const index = (names: string[]) => {
    const hits = head.flatMap((h, i) =>
      names.includes(h.toLowerCase().replace(/[\s_.-]/g, '')) ? [i] : [],
    );
    return hits.length === 1 ? hits[0] : -1;
  };
  return {
    head,
    rows,
    id: index([
      'consignmentid',
      'parcelid',
      'trackingnumber',
      'trackingid',
      'trackingcode',
    ]),
    status: index([
      'status',
      'currentstatus',
      'deliverystatus',
      'parcelstatus',
    ]),
  };
}
export function statusValues(rows: string[][], column: number) {
  const values = [...new Set(rows.map((r) => r[column]?.trim() ?? ''))];
  if (
    values.length > 30 ||
    values.some((s) => !s || s.length > 80 || /[\r\n]/.test(s))
  )
    throw Error(
      'Select a status column with up to 30 distinct, non-empty labels.',
    );
  return values;
}
export function trackingReview(
  file: string,
  carrier: Courier,
  outletId: string,
  mapping: StatusMapping,
  orders: Order[],
  shipments: Map<string, Shipment>,
): TrackingReview[] {
  const { head, rows } = trackingHeaders(file);
  if (
    !couriers.includes(carrier) ||
    mapping.id === mapping.status ||
    [mapping.id, mapping.status].some(
      (i) => !Number.isInteger(i) || i < 0 || i >= head.length,
    )
  )
    throw Error('Check the courier, consignment ID and status columns.');
  const labels = statusValues(rows, mapping.status);
  if (
    labels.some((l) => {
      const value = mapping.values.get(l);
      return !value || (value !== 'ignore' && !transitStatuses.includes(value));
    })
  )
    throw Error('Choose a meaning or Skip for each courier label.');
  const byId = new Map<string, Order | null>();
  for (const order of orders) {
    const parcel = shipments.get(order.id);
    if (
      order.outletId !== outletId ||
      order.businessType !== 'online_shop' ||
      order.type !== 'delivery' ||
      !parcel ||
      parcel.carrier !== carrier
    )
      continue;
    const id = parcel.tracking.toUpperCase();
    byId.set(id, byId.has(id) ? null : order);
  }
  const seen = new Set<string>();
  return rows.map((cells) => {
    const tracking = trackingId(cells[mapping.id]),
      key = tracking.toUpperCase(),
      reported = cells[mapping.status].trim(),
      target = mapping.values.get(reported)!;
    if (seen.has(key))
      throw Error('Each consignment must appear once. Check ' + tracking + '.');
    seen.add(key);
    const base = { tracking, reported, steps: [] as Transit[] };
    if (target === 'ignore') return { ...base, reason: 'Skipped by you' };
    const order = byId.get(key);
    if (!order)
      return {
        ...base,
        reason: order === null ? 'Duplicate local ID' : 'No matching booking',
      };
    const line = { ...base, order, booking: shipments.get(order.id)!.booking };
    if (order.status === target)
      return { ...line, reason: 'Already up to date' };
    if (order.status !== 'booked' && order.status !== 'with_courier')
      return { ...line, reason: 'Check in Orders' };
    const steps: Transit[] =
      order.status === 'booked' && target !== 'with_courier'
        ? ['with_courier', target]
        : [target];
    return { ...line, steps, reason: '' };
  });
}
