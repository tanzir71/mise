import type { AuditEvent, Payment } from './models';
import type { LocalRowChange } from './local-outbox';
import {
  createNativePaymentOutbox,
  type NativePaymentOutboxEntry,
} from './native-payment-outbox';
import {
  parseNativePaymentInvocation,
  nativePaymentId,
  type NativePaymentInvocation,
} from './payment-invocations';
import {
  parseNativePaymentBackendReceipt,
  type NativePaymentBackendReceipt,
} from './payment-backend';
import {
  parsePaymentOriginalActionRef,
  type PaymentOriginalActionRef,
  type paymentOriginalReader,
} from './payment-originals';
import {
  parseOriginalCopyManifest,
  parseOriginalCopyReceipt,
  type OriginalCopyReceipt,
} from './original-copy';
import {
  PaymentEvidenceReader,
  paymentEvidenceCommand,
} from './payment-evidence';
import { literalToken } from './literal-token';
import {
  parseNativePaymentWithdrawalAction,
  type NativePaymentWithdrawalReceipt,
} from './native-payment-withdrawal';

/** Historical business facts only. No account, target, marker, group, cursor,
 * outgoing status or live permission is portable. Observed receipts do not
 * turn an unconfirmed action into an accepted canonical result. */
export interface NativePaymentWorkingFact {
  id: string;
  version: 1 | 2;
  invocation: NativePaymentInvocation;
  changes: LocalRowChange[];
  source: PaymentOriginalActionRef;
  observed: {
    copyId: string | null;
    copyReceipt: OriginalCopyReceipt | null;
    nativeReceipt: NativePaymentBackendReceipt | null;
    withdrawalReceipt?: NativePaymentWithdrawalReceipt | null;
    /** Historical request data only; importing it never resumes a decision. */
    withdrawalRequested?: boolean;
    review: NativePaymentOutboxEntry['review'];
  };
}
const same = (a: unknown, b: unknown) => literalToken(a) === literalToken(b);
const object = (v: unknown): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;
const exact = (v: Record<string, unknown>, fields: string) =>
  Object.keys(v).sort().join(',') === fields.split(',').sort().join(',');
const id = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(v);
const time = (v: unknown): v is number =>
  typeof v === 'number' &&
  Number.isSafeInteger(v) &&
  v >= 0 &&
  v <= 253402300799999;
function ensure(v: unknown): asserts v {
  if (!v)
    throw Error(
      'Keep every original working payment, source and observed outcome.',
    );
}

export function parseNativePaymentWorkingFact(
  input: unknown,
): NativePaymentWorkingFact {
  ensure(
    object(input) &&
      exact(input, 'id,version,invocation,changes,source,observed') &&
      (input.version === 1 || input.version === 2),
  );
  const invocation = parseNativePaymentInvocation(input.invocation),
    c = invocation.command,
    source = parsePaymentOriginalActionRef(input.source),
    row = createNativePaymentOutbox({
      invocation,
      changes: input.changes as LocalRowChange[],
      group: { id: c.id, index: 0 },
      marker: null,
    });
  ensure(
    input.id === c.id &&
      source.eventId === c.id &&
      source.paymentId === c.paymentId &&
      source.revision === c.revision + 1,
  );
  const observed = input.observed;
  ensure(
    object(observed) &&
      exact(
        observed,
        input.version === 2
          ? 'copyId,copyReceipt,nativeReceipt,withdrawalRequested,withdrawalReceipt,review'
          : 'copyId,copyReceipt,nativeReceipt,review',
      ) &&
      (observed.copyId === null || id(observed.copyId)),
  );
  let copyReceipt: OriginalCopyReceipt | null = null,
    nativeReceipt: NativePaymentBackendReceipt | null = null;
  if (observed.copyReceipt !== null) {
    ensure(object(observed.copyReceipt));
    const { acceptedAt, manifestHash, verification, ...manifest } =
      observed.copyReceipt;
    void acceptedAt;
    void manifestHash;
    void verification;
    copyReceipt = parseOriginalCopyReceipt(
      observed.copyReceipt,
      parseOriginalCopyManifest(manifest),
    );
    ensure(
      copyReceipt.id === observed.copyId &&
        copyReceipt.businessId === c.businessId &&
        copyReceipt.outletId === c.outletId &&
        copyReceipt.actorId === c.actorId,
    );
  }
  if (observed.nativeReceipt !== null) {
    ensure(copyReceipt);
    nativeReceipt = parseNativePaymentBackendReceipt(
      observed.nativeReceipt,
      c,
      row.original.changes.find((v) => v.table === 'payments')!
        .after as Payment,
    );
    ensure(nativeReceipt.paymentHash === invocation.paymentHash);
  }
  let withdrawalReceipt: NativePaymentWithdrawalReceipt | undefined;
  if (input.version === 2) {
    ensure(copyReceipt && observed.withdrawalRequested === true);
    if (observed.withdrawalReceipt !== null) {
      ensure(!nativeReceipt);
      withdrawalReceipt = parseNativePaymentWithdrawalAction(
        invocation,
        observed.withdrawalReceipt,
      ).receipt;
      ensure(
        same(withdrawalReceipt.ref, source) &&
          same(withdrawalReceipt.retention.copy, copyReceipt),
      );
    }
  }
  if (observed.review !== null) {
    const review = observed.review;
    ensure(
      object(review) &&
        exact(review, 'firstAt,lastAt,observations,status') &&
        time(review.firstAt) &&
        time(review.lastAt) &&
        review.lastAt >= review.firstAt &&
        typeof review.observations === 'number' &&
        Number.isSafeInteger(review.observations) &&
        review.observations >= 1 &&
        review.status === 409,
    );
  }
  return structuredClone({
    id: c.id,
    version: input.version,
    invocation,
    changes: row.original.changes,
    source,
    observed: {
      copyId: observed.copyId,
      copyReceipt,
      nativeReceipt,
      ...(input.version === 2
        ? {
            withdrawalRequested: true,
            withdrawalReceipt: withdrawalReceipt ?? null,
          }
        : {}),
      review: observed.review,
    },
  }) as NativePaymentWorkingFact;
}

/** Transient metadata projection, never a restored private outgoing envelope. */
export function nativePaymentWorkingFactRow(input: NativePaymentWorkingFact) {
  const fact = parseNativePaymentWorkingFact(input);
  return createNativePaymentOutbox({
    invocation: fact.invocation,
    changes: fact.changes,
    marker: null,
    group: { id: fact.id, index: 0 },
  });
}

/** Exact original effects proved by a complete independently checked source.
 * This rejects unrelated row changes even if they appear elsewhere in that
 * source. Backend acceptance and current authorization remain separate. */
export function assertNativePaymentWorkingFactSource(
  input: NativePaymentWorkingFact,
  reader: ReturnType<typeof paymentOriginalReader>,
) {
  const fact = parseNativePaymentWorkingFact(input),
    original = reader.read(fact.source),
    snapshot = reader.snapshot,
    expected = new Map<string, LocalRowChange>();
  ensure(same(original.invocation, fact.invocation));
  const add = (
    table: LocalRowChange['table'],
    key: string,
    before: unknown,
    after: unknown,
  ) => {
    const identity = table + ':' + key,
      prior = expected.get(identity);
    ensure(!prior || same(prior.after, before));
    expected.set(identity, {
      table,
      key,
      before: prior ? prior.before : before,
      after,
    } as LocalRowChange);
  };
  add('payments', original.after.id, original.before, original.after);
  add('events', original.event.id, null, original.event);
  const invocation = snapshot.tables.events.find(
    (e) => e.id === nativePaymentId(fact.id, 'invocation'),
  );
  ensure(invocation);
  add('events', invocation.id, null, invocation);
  const c = fact.invocation.command,
    financial =
      c.type === 'payment.record'
        ? original.financial?.events
        : c.type === 'payment.record-undo' &&
            original.financial?.posting.undo?.mode === 'performed'
          ? original.financial.undo?.events
          : [];
  ensure(financial);
  for (const event of financial) {
    const after = event.after as { id?: string } | null;
    ensure(after && id(after.id));
    add('events', event.id, null, event);
    if (['order.payment', 'order.payment-undo'].includes(event.command))
      add('orders', after.id, event.before, event.after);
    else if (['sale.record', 'sale.undo'].includes(event.command))
      add('sales', after.id, event.before, event.after);
    else if (['khata.payment', 'khata.undo'].includes(event.command))
      add('creditEntries', after.id, null, event.after);
    else ensure(false);
  }
  const evidence = new PaymentEvidenceReader(
      snapshot.tables.events,
      snapshot.tables.creditEntries,
    ),
    p = original.after;
  if (p.association)
    evidence.expand(p.association.fingerprint, p.association.at);
  for (const posting of p.postings ?? []) {
    evidence.expand(posting.target.fingerprint, posting.at);
    evidence.expand(posting.receipt.fingerprint, posting.at);
    if (posting.undo)
      evidence.expand(posting.undo.fingerprint, posting.undo.at);
  }
  const used = new Set(evidence.usedEventIds()),
    events = new Map(snapshot.tables.events.map((e) => [e.id, e]));
  for (const change of fact.changes)
    if (change.table === 'events') {
      const event = change.after as AuditEvent;
      if (event.command !== paymentEvidenceCommand) continue;
      ensure(
        used.has(event.id) &&
          same(event, events.get(event.id)) &&
          event.at === original.event.at &&
          same(event.actor, original.event.actor),
      );
      add('events', event.id, null, event);
    }
  const order = (v: LocalRowChange) => v.table + ':' + v.key;
  ensure(
    same(
      [...expected.values()].sort((a, b) => order(a).localeCompare(order(b))),
      fact.changes.slice().sort((a, b) => order(a).localeCompare(order(b))),
    ),
  );
  return fact;
}
