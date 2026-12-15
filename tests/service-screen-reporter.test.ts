import { describe, it, expect, vi } from 'vitest';
import { createScreenReporter } from '../apps/web/src/data/service-screen-reporter';
import { createDeviceScreenRemote } from '../apps/web/src/data/device-screen-remote';
import { assertLiveCommandReceipt } from '../apps/web/src/data/command-request';
import {
  createDeviceAccessHandler,
  createDeviceAccessStore,
} from '../supabase/functions/_shared/device-access-handler';
import { serviceReportInterval } from '../packages/core/service-health';
import {
  deviceLifetime,
  deviceSessionLifetime,
  newDeviceSecret,
} from '../packages/core/device-access';
import { newInboxId } from '../packages/core/inbox';

const origin = 'https://screen.test';
const connection = {
  apiUrl: origin,
  publishableKey: 'sb_publishable_test_only',
};
const device = {
  id: newInboxId(),
  businessId: newInboxId(),
  outletId: newInboxId(),
  name: 'Kitchen',
  mode: 'kitchen' as const,
  createdAt: 100,
  expiresAt: 100 + deviceLifetime,
  revokedAt: null,
};
const token = newDeviceSecret(),
  session = {
    id: newInboxId(),
    deviceId: device.id,
    token: newDeviceSecret(),
    memberId: newInboxId(),
    createdAt: 101,
    expiresAt: 101 + deviceSessionLifetime,
  };
const receipt = { v: 1, deviceId: device.id, state: 'ready', at: 1000 };
function setup(response: unknown = receipt) {
  const sql = vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(response)),
  );
  const store = createDeviceAccessStore(origin, 'sb_secret_test_only', sql);
  const handler = createDeviceAccessHandler({
    origins: new Set([origin]),
    store,
  });
  const send = vi.fn<typeof fetch>(async (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set('Origin', origin);
    return handler(new Request(url, { ...init, headers }));
  });
  let current = true;
  const api = createDeviceScreenRemote(
    { connection, requestId: device.id, token },
    () => {
      if (!current) throw Error('changed');
    },
    send,
  );
  return {
    api,
    sql,
    handler,
    send,
    stop: () => {
      current = false;
    },
  };
}
describe('Screen status reporting', () => {
  it('binds a live receipt through the signed-in screen transport and discloses no credentials in either URL', async () => {
    const f = setup();
    const saved = await f.api.report(device, session, 'ready');
    expect(saved).toEqual(receipt);
    expect(() => assertLiveCommandReceipt(saved)).not.toThrow();
    expect(() => assertLiveCommandReceipt({ ...saved })).toThrow();
    expect(String(f.send.mock.calls[0][0])).toBe(
      origin + '/functions/v1/device-access',
    );
    const init = f.send.mock.calls[0][1]!;
    expect(init).toMatchObject({
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    expect(new Headers(init.headers).get('authorization')).toBe(
      'Bearer ' + token,
    );
    expect(JSON.parse(String(init.body))).toEqual({
      action: 'health',
      state: 'ready',
      sessionToken: session.token,
    });
    expect(String(f.sql.mock.calls[0][0])).toBe(
      origin + '/rest/v1/rpc/report_service_screen',
    );
    expect(JSON.parse(String(f.sql.mock.calls[0][1]!.body))).toEqual({
      p_device_token: token,
      p_session_token: session.token,
      p_state: 'ready',
    });
    f.stop();
    expect(() => assertLiveCommandReceipt(saved)).toThrow();
  });
  it('rejects caller identities, attached content, unsupported state and a missing staff session before SQL', async () => {
    const f = setup();
    for (const patch of [
      { deviceId: device.id },
      { outletId: device.outletId },
      { body: 'test' },
      { state: 'listening' },
      { sessionToken: null },
      { role: 'owner' },
    ]) {
      const request = new Request(origin + '/functions/v1/device-access', {
        method: 'POST',
        headers: {
          Origin: origin,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'health',
          sessionToken: session.token,
          state: 'ready',
          ...patch,
        }),
      });
      expect((await f.handler(request)).status).toBe(400);
    }
    expect(f.sql).not.toHaveBeenCalled();
  });
  it('rejects other device IDs, leaked response fields, mismatched state and revoked sessions', async () => {
    for (const value of [
      { ...receipt, deviceId: newInboxId() },
      { ...receipt, credential: token },
      { ...receipt, state: 'stopped' },
      null,
    ]) {
      const f = setup(value);
      await expect(f.api.report(device, session, 'ready')).rejects.toThrow();
    }
  });
  it('uses successful pulls as the only heartbeat source and coalesces identical status', async () => {
    let at = 0;
    const send = vi.fn(async () => true);
    const reporter = createScreenReporter(send, () => at);
    expect(send).not.toHaveBeenCalled();
    await reporter.report('sound');
    at = serviceReportInterval - 1;
    await reporter.report('sound');
    expect(send).toHaveBeenCalledTimes(1);
    at++;
    await reporter.report('sound');
    await reporter.report('ready');
    await reporter.report('stopped');
    reporter.stop();
    await reporter.report('ready');
    expect(send.mock.calls).toEqual([
      ['sound'],
      ['sound'],
      ['ready'],
      ['stopped'],
    ]);
  });
  it('keeps a newer hidden state and drops pending work when the screen signs out', async () => {
    for (const stop of [false, true]) {
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const send = vi.fn(async () => held);
      const reporter = createScreenReporter(send);
      const first = reporter.report('ready');
      await reporter.report('sound');
      await reporter.report('stopped');
      if (stop) reporter.stop();
      release();
      await first;
      expect(send.mock.calls).toEqual(
        stop ? [['ready']] : [['ready'], ['stopped']],
      );
    }
  });
  it('never replays a failed report in the background and accepts a fresh confirmed pull', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(Error('offline'))
      .mockResolvedValueOnce(receipt);
    const reporter = createScreenReporter(send);
    await reporter.report('ready');
    expect(send).toHaveBeenCalledTimes(1);
    await reporter.report('ready');
    expect(send).toHaveBeenCalledTimes(2);
  });
});
