import { parseMoney } from './money';

export const siteCurrencies = ['BDT', 'INR', 'IDR', 'KES', 'USD'] as const;
export type SiteCurrency = (typeof siteCurrencies)[number];
export type SitePath = [string, number][];
export type SiteLayout = {
  board: SitePath;
  card: string;
  fields: [SitePath, SitePath, SitePath];
};
export type SiteRecipe = {
  version: 1;
  board: string;
  label: string;
  currency: SiteCurrency;
  layout: SiteLayout;
  automatic: boolean;
};
export type SiteOrder = { id: string; name: string; total: number };
const invalid = () =>
  Error('Check the order page and point to the fields again.');
const plain = (x: unknown, keys: string[]) =>
  x !== null &&
  typeof x === 'object' &&
  !Array.isArray(x) &&
  Object.keys(x).length === keys.length &&
  keys.every((key) => Object.hasOwn(x, key));
export function siteBoard(value: string) {
  const url = new URL(value);
  // The only allowed query is a numbered results page on the exact board.
  if (
    value !== url.href ||
    value.length > 350 ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !/^\/(?:[a-zA-Z0-9_-]{1,40}\/){0,6}[a-zA-Z0-9_-]{1,48}\/?$/.test(
      url.pathname,
    ) ||
    !/(?:^|[-_/])(orders?|deliveries|bookings|dispatch|parcels)(?:[-_/]|$)/i.test(
      url.pathname,
    ) ||
    /login|sign[-_]?in|password|payment|checkout|secret|token|auth|account|billing|wallet|bank|profile/i.test(
      url.pathname,
    ) ||
    !/^(?:\?page=[1-9]\d{0,4})?$/.test(url.search) ||
    value !== url.origin + url.pathname + url.search
  )
    throw invalid();
  return url.origin + url.pathname;
}
function path(value: unknown): SitePath {
  if (!Array.isArray(value) || value.length < 1 || value.length > 16)
    throw invalid();
  return value.map((step) => {
    if (
      !Array.isArray(step) ||
      step.length !== 2 ||
      !tag(step[0]) ||
      !Number.isInteger(step[1]) ||
      step[1] < 0 ||
      step[1] > 200
    )
      throw invalid();
    return [step[0], step[1]];
  });
}
function tag(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^(?:div|main|section|article|aside|span|p|b|strong|small|em|i|h[1-6]|header|footer|time|ul|ol|li|table|tbody|tr|td|th|dl|dt|dd|bdi|label|data|mark|figure|figcaption|samp|code|output|address)$/.test(
      value,
    )
  );
}
export function siteLayout(value: SiteLayout): SiteLayout {
  if (
    !plain(value, ['board', 'card', 'fields']) ||
    !tag(value.card) ||
    !Array.isArray(value.fields) ||
    value.fields.length !== 3
  )
    throw invalid();
  const fields = value.fields.map(path) as SiteLayout['fields'];
  if (new Set(fields.map((f) => JSON.stringify(f))).size !== 3) throw invalid();
  return { card: value.card, board: path(value.board), fields };
}
export function siteRecipe(value: SiteRecipe): SiteRecipe {
  if (
    !plain(value, [
      'version',
      'board',
      'label',
      'currency',
      'layout',
      'automatic',
    ]) ||
    value.version !== 1 ||
    typeof value.board !== 'string' ||
    value.board !== siteBoard(value.board) ||
    typeof value.automatic !== 'boolean' ||
    !siteCurrencies.includes(value.currency) ||
    typeof value.label !== 'string' ||
    !value.label.trim() ||
    value.label.length > 50 ||
    /[\u0000-\u001f\u007f]/u.test(value.label)
  )
    throw invalid();
  return {
    version: 1,
    board: value.board,
    label: value.label.trim(),
    currency: value.currency,
    automatic: value.automatic,
    layout: siteLayout(value.layout),
  };
}
export function siteOrders(rows: unknown, currency: SiteCurrency): SiteOrder[] {
  if (
    !siteCurrencies.includes(currency) ||
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > 200
  )
    throw invalid();
  const seen = new Set<string>();
  return rows.map((row) => {
    if (
      !Array.isArray(row) ||
      row.length !== 3 ||
      row.some(
        (s) =>
          typeof s !== 'string' ||
          s.length > 100 ||
          /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s),
      )
    )
      throw invalid();
    const [number, name, amount] = row.map((s) => s.trim());
    const id = number.replace(
      /^(?:order(?:\s+(?:number|id|no\.?))?(?:\s*:\s*|\s+))?#?\s*/i,
      '',
    );
    const total = parseMoney(amount.replace(/^total\s*:?\s*/i, ''), currency);
    if (
      !/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,47}$/u.test(id) ||
      !/\p{N}/u.test(id) ||
      seen.has(id.toUpperCase()) ||
      !name ||
      name.length > 80 ||
      !/\p{L}/u.test(name) ||
      /[<>@]/.test(name) ||
      total === null ||
      total <= 0
    )
      throw invalid();
    seen.add(id.toUpperCase());
    return { id, name, total };
  });
}
export type SiteTrial = { documents: string[]; numbers: string[] };
export function reviewSample(
  previous: SiteTrial,
  documentId: string,
  orders: SiteOrder[],
): SiteTrial {
  const numbers = new Set(previous.numbers);
  if (
    !documentId ||
    previous.documents.includes(documentId) ||
    previous.documents.length >= 3 ||
    !orders.some((o) => !numbers.has(o.id.toUpperCase()))
  )
    throw Error('Open another sample page with at least one different order.');
  for (const row of orders) numbers.add(row.id.toUpperCase());
  return {
    documents: [...previous.documents, documentId],
    numbers: [...numbers],
  };
}
