import { isDeviceId } from './device-access';
import { parseDeskPushContext } from './desk-push';
import type { LiveScope } from './live-store';
import { ownerTaskText } from './owner-tasks';

export const operatorTasks = {
  reply: 'Reply to guests',
  order: 'New orders from chats',
  status: 'Confirm and update orders',
  stock: 'Update stock counts',
  payment: 'Match recorded payments',
  courier: 'Book riders and couriers',
  refund: 'Refunds and discounts',
  supplier: 'Supplier orders',
  staff: 'Messages to staff',
} as const;
export const operatorModes = ['watch', 'ask', 'alone'] as const;
export type TaskKey = keyof typeof operatorTasks;
export interface OperatorSettings {
  modes: Record<TaskKey, (typeof operatorModes)[number]>;
  paused: boolean;
  cap: number;
  refundCap: number;
  discountBps: number;
  quietStart: number;
  quietEnd: number;
}
export type OperatorChange =
  | { action: 'read'; revision: 0; value: null }
  | { action: 'take'; revision: number; value: string | null }
  | { action: 'save'; revision: number; value: OperatorSettings };
export const workStates = {
  waiting: 'Waiting for you',
  ready: 'Ready',
  declined: 'Declined',
  person: 'A person took over',
  expired: 'Review expired',
  revoked: 'Access removed',
  policy: 'Permissions changed',
  used: 'Approval used',
};
export interface OperatorWork {
  id: string;
  subject: 'order' | 'chat' | 'supplier' | 'member' | 'stock' | 'payment';
  subjectId: string;
  label: string;
  agentJson: string;
  kind: TaskKey | 'discount';
  state: keyof typeof workStates;
  at: number;
}
export interface OperatorPage {
  revision: number;
  settings: OperatorSettings;
  currency: string;
  timezone: string;
  work: OperatorWork[];
}
const bad = () =>
  Error('Refresh operator permissions for the selected outlet.');
const fields = (v: unknown, names: string): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).sort().join(',') === names.split(',').sort().join(',');
const integer = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
export function parseOperatorPage(v: unknown, scope: LiveScope): OperatorPage {
  if (
    !fields(v, 'scope,revision,settings,currency,timezone,work') ||
    !integer(v.revision) ||
    typeof v.currency !== 'string' ||
    !/^[A-Z]{3}$/.test(v.currency) ||
    typeof v.timezone !== 'string' ||
    !v.timezone ||
    !Array.isArray(v.work) ||
    v.work.length > 100
  )
    throw bad();
  const actor = parseDeskPushContext(v.scope);
  if (
    actor.businessId !== scope.businessId ||
    actor.outletId !== scope.anchorId ||
    actor.memberId !== scope.actorId ||
    actor.role !== scope.actorRole
  )
    throw bad();
  new Intl.DateTimeFormat('en', { timeZone: v.timezone });
  const raw = v.settings;
  const s =
    fields(raw, 'modes,paused,cap,refundCap,discountBps,quietStart,quietEnd') &&
    (fields(raw.modes, 'reply,order,courier,refund,supplier,staff') ||
      fields(
        raw.modes,
        'reply,order,courier,refund,supplier,staff,status,stock',
      ))
      ? {
          ...raw,
          modes: {
            status: 'watch',
            stock: 'watch',
            payment: 'watch',
            ...raw.modes,
          },
        }
      : raw;
  if (
    !fields(s, 'modes,paused,cap,refundCap,discountBps,quietStart,quietEnd') ||
    typeof s.paused !== 'boolean' ||
    !integer(s.cap) ||
    !integer(s.refundCap) ||
    !integer(s.discountBps, 10000) ||
    !integer(s.quietStart, 1439) ||
    !integer(s.quietEnd, 1439) ||
    !fields(s.modes, Object.keys(operatorTasks).join(',')) ||
    !Object.values(s.modes).every((m) =>
      operatorModes.some((mode) => mode === m),
    )
  )
    throw bad();
  const ids = new Set<string>();
  for (const w of v.work) {
    if (
      !fields(w, 'id,subject,subjectId,label,agentJson,kind,state,at') ||
      !isDeviceId(w.id) ||
      ids.has(w.id) ||
      !isDeviceId(w.subjectId) ||
      typeof w.label !== 'string' ||
      w.label.length > 300 ||
      typeof w.kind !== 'string' ||
      (w.kind !== 'discount' && !Object.hasOwn(operatorTasks, w.kind)) ||
      typeof w.state !== 'string' ||
      !Object.hasOwn(workStates, w.state) ||
      !['order', 'chat', 'member', 'supplier', 'stock', 'payment'].includes(
        String(w.subject),
      ) ||
      typeof w.subject !== 'string' ||
      !integer(w.at, 8640000000000000)
    )
      throw bad();
    ownerTaskText(w.agentJson, 200);
    ids.add(w.id);
  }
  return {
    revision: v.revision,
    settings: s as unknown as OperatorSettings,
    currency: v.currency,
    timezone: v.timezone,
    work: v.work as OperatorWork[],
  };
}
