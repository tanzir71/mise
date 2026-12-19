import { newInboxId } from '@mise/core/inbox';
import {
  serviceChecklist,
  serviceReportAge,
  type ServiceSnapshot,
} from '@mise/core/service-health';
import {
  assertLiveCommandReceipt,
  CommandRequestError,
} from './command-request';
import type { LiveStoreSession } from './live-store-session';

export interface DeskView {
  snapshot: ServiceSnapshot | null;
  since: number;
  wall: number;
  busy: 'start' | 'read' | null;
  retry: boolean;
  message: string;
}
export const blankServiceView: DeskView = {
  snapshot: null,
  since: 0,
  wall: 0,
  busy: null,
  retry: false,
  message: '',
};

/** One foreground session at a time. Starting always requires a tap and a
 * current projection. A read can reconcile a lost response, but can never send
 * a start. The next explicit retry uses both original identifiers. */
export function createServiceMonitor(
  service: Pick<LiveStoreSession['service'], 'read' | 'start'>,
  emit: (view: DeskView) => void,
  now = () => performance.now(),
  wallNow = Date.now,
) {
  let view = blankServiceView,
    visible = false,
    closed = false,
    request: AbortController | undefined;
  let pending: { id: string; eventId: string } | undefined;
  const update = (change: Partial<DeskView>) => {
    if (closed) return;
    view = { ...view, ...change, retry: !!pending };
    emit(view);
  };
  const eligible = () => visible && !closed;
  async function run(start: boolean) {
    if (!eligible() || request) return;
    if (start) {
      if (!view.snapshot) return;
      const elapsed = serviceReportAge(view, now(), wallNow());
      try {
        assertLiveCommandReceipt(view.snapshot);
        if (!serviceChecklist(view.snapshot, elapsed, true).canStart) return;
      } catch {
        update({
          ...blankServiceView,
          message: 'Refresh access to this outlet.',
        });
        return;
      }
      pending ??= { id: newInboxId(), eventId: newInboxId() };
    }
    const controller = new AbortController();
    request = controller;
    const current = () =>
      eligible() && request === controller && !controller.signal.aborted;
    let accepted = false;
    update({ busy: start ? 'start' : 'read' });
    try {
      if (start && pending) {
        const receipt = await service.start(
          pending.id,
          pending.eventId,
          controller.signal,
        );
        if (!current()) return;
        assertLiveCommandReceipt(receipt);
        accepted = true;
        pending = undefined;
        update({
          snapshot: null,
          message: 'Request sent. Checking for replies…',
        });
      }
      // Count network delay against freshness, even on a slow connection.
      const since = now(), wall = wallNow();
      const snapshot = await service.read(controller.signal);
      if (!current()) return;
      assertLiveCommandReceipt(snapshot);
      if (pending && snapshot.request?.id === pending.id) pending = undefined;
      update({
        snapshot,
        since,
        wall,
        message: pending
          ? 'Start unconfirmed. Retry the same request when ready.'
          : '',
      });
    } catch (error) {
      if (!current()) return;
      const kind =
        error instanceof CommandRequestError ? error.kind : undefined;
      if (kind === 'auth') pending = undefined;
      update({
        snapshot: null,
        message:
          kind === 'auth'
            ? 'Sign in again to check this outlet.'
            : accepted
              ? 'Request sent. Refresh to see the latest reports.'
              : pending
                ? 'Start unconfirmed. Refresh to check the original request.'
                : 'Couldn’t check this outlet. Refresh to try again.',
      });
    } finally {
      if (request === controller) {
        request = undefined;
        update({ busy: null });
      }
    }
  }
  function pause() {
    visible = false;
    request?.abort();
    request = undefined;
  }
  return {
    refresh: () => run(false),
    start: () => run(true),
    async foreground(active: boolean) {
      if (closed) return;
      if (!active) {
        pause();
        update({
          ...blankServiceView,
          message:
            'Reconnect to check this outlet. You can still save orders by hand.',
        });
      } else if (!visible) {
        visible = true;
        await run(false);
      }
    },
    close() {
      closed = true;
      pause();
      pending = undefined;
    },
  };
}
