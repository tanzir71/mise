import type { InboxItem } from './inbox';
import type { AuditEvent, Payment } from './models';
import type { NativePaymentCanonicalProjection } from './native-payment-canonical';
import {
  parseNativePaymentOutbox,
  type NativePaymentOutboxEntry,
} from './native-payment-outbox';
import {
  nativePaymentCanonicalCoverage,
  type NativePaymentQueueScope,
} from './native-payment-coverage';
import type { LocalOutboxEntry } from './local-outbox';
import { isNativePaymentMetadataChange } from './native-payment-mutation';
import { validatePaymentHistory } from './payment-history';
import { literalToken } from './literal-token';

const same = (a: unknown, b: unknown) => literalToken(a) === literalToken(b);
const fail = () =>
  Error('Keep every accepted payment and its exact original working actions.');

/** Materialize metadata through genuine original before/after actions. Current
 * financial rows remain independent; no row difference becomes an instruction,
 * backend acknowledgement or permission. */
export function projectNativePaymentWorking(
  accepted: NativePaymentCanonicalProjection,
  input: readonly NativePaymentOutboxEntry[],
  queue: readonly LocalOutboxEntry[],
  sources: readonly InboxItem[],
) {
  const rows = input.map(parseNativePaymentOutbox),
    known = new Set([
      ...accepted.actions.map((a) => a.invocation.command.id),
      ...(accepted.withdrawals ?? []).map((w) => w.invocation.command.id),
    ]),
    covered = new Map<
      string,
      {
        scope: NativePaymentQueueScope;
        uploadId: string;
        rows: NativePaymentOutboxEntry[];
      }
    >(),
    pending: NativePaymentOutboxEntry[] = [];
  const markers = new Map<string, NativePaymentOutboxEntry[]>();
  for (const row of rows)
    if (row.original.marker) {
      const group = markers.get(row.original.marker.entryId) ?? [];
      group.push(row);
      markers.set(row.original.marker.entryId, group);
    }
  for (const [id, group] of markers) {
    group.sort((a, b) => a.original.group.index - b.original.group.index);
    const marker = queue.find((q) => q.id === id),
      first = group[0].original.marker!,
      composed = new Map<
        string,
        NativePaymentOutboxEntry['original']['changes'][number]
      >();
    if (
      !marker ||
      marker.uploadId !== first.uploadId ||
      marker.sequence !== first.sequence ||
      marker.status !== 'retained' ||
      marker.commands.length ||
      marker.receipts.length ||
      group.some(
        (row, i) =>
          row.original.group.index !== i ||
          row.original.group.id !== group[0].original.group.id ||
          !same(row.original.marker, first),
      )
    )
      throw fail();
    for (const row of group)
      for (const change of row.original.changes) {
        const key = change.table + ':' + change.key,
          prior = composed.get(key);
        if (prior && !same(prior.after, change.before)) throw fail();
        composed.set(key, {
          ...change,
          before: prior ? prior.before : change.before,
        });
      }
    const order = (change: { table: string; key: string }) =>
      change.table + ':' + change.key;
    if (
      !same(
        [...composed.values()].sort((a, b) => order(a).localeCompare(order(b))),
        marker.changes.slice().sort((a, b) => order(a).localeCompare(order(b))),
      )
    )
      throw fail();
  }
  if (
    queue.some(
      (q) =>
        q.changes.some(isNativePaymentMetadataChange) && !markers.has(q.id),
    )
  )
    throw fail();
  for (const row of rows) {
    const c = row.original.invocation.command;
    if (
      c.businessId !== accepted.businessId ||
      c.outletId !== accepted.outletId
    )
      throw fail();
    if (!known.has(row.id)) {
      pending.push(row);
      continue;
    }
    const m = row.original.marker;
    if (!m) throw fail();
    const scope = {
        businessId: c.businessId,
        outletId: c.outletId,
        actorId: c.actorId,
        targetHash: m.targetHash,
        accountHash: m.accountHash,
      },
      key = literalToken([scope, m.uploadId]),
      group = covered.get(key) ?? { scope, uploadId: m.uploadId, rows: [] };
    group.rows.push(row);
    covered.set(key, group);
  }
  for (const group of covered.values())
    nativePaymentCanonicalCoverage(
      group.rows,
      queue,
      group.scope,
      group.uploadId,
      accepted,
    );
  const payments = new Map(
      accepted.payments.map((p) => [p.id, structuredClone(p)]),
    ),
    events = new Map(accepted.events.map((e) => [e.id, structuredClone(e)])),
    ids = new Set<string>();
  pending.sort(
    (a, b) =>
      a.original.invocation.command.paymentId.localeCompare(
        b.original.invocation.command.paymentId,
      ) ||
      a.original.invocation.command.revision -
        b.original.invocation.command.revision,
  );
  for (const row of pending) {
    if (ids.has(row.id)) throw fail();
    ids.add(row.id);
    const c = row.original.invocation.command,
      change = row.original.changes.find(
        (v) => v.table === 'payments' && v.key === c.paymentId,
      )!;
    if (
      !same(payments.get(c.paymentId) ?? null, change.before) ||
      (payments.get(c.paymentId)?.revision ?? 0) !== c.revision
    )
      throw fail();
    payments.set(c.paymentId, structuredClone(change.after as Payment));
    for (const value of row.original.changes.filter(
      isNativePaymentMetadataChange,
    )) {
      if (value.table !== 'events') continue;
      if (events.has(value.key)) throw fail();
      events.set(value.key, structuredClone(value.after as AuditEvent));
    }
  }
  const result = {
    payments: [...payments.values()],
    events: [...events.values()],
    pending,
  };
  validatePaymentHistory(result.payments, result.events, sources);
  return result;
}
