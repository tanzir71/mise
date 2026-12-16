import { carrierCsv, parseCarrierCsv } from './carrier-csv';
import { couriers, trackingId, type Courier } from './parcels';

export const recipeNames = {
  'Pathao Courier': {
    domain: 'merchant.pathao.com',
    invoice: ['merchantorderid', 'merchantinvoiceid'],
    tracking: ['consignmentid', 'consignmentnumber'],
  },
  Steadfast: {
    domain: 'steadfast.com.bd',
    invoice: ['invoice', 'invoiceid'],
    tracking: ['consignmentid', 'trackingcode'],
  },
  RedX: {
    domain: 'redx.com.bd',
    invoice: ['merchantinvoiceid', 'merchantinvoice', 'invoiceid'],
    tracking: ['trackingid', 'parcelid'],
  },
} as const;
export type ReturnRow = { invoice: string; tracking: string };
export type FormJob = {
  v: 1;
  carrier: Courier;
  url: string;
  mode: 'fill' | 'read';
  columns: string[];
  values: string[][];
  invoices: string[];
  invoiceLabels: string[];
  trackingLabels: string[];
};
export function merchantPage(carrier: Courier, input: string) {
  const url = new URL(input);
  const domain = recipeNames[carrier]?.domain;
  if (
    !domain ||
    url.protocol !== 'https:' ||
    url.port ||
    url.password ||
    url.username ||
    url.href !== input ||
    url.search ||
    url.hash ||
    url.href.includes('?') ||
    url.href.includes('#') ||
    url.pathname === '/' ||
    url.href.length > 400 ||
    ![
      domain,
      'www.' + domain,
      'merchant.' + domain,
      'panel.' + domain,
      'app.' + domain,
    ].includes(url.hostname)
  )
    throw Error(
      'Choose the exact HTTPS page in your courier account, without sign-in codes or query parameters.',
    );
  return url.href;
}
const title = (s: string) => s.toLowerCase().replace(/[\s#_.()/\[\]*-]+/g, '');
export function courierJob(
  carrier: Courier,
  input: string,
  mode: FormJob['mode'],
  raw: string,
): FormJob {
  const url = merchantPage(carrier, input),
    [head, ...rows] = parseCarrierCsv(raw);
  const recipe = recipeNames[carrier];
  const invoiceLabels = [
    ...new Set([
      ...recipe.invoice,
      'invoice',
      'invoiceid',
      'invoiceno',
      'orderid',
      'ordernumber',
      'merchantorderid',
      'merchantinvoiceid',
    ]),
  ];
  const trackingLabels = [
    ...new Set([
      ...recipe.tracking,
      'consignmentid',
      'trackingid',
      'consignmentno',
      'trackingnumber',
    ]),
  ];
  const columns = head.map(title);
  const index = columns.findIndex((h) => invoiceLabels.includes(h));
  if (
    !rows.length ||
    rows.length > 500 ||
    index < 0 ||
    columns.some((h) => !h) ||
    new Set(columns).size !== columns.length ||
    columns.filter((h) => invoiceLabels.includes(h)).length !== 1
  )
    throw Error('Check the invoice column and choose between 1 and 500 rows.');
  const invoices = rows.map((r) => r[index]);
  if (
    new Set(invoices).size !== invoices.length ||
    invoices.some((id) => !id || id.length > 80 || id.trim() !== id)
  )
    throw Error('Use a distinct invoice for each parcel.');
  carrierCsv([head, ...rows]);
  if (
    columns.some((h) =>
      /password|passcode|otp|secret|auth|token|login|captcha|credential|apikey|pin$/.test(
        h,
      ),
    )
  )
    throw Error(
      'Choose only delivery fields. Never fill sign-in or payment credentials.',
    );
  return {
    v: 1,
    url,
    carrier,
    mode,
    columns,
    values: mode === 'fill' ? rows : [],
    invoices,
    invoiceLabels,
    trackingLabels,
  };
}
export function resultsFile(carrier: Courier, rows: ReturnRow[]) {
  if (!couriers.includes(carrier)) throw Error('Choose a courier.');
  const text = carrierCsv([
    ['Courier', 'Invoice', 'Consignment ID'],
    ...rows.map((r) => [carrier, r.invoice, trackingId(r.tracking)]),
  ]);
  reviewConsignments(
    carrier,
    rows.map((r) => r.invoice),
    text,
  );
  return text;
}
export function reviewConsignments(
  carrier: Courier,
  invoices: string[],
  raw: string,
) {
  const [heading, ...rows] = parseCarrierCsv(raw);
  const expected = new Set(invoices),
    seen = new Set<string>(),
    ids = new Set<string>();
  if (
    heading.join('|') !== 'Courier|Invoice|Consignment ID' ||
    heading.length !== 3 ||
    !rows.length ||
    rows.length > 500 ||
    expected.size !== invoices.length
  )
    throw Error('Choose the consignment CSV for this set of orders.');
  const matches = new Map<string, string>();
  for (const [service, invoice, value] of rows) {
    const id = trackingId(value);
    if (
      service !== carrier ||
      !expected.has(invoice) ||
      seen.has(invoice) ||
      ids.has(id.toUpperCase())
    )
      throw Error(
        'Check the carrier, invoice numbers and duplicate consignment IDs.',
      );
    seen.add(invoice);
    ids.add(id.toUpperCase());
    matches.set(invoice, id);
  }
  return matches;
}
