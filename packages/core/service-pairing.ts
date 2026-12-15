import {
  deviceLabel,
  deviceVerification,
  isDeviceId,
  pairingLifetime,
} from './device-access.ts';
import type { DeskPushContext } from './desk-push.ts';
import {
  parseServiceSnapshot,
  serviceSources,
  type CompanionKind,
  type ServiceSource,
} from './service-health.ts';

export interface ServiceInvitation {
  id: string;
  kind: CompanionKind;
  name: string;
  sources: ServiceSource[];
  code: string;
  issuedAt: number;
  expiresAt: number;
  requests: { id: string; verification: string }[];
}
export type ServicePairingChange = { id: string; eventId: string } & (
  | {
      action: 'invite';
      kind: CompanionKind;
      name: string;
      sources: ServiceSource[];
    }
  | { action: 'cancel' | 'revoke' }
  | { action: 'approve'; requestId: string; verification: string }
);
const invalid = () =>
  Error('Check the device and the original invitation again.');
function fields(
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
function kindOf(value: unknown): CompanionKind {
  if (value !== 'extension' && value !== 'order-phone') throw invalid();
  return value;
}
function codeOf(input: unknown, kind: CompanionKind) {
  if (
    typeof input !== 'string' ||
    !(kind === 'extension' ? /^\d{6}$/ : /^[a-f0-9]{64}$/).test(input)
  )
    throw invalid();
  return input;
}
function sourcesOf(input: unknown, kind: CompanionKind) {
  const allowed: readonly string[] = serviceSources[kind];
  if (
    !Array.isArray(input) ||
    !input.length ||
    input.length > allowed.length ||
    new Set(input).size !== input.length ||
    !input.every(
      (s): s is ServiceSource => typeof s === 'string' && allowed.includes(s),
    )
  )
    throw invalid();
  return [...input];
}
function time(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 8640000000000000
  );
}
function comparison(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[0-9A-F]{4}(?:-[0-9A-F]{4}){3}$/.test(value)
  )
    throw invalid();
  return value;
}

export function parseServicePairingChange(
  input: unknown,
): ServicePairingChange {
  const action =
    input && typeof input === 'object' && 'action' in input
      ? input.action
      : undefined;
  if (
    action !== 'invite' &&
    action !== 'cancel' &&
    action !== 'approve' &&
    action !== 'revoke'
  )
    throw invalid();
  fields(
    input,
    'id,eventId,action' +
      (action === 'invite'
        ? ',kind,name,sources'
        : action === 'approve'
          ? ',requestId,verification'
          : ''),
  );
  const { id, eventId } = input;
  if (!isDeviceId(id) || !isDeviceId(eventId) || id === eventId)
    throw invalid();
  if (action === 'invite') {
    const kind = kindOf(input.kind);
    const name = deviceLabel(input.name);
    if (input.name !== name) throw invalid();
    return {
      id,
      eventId,
      action,
      kind,
      name,
      sources: sourcesOf(input.sources, kind),
    };
  }
  if (action === 'approve') {
    if (!isDeviceId(input.requestId) || [id, eventId].includes(input.requestId))
      throw invalid();
    return {
      id,
      eventId,
      action,
      requestId: input.requestId,
      verification: comparison(input.verification),
    };
  }
  return { id, eventId, action };
}

export function parseServicePairingView(
  input: unknown,
  access: DeskPushContext,
  eventId: string | null,
) {
  fields(input, 'v,eventId,snapshot,invitations');
  if (
    input.v !== 1 ||
    input.eventId !== eventId ||
    (eventId !== null && !isDeviceId(eventId)) ||
    !Array.isArray(input.invitations) ||
    input.invitations.length > 2
  )
    throw invalid();
  const snapshot = parseServiceSnapshot(input.snapshot, access);
  const seen = new Set<string>();
  const kinds = new Set<CompanionKind>();
  const invitations = input.invitations.map((i: unknown): ServiceInvitation => {
    fields(i, 'id,kind,name,sources,code,issuedAt,expiresAt,requests');
    const kind = kindOf(i.kind);
    if (
      kinds.has(kind) ||
      !isDeviceId(i.id) ||
      seen.has(i.id) ||
      i.name !== deviceLabel(i.name) ||
      !time(i.issuedAt) ||
      !time(i.expiresAt) ||
      i.issuedAt > snapshot.at ||
      i.expiresAt <= snapshot.at ||
      i.expiresAt - i.issuedAt !== pairingLifetime ||
      !Array.isArray(i.requests) ||
      i.requests.length > 5
    )
      throw invalid();
    seen.add(i.id);
    kinds.add(kind);
    const requests = i.requests.map((r: unknown) => {
      fields(r, 'id,verification');
      if (!isDeviceId(r.id) || seen.has(r.id)) throw invalid();
      seen.add(r.id);
      return { id: r.id, verification: comparison(r.verification) };
    });
    return {
      id: i.id,
      kind,
      name: deviceLabel(i.name),
      sources: sourcesOf(i.sources, kind),
      code: codeOf(i.code, kind),
      issuedAt: i.issuedAt,
      expiresAt: i.expiresAt,
      requests,
    };
  });
  return { snapshot, invitations, eventId };
}
export type ServicePairingView = ReturnType<typeof parseServicePairingView>;

/** The invitation and the device proof travel separately. Neither selects an outlet. */
export function parseServiceClaim(input: unknown) {
  fields(input, 'action,id,kind,code');
  if (input.action !== 'pair-companion' || !isDeviceId(input.id))
    throw invalid();
  const kind = kindOf(input.kind);
  return {
    action: input.action,
    id: input.id,
    kind,
    code: codeOf(input.code, kind),
  };
}
export function parseServiceClaimReceipt(
  input: unknown,
  expected: { id: string; kind: CompanionKind; tokenHash: string },
) {
  fields(input, 'v,id,kind,state,verification,expiresAt,sources');
  const { state, id, expiresAt } = input;
  if (
    input.v !== 1 ||
    (state !== 'waiting' && state !== 'approved') ||
    !isDeviceId(id) ||
    id !== expected.id ||
    kindOf(input.kind) !== expected.kind ||
    input.verification !== deviceVerification(expected.tokenHash) ||
    !time(expiresAt) ||
    !Array.isArray(input.sources) ||
    (state === 'waiting' && input.sources.length !== 0)
  )
    throw invalid();
  return {
    v: 1 as const,
    state,
    id,
    kind: expected.kind,
    expiresAt,
    verification: comparison(input.verification),
    sources: state === 'waiting' ? [] : sourcesOf(input.sources, expected.kind),
  };
}
