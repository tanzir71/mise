import { commerceRecord } from './commerce-records';
import type { MiseDatabase } from './db';
import {
  isHeld,
  leavesShop,
  variantAlias,
  variantId,
  variantDetails,
  requirements,
  variantStock,
  variantRequirements,
  variants,
  type VariantInput,
} from '@mise/core/variants';
import type { Order } from '@mise/core/models';
import { stockAtoms, stockNameKey, stockUnit } from '@mise/core/stock-quantity';
import { activeStockMoves } from '@mise/core/stock';

export async function readVariants(db: MiseDatabase, outletId: string) {
  return db.transaction('r', [db.stockItems, db.items, db.orders], async () => {
    const [stock, catalogue, orders] = await Promise.all([
      db.stockItems.where('outletId').equals(outletId).toArray(),
      db.items.where('outletId').equals(outletId).toArray(),
      db.orders.where('outletId').equals(outletId).filter(isHeld).toArray(),
    ]);
    return { outletId, variants: variants(outletId, stock, catalogue, orders) };
  });
}
export async function addVariant(
  db: MiseDatabase,
  outletId: string,
  input: VariantInput,
) {
  input = structuredClone(input);
  return db.transaction('rw', db.tables, async () => {
    const setup = await db.setup();
    if (
      !setup ||
      setup.outlet.id !== outletId ||
      setup.business.businessType !== 'online_shop' ||
      !['owner', 'manager'].includes(setup.owner.role)
    )
      throw Error('Open Products as the shop owner or manager.');
    const { name, category, price } = variantDetails(
      input,
      setup.outlet.currency,
    );
    const found = await db.items
      .where('outletId')
      .equals(outletId)
      .filter((i) => stockNameKey(i.name) === stockNameKey(name))
      .first();
    if (found) throw Error('That product, colour and size already exist.');
    const item = await db.saveItem({
      name,
      nameLocal: '',
      category,
      price,
      unit: 'pc',
      available: true,
      oftenBought: false,
    });
    const stock = await db.saveStockItem({
      name,
      category,
      unit: 'pcs',
      onHand: input.opening,
      target: Math.max(input.opening, input.low),
      lowAt: input.low,
      packSize: 1,
      aliases: [variantAlias(item.id)],
    });
    return { item, stock };
  });
}
export const movement = (order: Order) =>
  'Mise dispatch · ' +
  order.number +
  ' · ' +
  order.id +
  ' · ' +
  order.statusEventId;
export async function changeVariantHold(
  db: MiseDatabase,
  before: Order | undefined,
  after: Order,
  undo = false,
) {
  if (after.businessType !== 'online_shop') return;
  const outlet = after.outletId;
  const dispatch = !!before && isHeld(before) && leavesShop(after);
  const reverse = !!before && undo && leavesShop(before) && isHeld(after);
  if (!dispatch && !reverse && !isHeld(after)) return;
  const stocks = await db.stockItems
    .where('outletId')
    .equals(outlet)
    .filter((i) => !!variantId(i))
    .toArray();
  if (!stocks.length && !reverse) return;
  if (reverse) {
    const moves = await db.stockMoves
      .where('outletId')
      .equals(outlet)
      .toArray();
    const outgoing = activeStockMoves(moves).filter(
      (m) => m.reason === 'used' && m.note === movement(before),
    );
    const quantities = requirements([before],outlet);
    const expected = new Map<string,bigint>();
    for (const [id,stock] of variantStock(outlet,stocks)) {
      const qty = quantities.get(id);
      if (qty) expected.set(stock.id, qty);
    }
    // A partially restored dispatch cannot release just some of its sizes.
    for (const move of outgoing) {
      if (stockUnit(move.unit) !== 'pcs' || expected.get(move.stockItemId) !== -stockAtoms(move.delta,true))
        throw Error('Review the original dispatch and its stock movements.');
      expected.delete(move.stockItemId);
    }
    if (expected.size) throw Error('Review the original dispatch and its stock movements.');
    for (const move of outgoing) {
      const stock = stocks.find((i) => i.id === move.stockItemId);
      if (!stock)
        throw Error('Restore the original variant before undoing dispatch.');
      const restored = await db.undoStockMove(move.id, stock.revision, before, commerceRecord);
      stock.onHand = restored.onHand;
    }
  }
  const held = await db.orders
    .where('outletId')
    .equals(outlet)
    .filter(isHeld)
    .toArray();
  const selected = variantRequirements(after, stocks, held);
  if (dispatch && selected.length) {
    await db.applyStockBatch(
      selected.map(({ stock, quantity }) => ({
        id: stock.id,
        revision: stock.revision,
        quantity,
        reason: 'used',
        note: movement(after),
      })),
      false,
      commerceRecord,
    );
  }
}

export async function protectVariantItem(
  db: MiseDatabase,
  outlet: string,
  itemId: string,
  edit?: { name: string; unit: string },
) {
  const stock = await db.stockItems
    .where('outletId')
    .equals(outlet)
    .filter((i) => variantId(i) === itemId)
    .first();
  if (!stock) return;
  if (!edit)
    throw Error(
      'Keep this product option for stock history. Mark it unavailable in Catalogue instead.',
    );
  if (edit.name.trim() !== stock.name || edit.unit.trim() !== 'pc')
    throw Error(
      'Keep the original option and piece unit for order history. Add a new product option for another size or colour.',
    );
}
export async function checkVariantArchive(
  db: MiseDatabase,
  stock: import('@mise/core/models').StockItem,
) {
  const id = variantId(stock);
  if (!id) return;
  const linked = await db.orders
    .where('outletId')
    .equals(stock.outletId)
    .filter(
      (o) =>
        (isHeld(o) ||
          o.status === 'with_courier' ||
          o.status === 'returning') &&
        o.lines.some((l) => l.itemId === id && !l.unavailable),
    )
    .first();
  if (linked)
    throw Error(
      'This option is still linked to an active order. Complete it before archiving stock.',
    );
  const item = await db.items.get(id);
  if (item?.available)
    throw Error(
      'Mark this option unavailable in Catalogue before archiving stock.',
    );
}
