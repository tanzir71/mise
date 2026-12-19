import { expect, it, vi } from 'vitest';
import { newInboxId } from '../packages/core/inbox';
import type { ServiceSnapshot } from '../packages/core/service-health';
import {
  bindCommandReceipt,
  CommandRequestError,
} from '../apps/web/src/data/command-request';
import {
  blankServiceView,
  createServiceMonitor,
} from '../apps/web/src/data/service-monitor';

function fixture() {
  const access = {
    v: 1 as const,
    businessId: newInboxId(),
    outletId: newInboxId(),
    memberId: newInboxId(),
    role: 'owner' as const,
  };
  let now = 0, wall = 100000,
    current = true;
  const source: ServiceSnapshot = {
    v: 1,
    at: 500,
    access,
    request: null,
    devices: [
      {
        id: newInboxId(),
        businessId: access.businessId,
        outletId: access.outletId,
        kind: 'extension',
        name: 'Desk',
        enrolledAt: 1,
        expiresAt: 1000000,
        sources: ['pathao'],
        report: null,
      },
    ],
  };
  const proof = <T extends object>(value: T) =>
    bindCommandReceipt(value, () => {
      if (!current) throw Error('login changed');
    });
  const read = vi.fn(async (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    return proof(structuredClone(source));
  });
  const start = vi.fn(
    async (id: string, eventId: string, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      source.request = {
        id,
        at: 500,
        targets: [source.devices[0].id],
        memberId: access.memberId,
      };
      return proof({ v: 1 as const, id, eventId, at: 500, access, devices: 1 });
    },
  );
  let view = blankServiceView;
  const monitor = createServiceMonitor(
    { read, start },
    (state) => {
      view = state;
    },
    () => now,
    () => wall,
  );
  return {
    read,
    start,
    monitor,
    changeWall(ms: number) { wall += ms; },
    source,
    proof,
    get view() {
      return view;
    },
    expire() {
      now = 1000000;
    },
    logout() {
      current = false;
    },
  };
}
it('does not queue starts offline or accept a duplicate tap while a confirmed board is in flight', async () => {
  const f = fixture();
  await f.monitor.start();
  await f.monitor.refresh();
  expect(f.read).not.toHaveBeenCalled();
  expect(f.start).not.toHaveBeenCalled();
  await f.monitor.foreground(true);
  expect(f.view.snapshot).not.toBeNull();
  await Promise.all([
    f.monitor.start(),
    f.monitor.start(),
    f.monitor.refresh(),
  ]);
  expect(f.start).toHaveBeenCalledTimes(1);
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(f.view.snapshot?.request?.id).toBe(f.start.mock.calls[0][0]);
  await f.monitor.foreground(false);
  expect(f.view.snapshot).toBeNull();
  await f.monitor.start();
  await f.monitor.foreground(true);
  expect(f.start).toHaveBeenCalledTimes(1);
});
it('a lost reply recovers by reading the committed request with no automatic send', async () => {
  const f = fixture();
  await f.monitor.foreground(true);
  f.start.mockImplementationOnce(async (id) => {
    f.source.request = {
      id,
      at: 500,
      targets: [f.source.devices[0].id],
      memberId: f.source.access.memberId,
    };
    throw new CommandRequestError('retry');
  });
  await f.monitor.start();
  expect(f.view.retry).toBe(true);
  expect(f.view.snapshot).toBeNull();
  await f.monitor.refresh();
  expect(f.view.retry).toBe(false);
  expect(f.view.snapshot?.request?.id).toBe(f.start.mock.calls[0][0]);
  expect(f.start).toHaveBeenCalledTimes(1);
});
it('an explicit retry reuses the original request and event IDs after an unconfirmed start', async () => {
  const f = fixture();
  await f.monitor.foreground(true);
  f.start.mockRejectedValueOnce(new CommandRequestError('retry'));
  await f.monitor.start();
  await f.monitor.refresh();
  await f.monitor.refresh();
  expect(f.start).toHaveBeenCalledTimes(1);
  expect(f.view.retry).toBe(true);
  await f.monitor.start();
  expect(f.start.mock.calls[1].slice(0, 2)).toEqual(
    f.start.mock.calls[0].slice(0, 2),
  );
  expect(f.view.retry).toBe(false);
});
it.each([90000,-1])('requires a new check after a wall clock change of %i ms while the browser timer is frozen',async ms=>{
  const f=fixture();
  await f.monitor.foreground(true);
  f.changeWall(ms);
  await f.monitor.start();
  expect(f.start).not.toHaveBeenCalled();
  await f.monitor.refresh();
  await f.monitor.start();
  expect(f.start).toHaveBeenCalledOnce();
  f.monitor.close();
});
it('discards late reads after leaving the desk, even when the transport ignores abort', async () => {
  const f = fixture();
  let release!: () => void;
  f.read.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return f.proof({ ...f.source, at: 501 });
  });
  const old = f.monitor.foreground(true);
  await f.monitor.foreground(false);
  expect(f.read.mock.calls[0][0]?.aborted).toBe(true);
  await f.monitor.foreground(true);
  release();
  await old;
  expect(f.view.snapshot?.at).toBe(500);
  expect(f.view.busy).toBeNull();
  f.monitor.close();
  await f.monitor.start();
  await f.monitor.refresh();
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(f.start).not.toHaveBeenCalled();
});
it('does not display unauthenticated cached data or send under a changed account or expired enrollment', async () => {
  const stored = fixture();
  stored.read.mockResolvedValueOnce(structuredClone(stored.source));
  await stored.monitor.foreground(true);
  expect(stored.view.snapshot).toBeNull();
  const changed = fixture();
  await changed.monitor.foreground(true);
  changed.logout();
  await changed.monitor.start();
  expect(changed.start).not.toHaveBeenCalled();
  expect(changed.view.snapshot).toBeNull();
  const expired = fixture();
  await expired.monitor.foreground(true);
  expired.expire();
  await expired.monitor.start();
  expect(expired.start).not.toHaveBeenCalled();
});
