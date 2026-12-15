import { describe, it, expect, vi } from 'vitest';
import {
  createDeviceAccessHandler,
  createDeviceAccessStore,
} from '../supabase/functions/_shared/device-access-handler';
import { newInboxId } from '../packages/core/inbox';
import { newDeviceSecret } from '../packages/core/device-access';
import {
  parseCompanionHealth,
  parseCompanionReceipt,
} from '../packages/core/service-health';

const deviceId = newInboxId(),
  id = newInboxId(),
  secret = newDeviceSecret();
const origin = 'https://shop.example.invalid';
const command = {
  id,
  deviceId,
  action: 'open-tabs',
  at: 100,
  sources: ['foodpanda', 'pathao'],
};
const receipt = { v: 1, deviceId, at: 150, requestId: id, command };
const ready = {
  requestId: id,
  state: 'ready',
  sources: [
    { source: 'foodpanda', state: 'listening' },
    { source: 'pathao', state: 'signed-out' },
  ],
};
function setup(output: unknown = receipt) {
  const sql = vi.fn<typeof fetch>(async () => Response.json(output));
  const handler = createDeviceAccessHandler({
    origins: new Set([origin]),
    store: createDeviceAccessStore(origin, 'sb_secret_test_only', sql),
  });
  const send = (health: unknown = null, other: object = {}, source = origin) =>
    handler(
      new Request(origin + '/functions/v1/device-access', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: source,
          Authorization: 'Bearer ' + secret,
        },
        body: JSON.stringify({ action: 'companion', health, ...other }),
      }),
    );
  return { sql, send };
}
describe('Device service calls', () => {
  it('allows a fixed, read-only poll with no browser-selected outlet and an exact, short-lived instruction', async () => {
    const f = setup(),
      response = await f.send();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const value = await response.json();
    expect(value).toEqual(receipt);
    expect(
      parseCompanionReceipt(value, null, {
        id: deviceId,
        kind: 'extension',
        sources: ['pathao', 'foodpanda'],
      }),
    ).toEqual(receipt);
    expect(JSON.stringify(value)).not.toContain(secret);
    const [url, init] = f.sql.mock.calls[0];
    expect(String(url)).toBe(origin + '/rest/v1/rpc/visit_service_companion');
    expect(JSON.parse(String(init?.body))).toEqual({
      p_device_token: secret,
      p_health: null,
    });
  });
  it('uses the server assignment to acknowledge a report without sending the command again', async () => {
    const f = setup({ ...receipt, command: null });
    expect((await f.send(ready)).status).toBe(200);
    expect(JSON.parse(String(f.sql.mock.calls[0][1]?.body))).toEqual({
      p_device_token: secret,
      p_health: ready,
    });
    const phone = {
      ...ready,
      state: 'battery',
      sources: [{ source: 'staff-group', state: 'muted' }],
    };
    expect(parseCompanionHealth(phone)).toEqual(phone);
    expect((await setup(null).send()).status).toBe(401);
  });
  it('rejects customer text, extra fields, mixed sources, unapproved origins and device-chosen timestamps before SQL', async () => {
    const f = setup();
    for (const change of [
      { at: 100 },
      { requestId: 'other' },
      { text: 'Customer message' },
      { state: 'sign-in' },
      { state: 'battery' },
      { sources: [...ready.sources, ready.sources[0]] },
      { sources: [...ready.sources, { source: 'calls', state: 'listening' }] },
      { sources: [{ source: 'whatsapp', state: 'signed-out' }] },
      { sources: [{ source: 'calls', state: 'listening', number: '123' }] },
    ]) {
      expect((await f.send({ ...ready, ...change })).status).toBe(400);
    }
    expect((await f.send(null, { outlet: deviceId })).status).toBe(400);
    expect(
      (await f.send(null, {}, 'https://elsewhere.example.invalid')).status,
    ).toBe(403);
    expect(f.sql).not.toHaveBeenCalled();
  });
  it('never forwards an arbitrary URL, unassigned sources, expired commands or untrusted backend fields', async () => {
    for (const bad of [
      { ...receipt, secret },
      { ...receipt, requestId: null },
      { ...receipt, at: 90100 },
      ...[
        { id: newInboxId() },
        { deviceId: newInboxId() },
        { sources: [] },
        { sources: ['foodpanda', 'foodpanda'] },
        { sources: ['bkash'] },
        { action: 'report' },
        { action: 'navigate' },
        { url: 'https://elsewhere.example.invalid' },
      ].map((change) => ({ ...receipt, command: { ...command, ...change } })),
    ]) {
      const reply = await setup(bad).send();
      expect(reply.status).toBe(503);
      expect(await reply.text()).not.toContain(secret);
    }
    expect((await setup().send(ready)).status).toBe(503);
    expect(
      (
        await setup({
          ...receipt,
          requestId: newInboxId(),
          command: null,
        }).send(ready)
      ).status,
    ).toBe(503);
    expect(() =>
      parseCompanionReceipt(receipt, null, {
        id: deviceId,
        kind: 'extension',
        sources: ['pathao'],
      }),
    ).toThrow();
    expect(() =>
      parseCompanionReceipt(receipt, null, {
        id: newInboxId(),
        kind: 'extension',
        sources: command.sources as ['foodpanda', 'pathao'],
      }),
    ).toThrow();
  });
});
