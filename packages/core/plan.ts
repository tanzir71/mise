import type { Order } from './models';
import { dayKey, safeTotal } from './today';
import { stockAtoms, stockNumber } from './stock-quantity';
export type PlanEvent = {
  name: string;
  percent: number;
  firstHour: number;
  endHour: number;
};
export type Assignment = {
  memberId: string;
  name: string;
  role: string;
  firstHour: number;
  endHour: number;
};
export type PrepLine = { name: string; unit: string; quantity: number };
export type DayPlan = {
  day: string;
  outletId: string;
  assignments: Assignment[];
  events: PlanEvent[];
  capacity: number;
};
export function planDay(day: string, offset = 0) {
  const date = Date.parse(day + 'T00:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(date) ||
    new Date(date).toISOString().slice(0, 10) !== day ||
    !Number.isInteger(offset) ||
    Math.abs(offset) > 366
  )
    throw Error('Choose a valid date.');
  return new Date(date + offset * 86400000).toISOString().slice(0, 10);
}
const validSlot = (s: { firstHour: number; endHour: number }) =>
  Number.isInteger(s.firstHour) &&
  Number.isInteger(s.endHour) &&
  s.firstHour >= 0 &&
  s.firstHour < s.endHour &&
  s.endHour <= 24;
const covers = (s: { firstHour: number; endHour: number }, hour: number) =>
  s.firstHour <= hour && s.endHour > hour;
export function forecast(
  plan: DayPlan,
  orders: Order[],
  timezone: string,
  at = Date.now(),
) {
  const { day, capacity, outletId, assignments, events } = plan;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500)
    throw Error('Choose orders per person per hour, from one to 500.');
  if (assignments.some((a) => !a.memberId || !a.name.trim() || !validSlot(a)))
    throw Error('Check each name and time for the shift.');
  if (
    events.some(
      (e) =>
        !validSlot(e) ||
        !e.name.trim() ||
        !Number.isInteger(e.percent) ||
        e.percent < -100 ||
        e.percent > 500,
    )
  )
    throw Error(
      'Choose an event, hours and an adjustment between −100% and 500%.',
    );
  const samples = [7, 14, 21, 28].map((offset) => planDay(day, -offset));
  const local = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hourCycle: 'h23',
    timeZone: timezone,
  });
  const history: Order[][] = Array.from({ length: 24 }, () => []),
    bookings: Order[][] = Array.from({ length: 24 }, () => []);
  const observed = new Set<string>();
  for (const o of orders) {
    if (
      o.outletId !== outletId ||
      o.createdAt > at ||
      o.status === 'cancelled' ||
      o.status === 'returned' ||
      o.status === 'returning'
    )
      continue;
    const time = o.scheduledFor ?? o.createdAt,
      key = dayKey(time, timezone);
    if (key !== day && !samples.includes(key)) continue;
    const hour = Number(local.format(time));
    if (key === day) bookings[hour].push(o);
    else if (time <= at) {
      observed.add(key);
      history[hour].push(o);
    }
  }
  const products = new Map<
    string,
    { name: string; unit: string; demand: bigint }
  >();
  const hourly = history.map((past, hour) => {
    const present = bookings[hour],
      adjustment = Math.max(
        0,
        100 +
          events
            .filter((e) => covers(e, hour))
            .reduce((sum, e) => sum + e.percent, 0),
      );
    const typical = past.length / 4,
      expected = Math.round((typical * adjustment) / 100),
      count = Math.max(expected, present.length);
    const need = Math.ceil(count / capacity);
    const scheduled = assignments.filter((a) => covers(a, hour));
    const have = new Set(scheduled.map((a) => a.memberId)).size;
    const slot = new Map<
      string,
      { name: string; unit: string; demand: bigint; booked: bigint }
    >();
    for (const [group, booked] of [
      [past, false],
      [present, true],
    ] as const)
      for (const o of group)
        for (const line of o.lines) {
          if (line.unavailable) continue;
          const k = JSON.stringify([line.itemId ?? line.name, line.unit]);
          const value = slot.get(k) ?? {
            name: line.name,
            unit: line.unit,
            demand: 0n,
            booked: 0n,
          };
          if (booked) value.booked += stockAtoms(line.qty);
          else value.demand += stockAtoms(line.qty) * BigInt(adjustment);
          slot.set(k, value);
        }
    // A booked dinner cannot cover an expected lunch. Round only the daily total.
    for (const [key, { name, unit, demand, booked }] of slot) {
      const existing = products.get(key) ?? { name, unit, demand: 0n };
      existing.demand += demand > booked * 400n ? demand : booked * 400n;
      products.set(key, existing);
    }
    return {
      hour,
      typical,
      count,
      booked: present.length,
      need,
      have,
      short: Math.max(0, need - have),
      scheduled,
    };
  });
  const prep: PrepLine[] = [];
  for (const { name, unit, demand } of products.values()) {
    const quantum =
      /^(pc|pcs|piece|pieces|portions?|cups?|bowls?|plates?|glasses|units?)$/i.test(
        unit,
      )
        ? 1000n
        : 1n;
    const estimate =
      ((demand + 400n * quantum - 1n) / (400n * quantum)) * quantum;
    const quantity = stockNumber(estimate);
    if (quantity > 0) prep.push({ name, unit, quantity });
  }
  return {
    samples,
    observed: observed.size,
    hourly,
    prep,
    total: safeTotal(hourly.map((h) => h.count)),
  };
}

export type PrepSheet = {
  v: 1;
  businessId: string;
  outletId: string;
  day: string;
  timezone: string;
  publishedAt: number;
  lines: PrepLine[];
};
export interface PlanRecord extends DayPlan {
  id: string;
  businessId: string;
  revision: number;
  customPrep?: PrepLine[];
  publishedAt?: number;
}
export const planKey = (business: string, outlet: string, day: string) =>
  JSON.stringify([business, outlet, planDay(day)]);
const singleLine = (s: unknown, limit: number): s is string =>
  typeof s === 'string' &&
  !!s.trim() &&
  s.length <= limit &&
  !/[\p{Cc}]/u.test(s);
export function checkPrep(lines: PrepLine[]) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 200)
    throw Error('Review one to 200 prep items.');
  return lines.map((line) => {
    if (
      !line ||
      !singleLine(line.name, 120) ||
      !singleLine(line.unit, 24) ||
      typeof line.quantity !== 'number' ||
      !Number.isFinite(line.quantity) ||
      line.quantity <= 0
    )
      throw Error('Each prep item needs a name, unit and positive quantity.');
    return {
      name: line.name.trim(),
      unit: line.unit.trim(),
      quantity: stockNumber(stockAtoms(line.quantity)),
    };
  });
}
export function readPrepSheet(
  input: unknown,
  scope: { businessId: string; outletId: string },
  now: number,
): PrepSheet {
  const s = input as PrepSheet;
  if (
    !s ||
    s.v !== 1 ||
    s.businessId !== scope.businessId ||
    s.outletId !== scope.outletId ||
    !Number.isSafeInteger(s.publishedAt) ||
    s.publishedAt <= 0 ||
    s.publishedAt > now + 300000 ||
    !singleLine(s.timezone, 80) ||
    !singleLine(s.day, 10)
  )
    throw Error('Choose a prep list from this shop and outlet.');
  const date = planDay(s.day),
    today = dayKey(now, s.timezone);
  if (date < today || date > planDay(today, 7))
    throw Error('Choose a list for today or the next seven days.');
  return {
    v: 1,
    businessId: scope.businessId,
    outletId: scope.outletId,
    day: date,
    timezone: s.timezone,
    publishedAt: s.publishedAt,
    lines: checkPrep(s.lines),
  };
}
export function slotLabel(hour: number) {
  if (!Number.isInteger(hour) || hour < 0 || hour > 24)
    throw Error('Choose an hour.');
  return (hour % 12 || 12) + (hour < 12 || hour === 24 ? ' am' : ' pm');
}
export function askForCover(day: string, hour: number, short: number) {
  if (!Number.isSafeInteger(short) || short < 1)
    throw Error('Choose a slot that needs cover.');
  return (
    'Can anyone cover ' +
    slotLabel(hour) +
    ' to ' +
    slotLabel(hour + 1) +
    ' on ' +
    planDay(day) +
    '? We need ' +
    short +
    ' more ' +
    (short === 1 ? 'person' : 'people') +
    '. Please reply in the staff group if you can help.'
  );
}
export function rosterSlots(
  shift: { days: number[]; start: number; end: number } | null,
  day: string,
) {
  if (!shift) return [];
  const weekday = new Date(planDay(day) + 'T00:00:00Z').getUTCDay(),
    slots: number[] = [];
  const { start, end, days } = shift;
  for (let hour = 0; hour < 24; hour++) {
    const t = hour * 60;
    if (
      (days.includes(weekday) && t >= start && (end < start || t < end)) ||
      (end < start && days.includes((weekday + 6) % 7) && t < end)
    )
      slots.push(hour);
  }
  return slots;
}
