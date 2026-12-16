import type { Order, OrderNote } from './models';
import { moneyInputValue, parseMoney } from './money';
import { carrierCsv, parseCarrierCsv } from './carrier-csv';

export const couriers = ['Pathao Courier', 'Steadfast', 'RedX'] as const;
export type Courier = (typeof couriers)[number];
export const parcelFields = {
  invoice: 'Order number',
  name: 'Recipient',
  phone: 'Phone',
  address: 'Address',
  cod: 'Collect (BDT)',
  weight: 'Weight (kg)',
  grams: 'Weight (g)',
  quantity: 'Pieces',
  note: 'Item note',
  city: 'City',
  zone: 'Zone',
  area: 'Area',
} as const;
export type ParcelField = keyof typeof parcelFields;
export type Parcel = Record<ParcelField, string>;
export type ShippingInput = {
  weight: string;
  note: string;
  city: string;
  zone: string;
  area: string;
  fee: string;
  advance: string;
};
export const emptyShipping: ShippingInput = {
  weight: '',
  note: '',
  city: '',
  zone: '',
  area: '',
  fee: '',
  advance: '',
};
function line(value: string, limit = 200) {
  const s = value.trim().replace(/[\r\n]+/g, ' ');
  if (s.length > limit || /[\x00-\x1f]/.test(s))
    throw Error('Keep courier instructions short and on one line.');
  return s;
}
export function prepareParcel(
  o: Order,
  outletId: string,
  options: ShippingInput,
): Parcel {
  if (
    o.outletId !== outletId ||
    o.businessType !== 'online_shop' ||
    o.status !== 'packed' ||
    o.type !== 'delivery' ||
    o.currency !== 'BDT' ||
    o.total === null ||
    !Number.isSafeInteger(o.total) ||
    o.total < 0
  )
    throw Error('Choose a packed delivery in taka from this shop.');
  if (
    !o.customer.name.trim() ||
    !o.customer.phone ||
    !/^\+8801[3-9]\d{8}$/.test(o.customer.phone) ||
    !o.address.trim()
  )
    throw Error('Check the recipient, mobile number and delivery address.');
  if (o.payment.status === 'pending' && o.payment.method !== 'cash')
    throw Error(
      'Check the payment before setting the courier’s collection amount.',
    );
  const advance = options.advance.trim()
    ? parseMoney(options.advance, 'BDT')
    : 0;
  if (
    advance === null ||
    advance < 0 ||
    advance > o.total ||
    (advance > 0 && o.payment.status !== 'pending')
  )
    throw Error(
      'Check the amount already received. It cannot exceed the outstanding total.',
    );
  const weight = options.weight.trim();
  if (weight && !/^(?:[1-9]\d{0,2}|0)(?:\.\d{1,3})?$/.test(weight))
    throw Error('Use kilograms with up to three decimal places.');
  const [whole, frac = ''] = weight.split('.');
  const grams = weight ? Number(whole) * 1000 + Number(frac.padEnd(3, '0')) : 0;
  if (weight && !grams)
    throw Error('Enter a positive weight or leave it blank.');
  const pieces = o.lines
    .filter((l) => !l.unavailable)
    .reduce((n, l) => n + l.qty, 0);
  return {
    invoice: line(o.number),
    name: line(o.customer.name),
    phone: '0' + o.customer.phone.slice(4),
    address: line(o.address, 250),
    cod: moneyInputValue(
      o.payment.status === 'pending' ? o.total - advance : 0,
      'BDT',
    ),
    weight,
    grams: grams ? String(grams) : '',
    quantity: Number.isSafeInteger(pieces) ? String(pieces) : '',
    note: line(options.note),
    city: line(options.city),
    zone: line(options.zone),
    area: line(options.area),
  };
}
export function parcelText(p: Parcel) {
  return (Object.keys(parcelFields) as ParcelField[])
    .filter((k) => p[k] && k !== 'grams')
    .map((k) => parcelFields[k] + ' · ' + p[k])
    .join('\n');
}
export function trackingId(value: string) {
  const id = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.\/-]{1,79}$/.test(id))
    throw Error('Check the consignment ID from the courier.');
  return id;
}
export interface Shipment {
  carrier: Courier;
  tracking: string;
  fee: number | null;
  cod: number;
  weight: string;
  booking: string;
}
const label = 'Mise parcel · ';
export function shipmentNote(
  o: Order,
  carrier: Courier,
  id: string,
  options: ShippingInput,
  outlet: string,
  booking: string,
) {
  const p = prepareParcel(o, outlet, options),
    fee = options.fee.trim() ? parseMoney(options.fee, 'BDT') : null;
  if (options.fee.trim() && (fee === null || fee < 0))
    throw Error('Check the quoted courier fee in taka.');
  if (!couriers.includes(carrier) || !booking)
    throw Error('Check the carrier and booking.');
  return (
    label +
    carrier +
    ' · ' +
    trackingId(id) +
    '\nCollect BDT ' +
    p.cod +
    ' · Fee ' +
    (fee === null ? 'not quoted' : 'BDT ' + moneyInputValue(fee, 'BDT')) +
    ' · Weight ' +
    (p.weight ? p.weight + ' kg' : 'not set') +
    '\nBooking ' +
    booking
  );
}
export function readShipment(note: OrderNote): Shipment | null {
  if (!note.text.startsWith(label)) return null;
  try {
    const [title, details, key, ...extra] = note.text.split('\n');
    const [start, carrier, tracking, ...junk] = title.split(' · ');
    if (
      extra.length ||
      junk.length ||
      start !== 'Mise parcel' ||
      !couriers.includes(carrier as Courier) ||
      trackingId(tracking) !== tracking
    )
      return null;
    const parts =
      /^Collect BDT (\d+(?:\.\d{1,2})?) · Fee (?:not quoted|BDT (\d+(?:\.\d{1,2})?)) · Weight (?:not set|(\d{1,3}(?:\.\d{1,3})?) kg)$/.exec(
        details,
      );
    const booking = /^Booking ([0-9A-Za-z_-]{1,100})$/.exec(key)?.[1];
    if (!parts || !booking) return null;
    const cod = parseMoney(parts[1], 'BDT'),
      fee = parts[2] ? parseMoney(parts[2], 'BDT') : null;
    if (cod === null || (parts[2] && fee === null)) return null;
    return {
      booking,
      carrier: carrier as Courier,
      tracking,
      fee,
      cod,
      weight: parts[3] || '',
    };
  } catch {
    return null;
  }
}

// A template belongs to the shop's current merchant account. Suggest column
// matches by label, then require a decision for every unknown heading.
const common: Partial<Record<ParcelField, string[]>> = {
  invoice: [
    'invoice',
    'invoiceno',
    'invoiceid',
    'merchantinvoiceid',
    'merchantorderid',
    'merchantorderno',
    'merchantinvoice',
    'ordernumber',
    'orderid',
    'orderno',
    'referenceid',
    'sellerorderid',
  ],
  name: [
    'recipient',
    'recipientname',
    'customername',
    'receivername',
    'consigneename',
    'deliveryname',
    'name',
  ],
  phone: [
    'phone',
    'recipientphone',
    'recipientphonenumber',
    'customerphone',
    'receiverphone',
    'customermobilenumber',
    'customerphonenumber',
    'mobile',
    'phonenumber',
    'mobilenumber',
  ],
  address: [
    'address',
    'recipientaddress',
    'deliveryaddress',
    'customeraddress',
    'receiveraddress',
    'fulladdress',
  ],
  cod: [
    'cod',
    'codamount',
    'cashtocollect',
    'collectionamount',
    'amounttocollect',
    'cashcollectionamount',
    'cashondelivery',
    'collectableamount',
    'collectibleamount',
    'collectbdt',
  ],
  weight: ['weightkg', 'weightinkg', 'parcelweightkg', 'itemweightkg'],
  grams: [
    'weightg',
    'weightgm',
    'weightgrams',
    'parcelweightg',
    'weightingrams',
  ],
  quantity: ['quantity', 'itemquantity', 'pieces', 'itemqty', 'qty'],
  note: [
    'note',
    'notes',
    'specialinstruction',
    'instruction',
    'deliveryinstruction',
    'itemdescription',
    'itemnote',
  ],
  city: ['city', 'recipientcity', 'deliverycity'],
  zone: ['zone', 'recipientzone', 'deliveryzone'],
  area: ['area', 'recipientarea', 'deliveryarea'],
};
export type Column = {
  heading: string;
  field: ParcelField | 'choose' | 'empty' | 'constant';
  constant: string;
};
export function merchantTemplate(raw: string): Column[] {
  const [head] = parseCarrierCsv(raw);
  return head.map((heading) => {
    const normalized = heading.toLowerCase().replace(/[\s_#.*()\[\]/-]+/g, '');
    const field = (Object.keys(common) as ParcelField[]).find((k) =>
      common[k]?.includes(normalized),
    );
    return { heading, field: field ?? 'choose', constant: '' };
  });
}
export function fillMerchantTemplate(columns: Column[], rows: Parcel[]) {
  if (
    !rows.length ||
    rows.length > 500 ||
    new Set(rows.map((p) => p.invoice)).size !== rows.length
  )
    throw Error('Choose up to 500 distinct orders.');
  if (columns.some((c) => c.field === 'choose'))
    throw Error('Choose a value or explicitly leave the column blank.');
  for (const field of ['invoice', 'name', 'phone', 'address', 'cod'] as const) {
    if (columns.filter((c) => c.field === field).length !== 1)
      throw Error('Map ' + parcelFields[field] + ' exactly once.');
  }
  return carrierCsv([
    columns.map((c) => c.heading),
    ...rows.map((p) =>
      columns.map((c) => {
        if (c.field === 'empty') return '';
        if (c.field === 'choose') throw Error('Check each column.');
        const value = c.field === 'constant' ? c.constant.trim() : p[c.field];
        if (!value && c.field !== 'note')
          throw Error(p.invoice + ' needs a value for ' + c.heading + '.');
        return value;
      }),
    ),
  ]);
}
