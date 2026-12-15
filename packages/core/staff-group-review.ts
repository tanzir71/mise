import {
  staffId,
  staffTime,
  staffExact,
  staffObject,
  type StaffScope,
} from './staff.ts';
export const staffGroupApps = ['whatsapp', 'whatsapp-business'] as const;
export type GroupApp = (typeof staffGroupApps)[number];
export type GroupChoice =
  | {
      action: 'configure';
      eventId: string;
      previous: string | null;
      app: GroupApp;
      title: string;
    }
  | { action: 'confirm' | 'dismiss'; eventId: string; reportId: string };
export type StaffReport = {
  id: string;
  at: number;
  member: string;
  memberId: string;
  sameGroup: boolean;
  kind: 'late' | 'low-stock' | 'check-in';
  minutes: number | null;
  item: string | null;
  stockId: string | null;
  state: 'pending' | 'confirmed' | 'dismissed';
  decisionId: string | null;
  decidedAt: number | null;
};
export interface GroupReview {
  title: string;
  app: GroupApp;
  revision: string | null;
  pending: number;
  at: number;
  reports: StaffReport[];
}
export function groupScope(s: StaffScope) {
  return {
    v: 1,
    businessId: s.businessId,
    outletId: s.outletId,
    memberId: s.actorId,
    role: s.actorRole,
  };
}
const invalid = () => Error('Refresh the group and check the last decision.');
const label = (s: unknown, max: number): s is string =>
  typeof s === 'string' &&
  s.length <= max &&
  s.trim() === s &&
  !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(s);
export const validGroupTitle = (s: unknown): s is string =>
  label(s, 80) && !/[\p{Zl}\p{Zp}]/u.test(s);
export function parseGroupReview(
  value: unknown,
  scope: StaffScope,
  choice: GroupChoice | null,
): GroupReview {
  const expected = groupScope(scope);
  if (
    !staffObject(value) ||
    !staffExact(value, 'scope,at,revision,app,title,pending,reports,eventId') ||
    !staffObject(value.scope) ||
    !staffExact(value.scope, Object.keys(expected).join(',')) ||
    !Object.entries(expected).every(
      ([k, v]) => (value.scope as Record<string, unknown>)[k] === v,
    ) ||
    value.eventId !== (choice?.eventId ?? null) ||
    !staffTime(value.at) ||
    !validGroupTitle(value.title) ||
    (value.revision !== null && !staffId(value.revision)) ||
    (value.title && !value.revision) ||
    !staffGroupApps.includes(value.app as GroupApp) ||
    !Number.isSafeInteger(value.pending) ||
    (value.pending as number) < 0 ||
    !Array.isArray(value.reports) ||
    value.reports.length > 60
  )
    throw invalid();
  const reports = value.reports.map((row: unknown) => {
    if (
      !staffObject(row) ||
      !staffExact(
        row,
        'id,kind,at,memberId,member,minutes,stockId,item,state,decidedAt,decisionId,sameGroup',
      ) ||
      !staffId(row.id) ||
      !staffId(row.memberId) ||
      typeof row.sameGroup !== 'boolean' ||
      !label(row.member, 160) ||
      !row.member ||
      !staffTime(row.at) ||
      !['late', 'low-stock', 'check-in'].includes(row.kind as string) ||
      !['pending', 'confirmed', 'dismissed'].includes(row.state as string) ||
      (row.state === 'pending'
        ? row.decisionId !== null || row.decidedAt !== null
        : !staffId(row.decisionId) || !staffTime(row.decidedAt)) ||
      (row.kind === 'low-stock'
        ? !staffId(row.stockId) || !label(row.item, 512) || !row.item
        : row.item !== null || row.stockId !== null) ||
      (row.minutes !== null &&
        (row.kind !== 'late' ||
          !Number.isInteger(row.minutes) ||
          (row.minutes as number) < 1 ||
          (row.minutes as number) > 999))
    )
      throw invalid();
    return row as StaffReport;
  });
  const pending = value.pending as number;
  if (
    new Set(reports.map((r) => r.id)).size !== reports.length ||
    reports.filter((r) => r.state === 'pending').length !==
      Math.min(40, pending) ||
    reports.filter((r) => r.state !== 'pending').length > 20
  )
    throw invalid();
  if (choice) {
    if (choice.action === 'configure') {
      if (
        value.revision !== choice.eventId ||
        value.app !== choice.app ||
        value.title !== choice.title
      )
        throw invalid();
    } else if (
      !reports.some(
        (r) =>
          r.id === choice.reportId &&
          r.decisionId === choice.eventId &&
          r.state === (choice.action === 'confirm' ? 'confirmed' : 'dismissed'),
      )
    )
      throw invalid();
  }
  return {
    title: value.title,
    app: value.app as GroupApp,
    at: value.at,
    revision: value.revision,
    pending,
    reports,
  };
}
