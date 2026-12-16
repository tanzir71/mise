import { test, expect } from 'vitest';
import { marketGuide, marketTimezone } from '../packages/core/market-guide';
import { setupCommand } from '../packages/core/setup';
import { normalisePhone } from '../packages/core/phone';
import { parseMoney } from '../packages/core/money';

const examples = [
  [
    'BD',
    '01712345482',
    '+8801712345482',
    'BDT',
    '৳1,84,300',
    'bKash',
    'foodpanda',
    'Asia/Dhaka',
    'bn',
  ],
  [
    'ID',
    '081234567890',
    '+6281234567890',
    'IDR',
    'Rp1.843.000',
    'GoPay',
    'GrabFood',
    'Asia/Jakarta',
    'id',
  ],
  [
    'IN',
    '9876543210',
    '+919876543210',
    'INR',
    '₹1,84,300',
    'UPI',
    'Swiggy',
    'Asia/Kolkata',
    'hi',
  ],
  [
    'KE',
    '0712345678',
    '+254712345678',
    'KES',
    'KSh184,300',
    'M-Pesa',
    'Glovo',
    'Africa/Nairobi',
    'sw',
  ],
] as const;
test.each(examples)(
  '%s previews the same currency, local item and phone defaults the shop saves',
  (
    marketCode,
    phone,
    number,
    currency,
    example,
    wallet,
    delivery,
    timezone,
    language,
  ) => {
    const pack = marketGuide(marketCode);
    const { snapshot, items } = setupCommand({
      name: 'Market test',
      businessType: 'restaurant',
      marketCode,
      phone,
    });
    expect(snapshot.owner.phone).toBe(number);
    expect(snapshot.outlet).toMatchObject({ currency, timezone });
    expect(pack).toMatchObject({ example, currency, language, timezone });
    expect(pack.preview).toContain(wallet);
    expect(pack.payments).toContain('Cash');
    expect(pack.deliveries).toContain(delivery);
    expect(items[0].nameLocal).toBe(pack.sample);
    for (const entry of [
      pack.scan,
      pack.phone,
      pack.address,
      pack.paymentQr,
      pack.couriers,
      pack.markets,
      pack.weekends,
      pack.events,
    ])
      expect(entry.length).toBeGreaterThan(0);
    expect(parseMoney(pack.example, currency)).toBe(
      marketCode === 'ID' ? 184300000 : 18430000,
    );
  },
);
test('keeps the detected Indonesian region and avoids carrying it to other markets', () => {
  expect(marketTimezone('ID', 'Asia/Makassar')).toBe('Asia/Makassar');
  expect(marketTimezone('ID', 'Asia/Jayapura')).toBe('Asia/Jayapura');
  expect(marketTimezone('ID', 'Asia/Dhaka')).toBe('Asia/Jakarta');
  expect(marketTimezone('IN', 'Asia/Makassar')).toBe('Asia/Kolkata');
});
test('other markets have neutral examples and no Kenya-specific channels', () => {
  expect(marketGuide('OTHER')).toMatchObject({
    example: '$1,843',
    phone: '+ country code and number',
    payments: ['Cash'],
    language: 'en',
    scan: 'Scan to order',
    events: [],
    couriers: [],
    markets: [],
    deliveries: [],
  });
});
test('reads Devanagari and Bangla numerals without changing stored amounts or numbers', () => {
  expect(normalisePhone('९८७६५४३२१०', 'IN')).toBe('+919876543210');
  expect(parseMoney('₹१,१२,८४०.५०', 'INR')).toBe(11284050);
  expect(parseMoney('৳১,১২,৮৪০.৫০', 'BDT')).toBe(11284050);
  expect(parseMoney('₹१,१२,८४०.५००', 'INR')).toBeNull();
  expect(parseMoney('Rp1.843.000,50', 'IDR')).toBe(184300050);
});
