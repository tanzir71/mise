import { describe, it, expect, vi } from 'vitest';
import {
  AccessEnded,
  beginPairing,
  checkPairing,
  visitDesk,
  type Invitation,
} from '../apps/extension/src/companion';
import { newInboxId } from '../packages/core/inbox';

const config = {
  apiUrl: 'https://install.example.test',
  publishableKey: 'sb_publishable_fixture',
};
const begin = () => beginPairing(config, '123 456');
function receipt(pc: Invitation, state = 'approved') {
  return {
    v: 1,
    id: pc.id,
    kind: 'extension',
    verification: pc.comparison,
    state,
    expiresAt: Date.now() + 60000,
    sources: state === 'waiting' ? [] : ['foodpanda'],
  };
}
async function paired() {
  const invitation = await begin();
  const result = await checkPairing(invitation, async () =>
    Response.json(receipt(invitation)),
  );
  if (result.state !== 'paired') throw Error('Expected a paired PC');
  return result;
}

describe('Shop PC authorization', () => {
  it('reuses the same proof after a lost response and discards the code on approval', async () => {
    const invitation = await begin();
    const send = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(Response.json(receipt(invitation, 'waiting')))
      .mockResolvedValueOnce(Response.json(receipt(invitation)));
    await expect(checkPairing(invitation, send)).rejects.toThrow('offline');
    const pending = await checkPairing(invitation, send);
    if (pending.state !== 'pending') throw Error('Expected a pending request');
    expect(pending.comparison).toBe(invitation.comparison);
    const result = await checkPairing(pending, send);
    expect(result).toMatchObject({
      state: 'paired',
      id: invitation.id,
      sources: ['foodpanda'],
      targets: {},
      recipes: {},
    });
    expect(result).not.toHaveProperty('code');
    expect(result).not.toHaveProperty('comparison');
    for (const [url, init] of send.mock.calls) {
      expect(url).toBe(config.apiUrl + '/functions/v1/device-access');
      expect(init).toMatchObject({
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      expect(
        new Headers(init?.headers).get('Authorization') ===
          'Bearer ' + invitation.token,
      ).toBe(true);
      expect(JSON.parse(String(init?.body))).toEqual({
        action: 'pair-companion',
        id: invitation.id,
        code: '123456',
        kind: 'extension',
      });
    }
  });

  it('refuses a changed local comparison without contacting the installation', async () => {
    const send = vi.fn<typeof fetch>();
    await expect(
      checkPairing({ ...(await begin()), comparison: 'changed' }, send),
    ).rejects.toBeInstanceOf(AccessEnded);
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects wrong devices, changed proofs, retired grants and unassigned channels', async () => {
    const pc = await begin();
    for (const change of [
      { id: newInboxId() },
      { verification: 'changed' },
      { expiresAt: Date.now() - 1 },
      { kind: 'order-phone' },
      { sources: ['whatsapp'] },
      { sources: [] },
    ]) {
      await expect(
        checkPairing(pc, async () =>
          Response.json({ ...receipt(pc), ...change }),
        ),
      ).rejects.toThrow();
    }
  });

  it('stops after a revoked or expired enrollment even across a request', async () => {
    const pc = await paired();
    const send = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 401 }),
    );
    await expect(visitDesk(pc, null, send)).rejects.toBeInstanceOf(AccessEnded);
    await expect(
      visitDesk({ ...pc, expiresAt: 0 }, null, send),
    ).rejects.toBeInstanceOf(AccessEnded);
    expect(send).toHaveBeenCalledTimes(1);
    await expect(
      visitDesk(pc, null, async () => {
        pc.expiresAt = Date.now();
        return Response.json({
          v: 1,
          deviceId: pc.id,
          at: Date.now(),
          requestId: null,
          command: null,
        });
      }),
    ).rejects.toBeInstanceOf(AccessEnded);
  });

  it('only reports assigned channels and rejects a command for a different browser or portal', async () => {
    const pc = await paired();
    const send = vi.fn<typeof fetch>();
    await expect(
      visitDesk(
        pc,
        {
          requestId: null,
          state: 'ready',
          sources: [{ source: 'pathao', state: 'opening' }],
        },
        send,
      ),
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    const id = newInboxId(),
      at = Date.now();
    const command = {
      id,
      deviceId: pc.id,
      action: 'open-tabs',
      sources: pc.sources,
      at,
    };
    for (const change of [
      { sources: ['pathao'] },
      { deviceId: newInboxId() },
      { at: at - 90000 },
      { action: 'report' },
    ]) {
      await expect(
        visitDesk(pc, null, async () =>
          Response.json({
            v: 1,
            deviceId: pc.id,
            at,
            requestId: id,
            command: { ...command, ...change },
          }),
        ),
      ).rejects.toThrow();
    }
  });

  it('never sends order fields or the pairing code in a health check', async () => {
    const pc = await paired();
    const send = vi.fn<typeof fetch>(async () =>
      Response.json({
        v: 1,
        deviceId: pc.id,
        at: Date.now(),
        requestId: null,
        command: null,
      }),
    );
    const health = {
      requestId: null,
      state: 'ready',
      sources: [{ source: 'foodpanda', state: 'signed-out' }],
    } as const;
    await visitDesk(pc, { ...health, sources: [...health.sources] }, send);
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toEqual({
      action: 'companion',
      health,
    });
  });

  it('rejects oversize, missing and malformed responses without disclosing the response', async () => {
    const pc = await paired();
    for (const response of [
      new Response(null, { status: 204 }),
      new Response('x'.repeat(4097)),
      new Response(new Uint8Array([255])),
      new Response('{}', { headers: { 'content-length': '8192' } }),
    ]) {
      await expect(visitDesk(pc, null, async () => response)).rejects.toThrow();
    }
  });
});
