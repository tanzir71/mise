import { isDeviceId } from './device-access.ts';
import type { DeskPushContext } from './desk-push.ts';
import {
  parseServiceSnapshot,
  serviceReportLifetime,
  type ServiceSnapshot,
} from './service-health.ts';
import type { OrderPortal } from './portal-recipe.ts';

export const portalCheckInterval = 20 * 60 * 1000;
export interface PortalCheckTime {
  requestId: string;
  revision: number;
  at: number;
}
export function portalCheckDue(
  last: PortalCheckTime | undefined,
  now: PortalCheckTime,
) {
  if (
    !last ||
    last.requestId !== now.requestId ||
    last.revision !== now.revision
  )
    return 'initial';
  return now.at < last.at || now.at - last.at >= portalCheckInterval
    ? 'due'
    : 'wait';
}
interface Check {
  deviceId: string;
  source: OrderPortal;
  at: number;
  complete: boolean;
}
export interface PortalCoverage {
  snapshot: ServiceSnapshot;
  checks: Check[];
  pending: number;
  first: string | null;
}
const invalid = () => Error('Refresh the current outlet’s portal checks.');
function fields(
  value: unknown,
  keys: string,
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !== keys.split(',').sort().join(',')
  )
    throw invalid();
}
export function parsePortalCoverage(
  value: unknown,
  access: DeskPushContext,
): PortalCoverage {
  fields(value, 'v,snapshot,checks,pending,first');
  const { checks, pending, first } = value;
  const snapshot = parseServiceSnapshot(value.snapshot, access);
  if (
    value.v !== 1 ||
    !Array.isArray(checks) ||
    checks.length > snapshot.devices.length * 2 ||
    typeof pending !== 'number' ||
    !Number.isSafeInteger(pending) ||
    pending < 0 ||
    (pending === 0 ? first !== null : !isDeviceId(first))
  )
    throw invalid();
  const seen = new Set<string>();
  return {
    snapshot,
    pending,
    first: first as string | null,
    checks: checks.map((raw: unknown): Check => {
      fields(raw, 'deviceId,source,at,complete');
      const { deviceId, source, at, complete } = raw;
      const pc = snapshot.devices.find(
        (d) => d.id === deviceId && d.kind === 'extension',
      );
      if (
        !pc ||
        !snapshot.request?.targets.includes(pc.id) ||
        (source !== 'foodpanda' && source !== 'pathao') ||
        !pc.sources.includes(source) ||
        typeof at !== 'number' ||
        !Number.isSafeInteger(at) ||
        at < snapshot.request.at ||
        at > snapshot.at ||
        at >= pc.expiresAt ||
        typeof complete !== 'boolean' ||
        seen.has(pc.id + source)
      )
        throw invalid();
      seen.add(pc.id + source);
      return { deviceId: pc.id, source, at, complete };
    }),
  };
}
export type CoverageStatus =
  | { state: 'unavailable' | 'waiting' }
  | { state: 'review'; count: number; orderId: string }
  | { state: 'complete'; at: number };

// A current, successful PC report is separate evidence from a completed
// comparison. A failed import, paused board or missing second PC cancels green.
export function portalCoverageStatus(
  data: PortalCoverage,
  elapsed: number,
): CoverageStatus {
  const { snapshot, checks, pending, first } = data;
  const { request } = snapshot;
  if (!Number.isFinite(elapsed) || elapsed < 0) return { state: 'waiting' };
  if (first && pending > 0)
    return { state: 'review', count: pending, orderId: first };
  const pcs = snapshot.devices.filter((d) => d.kind === 'extension');
  if (!pcs.length) return { state: 'unavailable' };
  if (!request) return { state: 'waiting' };
  const now = snapshot.at + elapsed;
  let oldest = Infinity;
  for (const pc of pcs) {
    const report = pc.report;
    if (
      !request.targets.includes(pc.id) ||
      now >= pc.expiresAt ||
      !pc.sources.length ||
      !report ||
      report.requestId !== request.id ||
      report.state !== 'ready' ||
      now - report.at >= serviceReportLifetime
    )
      return { state: 'waiting' };
    for (const source of pc.sources) {
      const check = checks.find(
        (c) => c.deviceId === pc.id && c.source === source,
      );
      if (
        !check?.complete ||
        check.at > report.at ||
        now - check.at >= portalCheckInterval ||
        !report.sources.some(
          (s) => s.source === source && s.state === 'listening',
        )
      )
        return { state: 'waiting' };
      oldest = Math.min(oldest, check.at);
    }
  }
  return { state: 'complete', at: oldest };
}
