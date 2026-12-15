import { expect, it } from 'vitest';
import { deviceId } from './device-pairing-fixture';
import {
  parseGroupReview,
  groupScope,
} from '../packages/core/staff-group-review';
import { newInboxId } from '../packages/core/inbox';
import { createDeviceAccessStore } from '../supabase/functions/_shared/device-access-handler';
const scope = {
  businessId: deviceId(1),
  outletId: deviceId(11),
  actorId: deviceId(101),
  actorRole: 'owner' as const,
};
const report = {
  id: newInboxId(),
  kind: 'check-in',
  memberId: deviceId(104),
  member: 'Karim',
  stockId: null,
  item: null,
  at: 12,
  minutes: null,
  state: 'pending',
  decisionId: null,
  decidedAt: null,
  sameGroup: true,
};
const page = {
  scope: groupScope(scope),
  at: 18,
  revision: newInboxId(),
  title: 'Shorshe Team',
  app: 'whatsapp',
  eventId: null,
  pending: 1,
  reports: [report],
};
it('checks the account, outlet, counts, decision and complete group report before showing a receipt', () => {
  expect(parseGroupReview(page, scope, null).reports[0]).toEqual(report);
  for (const change of [
    { scope: { ...page.scope, memberId: deviceId(102) } },
    { scope: { ...page.scope, outletId: deviceId(12) } },
    { pending: 0 },
    { revision: null },
    { title: '\n' },
    { pending: 2, reports: [report, report] },
    { eventId: newInboxId() },
  ])
    expect(() =>
      parseGroupReview({ ...page, ...change }, scope, null),
    ).toThrow();
  for (const change of [
    { state: 'confirmed' },
    { memberId: null },
    { member: '\u202eKarim' },
    { kind: 'low-stock' },
    { minutes: 10 },
    { text: 'untrusted' },
    { sameGroup: null },
    { decisionId: newInboxId() },
  ])
    expect(() =>
      parseGroupReview(
        { ...page, reports: [{ ...report, ...change }] },
        scope,
        null,
      ),
    ).toThrow();
  const choice = {
    action: 'confirm' as const,
    eventId: newInboxId(),
    reportId: report.id,
  };
  const confirmed = {
    ...page,
    pending: 0,
    eventId: choice.eventId,
    reports: [
      {
        ...report,
        state: 'confirmed',
        decisionId: choice.eventId,
        decidedAt: 18,
      },
    ],
  };
  expect(parseGroupReview(confirmed, scope, choice).pending).toBe(0);
  expect(() =>
    parseGroupReview(confirmed, scope, { ...choice, action: 'dismiss' }),
  ).toThrow();
  expect(() =>
    parseGroupReview(confirmed, scope, { ...choice, reportId: newInboxId() }),
  ).toThrow();
  expect(() =>
    parseGroupReview({ ...confirmed, reports: [] }, scope, choice),
  ).toThrow();
});
it('routes staff reports to a dedicated service call with normalized fields only', async () => {
  const calls: unknown[] = [];
  const adapter = createDeviceAccessStore(
    'https://shop.example.test',
    'sb_secret_' + 'fixture',
    async (url, options) => {
      expect(String(url)).toBe(
        'https://shop.example.test/rest/v1/rpc/receive_staff_group',
      );
      expect(options?.redirect).toBe('error');
      calls.push(JSON.parse(String(options?.body)));
      return Response.json(true);
    },
  );
  const obs = {
    sender: '+8801700000001',
    at: 12,
    key: 'a'.repeat(64),
    suggestion: { kind: 'late' as const, minutes: 15 },
  };
  const device = newInboxId(),
    proof = 'b'.repeat(64),
    hash = 'c'.repeat(64);
  expect(
    await adapter.phoneAlerts!.group!(proof, device, hash, obs, report.id),
  ).toBe(true);
  expect(calls).toEqual([
    {
      p_device: device,
      p_proof: proof,
      p_group_key: hash,
      p_observation: obs,
      p_report_id: report.id,
    },
  ]);
});
