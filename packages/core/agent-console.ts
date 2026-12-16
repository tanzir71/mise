import {
  operatorTasks,
  type TaskKey,
  type OperatorSettings,
} from './operator-policy';
import { isDeviceId } from './device-access';
import { ownerTaskText } from './owner-tasks';

type TaskSubject = 'chat' | 'kitchen' | 'payment';
type Command =
  | 'start_shift'
  | 'end_shift'
  | 'read_chat'
  | 'reply'
  | 'create_order'
  | 'match_payment'
  | 'ask_human'
  | 'note'
  | 'undo'
  | 'resume'
  | 'hand_over';
export type AgentRequest = { op: Command; args: Record<string, unknown> };
export type AgentTask = { id: string; revision: number; subject: TaskSubject };
type Target = {
  id: string;
  kind: 'order' | 'credit' | 'sale';
  fingerprint: string;
  at: number;
};
export type AgentPayment = AgentTask & {
  subject: 'payment';
  amount: number;
  currency: string;
  fingerprint: string;
  targets: Target[];
  receivedAt: number;
  methodNameJson: string;
};
export type AgentChat = AgentTask & { subject: 'chat'; titleJson: string };
export type AgentKitchen = AgentTask & {
  subject: 'kitchen';
  raisedAt: number;
  number: string;
  orderId: string;
};
export type ConsoleItem = {
  id: string;
  nameJson: string;
  unitJson: string;
  unitPrice: number;
};
export interface AgentQueue {
  currency: string;
  catalogue: ConsoleItem[];
  chats: AgentChat[];
  payments: AgentPayment[];
  holds: {
    id: string;
    subjectId: string;
    state: 'waiting' | 'ready' | 'declined';
  }[];
  console: {
    shopJson: string;
    outletJson: string;
    agentJson: string;
    timezone: string;
    rules: OperatorSettings;
    orderPhone?: string | null;
    kitchen: AgentKitchen[];
    completed: (AgentTask & { requestId: string })[];
  };
}
export type AgentView = {
  status: {
    agentId: string;
    outletId: string;
    shiftId: string | null;
    paused: boolean;
  };
  allowed: Command[];
  queue: AgentQueue | null;
};
const invalid = () => Error('Refresh the current agent session.');
function assert(value: unknown): asserts value {
  if (!value) throw invalid();
}
const integer = (x: number) => Number.isSafeInteger(x) && x >= 0;
const currency = (x: string) => typeof x === 'string' && /^[A-Z]{3}$/.test(x);
const hash = (x: string) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
export const literal = (s: string) => ownerTaskText(s, 16000);
export function parseAgentView(value: unknown): AgentView {
  const view = value as AgentView;
  const { status, allowed, queue: q } = view;
  assert(
    Array.isArray(allowed) &&
      allowed.every((a) => typeof a === 'string') &&
      isDeviceId(status.agentId) &&
      isDeviceId(status.outletId) &&
      typeof status.paused === 'boolean',
  );
  if (status.paused || !status.shiftId) {
    assert(
      q === null && (status.shiftId === null || isDeviceId(status.shiftId)),
    );
    return view;
  }
  assert(isDeviceId(status.shiftId) && q && currency(q.currency));
  const c = q.console;
  literal(c.shopJson);
  literal(c.agentJson);
  literal(c.outletJson);
  assert(!c.orderPhone || /^\+[1-9]\d{6,14}$/.test(c.orderPhone));
  new Intl.DateTimeFormat('en', { timeZone: c.timezone });
  assert(
    c.rules.paused === false &&
      integer(c.rules.cap) &&
      integer(c.rules.quietStart) &&
      integer(c.rules.quietEnd),
  );
  for (const key of Object.keys(operatorTasks) as TaskKey[]) {
    const mode = c.rules.modes[key] ?? 'watch';
    assert(['watch', 'ask', 'alone'].includes(mode));
  }
  for (const rows of [
    q.catalogue,
    q.chats,
    q.payments,
    q.holds,
    c.kitchen,
    c.completed,
  ])
    assert(Array.isArray(rows) && rows.length <= 200);
  for (const t of [...q.chats, ...q.payments, ...c.kitchen, ...c.completed])
    assert(isDeviceId(t.id) && integer(t.revision));
  for (const t of c.completed)
    assert(
      isDeviceId(t.requestId) &&
        ['chat', 'payment', 'kitchen'].includes(t.subject),
    );
  for (const t of q.chats) {
    literal(t.titleJson);
    t.subject = 'chat';
  }
  for (const t of c.kitchen) {
    assert(
      integer(t.raisedAt) &&
        isDeviceId(t.orderId) &&
        typeof t.number === 'string',
    );
    t.subject = 'kitchen';
  }
  for (const t of q.catalogue) {
    assert(isDeviceId(t.id) && integer(t.unitPrice) && t.unitPrice > 0);
    literal(t.nameJson);
    literal(t.unitJson);
  }
  for (const t of q.holds)
    assert(
      isDeviceId(t.id) &&
        isDeviceId(t.subjectId) &&
        ['waiting', 'ready', 'declined'].includes(t.state),
    );
  for (const t of q.payments) {
    t.subject = 'payment';
    literal(t.methodNameJson);
    assert(
      integer(t.amount) &&
        currency(t.currency) &&
        integer(t.receivedAt) &&
        hash(t.fingerprint) &&
        Array.isArray(t.targets) &&
        t.targets.length <= 5,
    );
    for (const x of t.targets)
      assert(
        isDeviceId(x.id) &&
          hash(x.fingerprint) &&
          ['order', 'credit', 'sale'].includes(x.kind) &&
          integer(x.at),
      );
  }
  return view;
}
export function agentTasks(queue: AgentQueue) {
  return [...queue.chats, ...queue.console.kitchen, ...queue.payments].filter(
    (t) =>
      !queue.console.completed.some(
        (x) =>
          x.subject === t.subject && x.id === t.id && x.revision === t.revision,
      ),
  );
}
export function targetArgs(source: AgentPayment, t: Target) {
  return {
    paymentId: source.id,
    revision: source.revision,
    fingerprint: source.fingerprint,
    targetKind: t.kind,
    targetId: t.id,
    targetFingerprint: t.fingerprint,
  };
}
export const shortId = (id: string) => 'T-' + id.slice(-6);
