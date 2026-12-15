import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  createPairingDatabase,
  deviceId,
  type PairingDatabase,
} from './device-pairing-fixture';
import { newInboxId } from '../packages/core/inbox';
import {
  deviceSecretHash,
  deviceVerification,
  newDeviceSecret,
} from '../packages/core/device-access';
import {
  parseServicePairingView,
  parseServicePairingChange,
  parseServiceClaimReceipt,
  type ServicePairingChange,
} from '../packages/core/service-pairing';
import type { CompanionKind } from '../packages/core/service-health';
import {
  createDeviceAccessHandler,
  createDeviceAccessStore,
} from '../supabase/functions/_shared/device-access-handler';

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
const scope = (n = 1) => ({
  v: 1 as const,
  businessId: deviceId(1),
  outletId: outlet,
  memberId: deviceId(100 + n),
  role: n === 1 ? ('owner' as const) : ('manager' as const),
});
const manage = (
  choice: unknown,
  actor = 1,
  expected = scope(actor),
  location = outlet,
) =>
  f.asRole(
    actor,
    'authenticated',
    'select public.manage_service_pairing($1,$2,$3) data',
    [
      location,
      JSON.stringify(expected),
      choice === null ? null : JSON.stringify(choice),
    ],
  );
async function apply(change: ServicePairingChange | null, actor = 1) {
  const value = await manage(
    change && parseServicePairingChange(change),
    actor,
  );
  return parseServicePairingView(value, scope(actor), change?.eventId ?? null);
}
function invitation(kind: CompanionKind = 'extension'): ServicePairingChange {
  return {
    action: 'invite',
    kind,
    id: newInboxId(),
    eventId: newInboxId(),
    name: kind === 'extension' ? 'Shop PC' : 'Shop phone',
    sources:
      kind === 'extension' ? ['pathao', 'foodpanda'] : ['whatsapp', 'calls'],
  };
}
async function request(code: string, kind: CompanionKind = 'extension') {
  const token = newDeviceSecret(),
    id = newInboxId(),
    tokenHash = await deviceSecretHash(token);
  const read = (proof = tokenHash, current = code, type = kind) =>
    f.asRole(
      null,
      'service_role',
      'select public.claim_service_pairing($1,$2,$3,$4) data',
      [id, type, current, proof],
    );
  const visit = () =>
    f.asRole(
      null,
      'service_role',
      'select public.visit_service_companion($1,null) data',
      [token],
    );
  const check = async () =>
    parseServiceClaimReceipt(await read(), { id, kind, tokenHash });
  const approve = (parent: string): ServicePairingChange => ({
    action: 'approve',
    eventId: newInboxId(),
    id: parent,
    requestId: id,
    verification: deviceVerification(tokenHash),
  });
  return { read, check, approve, visit, id, token, tokenHash };
}
it.each(['extension', 'order-phone'] as const)(
  'pairs and revokes a %s with two-sided verification, preserving the result of a lost reply',
  async (kind) => {
    const start = invitation(kind);
    const initial = await apply(start, 2);
    const [invite] = initial.invitations;
    expect(invite.code).toMatch(
      kind === 'extension' ? /^\d{6}$/ : /^[0-9a-f]{64}$/,
    );
    expect(invite.expiresAt - invite.issuedAt).toBe(600000);
    expect((await apply(start, 2)).invitations).toEqual([invite]);
    const device = await request(invite.code, kind);
    expect(await device.visit()).toBeNull();
    expect(
      await device.read(
        device.tokenHash,
        invite.code,
        kind === 'extension' ? 'order-phone' : 'extension',
      ),
    ).toBeNull();
    const waiting = await device.check();
    expect(waiting.state).toBe('waiting');
    expect(waiting.sources).toEqual([]);
    expect(await device.check()).toEqual(waiting);
    expect(await device.visit()).toBeNull();
    const observed = await apply(null);
    expect(observed.invitations[0].requests).toEqual([
      { id: device.id, verification: waiting.verification },
    ]);
    expect(JSON.stringify(observed)).not.toContain(device.tokenHash);
    expect(JSON.stringify(observed)).not.toContain(device.token);
    const accept = device.approve(invite.id);
    await expect(
      manage({ ...accept, verification: 'WRONG' }),
    ).rejects.toThrow();
    expect(await device.visit()).toBeNull();
    const accepted = await apply(accept);
    expect(accepted.invitations).toEqual([]);
    const [paired] = accepted.snapshot.devices;
    expect(paired).toMatchObject({
      id: device.id,
      kind,
      name: invite.name,
      sources: invite.sources,
      report: null,
    });
    expect(paired.expiresAt - paired.enrolledAt).toBe(90 * 86400000);
    expect((await apply(accept)).snapshot.devices).toEqual([paired]);
    expect(await device.check()).toMatchObject({
      state: 'approved',
      verification: waiting.verification,
      sources: invite.sources,
      expiresAt: paired.expiresAt,
    });
    expect(
      await device.read(await deviceSecretHash(newDeviceSecret())),
    ).toBeNull();
    expect(await device.visit()).toMatchObject({
      deviceId: device.id,
      command: null,
    });
    expect(await (await request(invite.code, kind)).read()).toBeNull();
    const revoke = {
      action: 'revoke' as const,
      id: device.id,
      eventId: newInboxId(),
    };
    expect((await apply(revoke, 2)).snapshot.devices).toEqual([]);
    expect((await apply(revoke, 2)).snapshot.devices).toEqual([]);
    expect(await device.read()).toBeNull();
    expect(await device.visit()).toBeNull();
    expect((await apply(accept)).snapshot.devices).toEqual([]);
    const events = await f.db.query(
      "select command, after_data from public.events where command like 'service.%'",
    );
    expect(events.rows).toHaveLength(3);
    expect(JSON.stringify(events.rows)).not.toContain(device.tokenHash);
    expect(JSON.stringify(events.rows)).not.toContain(waiting.verification);
    expect(JSON.stringify(events.rows)).not.toContain('"code"');
  },
);
it('keeps invitations scoped to verified operators and rejects changed retries or extra fields before enrollment', async () => {
  const start = invitation();
  for (const n of [3, 4, 5]) await expect(manage(start, n)).rejects.toThrow();
  await expect(manage(start, 2, scope(1))).rejects.toThrow();
  await expect(manage(start, 1, scope(1), deviceId(12))).rejects.toThrow();
  for (const edit of [
    { sources: [] },
    { sources: ['calls'] },
    { sources: ['pathao', 'pathao'] },
    { name: '  ' },
    { role: 'owner' },
    { code: '123456' },
    { sources: [null] },
  ]) {
    await expect(manage({ ...start, ...edit })).rejects.toThrow();
  }
  expect((await apply(null)).invitations).toEqual([]);
  const [invite] = (await apply(start)).invitations;
  await expect(manage({ ...start, name: 'Another PC' })).rejects.toThrow();
  await expect(manage(start, 2)).rejects.toThrow();
  await expect(manage(invitation())).rejects.toThrow();
  expect((await apply(invitation('order-phone'))).invitations).toHaveLength(2);
  const device = await request(invite.code);
  await device.check();
  await expect(manage(device.approve(invite.id), 3)).rejects.toThrow();
  await expect(
    manage(device.approve(invite.id), 1, scope(1), deviceId(12)),
  ).rejects.toThrow();
  await apply({ action: 'cancel', id: invite.id, eventId: newInboxId() });
  expect(await device.read()).toBeNull();
  await expect(manage(device.approve(invite.id))).rejects.toThrow();
  expect((await apply(null)).snapshot.devices).toEqual([]);
});
it('bounds competing claims, accepts only the compared one and cannot grant on expired or replayed invitations', async () => {
  const [invite] = (await apply(invitation())).invitations;
  const devices = await Promise.all(
    Array.from({ length: 6 }, () => request(invite.code)),
  );
  for (const device of devices.slice(0, 5))
    expect((await device.check()).state).toBe('waiting');
  expect(await devices[5].read()).toBeNull();
  expect((await apply(null)).invitations[0].requests).toHaveLength(5);
  const accept = devices[2].approve(invite.id);
  await expect(
    manage({ ...accept, requestId: devices[1].id }),
  ).rejects.toThrow();
  await apply(accept);
  expect(await devices[1].read()).toBeNull();
  await expect(manage(devices[1].approve(invite.id))).rejects.toThrow();
  const [next] = (await apply(invitation())).invitations;
  const other = await request(next.code);
  await other.check();
  await f.db.query(
    'update private.service_invitations set issued_at=1,expires_at=600001 where id=$1',
    [next.id],
  );
  expect(await other.read()).toBeNull();
  await expect(manage(other.approve(next.id))).rejects.toThrow();
  expect((await apply(null)).invitations).toEqual([]);
  expect((await apply(invitation())).invitations).toHaveLength(1);
});
it('restricts the private tables, proof RPC and management call to their intended roles', async () => {
  for (const role of ['anon', 'authenticated', 'service_role'] as const) {
    for (const table of [
      'service_claims',
      'service_invitations',
      'service_pairing_changes',
    ]) {
      await expect(
        f.asRole(1, role, 'select count(*) data from private.' + table),
      ).rejects.toThrow();
    }
    if (role !== 'service_role')
      await expect(
        f.asRole(
          1,
          role,
          'select public.claim_service_pairing(null,null,null,null) data',
        ),
      ).rejects.toThrow();
    if (role !== 'authenticated')
      await expect(
        f.asRole(
          1,
          role,
          'select public.manage_service_pairing(null,null,null) data',
        ),
      ).rejects.toThrow();
  }
});
it('sends the claim proof only, denies other extension origins and rejects account or PIN operations from the allowed extension', async () => {
  const extension = 'chrome-extension://' + 'a'.repeat(32);
  const [invite] = (await apply(invitation())).invitations;
  const device = await request(invite.code);
  const sql = vi.fn<typeof fetch>(async (url, init) => {
    expect(String(url)).toBe(
      'https://shop.test/rest/v1/rpc/claim_service_pairing',
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      p_id: device.id,
      p_code: invite.code,
      p_kind: 'extension',
      p_token_hash: device.tokenHash,
    });
    return Response.json(await device.read());
  });
  const deps = {
    origins: new Set(['https://shop.test']),
    extensionOrigins: new Set([extension]),
    store: createDeviceAccessStore(
      'https://shop.test',
      'sb_secret_test_only',
      sql,
    ),
  };
  expect(() =>
    createDeviceAccessHandler({ ...deps, extensionOrigins: new Set(['*']) }),
  ).toThrow();
  const handler = createDeviceAccessHandler(deps);
  const input = {
    action: 'pair-companion',
    kind: 'extension',
    id: device.id,
    code: invite.code,
  };
  const send = (body: unknown, origin = extension) =>
    handler(
      new Request('https://shop.test/functions/v1/device-access', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          Authorization: 'Bearer ' + device.token,
        },
        body: JSON.stringify(body),
      }),
    );
  expect((await send(input, extension + 'x')).status).toBe(403);
  expect(
    (await send({ ...input, kind: 'order-phone', code: '0'.repeat(64) }))
      .status,
  ).toBe(403);
  expect((await send({ action: 'poll', id: device.id })).status).toBe(403);
  for (const edit of [
    { code: '00000' },
    { outletId: outlet },
    { token: device.token },
    { kind: 'counter' },
  ])
    expect((await send({ ...input, ...edit })).status).toBe(400);
  expect(sql).not.toHaveBeenCalled();
  const result = await send(input);
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('no-store');
  expect(result.headers.get('access-control-allow-origin')).toBe(extension);
  const body = await result.json();
  expect(body).toEqual(await device.check());
  expect(sql).toHaveBeenCalledOnce();
  sql.mockResolvedValueOnce(Response.json({ ...body, arbitrary: 'value' }));
  expect((await send(input)).status).toBe(503);
});
it('rejects substituted or malformed responses before showing any pairing information', async () => {
  await apply(invitation());
  const data = (await manage(null)) as {
    invitations: Record<string, unknown>[];
  };
  const parse = (value: unknown) =>
    parseServicePairingView(value, scope(), null);
  expect(parse(data).invitations).toHaveLength(1);
  expect(() => parseServicePairingView(data, scope(2), null)).toThrow();
  expect(() => parseServicePairingView(data, scope(), newInboxId())).toThrow();
  const [invite] = data.invitations;
  for (const edit of [
    { kind: 'counter' },
    { name: '  Shop PC' },
    { sources: ['bkash'] },
    { code: '1' },
    { requests: [{ id: newInboxId(), verification: 'invalid' }] },
    { expiresAt: 1 },
    { token: 'bad' },
  ])
    expect(() =>
      parse({ ...data, invitations: [{ ...invite, ...edit }] }),
    ).toThrow();
  expect(() => parse({ ...data, invitations: [invite, invite] })).toThrow();
  expect(() =>
    parseServicePairingChange({ ...invitation(), extra: true }),
  ).toThrow();
});
