import { parseDeskPushContext } from './desk-push';
import type { LiveScope } from './live-store';

export const builtinRules = {
  kitchen: [
    'Kitchen not acknowledged',
    'Minutes after the kitchen alarm',
    0,
    1440,
    0,
  ],
  portal: [
    'Order missing from portal queue',
    'Minutes after draft recovery',
    0,
    1440,
    0,
  ],
  rider: ['Rider has not picked up', 'Minutes waiting for pickup', 10, 1440, 1],
  payment: [
    'Payment without an order',
    'Minutes after payment arrives',
    0,
    1440,
    0,
  ],
  cash: ['Cash above the recorded count', 'Minimum surplus', 1, 1000000000, 1],
  cod: ['Cash on delivery risk', 'Returns in the last 3 deliveries', 2, 3, 1],
  stock: ['Stock below target', 'Percent of target', 100, 100, 1],
  short: ['Tomorrow’s dinner shift is short', 'Team members needed', 2, 200, 1],
  missed: ['Missed staff check-in', 'Minutes after shift starts', 10, 1440, 0],
  regular: [
    'A regular has not ordered',
    'Days since the last order',
    30,
    3650,
    1,
  ],
  payday: ['Khata due on payday', 'Minimum balance', 1, 1000000000, 1],
  channel: [
    'Delivery app signed out or agent quiet',
    'Minutes signed out',
    0,
    1440,
    0,
  ],
} as const;
export type BuiltinRule = keyof typeof builtinRules;
export type CheckSettings = Partial<Record<BuiltinRule | 'dinnerAt', number>>;
export interface CheckPage {
  settings: CheckSettings;
  revision: number;
  scannedAt: number | null;
  timezone: string;
  currency: string;
  counts: Partial<Record<BuiltinRule, number>>;
}
const integer = (n: unknown, max = Number.MAX_SAFE_INTEGER): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max;
function invalid(): never {
  throw Error('Refresh built-in checks for this outlet.');
}
function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) invalid();
  return v as Record<string, unknown>;
}
export function parseCheckSettings(value: unknown): CheckSettings {
  const s = obj(value);
  for (const [k, v] of Object.entries(s)) {
    if (k === 'dinnerAt') {
      if (!integer(v, 1439)) invalid();
      continue;
    }
    if (!Object.hasOwn(builtinRules, k)) invalid();
    const bounds = builtinRules[k as BuiltinRule];
    if (!integer(v, bounds[3]) || v < bounds[4]) invalid();
  }
  return { ...s } as CheckSettings;
}
export function parseCheckPage(value: unknown, scope: LiveScope): CheckPage {
  const p = obj(value),
    a = parseDeskPushContext(p.scope);
  if (
    Object.keys(p).sort().join(',') !==
      'counts,currency,revision,scannedAt,scope,settings,timezone' ||
    a.businessId !== scope.businessId ||
    a.memberId !== scope.actorId ||
    a.outletId !== scope.anchorId ||
    a.role !== scope.actorRole ||
    !integer(p.revision) ||
    (p.scannedAt !== null && !integer(p.scannedAt)) ||
    typeof p.timezone !== 'string' ||
    !p.timezone ||
    typeof p.currency !== 'string' ||
    !/^[A-Z]{3}$/.test(p.currency)
  )
    invalid();
  new Intl.DateTimeFormat('en', { timeZone: p.timezone });
  const counts = obj(p.counts);
  for (const [name, count] of Object.entries(counts))
    if (!Object.hasOwn(builtinRules, name) || !integer(count)) invalid();
  return {
    revision: p.revision,
    scannedAt: p.scannedAt,
    timezone: p.timezone,
    currency: p.currency,
    settings: parseCheckSettings(p.settings),
    counts: counts as CheckPage['counts'],
  };
}
