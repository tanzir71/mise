import { isDeviceId } from './device-access.ts';
import { parseDeskPushContext, type DeskPushContext } from './desk-push.ts';

// Three missed 30-second reports retire a ready indicator. Server time anchors
// the snapshot. The UI advances it with monotonic elapsed time, never wall time.
export const serviceReportInterval = 30_000;
export const serviceReportLifetime = 3 * serviceReportInterval;
/** Some devices pause the monotonic clock in sleep. Neither waking up nor
 * setting the system clock back should renew a previous service report. */
export function serviceReportAge(
  start: { since: number; wall: number },
  timer = performance.now(),
  wall = Date.now(),
) {
  const elapsed = timer - start.since, calendar = wall - start.wall;
  if (elapsed < 0 || calendar < 0 || !Number.isFinite(elapsed + calendar))
    return serviceReportLifetime;
  return Math.max(elapsed, calendar);
}

export const serviceSources = {
  extension: ['foodpanda', 'pathao'],
  'order-phone': ['whatsapp', 'bkash', 'nagad', 'calls', 'staff-group'],
  kitchen: [],
  counter: [],
} as const;
export type ServiceDeviceKind = keyof typeof serviceSources;
export type ServiceSource = (typeof serviceSources)[ServiceDeviceKind][number];
export const serviceSourceNames: Record<ServiceSource, string> = {
  foodpanda: 'Foodpanda',
  pathao: 'Pathao Food',
  whatsapp: 'WhatsApp',
  bkash: 'bKash',
  nagad: 'Nagad',
  calls: 'Missed calls',
  'staff-group': 'Staff group',
};
type DeviceState = 'ready' | 'stopped' | 'permission' | 'battery' | 'sound';
type SourceState =
  | 'listening'
  | 'opening'
  | 'signed-out'
  | 'recipe-broken'
  | 'permission'
  | 'muted'
  | 'stopped';
export interface ServiceReport {
  at: number;
  requestId: string | null;
  state: DeviceState;
  sources: { source: ServiceSource; state: SourceState }[];
}
export interface ServiceDevice {
  id: string;
  businessId: string;
  outletId: string;
  kind: ServiceDeviceKind;
  name: string;
  enrolledAt: number;
  expiresAt: number;
  sources: ServiceSource[];
  report: ServiceReport | null;
}
export interface ServiceRequest {
  targets: string[];
  id: string;
  at: number;
  memberId: string;
}
export interface ServiceSnapshot {
  v: 1;
  access: DeskPushContext;
  at: number;
  request: ServiceRequest | null;
  devices: ServiceDevice[];
}

const invalid = () => Error('Refresh the current outlet’s device checklist.');
function exact(
  input: unknown,
  keys: string,
): asserts input is Record<string, unknown> {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).sort().join(',') !== keys.split(',').sort().join(',')
  )
    throw invalid();
}
const time = (v: unknown): v is number =>
  typeof v === 'number' &&
  Number.isSafeInteger(v) &&
  v >= 0 &&
  v <= 8640000000000000;
function oneOf<T extends string>(input: unknown, choices: readonly T[]): T {
  if (typeof input !== 'string' || !choices.includes(input as T))
    throw invalid();
  return input as T;
}
function deviceStates(kind: ServiceDeviceKind): DeviceState[] {
  if (kind === 'order-phone')
    return ['ready', 'stopped', 'permission', 'battery', 'sound'];
  if (kind === 'extension') return ['ready', 'stopped', 'permission'];
  return ['ready', 'stopped', 'sound'];
}
function sourceStates(source: ServiceSource): SourceState[] {
  if (source === 'foodpanda' || source === 'pathao')
    return ['listening', 'opening', 'signed-out', 'recipe-broken', 'stopped'];
  if (source === 'staff-group')
    return ['listening', 'permission', 'muted', 'stopped'];
  return ['listening', 'permission', 'stopped'];
}

function parseReport(
  value: unknown,
  kind: ServiceDeviceKind,
  sources: ServiceSource[],
  enrolledAt: number,
  at: number,
): ServiceReport | null {
  if (value === null) return null;
  exact(value, 'at,requestId,state,sources');
  if (
    !time(value.at) ||
    value.at < enrolledAt ||
    value.at > at ||
    (value.requestId !== null && !isDeviceId(value.requestId)) ||
    (value.requestId !== null && (kind === 'kitchen' || kind === 'counter')) ||
    !Array.isArray(value.sources) ||
    value.sources.length > sources.length
  )
    throw invalid();
  const seen = new Set<ServiceSource>();
  return {
    at: value.at,
    requestId: value.requestId,
    state: oneOf(value.state, deviceStates(kind)),
    sources: value.sources.map((entry) => {
      exact(entry, 'source,state');
      const source = oneOf(entry.source, sources);
      if (seen.has(source)) throw invalid();
      seen.add(source);
      return { source, state: oneOf(entry.state, sourceStates(source)) };
    }),
  };
}

function scopedAccess(value: unknown, expected: DeskPushContext) {
  const access = parseDeskPushContext(value);
  const scope = parseDeskPushContext(expected);
  if (
    access.businessId !== scope.businessId ||
    access.outletId !== scope.outletId ||
    access.memberId !== scope.memberId ||
    access.role !== scope.role
  )
    throw invalid();
  return access;
}

export function parseServiceStart(
  value: unknown,
  expected: DeskPushContext,
  id: string,
  eventId: string,
) {
  exact(value, 'v,access,id,eventId,at,devices');
  if (
    value.v !== 1 ||
    !isDeviceId(id) ||
    !isDeviceId(eventId) ||
    id === eventId ||
    value.id !== id ||
    value.eventId !== eventId ||
    !time(value.at) ||
    typeof value.devices !== 'number' ||
    !Number.isSafeInteger(value.devices) ||
    value.devices < 1
  )
    throw invalid();
  return {
    v: 1 as const,
    access: scopedAccess(value.access, expected),
    id,
    eventId,
    at: value.at,
    devices: value.devices,
  };
}

/** Only server-selected enrollments and bounded status codes belong on the desk.
 * Device tokens, provider details and third-party message content stay out. */
export function parseServiceSnapshot(
  value: unknown,
  expected: DeskPushContext,
): ServiceSnapshot {
  exact(value, 'v,access,at,request,devices');
  const access = scopedAccess(value.access, expected);
  if (value.v !== 1 || !time(value.at) || !Array.isArray(value.devices))
    throw invalid();
  const at = value.at;
  let request: ServiceRequest | null = null;
  if (value.request !== null) {
    const r = value.request;
    exact(r, 'id,at,memberId,targets');
    if (
      !isDeviceId(r.id) ||
      !time(r.at) ||
      r.at > at ||
      !isDeviceId(r.memberId) ||
      !Array.isArray(r.targets) ||
      !r.targets.every(isDeviceId) ||
      new Set(r.targets).size !== r.targets.length
    )
      throw invalid();
    request = {
      id: r.id,
      at: r.at,
      memberId: r.memberId,
      targets: [...r.targets],
    };
  }
  const targets = new Set(request?.targets);
  const ids = new Set<string>();
  const devices = value.devices.map((candidate: unknown): ServiceDevice => {
    exact(
      candidate,
      'id,businessId,outletId,kind,name,enrolledAt,expiresAt,sources,report',
    );
    if (
      !isDeviceId(candidate.id) ||
      ids.has(candidate.id) ||
      candidate.businessId !== access.businessId ||
      candidate.outletId !== access.outletId ||
      typeof candidate.name !== 'string' ||
      !candidate.name.trim() ||
      Array.from(candidate.name.trim()).length > 80 ||
      !time(candidate.enrolledAt) ||
      candidate.enrolledAt > at ||
      !time(candidate.expiresAt) ||
      candidate.expiresAt <= candidate.enrolledAt ||
      !Array.isArray(candidate.sources)
    )
      throw invalid();
    ids.add(candidate.id);
    const kind = oneOf(
      candidate.kind,
      Object.keys(serviceSources) as ServiceDeviceKind[],
    );
    const allowed: readonly ServiceSource[] = serviceSources[kind];
    if (candidate.sources.length > allowed.length) throw invalid();
    const sources = candidate.sources.map((s) => oneOf(s, allowed));
    if (new Set(sources).size !== sources.length) throw invalid();
    const report = parseReport(
      candidate.report,
      kind,
      sources,
      candidate.enrolledAt,
      at,
    );
    if (
      report &&
      (report.at >= candidate.expiresAt ||
        (request &&
          report.requestId === request.id &&
          (report.at < request.at ||
            candidate.enrolledAt > request.at ||
            !targets.has(candidate.id))))
    )
      throw invalid();
    return {
      id: candidate.id,
      businessId: access.businessId,
      outletId: access.outletId,
      name: candidate.name,
      kind,
      enrolledAt: candidate.enrolledAt,
      expiresAt: candidate.expiresAt,
      sources,
      report,
    };
  });
  for (const d of devices)
    if (
      request &&
      targets.has(d.id) &&
      (d.enrolledAt > request.at ||
        d.expiresAt <= request.at ||
        (d.kind !== 'extension' && d.kind !== 'order-phone'))
    )
      throw invalid();
  if (request?.targets.some((id) => !ids.has(id))) throw invalid();
  return { v: 1, access, at, request, devices };
}

export type CompanionHealth = Omit<ServiceReport, 'at'>;
export type CompanionKind = 'extension' | 'order-phone';

// Validate the outer boundary before any service-role call. The database
// checks the exact enrollment, assigned sources and current request again.
export function parseCompanionHealth(input: unknown): CompanionHealth | null {
  if (input === null) return null;
  exact(input, 'requestId,state,sources');
  if (!Array.isArray(input.sources) || input.sources.length > 5)
    throw invalid();
  const first: unknown = input.sources[0];
  if (first !== undefined) exact(first, 'source,state');
  const phone =
    input.state === 'battery' ||
    input.state === 'sound' ||
    (first !== undefined &&
      !serviceSources.extension.some((s) => s === first.source));
  const kind = phone ? 'order-phone' : 'extension';
  const report = parseReport(
    { ...input, at: 0 },
    kind,
    [...serviceSources[kind]],
    0,
    0,
  );
  if (!report) throw invalid();
  return {
    requestId: report.requestId,
    state: report.state,
    sources: report.sources,
  };
}

export function parseCompanionReceipt(
  input: unknown,
  health: CompanionHealth | null,
  expected?: { id: string; kind: CompanionKind; sources: ServiceSource[] },
) {
  exact(input, 'v,deviceId,requestId,at,command');
  if (
    input.v !== 1 ||
    !isDeviceId(input.deviceId) ||
    !time(input.at) ||
    (input.requestId !== null && !isDeviceId(input.requestId)) ||
    (health &&
      (input.requestId !== health.requestId || input.command !== null)) ||
    (expected && expected.id !== input.deviceId)
  )
    throw invalid();
  const base = {
    v: 1 as const,
    deviceId: input.deviceId,
    requestId: input.requestId,
    at: input.at,
  };
  if (input.command === null) return { ...base, command: null };
  const command = input.command;
  exact(command, 'id,deviceId,at,action,sources');
  const action = oneOf(command.action, ['open-tabs', 'report'] as const);
  const kind = action === 'open-tabs' ? 'extension' : 'order-phone';
  const allowed: readonly ServiceSource[] = serviceSources[kind];
  if (
    !isDeviceId(command.id) ||
    command.id !== input.requestId ||
    command.deviceId !== input.deviceId ||
    !time(command.at) ||
    command.at > input.at ||
    input.at - command.at >= serviceReportLifetime ||
    !Array.isArray(command.sources) ||
    command.sources.length < 1 ||
    command.sources.length > allowed.length ||
    (expected && expected.kind !== kind)
  )
    throw invalid();
  const sources = command.sources.map((s) => oneOf(s, allowed));
  if (
    new Set(sources).size !== sources.length ||
    (expected &&
      (expected.sources.length !== sources.length ||
        !sources.every((s) => expected.sources.includes(s))))
  )
    throw invalid();
  return {
    ...base,
    command: {
      id: command.id,
      deviceId: command.deviceId,
      at: command.at,
      action,
      sources,
    },
  };
}

export type ServiceFix =
  | 'pair'
  | 'check-device'
  | 'sign-in'
  | 'check-permission'
  | 'enable-sound'
  | 'disable-battery-saver'
  | 'unmute'
  | 'check-recipe'
  | 'check-source';
export type ServiceCheckState =
  | DeviceState
  | SourceState
  | 'unknown'
  | 'waiting'
  | 'expired'
  | 'stale'
  | 'disconnected'
  | 'unavailable';
export interface ServiceCheck {
  key: string;
  deviceId: string;
  kind: ServiceDeviceKind;
  source: ServiceSource | null;
  name: string;
  state: ServiceCheckState;
  ready: boolean;
  reportedAt: number | null;
  fix: ServiceFix | null;
}
export interface ServiceProblem extends ServiceCheck {
  fix: ServiceFix;
}

function fixFor(
  state: ServiceCheckState,
  source: ServiceSource | null,
): ServiceFix | null {
  switch (state) {
    case 'ready':
    case 'listening':
    case 'waiting':
    case 'opening':
    case 'disconnected':
    case 'unavailable':
      return null;
    case 'expired':
      return 'pair';
    case 'sound':
      return 'enable-sound';
    case 'permission':
      return 'check-permission';
    case 'battery':
      return 'disable-battery-saver';
    case 'signed-out':
      return 'sign-in';
    case 'muted':
      return 'unmute';
    case 'recipe-broken':
      return 'check-recipe';
    default:
      return source ? 'check-source' : 'check-device';
  }
}

/** Only the enrolled PC and order phone receive start commands. A new
 * enrollment must never execute a command that predates its pairing. */
export function serviceInstruction(
  snapshot: ServiceSnapshot,
  deviceId: string,
  at: number,
) {
  const { request, access } = snapshot;
  const device = snapshot.devices.find((d) => d.id === deviceId);
  if (
    !device ||
    device.businessId !== access.businessId ||
    device.outletId !== access.outletId ||
    !request ||
    !request.targets.includes(device.id) ||
    !time(at) ||
    at < snapshot.at ||
    at < request.at ||
    at - request.at >= serviceReportLifetime ||
    device.enrolledAt > request.at ||
    device.expiresAt <= at ||
    device.report?.requestId === request.id ||
    (device.kind !== 'extension' && device.kind !== 'order-phone')
  )
    return null;
  return {
    id: request.id,
    deviceId: device.id,
    at: request.at,
    action:
      device.kind === 'extension'
        ? ('open-tabs' as const)
        : ('report' as const),
    sources: [...device.sources],
  };
}

/** Derive the same outstanding task on every poll. Device-level failures
 * suppress redundant channel tasks while keeping every configured row visible. */
export function serviceChecklist(
  snapshot: ServiceSnapshot,
  elapsedMs: number,
  connected: boolean,
) {
  if (
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    !time(snapshot.at + Math.floor(elapsedMs))
  )
    throw invalid();
  const now = snapshot.at + Math.floor(elapsedMs);
  const checks: ServiceCheck[] = [];
  const targets = new Set(snapshot.request?.targets);
  for (const device of snapshot.devices) {
    const { report, kind } = device;
    const request =
      kind === 'extension' || kind === 'order-phone' ? snapshot.request : null;
    const current =
      request && targets.has(device.id) && device.enrolledAt <= request.at
        ? request
        : null;
    let state: ServiceCheckState;
    if (device.expiresAt <= now) state = 'expired';
    else if (!connected) state = 'disconnected';
    else if (current && report?.requestId !== current.id)
      state = now - current.at < serviceReportLifetime ? 'waiting' : 'stale';
    else if (!report) state = 'unknown';
    else if (now - report.at >= serviceReportLifetime) state = 'stale';
    else state = report.state;
    function add(source: ServiceSource | null, status: ServiceCheckState) {
      checks.push({
        key: device.id + '/' + (source ?? 'device'),
        deviceId: device.id,
        kind,
        source,
        name: source ? serviceSourceNames[source] : device.name,
        state: status,
        ready: status === 'ready' || status === 'listening',
        reportedAt: report?.at ?? null,
        fix: fixFor(status, source),
      });
    }
    add(null, state);
    for (const source of device.sources) {
      if (state !== 'ready') {
        add(source, state === 'waiting' ? 'waiting' : 'unavailable');
        continue;
      }
      const result =
        report?.sources.find((s) => s.source === source)?.state ?? 'unknown';
      add(
        source,
        result === 'opening' &&
          (!current || now - current.at >= serviceReportLifetime)
          ? 'stopped'
          : result,
      );
    }
  }
  const ready = checks.filter((c) => c.ready).length;
  const problems = checks.filter((c): c is ServiceProblem => c.fix !== null);
  return {
    checks,
    problems,
    ready,
    total: checks.length,
    allReady: checks.length > 0 && ready === checks.length,
    canStart:
      connected &&
      elapsedMs < serviceReportLifetime &&
      snapshot.devices.some(
        (d) =>
          d.expiresAt > now &&
          (d.kind === 'extension' || d.kind === 'order-phone'),
      ),
  };
}
