import { parseMoney } from './money.ts';

export type OrderPortal = 'foodpanda' | 'pathao';
export type PortalTarget = { source: OrderPortal; url: string };
const selectorFields = [
  'signedOut',
  'board',
  'empty',
  'order',
  'id',
  'customer',
  'status',
  'total',
  'item',
  'name',
  'quantity',
  'lineTotal',
] as const;
export type PortalSelectors = Record<(typeof selectorFields)[number], string>;
export type PortalRecipe = PortalTarget & {
  v: 1;
  revision: number;
  parser: 'bdt-order-v1';
  selectors: PortalSelectors;
};
export interface PortalOrder {
  source: OrderPortal;
  orderId: string;
  customer: string;
  status: string;
  currency: 'BDT';
  items: { name: string; quantity: number; lineTotal: number }[];
  total: number;
  // Delivery, fees or discounts must be checked against the original order.
  difference: number;
}
export interface PortalOrderText {
  id: string;
  customer: string;
  status: string;
  total: string;
  items: { name: string; quantity: string; lineTotal: string }[];
}

const invalid = () =>
  Error('Check the portal layout and review orders by hand.');
function exact(
  value: unknown,
  keys: readonly string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((k) => Object.hasOwn(value, k))
  )
    throw invalid();
}

// A recipe cannot move a reader to a different host or an unrelated page.
// Only explicit HTTPS board addresses chosen by the installation are read.
export function portalTarget(input: unknown): PortalTarget {
  exact(input, ['source', 'url']);
  const { source, url } = input;
  if (
    (source !== 'foodpanda' && source !== 'pathao') ||
    typeof url !== 'string' ||
    url.length > 1024
  )
    throw invalid();
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    throw invalid();
  }
  if (
    target.protocol !== 'https:' ||
    target.username ||
    target.password ||
    target.origin + target.pathname !== url ||
    !/^\/[a-zA-Z0-9_/-]*$/.test(target.pathname)
  )
    throw invalid();
  return { source, url };
}

// Keep remote recipes declarative. No script, URL templates, regular
// expressions, attribute values or generic page-text selectors are accepted.
export function parsePortalRecipe(
  value: unknown,
  target: PortalTarget,
  current?: PortalRecipe,
): PortalRecipe {
  const approved = portalTarget(target);
  exact(value, ['v', 'source', 'url', 'parser', 'revision', 'selectors']);
  if (
    value.v !== 1 ||
    value.source !== approved.source ||
    value.url !== approved.url ||
    value.parser !== 'bdt-order-v1' ||
    typeof value.revision !== 'number' ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1
  )
    throw invalid();
  const fields = value.selectors;
  exact(fields, selectorFields);
  const selectors = {} as PortalSelectors;
  const seen = new Set<string>();
  for (const key of selectorFields) {
    const selector = fields[key];
    if (
      typeof selector !== 'string' ||
      selector.length > 128 ||
      seen.has(selector) ||
      !/^(?:[.#][A-Za-z_][\w-]*|\[data-[a-z][a-z0-9-]*\])$/.test(selector)
    )
      throw invalid();
    selectors[key] = selector;
    seen.add(selector);
  }
  if (
    current &&
    (current.source !== approved.source ||
      current.url !== approved.url ||
      value.revision < current.revision ||
      (value.revision === current.revision &&
        selectorFields.some((k) => current.selectors[k] !== selectors[k])))
  )
    throw invalid();
  return {
    v: 1,
    ...approved,
    parser: 'bdt-order-v1',
    revision: value.revision,
    selectors,
  };
}

function label(value: string, limit: number) {
  if (
    typeof value !== 'string' ||
    value.length > limit * 4 ||
    /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value.replace(/[\t\n\r]/g, ''))
  )
    throw invalid();
  const clean = value.trim().replace(/\s+/gu, ' ');
  if (!clean || clean.length > limit) throw invalid();
  return clean;
}
function amount(value: string) {
  const text = label(value, 40).replace(/^Tk\.?\s*/i, '');
  if (text.endsWith('.')) throw invalid();
  const minor = parseMoney(text, 'BDT');
  if (minor === null) throw invalid();
  return minor;
}
export function portalOrder(
  source: OrderPortal,
  row: PortalOrderText,
): PortalOrder {
  if (source !== 'foodpanda' && source !== 'pathao') throw invalid();
  const orderId = label(row.id, 82).replace(/^#\s?/, '');
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(orderId) ||
    !Array.isArray(row.items) ||
    !row.items.length ||
    row.items.length > 100
  )
    throw invalid();
  const total = amount(row.total);
  let subtotal = 0;
  const items = row.items.map((item) => {
    const count = label(item.quantity, 12).replace(/[০-৯]/g, (d) =>
      String(d.charCodeAt(0) - 0x09e6),
    );
    const digits =
      /^(?:[x×]\s*([1-9]\d{0,3})|([1-9]\d{0,3})(?:\s*[x×])?)$/i.exec(count);
    if (!digits) throw invalid();
    const quantity = Number(digits[1] ?? digits[2]);
    const lineTotal = amount(item.lineTotal);
    subtotal += lineTotal;
    if (!Number.isSafeInteger(subtotal)) throw invalid();
    return { name: label(item.name, 160), quantity, lineTotal };
  });
  return {
    source,
    orderId,
    customer: label(row.customer, 120),
    status: label(row.status, 64),
    currency: 'BDT',
    items,
    total,
    difference: total - subtotal,
  };
}
