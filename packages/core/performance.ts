/** Aggregated recorded activity. Personal responses never carry other members,
 * event IDs, customer fields, free text or even outlet order totals. */
export const measures = ['seen', 'ready', 'confirm', 'trip', 'clock'] as const;
export type Measure = (typeof measures)[number];
export type ActivitySlice = {
  memberId: string;
  age: number;
  hour: number;
  rush: boolean;
  kind: Measure;
  n: number;
  ms: number;
  measured: number;
  onTime: number;
};
export interface PersonalReport {
  v: 1;
  state: 'performance';
  memberId: string;
  outletId: string;
  serverAt: number;
  rows: ActivitySlice[];
}
export interface TeamPerson {
  id: string;
  name: string;
  role: 'owner' | 'manager' | 'kitchen' | 'staff' | 'rider';
}
export interface TeamReport extends Omit<PersonalReport, 'state'> {
  state: 'team';
  names: TeamPerson[];
}
const bad = () =>
  Error('Open your current shift or ask a manager to check access.');
const object = (s: unknown): s is Record<string, unknown> =>
  !!s && typeof s === 'object' && !Array.isArray(s);
const exact = (s: Record<string, unknown>, fields: string) =>
  Object.keys(s).sort().join() === fields.split(',').sort().join();
const id = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(v);
const quantity = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
type ReportScope = { outletId: string; memberId: string };
function summary(value: unknown, team: boolean, scope?: ReportScope) {
  const keys = 'v,state,memberId,outletId,serverAt,rows';
  if (
    !object(value) ||
    !exact(value, team ? keys + ',names' : keys) ||
    value.v !== 1 ||
    value.state !== (team ? 'team' : 'performance') ||
    !id(value.outletId) ||
    !id(value.memberId) ||
    !quantity(value.serverAt, 8640000000000000) ||
    (scope &&
      (scope.outletId !== value.outletId ||
        scope.memberId !== value.memberId)) ||
    !Array.isArray(value.rows) ||
    value.rows.length > (team ? 100000 : 3360)
  )
    throw bad();
  const seen = new Set<string>();
  const rows = value.rows.map((s): ActivitySlice => {
    if (
      !object(s) ||
      !exact(s, 'memberId,age,hour,rush,kind,n,ms,measured,onTime') ||
      !id(s.memberId) ||
      (!team && s.memberId !== value.memberId) ||
      !quantity(s.age, 27) ||
      !quantity(s.hour, 23) ||
      typeof s.rush !== 'boolean' ||
      !measures.includes(s.kind as Measure) ||
      !quantity(s.n, 1000000) ||
      s.n === 0 ||
      !quantity(s.ms) ||
      !quantity(s.measured, s.n) ||
      !quantity(s.onTime, s.measured) ||
      (s.kind === 'clock' || s.kind === 'ready'
        ? s.ms !== 0
        : s.measured !== 0) ||
      (s.kind === 'clock' && s.measured !== s.n)
    )
      throw bad();
    const key = [s.memberId, s.kind, s.age, s.hour].join('/');
    if (seen.has(key)) throw bad();
    seen.add(key);
    return {
      memberId: s.memberId,
      age: s.age,
      hour: s.hour,
      rush: s.rush,
      kind: s.kind as Measure,
      n: s.n,
      ms: s.ms,
      measured: s.measured,
      onTime: s.onTime,
    };
  });
  return {
    v: 1 as const,
    memberId: value.memberId,
    outletId: value.outletId,
    serverAt: value.serverAt,
    rows,
  };
}
export function readPersonalReport(
  value: unknown,
  scope?: ReportScope,
): PersonalReport {
  return { ...summary(value, false, scope), state: 'performance' };
}
export function readTeamReport(value: unknown, scope: ReportScope): TeamReport {
  const data = summary(value, true, scope);
  if (
    !object(value) ||
    !Array.isArray(value.names) ||
    value.names.length > 4000
  )
    throw bad();
  const members = new Set<string>();
  const names = value.names.map((p): TeamPerson => {
    if (
      !object(p) ||
      !exact(p, 'id,nameJson,role') ||
      !id(p.id) ||
      members.has(p.id) ||
      typeof p.nameJson !== 'string' ||
      !['owner', 'manager', 'staff', 'kitchen', 'rider'].includes(
        p.role as string,
      )
    )
      throw bad();
    const name: unknown = JSON.parse(p.nameJson);
    if (typeof name !== 'string' || !name.trim() || name.length > 320)
      throw bad();
    members.add(p.id);
    return { id: p.id, name, role: p.role as TeamPerson['role'] };
  });
  if (!members.has(data.memberId)) throw bad();
  return {
    ...data,
    state: 'team',
    names,
    rows: data.rows.filter((r) => members.has(r.memberId)),
  };
}
export function activityTotals(rows: ActivitySlice[], kind: Measure) {
  const selected = rows.filter((r) => r.kind === kind);
  const sum = (key: 'n' | 'ms' | 'measured' | 'onTime') => {
    const total = selected.reduce((n, r) => n + r[key], 0);
    if (!Number.isSafeInteger(total)) throw bad();
    return total;
  };
  const n = sum('n'),
    measured = sum('measured'),
    onTime = sum('onTime'),
    needed = kind === 'clock' ? 3 : 20;
  return {
    kind,
    n,
    needed,
    measured,
    onTime,
    averageMs:
      n >= needed && kind !== 'ready' && kind !== 'clock'
        ? Math.round(sum('ms') / n)
        : null,
    percent: measured >= needed ? Math.round((100 * onTime) / measured) : null,
    rushHours: [
      ...new Set(selected.filter((r) => r.rush).map((r) => r.hour)),
    ].sort((a, b) => a - b),
  };
}
