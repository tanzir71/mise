import type { Item, Order, StockItem } from './models';
import {
  stockAtoms,
  stockNumber,
  stockNameKey,
  stockUnit,
} from './stock-quantity';
import { parseMoney } from './money';

export type VariantInput = {
  product: string;
  colour: string;
  size: string;
  price: string;
  category: string;
  opening: number;
  low: number;
};
export type Variant = {
  stock: StockItem;
  item: Item;
  product: string;
  colour: string;
  size: string;
  held: number;
  available: number;
};
export const marker = 'Mise variant ';
export const variantAlias = (itemId: string) => marker + itemId;
export function variantId(stock: Pick<StockItem, 'aliases'>) {
  const ref = stock.aliases.find((a) => a.startsWith(marker));
  const id = ref?.slice(marker.length);
  return id && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(id) ? id : undefined;
}
export function variantDetails(input: VariantInput, currency: string) {
  const clean = (s: string) => s.trim().replace(/ +/g, ' ');
  const product = clean(input.product),
    colour = clean(input.colour),
    size = clean(input.size),
    category = clean(input.category) || 'Products';
  const price = parseMoney(input.price, currency);
  if (
    !product ||
    (!colour && !size) ||
    [product, colour, size, category].some(
      (t) => t.length > 60 || /[·\r\n]/.test(t),
    )
  )
    throw Error(
      'Enter a product name and a colour or size. Keep each field within 60 characters and omit middle dots.',
    );
  const name = [product, colour || 'Any colour', size || 'One size'].join(
    ' · ',
  );
  if (name.length > 120)
    throw Error(
      'Shorten the product, colour or size to fit 120 characters together.',
    );
  if (
    price === null ||
    ![input.opening, input.low].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    throw Error(
      'Check the unit price, opening count and low stock level. Counts must be whole pieces.',
    );
  return { name, category, price, product, colour, size };
}
export const isHeld = (o: Order) =>
  o.businessType === 'online_shop' &&
  ['confirmed', 'packed', 'booked'].includes(o.status);
export const leavesShop = (o: Order) =>
  o.businessType === 'online_shop' &&
  (o.status === 'with_courier' ||
    (o.status === 'delivered' && o.type !== 'delivery'));
export function requirements(orders: Order[], outletId: string) {
  const amounts = new Map<string, bigint>();
  for (const o of orders)
    if (o.outletId === outletId && o.businessType === 'online_shop')
      for (const l of o.lines) {
        if (l.itemId && !l.unavailable)
          amounts.set(
            l.itemId,
            (amounts.get(l.itemId) ?? 0n) + stockAtoms(l.qty),
          );
      }
  return amounts;
}
export function variantStock(outletId: string, stocks: StockItem[]) {
  const mapping = new Map<string, StockItem>();
  for (const stock of stocks) {
    const id = variantId(stock);
    if (!id || stock.outletId !== outletId) continue;
    if (mapping.has(id) || stockUnit(stock.unit) !== 'pcs')
      throw Error(
        'Check the variant stock links. Each product option needs one stock record in pieces.',
      );
    mapping.set(id, stock);
  }
  return mapping;
}
const sizes = [
  'xxxs',
  'xxs',
  'xs',
  's',
  'm',
  'l',
  'xl',
  'xxl',
  'xxxl',
  '4xl',
  '5xl',
  '6xl',
];
function sizeRank(value: string) {
  const rank = sizes.indexOf(stockNameKey(value));
  return rank < 0 ? sizes.length : rank;
}
export function variants(
  outletId: string,
  stocks: StockItem[],
  catalogue: Item[],
  orders: Order[],
) {
  const held = requirements(orders.filter(isHeld), outletId);
  const items = new Map(
    catalogue.filter((i) => i.outletId === outletId).map((i) => [i.id, i]),
  );
  const results: Variant[] = [];
  for (const [id, stock] of variantStock(outletId, stocks)) {
    const item = items.get(id);
    if (!item || stock.archivedAt !== undefined) continue;
    const [product, colour = '', size = ''] = stock.name.split(' · ');
    const reserved = held.get(id) ?? 0n;
    results.push({
      stock,
      item,
      product,
      colour,
      size,
      held: stockNumber(reserved),
      available: stockNumber(stockAtoms(stock.onHand) - reserved, true),
    });
  }
  return results.sort(
    (a, b) =>
      stockNameKey(a.product).localeCompare(stockNameKey(b.product)) ||
      stockNameKey(a.colour).localeCompare(stockNameKey(b.colour)) ||
      sizeRank(a.size) - sizeRank(b.size) ||
      a.size.localeCompare(b.size, 'en', { numeric: true }),
  );
}
export function variantRequirements(
  after: Order,
  stocks: StockItem[],
  others: Order[],
) {
  const reserved = requirements(
    others.filter((o) => o.id !== after.id && isHeld(o)),
    after.outletId,
  );
  const selected = requirements([after], after.outletId);
  const changes = [];
  for (const [itemId, stock] of variantStock(after.outletId, stocks)) {
    const qty = selected.get(itemId);
    if (!qty) continue;
    if (qty % 1000n !== 0n || stock.archivedAt !== undefined)
      throw Error('Use whole pieces of an active variant.');
    if (stockAtoms(stock.onHand) - (reserved.get(itemId) ?? 0n) < qty)
      throw Error(
        'Not enough ' +
          stock.name +
          ' available. Review held orders or count stock.',
      );
    changes.push({ stock, quantity: stockNumber(qty) });
  }
  return changes;
}
