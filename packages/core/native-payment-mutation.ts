import type { AuditEvent, Payment } from './models';
import type { NativePaymentMutation } from './payment-native-commands';
import type { PaymentFinanceRecords } from './payment-finance';
import type { LocalRowChange } from './local-outbox';
import { literalToken } from './literal-token';

export function isNativePaymentMetadataEvent(
  event: Pick<AuditEvent, 'command'>,
) {
  return (
    event.command.startsWith('payment.') ||
    ['source.payment-evidence', 'source.payment-invocation'].includes(
      event.command,
    )
  );
}
export function isNativePaymentMetadataChange(change: LocalRowChange) {
  if (change.table === 'payments') return true;
  const event = change.after as AuditEvent | null;
  return (
    change.table === 'events' && !!event && isNativePaymentMetadataEvent(event)
  );
}

/** Exact effects of the shared executor against its actual current input.
 * Metadata preimages come from the native view, never an absent ordinary row.
 * This describes a mutation; it supplies no authentication or write permit. */
export function nativePaymentMutationChanges(
  mutation: NativePaymentMutation,
  records: PaymentFinanceRecords,
  payments: readonly Payment[],
): LocalRowChange[] {
  const changes = new Map<string, LocalRowChange>();
  const add = (
    table: LocalRowChange['table'],
    key: string,
    before: unknown,
    after: unknown,
  ) => {
    const id = table + ':' + key;
    if (changes.has(id)) throw Error('Keep each native effect exactly once.');
    changes.set(id, { table, key, before, after } as LocalRowChange);
  };
  const p = mutation.payment.payment;
  add('payments', p.id, payments.find((row) => row.id === p.id) ?? null, p);
  for (const [table, before, after] of [
    ['orders', records.orders, mutation.orders],
    ['sales', records.sales, mutation.sales],
    ['creditEntries', records.entries, mutation.entries],
  ] as const)
    for (const row of after)
      add(table, row.id, before.find((old) => old.id === row.id) ?? null, row);
  for (const event of [
    mutation.payment.event,
    mutation.invocation,
    ...(mutation.payment.evidenceEvents ?? []),
    ...mutation.events,
  ]) {
    if (records.events.some((old) => old.id === event.id))
      throw Error('Keep every original native action and audit identity.');
    add('events', event.id, null, event);
  }
  return JSON.parse(literalToken([...changes.values()])) as LocalRowChange[];
}
