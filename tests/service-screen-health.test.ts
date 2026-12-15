import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  createPairingDatabase,
  deviceId,
  deviceUid,
  type PairingDatabase,
} from './device-pairing-fixture';
import { newInboxId } from '../packages/core/inbox';
import { deriveStaffPin } from '../supabase/functions/_shared/staff-pin';
import {
  parseServiceSnapshot,
  serviceChecklist,
  serviceReportLifetime,
} from '../packages/core/service-health';

let f: PairingDatabase;
beforeAll(async () => {
  f = await createPairingDatabase();
}, 30000);
beforeEach(async () => {
  await f.seed();
});
afterAll(async () => {
  await f?.db.close();
});

const outlet = deviceId(11);
const read = (account = 1, location = outlet) =>
  f.asRole(
    account,
    'authenticated',
    'select public.service_snapshot($1) data',
    [location],
  );
async function board(account = 1) {
  const result = await read(account);
  return parseServiceSnapshot(result, {
    v: 1,
    businessId: deviceId(1),
    outletId: outlet,
    memberId: deviceId(100 + account),
    role: account === 1 ? 'owner' : 'manager',
  });
}
async function pair(
  kind: 'kitchen' | 'counter' = 'kitchen',
  location = outlet,
) {
  const { pairing } = await f.start(1, location, kind);
  const claim = await f.request(pairing.code, pairing.id);
  const device = await f.approve(pairing.id, claim);
  return { device, secret: claim.secret };
}
async function signIn(screen: Awaited<ReturnType<typeof pair>>) {
  const memberId = deviceId(screen.device.mode === 'kitchen' ? 105 : 104);
  const c = await f.asRole<{
    allowed: boolean;
    attemptId: string;
    businessId: string;
    salt: string;
  }>(null, 'service_role', 'select public.begin_staff_pin($1,$2,$3) data', [
    newInboxId(),
    screen.secret,
    memberId,
  ]);
  expect(c.allowed).toBe(true);
  const proof = await deriveStaffPin(
    '0042',
    c.salt,
    { businessId: c.businessId, memberId },
    f.pepper,
  );
  const session = await f.asRole<{ id: string; token: string }>(
    null,
    'service_role',
    'select public.finish_staff_pin($1,$2,$3,$4,$5) data',
    [screen.secret, c.attemptId, proof, newInboxId(), newInboxId()],
  );
  expect(session).toBeTruthy();
  return session;
}
const rpc = 'select public.report_service_screen($1,$2,$3) data';
const report = (secret: string, session: string, status = 'ready') =>
  f.asRole(null, 'service_role', rpc, [secret, session, status]);

it('keeps unreported screens unknown and shows only current, outlet-scoped health without device secrets', async () => {
  const a = await pair(),
    b = await pair('counter');
  await pair('counter', deviceId(12));
  const initial = serviceChecklist(await board(), 0, true);
  expect(initial).toMatchObject({ ready: 0, total: 2, canStart: false });
  expect(initial.problems.map((p) => p.state)).toEqual(['unknown', 'unknown']);
  const kitchen = await signIn(a),
    counter = await signIn(b);
  expect(await report(a.secret, kitchen.token, 'sound')).toMatchObject({
    deviceId: a.device.id,
    state: 'sound',
    v: 1,
  });
  expect(await report(b.secret, counter.token)).toMatchObject({
    deviceId: b.device.id,
    state: 'ready',
    v: 1,
  });
  const actual = await board(2);
  const current = serviceChecklist(actual, 0, true);
  expect(current).toMatchObject({ ready: 1, total: 2 });
  expect(current.problems).toMatchObject([
    { deviceId: a.device.id, fix: 'enable-sound' },
  ]);
  for (const privateValue of [
    a.secret,
    b.secret,
    kitchen.token,
    counter.token,
    kitchen.id,
    counter.id,
    deviceId(105),
    deviceId(104),
  ])
    expect(JSON.stringify(actual)).not.toContain(privateValue);
  await report(a.secret, kitchen.token);
  const fixed = await board();
  expect(serviceChecklist(fixed, 0, true).allReady).toBe(true);
  expect(serviceChecklist(fixed, serviceReportLifetime, true).ready).toBe(0);
  expect(
    (await f.db.query('select 1 from private.service_screen_reports')).rows,
  ).toHaveLength(2);
});

it('rejects mixed device and staff credentials, unrecognized status codes, and direct browser writes', async () => {
  const a = await pair(),
    b = await pair();
  const session = await signIn(a);
  expect(await report(b.secret, session.token)).toBeNull();
  expect(await report(a.secret, b.secret)).toBeNull();
  await expect(
    report(a.secret, session.token, 'sender supplied content'),
  ).rejects.toThrow();
  for (const role of ['anon', 'authenticated'] as const)
    await expect(
      f.asRole(role === 'anon' ? null : 1, role, rpc, [
        a.secret,
        session.token,
        'ready',
      ]),
    ).rejects.toThrow();
  expect(
    (await f.db.query('select 1 from private.service_screen_reports')).rows,
  ).toHaveLength(0);
});

it.each([
  'logout',
  'unassigned',
  'permission',
  'pin',
  'revoked',
  'expired',
] as const)(
  'retires readiness on %s and refuses the old session',
  async (reason) => {
    const screen = await pair(),
      session = await signIn(screen);
    await report(screen.secret, session.token);
    expect(serviceChecklist(await board(), 0, true).allReady).toBe(true);
    if (reason === 'logout')
      await f.asRole(
        null,
        'service_role',
        'select public.end_device_session($1,$2,$3) data',
        [screen.secret, session.token, newInboxId()],
      );
    if (reason === 'unassigned')
      await f.db.query('delete from public.member_outlets where member_id=$1', [
        deviceId(105),
      ]);
    if (reason === 'permission')
      await f.db.query(
        'update public.members set permissions=$2::jsonb where id=$1',
        [deviceId(105), JSON.stringify({ 'orders.read': false })],
      );
    if (reason === 'pin')
      await f.db.query('delete from private.staff_pins where member_id=$1', [
        deviceId(105),
      ]);
    if (reason === 'revoked')
      await f.db.query(
        'update private.devices set revoked_at=created_at where id=$1',
        [screen.device.id],
      );
    if (reason === 'expired')
      await f.db.query(
        'update private.devices set created_at=1, expires_at=2 where id=$1',
        [screen.device.id],
      );
    expect(await report(screen.secret, session.token)).toBeNull();
    const health = await board();
    expect(serviceChecklist(health, 0, true).ready).toBe(0);
    if (reason === 'revoked') expect(health.devices).toHaveLength(0);
    else expect(health.devices[0].report).toBeNull();
  },
);

it('requires the verified operator for that outlet and denies raw table or projection access', async () => {
  await pair();
  for (const account of [3, 4, 5])
    await expect(read(account)).rejects.toThrow();
  await expect(
    f.asRole(null, 'anon', 'select public.service_snapshot($1) data', [outlet]),
  ).rejects.toThrow();
  await f.db.query(
    'update auth.users set phone_confirmed_at=null where id=$1',
    [deviceUid(2)],
  );
  await expect(read(2)).rejects.toThrow();
  for (const role of ['anon', 'authenticated', 'service_role'] as const) {
    const account = role === 'authenticated' ? 1 : null;
    await expect(
      f.asRole(
        account,
        role,
        'select count(*) data from private.service_screen_reports',
      ),
    ).rejects.toThrow();
    await expect(
      f.asRole(
        account,
        role,
        'select private.service_screen_devices($1,$2,$3) data',
        [deviceId(1), outlet, Date.now()],
      ),
    ).rejects.toThrow();
  }
});
import {
  deviceSecretHash,
  newDeviceSecret,
} from '../packages/core/device-access';
import { serviceInstruction } from '../packages/core/service-health';

async function companion(kind: 'extension' | 'order-phone', location = outlet) {
  const secret = newDeviceSecret(),
    id = newInboxId(),
    sources =
      kind === 'extension' ? ['foodpanda', 'pathao'] : ['whatsapp', 'bkash'];
  await f.db.query(
    "insert into private.service_companions(id,business_id,outlet_id,name,kind,sources,token_hash,enrolled_at,expires_at) values($1,$2,$3,$4,$5,$6,decode($7,'hex'),$8,$9)",
    [
      id,
      deviceId(1),
      location,
      kind === 'extension' ? 'Shop PC' : 'Order phone',
      kind,
      sources,
      await deviceSecretHash(secret),
      Date.now() - 2000,
      Date.now() + 86400000,
    ],
  );
  return { id, secret, sources };
}
type CompanionResponse = {
  v: 1;
  deviceId: string;
  at: number;
  requestId: string | null;
  command: unknown;
};
const visit = (secret: string, health: unknown = null) =>
  f.asRole<CompanionResponse | null>(
    null,
    'service_role',
    'select public.visit_service_companion($1,$2) data',
    [secret, health === null ? null : JSON.stringify(health)],
  );
const start = (
  scope: unknown,
  id = newInboxId(),
  event = newInboxId(),
  account = 1,
) =>
  f.asRole<{ id: string; at: number; eventId: string; devices: number }>(
    account,
    'authenticated',
    'select public.start_service($1,$2,$3,$4) data',
    [outlet, JSON.stringify(scope), id, event],
  );
it('delivers one scoped request to the configured PC and phone and requires an actual report for each check', async () => {
  const pc = await companion('extension'),
    phone = await companion('order-phone'),
    sibling = await companion('extension', deviceId(12));
  const access = (await board()).access;
  const request = await start(access);
  expect(request.devices).toBe(2);
  expect(await start(access, request.id, request.eventId)).toEqual(request);
  expect(
    (
      await f.db.query(
        "select id from public.events where command='service.start'",
      )
    ).rows,
  ).toEqual([{ id: request.eventId }]);
  const pending = await board(2);
  expect(serviceChecklist(pending, 0, true)).toMatchObject({
    ready: 0,
    total: 6,
    allReady: false,
    problems: [],
  });
  for (const d of [pc, phone]) {
    const polled = (await visit(d.secret))!;
    expect(polled.command).toEqual(
      serviceInstruction(pending, d.id, polled.at),
    );
    expect(polled.command).toMatchObject({
      action: d === pc ? 'open-tabs' : 'report',
      id: request.id,
      sources: d.sources,
    });
    expect((await visit(d.secret))!.command).toEqual(polled.command);
    const health = {
      state: 'ready',
      requestId: request.id,
      sources: d.sources.map((source) => ({
        source,
        state: source === 'pathao' ? 'signed-out' : 'listening',
      })),
    };
    expect((await visit(d.secret, health))!.command).toBeNull();
    expect((await visit(d.secret))!.command).toBeNull();
  }
  const result = await board();
  expect(serviceChecklist(result, 0, true)).toMatchObject({
    ready: 5,
    total: 6,
    problems: [{ deviceId: pc.id, source: 'pathao', fix: 'sign-in' }],
  });
  expect(await visit(sibling.secret)).toMatchObject({
    requestId: null,
    command: null,
  });
  expect(JSON.stringify(result)).not.toContain(pc.secret);
  expect(JSON.stringify(result)).not.toContain(
    await deviceSecretHash(phone.secret),
  );
  expect(JSON.stringify(result)).not.toContain(sibling.id);
});
it('a lost reply, a later PC and a replacement request never replay an old start', async () => {
  const first = await companion('extension');
  const access = (await board()).access;
  const old = await start(access);
  const late = await companion('extension');
  expect(await visit(late.secret)).toMatchObject({
    requestId: null,
    command: null,
  });
  const pending = await board();
  expect(serviceInstruction(pending, late.id, pending.at)).toBeNull();
  const next = await start(access);
  expect(await start(access, old.id, old.eventId)).toEqual(old);
  expect(await visit(first.secret)).toMatchObject({ command: { id: next.id } });
  await expect(
    visit(first.secret, { state: 'ready', requestId: old.id, sources: [] }),
  ).rejects.toThrow();
  expect((await board()).request?.id).toBe(next.id);
  expect(
    (await f.db.query('select count(*)::int n from private.service_requests'))
      .rows,
  ).toEqual([{ n: 2 }]);
  await f.db.query(
    'update private.service_requests set requested_at=requested_at-100000 where id=$1',
    [next.id],
  );
  expect(await visit(late.secret)).toMatchObject({
    requestId: next.id,
    command: null,
  });
});
it('rejects a stale operator, forged role, duplicate action and an outlet with no configured receiver', async () => {
  const access = (await board()).access;
  await expect(start(access)).rejects.toThrow();
  await companion('extension');
  await expect(start(access, newInboxId(), newInboxId(), 2)).rejects.toThrow();
  await expect(start({ ...access, role: 'manager' })).rejects.toThrow();
  await expect(start({ ...access, outletId: deviceId(12) })).rejects.toThrow();
  const manager = (await board(2)).access;
  const receipt = await start(manager, newInboxId(), newInboxId(), 2);
  await expect(start(manager, receipt.id, newInboxId(), 2)).rejects.toThrow();
  await expect(start(access, receipt.id, receipt.eventId)).rejects.toThrow();
  await expect(start(access, newInboxId(), receipt.eventId)).rejects.toThrow();
  expect(
    (await f.db.query('select id from private.service_requests')).rows,
  ).toEqual([{ id: receipt.id }]);
});
it('never accepts customer text, device-selected clocks or other channels in a health report', async () => {
  const pc = await companion('extension');
  const access = (await board()).access;
  const { id } = await start(access);
  const valid = {
    state: 'ready',
    requestId: id,
    sources: [{ source: 'foodpanda', state: 'listening' }],
  };
  for (const patch of [
    { body: 'message' },
    { at: Date.now() },
    { deviceId: pc.id },
    { state: 'battery' },
    { requestId: null },
    { sources: [{ source: 'whatsapp', state: 'listening' }] },
    { sources: [...valid.sources, ...valid.sources] },
    {
      sources: [{ source: 'foodpanda', state: 'listening', order: 'message' }],
    },
    { sources: [{ source: 'foodpanda', state: 'muted' }] },
  ])
    await expect(visit(pc.secret, { ...valid, ...patch })).rejects.toThrow();
  expect(await visit(newDeviceSecret(), valid)).toBeNull();
  expect((await board()).devices[0].report).toBeNull();
  await visit(pc.secret, valid);
  expect(serviceChecklist(await board(), 0, true).problems[0]).toMatchObject({
    source: 'pathao',
    state: 'unknown',
  });
  await f.db.query(
    'update private.service_companions set revoked_at=enrolled_at where id=$1',
    [pc.id],
  );
  expect(await visit(pc.secret)).toBeNull();
  expect(await visit(pc.secret, valid)).toBeNull();
  expect((await board()).devices).toHaveLength(0);
  for (const role of ['authenticated', 'anon'] as const) {
    await expect(
      f.asRole(
        role === 'authenticated' ? 1 : null,
        role,
        'select public.visit_service_companion($1,null) data',
        [pc.secret],
      ),
    ).rejects.toThrow();
    await expect(
      f.asRole(
        role === 'authenticated' ? 1 : null,
        role,
        'select count(*) data from private.service_companions',
      ),
    ).rejects.toThrow();
  }
});

import { createLiveStoreSession } from '../apps/web/src/data/live-store-session';
import { assertLiveCommandReceipt } from '../apps/web/src/data/command-request';
import { testCommandAccount } from './command-account-fixture';

function ownerDesk() {
  const config = {
    apiUrl: 'https://backend.example.invalid',
    publishableKey: 'sb_publishable_test_only',
  };
  const account = testCommandAccount(
    config,
    async () => 'owner.original.signature',
  );
  const scope = {
    businessId: deviceId(1),
    anchorId: outlet,
    actorId: deviceId(101),
    actorRole: 'owner' as const,
  };
  const calls: string[] = [];
  let selected = true,
    authorized = true;
  let transform: (data: unknown) => unknown = (data) => data;
  const send: typeof fetch = async (input, init) => {
    const route = new URL(String(input)).pathname;
    const args = JSON.parse(String(init?.body));
    calls.push(route);
    expect(init).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
    });
    expect(args.p_outlet_id).toBe(outlet);
    if (route === '/rest/v1/rpc/service_snapshot') {
      expect(args).toEqual({ p_outlet_id: outlet });
      return Response.json(transform(await read()));
    }
    expect(route).toBe('/rest/v1/rpc/start_service');
    expect(Object.keys(args).sort()).toEqual([
      'p_event_id',
      'p_expected',
      'p_id',
      'p_outlet_id',
    ]);
    return Response.json(
      transform(await start(args.p_expected, args.p_id, args.p_event_id)),
    );
  };
  const session = createLiveStoreSession(config, account, scope, {
    send,
    assertScope: async () => {
      if (!selected) throw Error('Changed outlet');
    },
    assertAccount: () => {
      if (!authorized) throw Error('Signed out');
    },
  });
  return {
    session,
    calls,
    selectOther() {
      selected = false;
    },
    logout() {
      authorized = false;
    },
    intercept(fn: typeof transform) {
      transform = fn;
    },
  };
}

it('sends only the current outlet and binds the live status and exact start receipt to the original account', async () => {
  const pc = await companion('extension'),
    desk = ownerDesk(),
    service = desk.session.service;
  const before = await service.read();
  expect(before.devices.map((d) => d.id)).toEqual([pc.id]);
  expect(before.request).toBeNull();
  const id = newInboxId(),
    eventId = newInboxId();
  const receipt = await service.start(id, eventId);
  expect(receipt).toMatchObject({
    id,
    eventId,
    devices: 1,
    access: before.access,
  });
  const after = await service.read();
  expect(after.request).toMatchObject({ id, targets: [pc.id] });
  for (const result of [before, after, receipt]) {
    expect(() => assertLiveCommandReceipt(result)).not.toThrow();
    expect(() => assertLiveCommandReceipt(structuredClone(result))).toThrow();
  }
  expect(JSON.stringify(after)).not.toContain(pc.secret);
  desk.session.stop();
  expect(() => assertLiveCommandReceipt(after)).toThrow();
  expect(() => assertLiveCommandReceipt(receipt)).toThrow();
  await expect(service.read()).rejects.toThrow();
  expect(desk.calls).toHaveLength(3);
});

it('does not display a board or accept a command after a changed operator, login or cancelled request', async () => {
  await companion('order-phone');
  const first = ownerDesk();
  first.intercept((data) => {
    first.selectOther();
    return data;
  });
  await expect(first.session.service.read()).rejects.toThrow('Changed outlet');
  await expect(
    first.session.service.start(newInboxId(), newInboxId()),
  ).rejects.toThrow();
  expect(first.calls).toHaveLength(1);
  const second = ownerDesk();
  second.intercept((data) => {
    second.logout();
    return data;
  });
  await expect(
    second.session.service.start(newInboxId(), newInboxId()),
  ).rejects.toThrow('Signed out');
  const cancelled = ownerDesk(),
    signal = AbortSignal.abort();
  await expect(cancelled.session.service.read(signal)).rejects.toThrow();
  expect(cancelled.calls).toHaveLength(0);
});

it('recovers a lost start reply with the exact same command and audit IDs and rejects mismatched receipts', async () => {
  await companion('extension');
  const id = newInboxId(),
    eventId = newInboxId(),
    desk = ownerDesk(),
    service = desk.session.service;
  await expect(service.start('invalid', eventId)).rejects.toThrow();
  await expect(service.start(id, id)).rejects.toThrow();
  expect(desk.calls).toHaveLength(0);
  desk.intercept(() => {
    throw Error('reply lost');
  });
  await expect(service.start(id, eventId)).rejects.toMatchObject({
    kind: 'retry',
  });
  desk.intercept((data) => data);
  const original = await service.start(id, eventId);
  expect(original.id).toBe(id);
  for (const change of [
    { id: newInboxId() },
    { eventId: newInboxId() },
    { devices: 0 },
    { access: { ...original.access, role: 'manager' } },
    { extra: true },
  ]) {
    desk.intercept((data) => ({ ...(data as object), ...change }));
    await expect(service.start(id, eventId)).rejects.toMatchObject({
      kind: 'review',
    });
  }
  expect(
    (
      await f.db.query(
        "select id from public.events where command='service.start'",
      )
    ).rows,
  ).toEqual([{ id: eventId }]);
  await expect(service.read()).rejects.toMatchObject({ kind: 'review' });
});
