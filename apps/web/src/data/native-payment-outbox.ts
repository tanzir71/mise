import Dexie from 'dexie';
import type { MiseDatabase } from './db';
import type { OriginalCopyIdentity } from './original-copies';
import type { Payment } from '@mise/core/models';
import {
  executeNativePaymentCommand,
  type NativePaymentMutation,
} from '@mise/core/payment-native-commands';
import {
  createNativePaymentOutbox,
  parseNativePaymentOutbox,
  nativePaymentOutboxMaxEntries,
  nativePaymentOutboxMaxBytes,
  type NativePaymentOutboxEntry,
  type NativePaymentMarker,
} from '@mise/core/native-payment-outbox';
import {
  parseNativePaymentInvocation,
  parseNativePaymentCommand,
  type NativePaymentCommand,
} from '@mise/core/payment-invocations';
import {
  nativePaymentMutationChanges,
  isNativePaymentMetadataChange,
  isNativePaymentMetadataEvent,
} from '@mise/core/native-payment-mutation';
import {
  assertNativePaymentScope,
  assertNativePaymentAccess,
  type NativePaymentAccess,
} from './native-payment-access';
import { readPaymentWorkingRecords } from './payment-working-records';
import { readPaymentWorkingBackup } from './payment-working-backup';
import { readNativePaymentState } from './native-payment-state';
import { readNativePaymentHistoricalFacts } from './native-payment-working-data';
import { assertOriginalPaymentNotWithdrawn } from './payment-observations';
import { parseLocalCloudState } from '@mise/core/local-outbox';
import {
  readCanonicalState,
  assertCanonicalState,
} from './cloud-canonical-state';
import { literalToken } from '@mise/core/literal-token';
import type { LocalRowChange } from '@mise/core/local-outbox';
import { withNativeOutboxCapture } from './outbox-capture';
const workingMutations = new WeakMap<
  NativePaymentMutation,
  readonly LocalRowChange[]
>();

/** Composition proves that a retained legacy marker contains ONLY its explicit
 * native actions. No unrelated retained/raw writes may be skipped by delivery. */
export function composeNativePaymentChanges(
  rows: readonly NativePaymentOutboxEntry[],
) {
  const changes = new Map<string, LocalRowChange>();
  for (const row of rows)
    for (const change of row.original.changes) {
      const key = change.table + ':' + change.key,
        old = changes.get(key);
      if (old && literalToken(old.after) !== literalToken(change.before))
        throw Error(
          'Keep native action rows in their actual transaction order.',
        );
      changes.set(key, { ...change, before: old ? old.before : change.before });
    }
  return [...changes.values()];
}
const sorted = (rows: readonly LocalRowChange[]) =>
  rows
    .slice()
    .sort((a, b) =>
      (a.table + ':' + a.key).localeCompare(b.table + ':' + b.key),
    );
export function nativePaymentChangesEqual(
  a: readonly LocalRowChange[],
  b: readonly LocalRowChange[],
) {
  return literalToken(sorted(a)) === literalToken(sorted(b));
}
/** The same native transaction owns money, all original audits, this immutable
 * journal and its shared legacy queue position. A caught failure still aborts. */
export async function recordNativePaymentMutation<T>(
  db: MiseDatabase,
  mutation: NativePaymentMutation,
  write: () => Promise<T>,
  identity: OriginalCopyIdentity | null = null,
  current: () => void = () => {},
) {
  const tx = Dexie.currentTransaction;
  if (!tx || tx.db !== db || tx.mode !== 'readwrite')
    throw Error('Record the native payment and its outbox in one transaction.');
  try {
    current();
    const invocation = parseNativePaymentInvocation(mutation.invocation.after),
      c = invocation.command,
      saved = await db.nativePaymentActions.get(c.id);
    await assertOriginalPaymentNotWithdrawn(db, c.id);
    if (saved)
      throw Error('Recover the original native action before reusing its ID.');
    const working = workingMutations.get(mutation),
      captured = await withNativeOutboxCapture(
        db,
        c.id,
        write,
        working?.filter(isNativePaymentMetadataChange),
      );
    if (working && !nativePaymentChangesEqual(working, captured.changes))
      throw Error(
        'Keep every actual financial effect with its exact native metadata.',
      );
    if (identity && !captured.marker)
      throw Error('Keep the native payment in its actual connected queue.');
    let marker: NativePaymentMarker | null = null;
    if (captured.marker) {
      const { state, entry } = captured.marker;
      if (
        !identity ||
        state.phase !== 'ready' ||
        state.businessId !== c.businessId ||
        state.outletId !== c.outletId ||
        state.ownerId !== c.actorId ||
        identity.businessId !== c.businessId ||
        identity.outletId !== c.outletId ||
        identity.actorId !== c.actorId ||
        identity.targetHash !== state.targetHash ||
        entry.status !== 'retained' ||
        entry.commands.length ||
        entry.receipts.length
      )
        throw Error(
          'Use the actual native payment account, scope and queue position.',
        );
      marker = {
        entryId: entry.id,
        uploadId: state.uploadId,
        sequence: entry.sequence,
        targetHash: identity.targetHash,
        accountHash: identity.accountHash,
      };
    }
    const row = createNativePaymentOutbox({
      invocation,
      group: captured.group,
      marker,
      // Match the complete portable JSON used by native backups: optional
      // undefined properties are absent; literal text and every value remain.
      changes: JSON.parse(literalToken(captured.changes)),
    });
    const prior = (await db.nativePaymentActions.toArray()).map(
        parseNativePaymentOutbox,
      ),
      group = prior
        .filter((v) => v.original.group.id === row.original.group.id)
        .sort((a, b) => a.original.group.index - b.original.group.index);
    if (
      group.length !== row.original.group.index ||
      group.some(
        (v, i) =>
          v.seal !== null ||
          v.original.group.index !== i ||
          literalToken(v.original.marker) !== literalToken(marker),
      )
    )
      throw Error(
        'Keep every native action in its original transaction group.',
      );
    if (
      captured.marker &&
      !nativePaymentChangesEqual(
        composeNativePaymentChanges([...group, row]),
        captured.marker.entry.changes,
      )
    )
      throw Error(
        'Keep unrelated retained work separate from native payment delivery.',
      );
    const encoder = new TextEncoder(),
      bytes = prior.reduce(
        (n, v) => n + encoder.encode(literalToken(v)).length,
        encoder.encode(literalToken(row)).length,
      );
    if (
      prior.length >= nativePaymentOutboxMaxEntries ||
      bytes > nativePaymentOutboxMaxBytes
    )
      throw Error(
        'Keep the complete original native journal; its bounded capacity is full.',
      );
    current();
    await db.nativePaymentActions.add(row);
    current();
    return captured.result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* Preserve the first failure after native abort. */
    }
    throw error;
  }
}

/** Transactional working write after canonical native installation. The actual
 * SDK capability and current shop are reread; a serialized comparison cannot
 * enable this path. An unbound restored shop uses its own checked local state;
 * historical receipts never supply a connected capability. */
export async function recordNativePaymentWorkingCommand(
  db: MiseDatabase,
  input: NativePaymentCommand,
  access?: NativePaymentAccess,
) {
  const command = parseNativePaymentCommand(input);
  if (access) assertNativePaymentAccess(access, db);
  const canonical = access
    ? await (Dexie.currentTransaction
        ? Dexie.waitFor(readCanonicalState(db))
        : readCanonicalState(db))
    : null;
  return db.transaction('rw', db.tables, async () => {
    const tx = Dexie.currentTransaction!;
    let mutation: NativePaymentMutation | undefined;
    try {
      const check = async () => {
        await assertOriginalPaymentNotWithdrawn(db, command.id);
        if (access && canonical) {
          const identity = await assertNativePaymentScope(access, db);
          await assertCanonicalState(db, canonical);
          const scope = canonical.base.snapshot.scope;
          if (
            !canonical.native ||
            canonical.native.state.mode !== 'canonical' ||
            scope.businessId !== identity.businessId ||
            scope.outletId !== identity.outletId ||
            scope.actorId !== identity.actorId ||
            scope.accountHash !== identity.accountHash ||
            canonical.binding.targetHash !== identity.targetHash
          )
            throw Error('Open the actual accepted payment connection.');
          const savedNative = await readNativePaymentState(db);
          if (!savedNative || savedNative.token !== canonical.native.token)
            throw Error('Open the actual accepted payment connection.');
          if (
            savedNative.records.some(
              (r) =>
                r.table === 'native_payment_withdrawals' &&
                r.operation === 'upsert' &&
                r.id === command.id,
            )
          )
            throw Error(
              'This original approval was withdrawn. Keep its evidence and capture a new source before approving a replacement.',
            );
          return identity;
        }
        const native = await readNativePaymentState(db),
          binding = await db.cloudState.get('binding');
        if (
          !native ||
          native.state.mode !== 'restored' ||
          (binding && parseLocalCloudState(binding).phase !== 'cancelled')
        )
          throw Error('Open this restored payment in its unbound local shop.');
        if (
          native.records.some(
            (r) =>
              r.table === 'native_payment_withdrawals' &&
              r.operation === 'upsert' &&
              r.id === command.id,
          )
        )
          throw Error(
            'This original approval was withdrawn. Keep its evidence and capture a new source before approving a replacement.',
          );
        const historical = await readNativePaymentHistoricalFacts(db, native);
        if (
          historical?.facts.some(
            (f) => f.id === command.id && f.observed.withdrawalReceipt,
          )
        )
          throw Error(
            'This original approval was withdrawn. Keep its evidence and capture a new source before approving a replacement.',
          );
        return null;
      };
      const identity = await check();
      const setup = await db.setup(),
        source = await db.inboxItems.get(command.inboxId);
      if (!setup || !source || command.occurredAt > Date.now() + 300000)
        throw Error(
          'Open the current accepted payment source and actual native connection.',
        );
      const data = await readPaymentWorkingRecords(db, setup);
      const previous = await db.nativePaymentActions.get(command.id);
      if (previous) {
        const action = parseNativePaymentOutbox(previous);
        if (action.withdrawalReceipt)
          throw Error(
            'This original approval was withdrawn. Keep its evidence and capture a new source before approving a replacement.',
          );
        if (action.withdrawalRequested && !action.nativeReceipt)
          throw Error(
            'Review the original withdrawal before continuing this approval.',
          );
        if (
          literalToken(action.original.invocation.command) !==
          literalToken(command)
        )
          throw Error(
            'Recover the original native action before reusing its identity.',
          );
        await check();
        return {
          action,
          payment: structuredClone(
            action.original.changes.find((c) => c.table === 'payments')!
              .after as Payment,
          ),
          recovered: true,
        };
      }
      if (
        source.archived &&
        ['payment.capture', 'payment.record'].includes(command.type)
      )
        throw Error('Reopen the original source before recording new money.');
      mutation = executeNativePaymentCommand(
        command,
        data.records,
        data.payments,
        source,
      );
      workingMutations.set(
        mutation,
        nativePaymentMutationChanges(mutation, data.records, data.payments),
      );
      const change = mutation;
      await recordNativePaymentMutation(
        db,
        change,
        async () => {
          for (const order of change.orders) await db.orders.put(order);
          for (const sale of change.sales)
            if (sale.voidedAt === undefined) await db.sales.add(sale);
            else await db.sales.put(sale);
          for (const entry of change.entries) await db.creditEntries.add(entry);
          for (const event of change.events)
            if (!isNativePaymentMetadataEvent(event))
              await db.events.add(event);
        },
        identity,
        () => {
          if (access) assertNativePaymentAccess(access, db);
        },
      );
      await check();
      const saved = await readPaymentWorkingRecords(db, setup);
      await readPaymentWorkingBackup(db);
      if (
        !saved.payments.some(
          (p) =>
            p.id === change.payment.payment.id &&
            literalToken(p) === literalToken(change.payment.payment),
        )
      )
        throw Error(
          'Keep the actual native working result and complete original action.',
        );
      return {
        action: parseNativePaymentOutbox(
          await db.nativePaymentActions.get(command.id),
        ),
        payment: structuredClone(change.payment.payment),
        recovered: false,
      };
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Preserve the first failure. */
      }
      throw error;
    } finally {
      if (mutation) workingMutations.delete(mutation);
    }
  });
}
