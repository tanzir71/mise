import {
  readCloudConnection,
  type CloudConnection,
} from '@mise/core/cloud-connection';
import type { Payment, SetupSnapshot } from '@mise/core/models';
import {
  nativePaymentId,
  paymentInvocationHash,
  readNativePaymentInvocation,
  type NativePaymentInvocation,
} from '@mise/core/payment-invocations';
import { parseNativePaymentOutbox } from '@mise/core/native-payment-outbox';
import type { PhoneAuth } from './phone-auth';
import type { MiseDatabase } from './db';
import { readNativePaymentState } from './native-payment-state';
import { readNativePaymentHistoricalFacts } from './native-payment-working-data';
import { readPaymentObservations } from './payment-observations';
import { resolveCloudAuthScope } from './cloud-auth-scope';

export type PaymentOutcome = 'applied' | 'withdrawn' | 'unconfirmed';
export type HistoricalPayment = {
  id: string;
  paymentId: string;
  hash: string;
  at: number;
  type: string;
  saved: PaymentOutcome;
  details?: Pick<Payment, 'amount' | 'currency' | 'reference'>;
};

function originalDetails(invocation: NativePaymentInvocation, after: unknown) {
  const c = invocation.command;
  // An earlier action can have a different amount or reference from today's
  // payment. Use only this action's checked image or its explicit input.
  if (after && paymentInvocationHash(after) === invocation.paymentHash) {
    const payment = after as Payment;
    if (payment.id === c.paymentId && payment.outletId === c.outletId) {
      const { amount, currency, reference } = payment;
      return { amount, currency, reference };
    }
  }
  if (c.type === 'payment.capture' || c.type === 'payment.edit') {
    const { amount, currency, reference } = c.input;
    return { amount, currency, reference };
  }
}

function paymentImage(
  invocation: NativePaymentInvocation,
  changes: readonly { table: string; key: string; after: unknown }[],
) {
  return changes.find(
    (change) =>
      change.table === 'payments' &&
      change.key === invocation.command.paymentId,
  )?.after;
}

export async function historicalPayments(
  db: MiseDatabase,
  setup: SetupSnapshot,
) {
  return db.transaction('r', db.tables, async () => {
    const current = await db.setup();
    if (
      !current ||
      current.business.id !== setup.business.id ||
      current.outlet.id !== setup.outlet.id ||
      current.owner.id !== setup.owner.id ||
      (await db.syncSessions.get('active'))
    )
      return [];
    const native = await readNativePaymentState(db);
    if (native && native.state.mode !== 'restored') return [];
    const result = new Map<string, HistoricalPayment>();
    const add = (
      invocation: NativePaymentInvocation,
      saved: PaymentOutcome,
      after?: unknown,
    ) => {
      const c = invocation.command;
      if (
        c.businessId !== current.business.id ||
        c.outletId !== current.outlet.id ||
        c.actorId !== current.owner.id
      )
        return;
      const hash = paymentInvocationHash(invocation);
      const old = result.get(c.id);
      if (old && old.hash !== hash) throw Error('Review the original payment.');
      const details = old?.details ?? originalDetails(invocation, after);
      if (!old || saved !== 'unconfirmed' || (!old.details && details))
        result.set(c.id, {
          id: c.id,
          paymentId: c.paymentId,
          at: c.occurredAt,
          type: c.type,
          hash,
          saved: old && saved === 'unconfirmed' ? old.saved : saved,
          ...(details && { details }),
        });
    };
    if (native) {
      const images = new Map(
        native.projection.events.map((event) => [event.id, event.after]),
      );
      for (const action of native.projection.actions)
        add(
          action.invocation,
          'applied',
          images.get(action.invocation.command.id),
        );
      for (const action of native.projection.withdrawals ?? [])
        add(action.invocation, 'withdrawn');
      const history = await readNativePaymentHistoricalFacts(db, native);
      for (const fact of history?.facts ?? []) {
        add(
          fact.invocation,
          fact.observed.withdrawalReceipt
            ? 'withdrawn'
            : fact.observed.nativeReceipt
              ? 'applied'
              : 'unconfirmed',
          paymentImage(fact.invocation, fact.changes),
        );
      }
    }
    // Pre-canonical backups preserve terminal observations independently of
    // the restored working set. Show these even if only a withdrawal remains.
    const observations = await readPaymentObservations(db);
    for (const fact of observations?.facts ?? []) {
      add(
        fact.invocation,
        fact.observed.withdrawalReceipt
          ? 'withdrawn'
          : fact.observed.nativeReceipt
            ? 'applied'
            : 'unconfirmed',
        paymentImage(fact.invocation, fact.changes),
      );
    }
    for (const entry of await db.nativePaymentActions.toArray()) {
      const row = parseNativePaymentOutbox(entry);
      if (!row.original.marker)
        add(
          row.original.invocation,
          'unconfirmed',
          paymentImage(row.original.invocation, row.original.changes),
        );
    }
    // Ordinary backups keep the invocation in a companion event. No new
    // approval may be inferred from an amount, reference or payment ID.
    if (await db.payments.where('outletId').equals(current.outlet.id).count()) {
      const events = await db.events
        .where('outletId')
        .equals(current.outlet.id)
        .toArray();
      const byId = new Map(events.map((e) => [e.id, e]));
      for (const event of events) {
        if (!event.paymentId || result.has(event.id)) continue;
        const receipt = byId.get(nativePaymentId(event.id, 'invocation'));
        if (!receipt) continue;
        const invocation = readNativePaymentInvocation(event, [receipt]);
        if (invocation) add(invocation, 'unconfirmed', event.after);
      }
    }
    return [...result.values()].sort(
      (a, b) => b.at - a.at || b.id.localeCompare(a.id),
    );
  });
}

export async function reviewHistoricalPayment(
  db: MiseDatabase,
  setup: SetupSnapshot,
  config: CloudConnection,
  auth: PhoneAuth,
  row: HistoricalPayment,
  register: boolean,
  signal: AbortSignal,
): Promise<{ outcome: PaymentOutcome; registered: boolean }> {
  const fail = () => Error('Check the original connection and sign-in.');
  await resolveCloudAuthScope(
    config,
    import.meta.env.BASE_URL,
    setup.business.id,
    auth.key,
  );
  const permission = await auth.commandAuthorization();
  const current = async () => {
    const local = (await historicalPayments(db, setup)).find(
      (r) => r.id === row.id,
    );
    const connection = readCloudConnection(localStorage);
    if (
      signal.aborted ||
      !local ||
      local.hash !== row.hash ||
      connection?.apiUrl !== config.apiUrl ||
      connection.publishableKey !== config.publishableKey
    )
      throw fail();
    auth.assertCommandAuthorization(permission);
  };
  await current();
  const response = await fetch(
    config.apiUrl + '/rest/v1/rpc/review_restored_payment',
    {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal,
      headers: {
        apikey: config.publishableKey,
        Authorization: 'Bearer ' + permission.jwt,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_business: setup.business.id,
        p_outlet: setup.outlet.id,
        p_actor: setup.owner.id,
        p_command: row.id,
        p_hash: row.hash,
        p_register: register,
      }),
    },
  );
  if (!response.ok) throw fail();
  const reply = await response.json();
  await current();
  if (
    reply?.commandId !== row.id ||
    reply.requestHash !== row.hash ||
    typeof reply.registered !== 'boolean' ||
    (register && !reply.registered) ||
    !['applied', 'withdrawn', 'unconfirmed'].includes(reply.outcome)
  )
    throw fail();
  return { outcome: reply.outcome, registered: reply.registered };
}
