import { expect, test } from 'vitest';
import {
  buyerHistory,
  isCod,
  orderRequest,
  shopOrderCsv,
  shopStage,
} from '../packages/core/shop-dispatch';
import { flagEnabled } from '../packages/core/flags';
import type { Order, OrderStatus } from '../packages/core/models';
import { orderFixture } from './order-fixture';

const {
  context: { setup },
  order,
} = orderFixture('online_shop');
const row = (
  sequence: number,
  status: OrderStatus = 'to_confirm',
  extra: Partial<Order> = {},
): Order => ({
  ...order,
  sequence,
  status,
  id: 'order-' + sequence,
  number: 'A-' + sequence,
  type: 'delivery',
  ...extra,
});
const find = (rows: Order[]) => buyerHistory(rows, setup.outlet.id);
test('keeps dispatch opt-in, apart from cancelled and other businesses’ orders', () => {
  expect(flagEnabled('shopDispatch')).toBe(false);
  expect(flagEnabled('shopDispatch', '?flags=shopDispatch')).toBe(true);
  expect(shopStage(row(1, 'cancelled'))).toBeUndefined();
  expect(
    shopStage(row(2, 'confirmed', { businessType: 'restaurant' })),
  ).toBeUndefined();
  expect(
    [
      'new',
      'to_confirm',
      'confirmed',
      'packed',
      'booked',
      'with_courier',
      'delivered',
      'returning',
      'returned',
    ].map((s) => shopStage(row(1, s as OrderStatus))),
  ).toEqual([
    'new',
    'confirm',
    'pack',
    'ship',
    'booked',
    'transit',
    'delivered',
    'returning',
    'returned',
  ]);
});
test('uses only previous completed delivery outcomes and shows the recent return ratio', () => {
  const report = find([
    row(8, 'returned'),
    row(3, 'delivered'),
    row(1, 'returned'),
    row(4, 'returned'),
    row(5, 'returned'),
    row(2, 'delivered'),
    row(6, 'returning'),
  ]);
  expect(report(row(7))).toEqual({
    total: 5,
    prior: 3,
    recent: 3,
    returned: 2,
    flag: true,
  });
  expect(report(row(4))).toEqual({
    total: 3,
    prior: 1,
    recent: 3,
    returned: 1,
    flag: false,
  });
  expect(report(row(1))).toEqual({
    total: 0,
    prior: 0,
    recent: 0,
    returned: 0,
    flag: false,
  });
  expect(report(row(7, 'to_confirm', { type: 'pickup' })).flag).toBe(false);
  expect(
    report(
      row(7, 'to_confirm', { payment: { method: 'cash', status: 'paid' } }),
    ).flag,
  ).toBe(false);
});
test('uses saved identity first, with exact phone fallback for guests and no cross-outlet history', () => {
  const customer = { ...order.customer, id: 'saved' },
    buyer = { customer };
  const report = find([
    row(1, 'returned', buyer),
    row(2, 'returned', { customer: { ...customer, id: 'other' } }),
    row(3, 'returned', { ...buyer, outletId: 'different' }),
    row(4, 'returned', { ...buyer, type: 'pickup' }),
    row(5, 'returned', { ...buyer, businessType: 'corner_shop' }),
    row(6, 'returned', { customer: { name: customer.name } }),
  ]);
  expect(report(row(7, 'to_confirm', buyer)).total).toBe(1);
  expect(report(row(7)).total).toBe(2);
  expect(
    report(row(7, 'to_confirm', { customer: { name: customer.name } })).total,
  ).toBe(0);
  expect(report(row(7, 'to_confirm', { outletId: 'different' })).total).toBe(0);
  expect(
    report(
      row(7, 'to_confirm', { customer: { ...customer, phone: undefined } }),
    ).total,
  ).toBe(1);
});
test('scopes confirmations to the priced order and saved customer languages', () => {
  const target = row(3);
  expect(isCod(target)).toBe(true);
  expect(orderRequest(target, setup)).toContain('YES');
  expect(orderRequest(target, setup)).toContain('নিশ্চিত');
  expect(
    orderRequest(target, {
      ...setup,
      business: { ...setup.business, languages: ['bn'] },
    }),
  ).not.toContain('YES');
  expect(
    orderRequest(target, {
      ...setup,
      business: { ...setup.business, languages: ['en'] },
    }),
  ).not.toContain('নিশ্চিত');
  for (const o of [
    row(1, 'packed'),
    { ...target, total: null },
    { ...target, outletId: 'other' },
    { ...target, currency: 'INR' },
  ])
    expect(() => orderRequest(o, setup)).toThrow(/current order/);
  expect(target.payment.status).toBe('pending');
});
test('prepares an exact bKash request without assuming payment or the receiving number', () => {
  const target = row(3),
    phone = '01711222482',
    choice = { amount: '24.55', phone };
  const message = orderRequest(target, setup, choice);
  expect(message).toContain(phone);
  expect(message).toContain('24.55');
  expect(message).toContain('ট্রানজ্যাকশন');
  expect(orderRequest(target, setup)).not.toContain(phone);
  for (const amount of ['0', '25.01', '0.005', '-5', '1e2'])
    expect(() => orderRequest(target, setup, { amount, phone })).toThrow(
      /advance/,
    );
  for (const bad of ['', target.customer.phone!, '+12025550127', '016'])
    expect(() =>
      orderRequest(target, setup, { ...choice, phone: bad }),
    ).toThrow(/receiving/);
  expect(() =>
    orderRequest({ ...target, type: 'pickup' }, setup, choice),
  ).toThrow(/cash-on-delivery/);
  expect(() =>
    orderRequest(
      target,
      { ...setup, business: { ...setup.business, marketCode: 'IN' } },
      choice,
    ),
  ).toThrow(/Bangladesh/);
  expect(target).toEqual(row(3));
});
test('exports a single outlet with explicit quoting and neutralizes spreadsheet formulas', () => {
  const o = row(1, 'to_confirm', {
    customer: { name: '  =1+1', phone: '+8801711222482' },
    address: '"A", House 3\nRoad 1',
  });
  const masked = shopOrderCsv([o], setup.outlet.id);
  expect(masked).not.toContain('88017');
  expect(masked).not.toContain('House 3');
  const csv = shopOrderCsv([o], setup.outlet.id, true);
  expect(csv).toContain('"\'  =1+1"');
  expect(csv).toContain('"\'+8801711222482"');
  expect(csv).toContain('"""A"", House 3 Road 1"');
  expect(csv.split('\r\n')).toHaveLength(3);
  expect(() => shopOrderCsv([], setup.outlet.id)).toThrow();
  expect(() => shopOrderCsv([o], 'elsewhere')).toThrow();
  expect(() => shopOrderCsv([row(2, 'cancelled')], setup.outlet.id)).toThrow();
});
