import { marketPacks, type MarketCode } from './packs';
import { formatMoney } from './money';

// Use the same example amounts and grouping as the market reference.
export function marketGuide(code: MarketCode) {
  const pack = marketPacks[code];
  const examples: Record<MarketCode, number> = {
    BD: 18430000,
    IN: 18430000,
    ID: 184300000,
    KE: 18430000,
    OTHER: 184300,
  };
  const wallets = pack['pay/wallets'].filter((name) => name !== 'Cash');
  const routes = pack['delivery/aggregators'];
  return {
    country: pack['market/name'],
    currency: pack['currency/code'],
    example: formatMoney(examples[code], pack['currency/code']),
    phone: pack['phone/format'],
    address: pack['address/style'],
    timezone: pack.timezone,
    payments: [...pack['pay/wallets']],
    paymentQr: pack['pay/qr'],
    preview: wallets.length
      ? [
          wallets[0],
          ...(code === 'ID' ? [pack['pay/qr']] : wallets.slice(1, 2)),
        ]
      : ['Cash'],
    deliveries: [...routes],
    channels: [...pack['chat/apps']],
    couriers: [...pack['courier/parcel']],
    markets: [...pack.marketplace],
    weekends: [...pack['week/weekend']],
    events: [...pack['calendar/events']],
    tax: pack['tax/name'],
    language: pack['lang/code'],
    scan: pack['lang/scan-cta'],
    sample: pack['lang/sample-item'],
  };
}
export function marketTimezone(code: MarketCode, detected: string) {
  if (
    code === 'ID' &&
    [
      'Asia/Jakarta',
      'Asia/Pontianak',
      'Asia/Makassar',
      'Asia/Jayapura',
    ].includes(detected)
  )
    return detected;
  return marketPacks[code].timezone;
}
