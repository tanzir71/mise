import { orderFixture } from './order-fixture';
import { newInboxId } from '../packages/core/inbox';
import { encodeCommandRecord } from '../packages/core/cloud-records';
import {
  saveOrderCommand,
  changeOrderStatusCommand,
} from '../packages/core/orders';
import { test, expect } from 'vitest';
import { createStaffLinkDatabase } from './staff-link-fixture';
import { deviceId } from './device-pairing-fixture';
import {
  activityTotals,
  readTeamReport,
  readPersonalReport,
  type ActivitySlice,
} from '../packages/core/performance';
import { parseStaffPublicRequest } from '../packages/core/staff-links';
import { parseStaffDeviceRequest } from '../packages/core/staff-device';
test('isolates role summaries with fresh permission checks and recorded times', async () => {
  const f = await createStaffLinkDatabase();
  try {
    await f.seed();
    const shop = f.scope.outletId;
    const own = () =>
      f.asRole(
        null,
        'service_role',
        'select public.staff_link_performance($1,1000,1000) data',
        [f.token],
      );
    const team = () =>
      f.asRole(
        1,
        'authenticated',
        'select public.read_team_performance($1) data',
        [shop],
      );
    const people = (await team()) as {
      names: Array<{ id: string; nameJson: string }>;
      rows: unknown[];
    };
    expect(
      people.names.some(
        (n) => n.id === deviceId(105) && JSON.parse(n.nameJson),
      ),
    ).toBe(true);
    await f.issue();
    expect(await own()).toMatchObject({ state: 'missing' });
    await f.db.query(
      "update private.staff_profiles set profile=jsonb_set(profile,'{permissions,viewOwnPerformance}','true') where member_id=$1",
      [deviceId(105)],
    );
    expect(await own()).toMatchObject({
      state: 'performance',
      memberId: deviceId(105),
    });
    const origin = orderFixture('restaurant'),
      base = origin.context.setup;
    const setup = {
      business: { ...base.business, id: f.scope.businessId },
      outlet: { ...base.outlet, id: shop, businessId: f.scope.businessId },
      owner: {
        ...base.owner,
        id: deviceId(101),
        businessId: f.scope.businessId,
        outletIds: [shop],
      },
    };
    const day =
      Math.floor((Date.now() + 21600000) / 86400000) * 86400000 -
      21600000 -
      86400000;
    const start = day + 9 * 3600000;
    const insert = async (i: number, at: number) => {
      const current = saveOrderCommand(
        { ...origin.input, name: 'Private guest', scheduledFor: at + 900000 },
        { ...origin.context, setup, sequence: i },
        null,
        0,
        at,
      );
      let saved = current.order;
      const events = [current.event];
      if (i === 1) {
        for (const [status, offset, actor] of [
          ['confirmed', 20000, 104],
          ['kitchen_seen', 60000, 105],
          ['cooking', 70000, 105],
          ['ready', 720000, 105],
        ] as const) {
          const updated = changeOrderStatusCommand(
            saved,
            status,
            setup,
            saved.revision,
            at + offset,
          );
          saved = updated.order;
          events.push({
            ...updated.event,
            actor: { type: 'member', id: deviceId(actor) },
          });
        }
        // The kitchen's Got it tap preceded its server commit by ten seconds.
        events.push({
          ...events[2],
          id: newInboxId(),
          command: 'kitchen.acknowledge',
          before: null,
          after: { occurredAt: at + 50000, transitionEventIds: [events[2].id] },
        });
      }
      await f.db.transaction(async (tx) => {
        for (const record of [
          ...events.map((e) =>
            encodeCommandRecord('events', e, f.scope.businessId),
          ),
          encodeCommandRecord('orders', saved, f.scope.businessId),
        ]) {
          const keys = Object.keys(record.values);
          await tx.query(
            'insert into public.' +
              record.table +
              '(' +
              keys.join(',') +
              ') values(' +
              keys.map((_, i) => '$' + (i + 1)).join(',') +
              ')',
            Object.values(record.values),
          );
        }
      });
    };
    for (const [i, h] of [0, 0, 0, 0, 0, 0, 1, 2, 3].entries())
      await insert(i + 1, start + h * 3600000);
    const schedule = { start: 540, end: 1020, days: [0, 1, 2, 3, 4, 5, 6] };
    await f.db.query(
      "update private.staff_profiles set profile=jsonb_set(profile,'{shift}',$1::jsonb),updated_at=$2 where member_id=$3",
      [JSON.stringify(schedule), day, deviceId(105)],
    );
    for (const [i, type] of ['in', 'break', 'in'].entries())
      await f.db.query(
        "insert into public.check_ins(id,business_id,outlet_id,member_id,at,type,method,recorded_by,created_at,updated_at) values($1,$2,$3,$4,$5,$6,'link',$4,$5,$5)",
        [
          newInboxId(),
          f.scope.businessId,
          shop,
          deviceId(105),
          start + i * 900000,
          type,
        ],
      );
    const personal = (await own()) as { rows: unknown[] };
    expect(personal.rows).toHaveLength(3);
    expect(personal.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          memberId: deviceId(105),
          kind: 'clock',
          n: 1,
          onTime: 1,
          measured: 1,
        }),
        expect.objectContaining({
          memberId: deviceId(105),
          kind: 'seen',
          n: 1,
          ms: 30000,
          rush: true,
        }),
        expect.objectContaining({
          memberId: deviceId(105),
          kind: 'ready',
          n: 1,
          onTime: 1,
          measured: 1,
        }),
      ]),
    );
    expect(((await team()) as typeof personal).rows).toContainEqual(
      expect.objectContaining({
        memberId: deviceId(104),
        kind: 'confirm',
        n: 1,
        ms: 20000,
      }),
    );
    expect(JSON.stringify(personal)).not.toContain('Private guest');
    await f.db.query(
      "update private.staff_profiles set profile=jsonb_set(profile,'{permissions,viewOwnPerformance}','false') where member_id=$1",
      [deviceId(105)],
    );
    expect(await own()).toMatchObject({ state: 'missing' });
    await expect(
      f.asRole(
        3,
        'authenticated',
        'select public.read_team_performance($1) data',
        [shop],
      ),
    ).rejects.toThrow();
    await expect(
      f.asRole(
        1,
        'authenticated',
        'select private.performance_rows($1,null,1::public.utc_ms) data',
        [shop],
      ),
    ).rejects.toThrow();
  } finally {
    await f.db.close();
  }
}, 45000);
const scope = { outletId: deviceId(11), memberId: deviceId(105) };
const one: ActivitySlice = {
  memberId: scope.memberId,
  kind: 'seen',
  age: 4,
  hour: 17,
  rush: true,
  n: 1,
  ms: 24000,
  measured: 0,
  onTime: 0,
};
const report = {
  v: 1,
  state: 'performance',
  ...scope,
  serverAt: 1234,
  rows: [one],
};
test('requires the exact staff scope and refuses additional fields, peers and duplicates', () => {
  expect(readPersonalReport(report, scope)).toEqual(report);
  for (const row of [
    { ...one, memberId: deviceId(104) },
    { ...one, hour: 24 },
    { ...one, age: 28 },
    { ...one, detail: 'guest' },
    { ...one, ms: -3 },
    { ...one, measured: 1 },
    { ...one, onTime: 1 },
  ])
    expect(() =>
      readPersonalReport({ ...report, rows: [row] }, scope),
    ).toThrow();
  expect(() =>
    readPersonalReport({ ...report, rows: [one, one] }, scope),
  ).toThrow();
  expect(() => readPersonalReport({ ...report, names: [] }, scope)).toThrow();
  expect(() =>
    readPersonalReport(report, { ...scope, outletId: deviceId(12) }),
  ).toThrow();
});
test('requires the manager identity and strips rows outside the outlet roster', () => {
  const team = {
    ...report,
    state: 'team',
    names: [{ id: one.memberId, nameJson: '"Karim"', role: 'kitchen' }],
    rows: [one, { ...one, memberId: deviceId(104) }],
  };
  expect(readTeamReport(team, scope).rows).toEqual([one]);
  expect(() =>
    readTeamReport(team, { ...scope, memberId: deviceId(104) }),
  ).toThrow();
  expect(() => readTeamReport({ ...team, names: [] }, scope)).toThrow();
});
test('waits for twenty order samples or three shifts, weights by count and marks rush hours', () => {
  expect(activityTotals([one], 'seen').averageMs).toBeNull();
  const totals = activityTotals(
    [one, { ...one, n: 19, ms: 19 * 12000, hour: 18, rush: false }],
    'seen',
  );
  expect(totals).toMatchObject({ n: 20, averageMs: 12600, rushHours: [17] });
  const clock: ActivitySlice = {
    ...one,
    kind: 'clock',
    n: 3,
    ms: 0,
    measured: 3,
    onTime: 2,
  };
  expect(activityTotals([clock], 'clock').percent).toBe(67);
  expect(
    activityTotals([{ ...clock, n: 2, measured: 2 }], 'clock').percent,
  ).toBeNull();
  expect(
    activityTotals([{ ...clock, kind: 'ready', n: 324, measured: 19 }], 'ready')
      .percent,
  ).toBeNull();
  expect(
    activityTotals(
      [{ ...clock, kind: 'ready', n: 324, measured: 20, onTime: 16 }],
      'ready',
    ).percent,
  ).toBe(80);
});
test('does not accept a caller-selected member, check-in or cursor on the personal report route', () => {
  const common = { operation: 'performance', intent: null, after: null };
  const link = { ...common, token: 'J'.repeat(43) },
    device = { ...common, sessionToken: 'J'.repeat(43) };
  expect(parseStaffPublicRequest(link)).toEqual(link);
  expect(parseStaffDeviceRequest(device)).toEqual(device);
  for (const extra of [
    { memberId: scope.memberId },
    { after: { id: scope.memberId, at: 100 } },
    { intent: {} },
  ]) {
    expect(() => parseStaffPublicRequest({ ...link, ...extra })).toThrow();
    expect(() => parseStaffDeviceRequest({ ...device, ...extra })).toThrow();
  }
});
