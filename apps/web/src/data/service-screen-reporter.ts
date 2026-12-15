import { flagEnabled } from '@mise/core/flags';
import { serviceReportInterval } from '@mise/core/service-health';
import type { ScreenHealth } from '@mise/core/service-screen';
import type { ScreenJournalRecord } from '@mise/core/device-screen-state';
import type { ScreenJournal } from './device-screen-journal';
import { createDeviceScreenSession } from './device-screen-session';

export function serviceReportingEnabled() {
  let stored = '';
  try {
    stored = localStorage.getItem('mise.flags') ?? '';
  } catch {
    /* Explicit URL opt-in still works. */
  }
  return flagEnabled('startService', location.search, stored);
}

/** Only a verified counter session or a committed kitchen pull can report
 * readiness. A cached list, an offline reload or an open tab cannot. */
export function createScreenReporter(
  send: (state: ScreenHealth) => Promise<unknown>,
  now: () => number = () => performance.now(),
) {
  let stopped = false;
  let sending = false;
  let last: { state: ScreenHealth; at: number } | undefined;
  let pending: ScreenHealth | undefined;
  async function report(state: ScreenHealth) {
    if (stopped) return;
    if (sending) {
      pending = state;
      return;
    }
    const at = now();
    if (
      last?.state === state &&
      at >= last.at &&
      at - last.at < serviceReportInterval
    )
      return;
    sending = true;
    try {
      await send(state);
      last = { state, at };
    } catch {
      // A failed report expires on the desk. Never queue it, retry the old
      // session, interrupt the order board or label a cached device ready.
      last = undefined;
    } finally {
      sending = false;
      const next = pending;
      pending = undefined;
      if (next && next !== state && !stopped) await report(next);
    }
  }
  return {
    report,
    stop() {
      stopped = true;
      pending = undefined;
    },
  };
}

export function watchServiceScreen(
  journal: ScreenJournal,
  source: ScreenJournalRecord,
) {
  if (!serviceReportingEnabled() || source.state.phase !== 'signed-in') return;
  const session = createDeviceScreenSession(journal);
  const reporter = createScreenReporter((state) =>
    session.report(source, state),
  );
  return {
    confirmed(state: 'ready' | 'sound') {
      if (!navigator.onLine) return;
      void reporter.report(
        document.visibilityState === 'visible' ? state : 'stopped',
      );
    },
    hidden() {
      if (navigator.onLine) void reporter.report('stopped');
    },
    stop() {
      reporter.stop();
      session.dispose();
    },
  };
}
