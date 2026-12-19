import { expect, test } from 'vitest';
import { shopDate } from '../apps/web/src/shop-dates';
import { formatMoney } from '../packages/core/money';

test.each(['date','time','customer'] as const)('%s keeps the year in the shop timezone and language',style => {
  const at = Date.UTC(2026,11,31,18);
  expect(shopDate(at,'Asia/Dhaka','bn',style)).toContain('২০২৭');
  expect(shopDate(at,'Asia/Kolkata','en',style)).toContain('2026');
  expect(shopDate(at,'Asia/Dhaka','en',style)).toContain('2027');
  expect(shopDate(at,'Asia/Kolkata','bn',style)).toContain('২০২৬');
});
test('receipts and balances use lakh grouping only in the relevant markets', () => {
  for (const market of ['BDT','INR']) expect(formatMoney(11284050,market)).toContain('1,12,840.50');
  expect(formatMoney(11284050,'USD')).toContain('112,840.50');
});
