import type { CloudConnection } from '@mise/core/cloud-connection';
import { parsePortalCoverage } from '@mise/core/portal-coverage';
import { isDeviceId } from '@mise/core/device-access';
import type { LiveScope } from '@mise/core/live-store';
import {
  parseServiceSnapshot,
  parseServiceStart,
} from '@mise/core/service-health';
import {
  createDeviceAdminRequest,
  bindCommandReceipt,
  CommandRequestError,
  type CommandAccount,
} from './command-request';

/** A desk only reads and starts the currently selected outlet. Neither a
 * query string nor a cached snapshot supplies its authority. */
export function createServiceDesk(
  config: CloudConnection,
  account: CommandAccount,
  scope: LiveScope,
  deps: {
    current: () => void;
    local: () => Promise<void>;
    signal: AbortSignal;
    send: typeof fetch;
  },
) {
  const access = {
    v: 1 as const,
    businessId: scope.businessId,
    outletId: scope.anchorId,
    memberId: scope.actorId,
    role: scope.actorRole,
  };
  async function call<T extends object>(
    rpc: 'service_snapshot' | 'start_service' | 'portal_coverage',
    args: Record<string, unknown>,
    parse: (value: unknown) => T,
    signal?: AbortSignal,
  ) {
    const lifetime = signal
      ? AbortSignal.any([signal, deps.signal])
      : deps.signal;
    const request = createDeviceAdminRequest(config, account, rpc, deps.send);
    await deps.local();
    const response = await request(
      JSON.stringify({ p_outlet_id: access.outletId, ...args }),
      { 'Content-Type': 'application/json' },
      20000,
      lifetime,
    );
    await deps.local();
    const guard = () => {
      if (lifetime.aborted) throw new CommandRequestError('auth');
      deps.current();
      response.guard();
    };
    guard();
    let result: T;
    try {
      result = parse(response.value);
    } catch {
      throw new CommandRequestError('review');
    }
    return bindCommandReceipt(result, guard);
  }
  return {
    coverage(signal?: AbortSignal) {
      return call(
        'portal_coverage',
        {},
        (value) => parsePortalCoverage(value, access),
        signal,
      );
    },
    read(signal?: AbortSignal) {
      return call(
        'service_snapshot',
        {},
        (value) => parseServiceSnapshot(value, access),
        signal,
      );
    },
    async start(id: string, eventId: string, signal?: AbortSignal) {
      if (!isDeviceId(id) || !isDeviceId(eventId) || id === eventId)
        throw new CommandRequestError('review');
      return call(
        'start_service',
        { p_expected: access, p_id: id, p_event_id: eventId },
        (value) => parseServiceStart(value, access, id, eventId),
        signal,
      );
    },
  };
}
