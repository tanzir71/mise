import { isDeviceId } from './device-access.ts';

export type ScreenHealth = 'ready' | 'sound' | 'stopped';
export function isScreenHealth(input: unknown): input is ScreenHealth {
  return input === 'ready' || input === 'sound' || input === 'stopped';
}

/** The response is deliberately limited to this device, code and server time. */
export function parseScreenHealthReceipt(
  input: unknown,
  requested: ScreenHealth,
  deviceId?: string,
) {
  const fail = () => Error('Check the current screen status again.');
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).sort().join(',') !== 'at,deviceId,state,v'
  )
    throw fail();
  const v = input as Record<string, unknown>;
  if (
    v.v !== 1 ||
    !isScreenHealth(v.state) ||
    v.state !== requested ||
    !isDeviceId(v.deviceId) ||
    (deviceId !== undefined && deviceId !== v.deviceId) ||
    typeof v.at !== 'number' ||
    !Number.isSafeInteger(v.at) ||
    v.at < 0 ||
    v.at > 8640000000000000
  )
    throw fail();
  return { v: 1 as const, deviceId: v.deviceId, state: v.state, at: v.at };
}
