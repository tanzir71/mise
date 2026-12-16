import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { orderFixture } from './order-fixture';
import {
  planDay,
  forecast,
  askForCover,
  readPrepSheet,
  rosterSlots,
  checkPrep,
  type DayPlan,
} from '../packages/core/plan';
import { PlanningStore, freshPlan } from '../apps/web/src/data/planning';
const { order, context } = orderFixture('restaurant'),
  { setup } = context,
  day = '2026-11-16';
const plan: DayPlan = {
  day,
  outletId: order.outletId,
  assignments: [],
  events: [],
  capacity: 6,
};
const timezone = 'Asia/Dhaka',
  now = Date.parse(day + 'T07:00:00Z');
const historic = (offset: number, number: number) =>
  Array.from({ length: number }, (_, i) => ({
    ...order,
    id: offset + '-' + i,
    createdAt: Date.parse(planDay(day, offset) + 'T06:30:00Z'),
  }));
const orders = [
  ...historic(-7, 12),
  ...historic(-14, 20),
  ...historic(-21, 8),
  ...historic(-28, 8),
];
const databases: PlanningStore[] = [];
function store() {
  const db = new PlanningStore('plan-test-' + randomUUID());
  databases.push(db);
  return db;
}
afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.delete()));
});
test('uses the previous four matching weekdays in local time and keeps other outlets, cancellations and older dates out', () => {
  const result = forecast(
    plan,
    [
      ...orders,
      ...historic(-35, 73),
      ...historic(-1, 55),
      { ...orders[0], outletId: 'other' },
      { ...orders[1], status: 'cancelled' },
    ],
    timezone,
    now,
  );
  expect(result.total).toBe(12);
  expect(result.observed).toBe(4);
  expect(result.hourly[12]).toMatchObject({
    need: 2,
    have: 0,
    short: 2,
    count: 12,
  });
  expect(result.prep).toContainEqual({
    name: 'Tea',
    quantity: 24,
    unit: 'cup',
  });
});
test('accounts for local midnight, schedule time and leap dates without guessing missing demand', () => {
  expect(planDay('2024-03-01', -1)).toBe('2024-02-29');
  expect(() => planDay('2025-02-29')).toThrow();
  const empty = forecast(plan, [], timezone, now);
  expect(empty.total).toBe(0);
  expect(empty.observed).toBe(0);
  const cross = forecast(
    plan,
    [
      {
        ...order,
        createdAt: now - 86400000,
        scheduledFor: Date.parse('2026-11-15T18:30:00Z'),
      },
    ],
    timezone,
    now,
  );
  expect(cross.hourly[0]).toMatchObject({ booked: 1, need: 1 });
});
test('applies an event only inside its hours, counts each person once and uses bookings as a floor', () => {
  const a = {
    name: 'Sam',
    role: 'Desk',
    memberId: 'person',
    firstHour: 10,
    endHour: 14,
  };
  const changed = {
    ...plan,
    events: [{ name: 'Market night', percent: 50, firstHour: 12, endHour: 15 }],
    assignments: [a, a],
  };
  const result = forecast(changed, orders, timezone, now);
  expect(result.hourly[12]).toMatchObject({
    need: 3,
    have: 1,
    count: 18,
    short: 2,
  });
  expect(result.hourly[14].have).toBe(0);
  expect(result.prep[0].quantity).toBe(36);
  expect(
    forecast(changed, [...orders, ...historic(0, 24)], timezone, now).total,
  ).toBe(24);
  expect(askForCover(day, 12, 2)).toContain('12 pm to 1 pm');
  expect(() => askForCover(day, 12, 0)).toThrow();
});
test('does not count someone on an unrelated weekday and carries the end of an overnight shift forward', () => {
  expect(rosterSlots({ days: [0], start: 22 * 60, end: 120 }, day)).toEqual([
    0, 1,
  ]);
  expect(rosterSlots({ days: [1], start: 22 * 60, end: 120 }, day)).toEqual([
    22, 23,
  ]);
  expect(rosterSlots(null, day)).toEqual([]);
});
test('keeps a stale plan from replacing newer assignments or kitchen quantities', async () => {
  const db = store(),
    today = new Date().toISOString().slice(0, 10),
    current = freshPlan(setup, planDay(today, 1)),
    lines = [{ name: 'Tea', quantity: 12, unit: 'cup' }];
  const saved = await db.save(setup, current, lines);
  expect(saved.revision).toBe(1);
  await expect(
    db.save(setup, current, [{ ...lines[0], quantity: 9 }]),
  ).rejects.toThrow(/changed/);
  db.close();
  await db.open();
  expect((await db.kitchen.get(current.id))?.lines).toEqual(lines);
  expect(() => checkPrep([{ ...lines[0], quantity: -1 }])).toThrow();
});
test('keeps kitchen copies scoped to the original business, outlet and date and refuses older imports', async () => {
  const db = store(),
    scope = { businessId: 'b', outletId: 'o', expiresAt: Date.now() + 60000 };
  const sheet = {
    v: 1 as const,
    businessId: 'b',
    outletId: 'o',
    timezone: 'UTC',
    day: new Date().toISOString().slice(0, 10),
    publishedAt: Date.now(),
    lines: [{ name: 'Tea', unit: 'cup', quantity: 5 }],
  };
  expect(() =>
    readPrepSheet(sheet, { ...scope, outletId: 'x' }, Date.now()),
  ).toThrow(/outlet/);
  expect(() =>
    readPrepSheet({ ...sheet, day: planDay(sheet.day, -1) }, scope, Date.now()),
  ).toThrow();
  await db.receive(sheet, scope);
  await expect(db.receive(sheet, scope)).rejects.toThrow(/already/);
  await expect(db.receive(sheet, { ...scope, expiresAt: 0 })).rejects.toThrow(
    /Sign in/,
  );
});
test('keeps lunch quantities when dinner orders contain the same item, without duplicating midday bookings', () => {
  const dinner = {
    ...order,
    id: 'later',
    createdAt: now,
    scheduledFor: Date.parse(day + 'T14:00:00Z'),
  };
  const lunch = { ...order, id: 'lunch', createdAt: now - 3600000 };
  const result = forecast(plan, [...orders, dinner, lunch], timezone, now);
  expect(result.prep).toContainEqual({
    name: 'Tea',
    quantity: 26,
    unit: 'cup',
  });
  expect(result.total).toBe(13);
});
