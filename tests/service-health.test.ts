import { describe, expect, it } from 'vitest';
import { newInboxId } from '../packages/core/inbox';
import {
  parseServiceSnapshot,
  serviceChecklist,
  serviceInstruction,
  serviceReportLifetime,
  type ServiceSnapshot,
  type ServiceDevice,
} from '../packages/core/service-health';

const now = 1_800_000_000_000;
const access = {
  v: 1 as const,
  businessId: newInboxId(),
  outletId: newInboxId(),
  memberId: newInboxId(),
  role: 'manager' as const,
};
function device(
  kind: ServiceDevice['kind'],
  sources: ServiceDevice['sources'] = [],
): ServiceDevice {
  return {
    id: newInboxId(),
    kind,
    sources,
    name: kind,
    businessId: access.businessId,
    outletId: access.outletId,
    enrolledAt: now - 86400000,
    expiresAt: now + 86400000,
    report: {
      at: now,
      requestId: null,
      state: 'ready',
      sources: sources.map((source) => ({ source, state: 'listening' })),
    },
  };
}
function snapshot(): ServiceSnapshot {
  return {
    v: 1,
    access: { ...access },
    at: now,
    request: null,
    devices: [
      device('extension', ['foodpanda', 'pathao']),
      device('order-phone', ['whatsapp', 'bkash', 'staff-group']),
      device('kitchen'),
    ],
  };
}
function check(value: unknown, elapsed = 0, online = true) {
  return serviceChecklist(parseServiceSnapshot(value, access), elapsed, online);
}
describe('Start service readiness', () => {
  it('shows only the enrolled sources, counting the live devices and one actionable sign-in failure', () => {
    const s = snapshot();
    s.devices[0].report!.sources[1].state = 'signed-out';
    const board = check(s);
    expect(board).toMatchObject({
      ready: 7,
      total: 8,
      allReady: false,
      canStart: true,
    });
    expect(board.problems).toHaveLength(1);
    expect(board.problems[0]).toMatchObject({
      key: s.devices[0].id + '/pathao',
      name: 'Pathao Food',
      state: 'signed-out',
      fix: 'sign-in',
    });
    expect(check(s, 1000).problems).toEqual(board.problems);
    s.devices[0].report!.sources[1].state = 'listening';
    expect(check(s)).toMatchObject({ ready: 8, allReady: true, problems: [] });
  });
  it('never counts an enrollment as a heartbeat, a missing channel as listening or an empty shop as fully ready', () => {
    const s = snapshot();
    s.devices[0].report = null;
    s.devices[1].report!.sources.pop();
    const board = check(s);
    expect(board.ready).toBe(4);
    expect(board.checks.slice(0, 3).map((c) => c.state)).toEqual([
      'unknown',
      'unavailable',
      'unavailable',
    ]);
    expect(board.problems.map((c) => c.fix)).toEqual([
      'check-device',
      'check-source',
    ]);
    expect(check({ ...s, devices: [] })).toMatchObject({
      ready: 0,
      total: 0,
      canStart: false,
      allReady: false,
      problems: [],
    });
  });
  it('expires each old report on the boundary and never claims a disconnected device is healthy', () => {
    const s = snapshot();
    expect(check(s, serviceReportLifetime - 1).allReady).toBe(true);
    const stale = check(s, serviceReportLifetime);
    expect(stale.ready).toBe(0);
    expect(stale.problems.map((p) => p.state)).toEqual([
      'stale',
      'stale',
      'stale',
    ]);
    expect(check(s, 0, false)).toMatchObject({
      ready: 0,
      allReady: false,
      canStart: false,
      problems: [],
    });
    expect(() => check(s, -1)).toThrow();
    expect(() => check(s, Number.NaN)).toThrow();
    s.devices[1].expiresAt = now + 20;
    expect(check(s, 20).problems.map((p) => p.fix)).toEqual(['pair']);
  });
  it.each([
    ['permission', 'check-permission'],
    ['battery', 'disable-battery-saver'],
    ['sound', 'enable-sound'],
    ['stopped', 'check-device'],
  ] as const)(
    'one phone issue (%s) creates one fix, even with three dependent sources',
    (state, fix) => {
      const s = snapshot();
      s.devices[1].report!.state = state;
      const b = check(s);
      expect(b.problems.map((p) => p.fix)).toEqual([fix]);
      expect(b.ready).toBe(4);
      expect(
        b.checks
          .filter((c) => c.deviceId === s.devices[1].id)
          .every((c) => !c.ready),
      ).toBe(true);
    },
  );
  it('keeps independent source tasks separate even if two PCs have the same name', () => {
    const s = snapshot();
    s.devices.push(device('extension', ['foodpanda']));
    s.devices[0].report!.sources[0].state = 'recipe-broken';
    s.devices[3].report!.sources[0].state = 'signed-out';
    s.devices[1].report!.sources[2].state = 'muted';
    const b = check(s);
    expect(b.problems.map((c) => c.fix)).toEqual([
      'check-recipe',
      'unmute',
      'sign-in',
    ]);
    expect(new Set(b.problems.map((c) => c.key)).size).toBe(3);
  });
  it('does not mark an old report ready while a new request needs acknowledgement', () => {
    const s = snapshot();
    s.request = {
      at: now,
      id: newInboxId(),
      memberId: access.memberId,
      targets: s.devices.slice(0, 2).map((d) => d.id),
    };
    const [pc, phone, screen] = s.devices;
    expect(serviceInstruction(s, pc.id, now)).toEqual({
      id: s.request.id,
      deviceId: pc.id,
      at: now,
      action: 'open-tabs',
      sources: ['foodpanda', 'pathao'],
    });
    expect(serviceInstruction(s, phone.id, now)?.action).toBe('report');
    expect(serviceInstruction(s, screen.id, now)).toBeNull();
    expect(serviceInstruction(s, newInboxId(), now)).toBeNull();
    expect(check(s)).toMatchObject({ ready: 1, problems: [] });
    expect(check(s).checks[0].state).toBe('waiting');
    const deadline = now + serviceReportLifetime;
    expect(serviceInstruction(s, phone.id, deadline)).toBeNull();
    expect(
      check(s, serviceReportLifetime).problems.map((p) => p.state),
    ).toEqual(['stale', 'stale', 'stale']);
    pc.report!.requestId = s.request.id;
    expect(serviceInstruction(s, pc.id, now)).toBeNull();
    expect(check(s).ready).toBe(4);
    phone.report!.requestId = s.request.id;
    expect(check(s).allReady).toBe(true);
  });
  it('does not deliver old commands to a later enrollment, an expired PC or another outlet', () => {
    const s = snapshot();
    s.request = {
      at: now - 1,
      id: newInboxId(),
      memberId: access.memberId,
      targets: [s.devices[0].id],
    };
    const pc = s.devices[0];
    pc.enrolledAt = now;
    expect(serviceInstruction(s, pc.id, now)).toBeNull();
    pc.enrolledAt = now - 20;
    pc.expiresAt = now + 1;
    expect(serviceInstruction(s, pc.id, now + 1)).toBeNull();
    pc.outletId = newInboxId();
    expect(serviceInstruction(s, pc.id, now)).toBeNull();
  });
  it('bounds an opening state even when the extension still sends fresh heartbeats', () => {
    const s = snapshot();
    s.devices[0].report!.sources[0].state = 'opening';
    expect(check(s).checks[1]).toMatchObject({
      state: 'stopped',
      fix: 'check-source',
    });
    s.request = {
      at: now - serviceReportLifetime,
      id: newInboxId(),
      memberId: access.memberId,
      targets: [s.devices[0].id],
    };
    s.devices[0].report!.requestId = s.request.id;
    s.devices[0].report!.sources[0].state = 'opening';
    expect(check(s).checks[1]).toMatchObject({
      state: 'stopped',
      fix: 'check-source',
    });
  });
  it('detaches reports and rejects unknown, mismatched or sensitive fields', () => {
    const s = snapshot();
    const parsed = parseServiceSnapshot(s, access);
    const pc = s.devices[0];
    pc.report!.state = 'stopped';
    pc.sources.pop();
    expect(serviceChecklist(parsed, 0, true).allReady).toBe(true);
    const x = snapshot();
    const bad = (device: unknown) => () =>
      parseServiceSnapshot({ ...x, devices: [device] }, access);
    const [first] = x.devices;
    for (const change of [
      { token: 'never sent' },
      { businessId: newInboxId() },
      { outletId: newInboxId() },
      { kind: 'other' },
      { sources: ['whatsapp'] },
      { sources: ['foodpanda', 'foodpanda'] },
      { report: { ...first.report, at: now + 1 } },
      { report: { ...first.report, at: first.enrolledAt - 1 } },
      { report: { ...first.report, state: 'battery' } },
      {
        report: {
          ...first.report,
          sources: [{ source: 'pathao', state: 'muted' }],
        },
      },
      {
        report: {
          ...first.report,
          sources: [first.report!.sources[0], first.report!.sources[0]],
        },
      },
      { report: { ...first.report, body: 'customer message' } },
    ])
      expect(bad({ ...first, ...change })).toThrow();
    expect(() => check({ ...x, devices: [first, first] })).toThrow();
    expect(() =>
      check({ ...x, access: { ...access, memberId: newInboxId() } }),
    ).toThrow();
    expect(() =>
      check({ ...x, access: { ...access, role: 'owner' } }),
    ).toThrow();
    expect(() =>
      check({ ...x, access: { ...access, role: 'staff' } }),
    ).toThrow();
    expect(() => check({ ...x, secret: 'not part of the response' })).toThrow();
  });
});
