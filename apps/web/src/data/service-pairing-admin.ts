import type { CloudConnection } from '@mise/core/cloud-connection';
import {
  parseDeskPushContext,
  type DeskPushContext,
} from '@mise/core/desk-push';
import {
  parseServicePairingChange,
  parseServicePairingView,
  type ServicePairingChange,
} from '@mise/core/service-pairing';
import {
  createDeviceAdminRequest,
  bindCommandReceipt,
  CommandRequestError,
  type CommandAccount,
} from './command-request';

export function createServicePairingAdmin(
  config: CloudConnection,
  account: CommandAccount,
  scope: DeskPushContext,
  local: () => Promise<void>,
  send: typeof fetch = fetch,
) {
  const access = parseDeskPushContext(scope);
  const run = createDeviceAdminRequest(
    config,
    account,
    'manage_service_pairing',
    send,
  );
  return async (change: ServicePairingChange | null, signal: AbortSignal) => {
    const choice = change === null ? null : parseServicePairingChange(change);
    await local();
    if (signal.aborted) throw new CommandRequestError('auth');
    const response = await run(
      JSON.stringify({
        p_outlet_id: access.outletId,
        p_expected: access,
        p_choice: choice,
      }),
      { 'Content-Type': 'application/json' },
      20000,
      signal,
    );
    await local();
    const guard = () => {
      if (signal.aborted) throw new CommandRequestError('auth');
      response.guard();
    };
    guard();
    const view = parseServicePairingView(
      response.value,
      access,
      choice?.eventId ?? null,
    );
    return bindCommandReceipt(view, guard);
  };
}
export type ServicePairingAdmin = ReturnType<typeof createServicePairingAdmin>;
