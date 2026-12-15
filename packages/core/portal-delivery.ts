import { isDeviceId } from './device-access.ts';
import { moneyInputValue } from './money.ts';
import {
  portalOrder,
  type PortalOrder,
  type OrderPortal,
} from './portal-recipe.ts';

const invalid = () =>
  Error('Check these orders on the portal before trying again.');
function fields(
  v: unknown,
  keys: string,
): asserts v is Record<string, unknown> {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).sort().join(',') !== keys.split(',').sort().join(',')
  )
    throw invalid();
}
function label(v: unknown) {
  if (typeof v !== 'string' || /[\ud800-\udfff]/u.test(v)) throw invalid();
  return v;
}
function money(v: unknown) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0)
    throw invalid();
  return moneyInputValue(v, 'BDT');
}
function parseOrder(value: unknown, source: OrderPortal) {
  fields(
    value,
    'source,orderId,customer,status,currency,items,total,difference',
  );
  if (
    value.source !== source ||
    value.currency !== 'BDT' ||
    !Array.isArray(value.items) ||
    value.items.length > 100
  )
    throw invalid();
  const order = portalOrder(source, {
    id: label(value.orderId),
    customer: label(value.customer),
    status: label(value.status),
    total: money(value.total),
    items: value.items.map((item) => {
      fields(item, 'name,quantity,lineTotal');
      if (
        typeof item.quantity !== 'number' ||
        !Number.isSafeInteger(item.quantity)
      )
        throw invalid();
      return {
        name: label(item.name),
        quantity: String(item.quantity),
        lineTotal: money(item.lineTotal),
      };
    }),
  });
  if (
    order.orderId !== value.orderId ||
    order.customer !== value.customer ||
    order.status !== value.status ||
    order.difference !== value.difference ||
    order.items.some(
      (item, index) =>
        item.name !== (value.items as PortalOrder['items'])[index].name,
    )
  )
    throw invalid();
  return order;
}

export const portalBatchSize = 16;
export const portalBatchBytes = 128 * 1024;
export interface PortalBatch {
  v: 1;
  requestId: string;
  source: OrderPortal;
  revision: number;
  orders: PortalOrder[];
}
export function parsePortalBatch(value: unknown): PortalBatch {
  fields(value, 'v,requestId,source,revision,orders');
  const { requestId, source, revision, orders } = value;
  if (
    value.v !== 1 ||
    !isDeviceId(requestId) ||
    (source !== 'foodpanda' && source !== 'pathao') ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Array.isArray(orders) ||
    orders.length > portalBatchSize
  )
    throw invalid();
  const rows = orders.map((order) => parseOrder(order, source));
  if (new Set(rows.map((row) => row.orderId)).size !== rows.length)
    throw invalid();
  return { v: 1, requestId, source, revision, orders: rows };
}

// Use encoded byte lengths so Bangla orders also fit the server's body limit.
export function portalBatches(input: PortalBatch): PortalBatch[] {
  if (!input.orders.length) return [parsePortalBatch(input)];
  const batches: PortalBatch[] = [];
  const bytes = (batch: PortalBatch) =>
    new TextEncoder().encode(JSON.stringify(batch)).byteLength;
  let next = { ...input, orders: [] as PortalOrder[] };
  for (const order of input.orders) {
    if (
      next.orders.length === portalBatchSize ||
      bytes({ ...next, orders: [...next.orders, order] }) > portalBatchBytes
    ) {
      if (!next.orders.length) throw invalid();
      batches.push(parsePortalBatch(next));
      next = { ...input, orders: [] };
    }
    next.orders.push(order);
    if (next.orders.length === 1 && bytes(next) > portalBatchBytes)
      throw invalid();
  }
  if (next.orders.length) batches.push(parsePortalBatch(next));
  return batches;
}

export interface PortalDelivery {
  orderId: string;
  captureId: string;
  queueId: string;
  number: string;
  state: 'created' | 'existing' | 'changed';
}
export function parsePortalReceipt(
  value: unknown,
  batch: PortalBatch,
  deviceId?: string,
) {
  fields(value, 'v,deviceId,requestId,revision,source,results');
  if (
    value.v !== 1 ||
    !isDeviceId(value.deviceId) ||
    (deviceId !== undefined && deviceId !== value.deviceId) ||
    value.requestId !== batch.requestId ||
    value.source !== batch.source ||
    value.revision !== batch.revision ||
    !Array.isArray(value.results) ||
    value.results.length !== batch.orders.length
  )
    throw invalid();
  const ids = new Set<string>(),
    numbers = new Set<string>();
  const results = value.results.map((row, index): PortalDelivery => {
    fields(row, 'orderId,captureId,queueId,number,state');
    const { orderId, captureId, queueId, number, state } = row;
    if (
      orderId !== batch.orders[index].orderId ||
      !isDeviceId(captureId) ||
      !isDeviceId(queueId) ||
      captureId === queueId ||
      ids.has(captureId) ||
      ids.has(queueId) ||
      typeof number !== 'string' ||
      !/^A-\d{4,16}$/.test(number) ||
      numbers.has(number) ||
      (state !== 'created' && state !== 'existing' && state !== 'changed')
    )
      throw invalid();
    ids.add(captureId);
    ids.add(queueId);
    numbers.add(number);
    return { orderId, captureId, queueId, number, state };
  });
  return {
    v: 1 as const,
    deviceId: value.deviceId,
    requestId: batch.requestId,
    source: batch.source,
    revision: batch.revision,
    results,
  };
}
