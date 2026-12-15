import Dexie from 'dexie';
import type { MiseDatabase } from './db';
import type { MiseBackup } from '@mise/core/backup-tables';
import {
  createPaymentObservationBackupFromFacts,
  parsePaymentObservationGraph,
  paymentObservationEvidence,
  reservedObservedPaymentIds,
  type PaymentObservationBase,
} from '@mise/core/payment-observation-backup';
import {
  parseNativePaymentWorkingFact,
  type NativePaymentWorkingFact,
} from '@mise/core/native-payment-working-facts';
import { parseNativePaymentOutbox } from '@mise/core/native-payment-outbox';
import {
  createPortableBackup,
  type DecodedPortableBackup,
} from '@mise/core/payment-archive';
import {
  preparePaymentOriginalBasis,
  type PaymentOriginalNode,
} from '@mise/core/payment-originals';
import type { OriginalCopyPlan } from '@mise/core/original-copy';
import { literalToken } from '@mise/core/literal-token';
import { readDatabaseBackup } from './backup';
import { readRetainedPaymentOriginals } from './payment-original-retention';
import { readNativePaymentState } from './native-payment-state';
import { OriginalCopyJournal } from './original-copies';
import { nativePaymentCopyJournalName } from './native-payment-copy-name';
type Archive = Pick<DecodedPortableBackup, 'bases' | 'nodes'>;
const fail = () =>
  Error(
    'Keep every observed payment outcome and its complete original source.',
  );

/** Strict historical data only. No read here yields a send capability. */
export async function readPaymentObservations(
  db: MiseDatabase,
  currentInput?: MiseBackup,
  archiveInput?: Archive,
) {
  const raw = await db.paymentObservations.get('active'),
    count = await db.paymentObservations.count();
  if (!raw) {
    if (count) throw fail();
    return null;
  }
  if (count !== 1) throw fail();
  const current = currentInput ?? (await readDatabaseBackup(db)),
    archive = archiveInput ?? (await readRetainedPaymentOriginals(db, current)),
    native = await readNativePaymentState(db),
    extra = native
      ? {
          bases: [...native.bases, ...native.projection.originals.bases],
          nodes: [...native.nodes, ...native.projection.originals.nodes],
        }
      : undefined;
  return parsePaymentObservationGraph(
    raw,
    paymentObservationEvidence(
      { current, ...archive },
      extra,
      native
        ? [
            ...native.projection.actions,
            ...(native.projection.withdrawals ?? []),
          ]
        : [],
    ),
  );
}

/** A complete pre-canonical export keeps observations and real copy bytes,
 * while the existing base retains actual current money and original history. */
export async function withPaymentObservations(
  db: MiseDatabase,
  base: PaymentObservationBase,
  current: MiseBackup,
  archive: Archive,
) {
  const stored = await readPaymentObservations(db, current, archive),
    native = await readNativePaymentState(db),
    rows = native
      ? (await db.nativePaymentActions.toArray())
          .map(parseNativePaymentOutbox)
          .filter(
            (r) =>
              r.withdrawalRequested &&
              !r.withdrawalReceipt &&
              native.projection.actions.some(
                (a) => a.invocation.command.id === r.id,
              ),
          )
      : (await db.nativePaymentActions.toArray())
          .map(parseNativePaymentOutbox)
          .filter(
            (r) =>
              r.copyReceipt ||
              r.nativeReceipt ||
              r.withdrawalReceipt ||
              r.review ||
              r.withdrawalRequested,
          );
  if (!stored && !rows.length) return base;
  const facts = new Map<string, NativePaymentWorkingFact>(
      (stored?.facts ?? []).map((f) => [f.id, f]),
    ),
    copies = new Map<string, OriginalCopyPlan>(
      (stored?.copies ?? []).map((c) => [c.manifest.id, c]),
    );
  let fallback: string | undefined, journal: OriginalCopyJournal | undefined;
  if (rows.some((r) => !r.seal)) {
    // An observed early rejection may predate sealing. Derive its exact
    // source from the full checked domain history, never a truncated after-row.
    if (base.formatVersion !== 1 && base.formatVersion !== 2) throw fail();
    const nodes = new Map<string, PaymentOriginalNode>(
        archive.nodes.map((n) => [n.digest, n]),
      ),
      plan = preparePaymentOriginalBasis(
        current,
        new Map(archive.nodes.map((n) => [n.digest, n.json])),
      );
    for (const n of plan.added) nodes.set(n.digest, n);
    const bases = new Map(archive.bases.map((b) => [b.root, b]));
    bases.set(plan.basis.root, plan.basis);
    base = createPortableBackup(
      current,
      [...bases.values()],
      [...nodes.values()],
    );
    fallback = plan.basis.root;
  }
  try {
    for (const row of rows) {
      let source: Awaited<ReturnType<OriginalCopyJournal['localSource']>> =
        null;
      if (row.seal) {
        journal ??= new OriginalCopyJournal(nativePaymentCopyJournalName(db));
        source = await Dexie.waitFor(journal.localSource(row.seal.copyId));
        if (!source) throw fail();
      }
      if (source) {
        const old = copies.get(source.plan.manifest.id);
        const sorted = (c: OriginalCopyPlan) => ({
          manifest: c.manifest,
          nodes: c.nodes
            .slice()
            .sort((a, b) => a.digest.localeCompare(b.digest)),
        });
        if (
          old &&
          literalToken(sorted(old)) !== literalToken(sorted(source.plan))
        )
          throw fail();
        copies.set(source.plan.manifest.id, source.plan);
      }
      const c = row.original.invocation.command,
        root = row.seal?.ref.root ?? fallback;
      if (!root) throw fail();
      const fact = parseNativePaymentWorkingFact({
          id: row.id,
          version: row.withdrawalRequested || row.withdrawalReceipt ? 2 : 1,
          invocation: row.original.invocation,
          changes: row.original.changes,
          source: row.seal?.ref ?? {
            root,
            paymentId: c.paymentId,
            revision: c.revision + 1,
            eventId: c.id,
          },
          observed: {
            copyId: source?.plan.manifest.id ?? null,
            copyReceipt: row.copyReceipt ?? source?.receipt ?? null,
            nativeReceipt: row.nativeReceipt,
            ...(row.withdrawalRequested || row.withdrawalReceipt
              ? {
                  withdrawalRequested: true,
                  withdrawalReceipt: row.withdrawalReceipt ?? null,
                }
              : {}),
            review: row.review,
          },
        }),
        old = facts.get(row.id);
      if (old && literalToken(old) !== literalToken(fact)) throw fail();
      facts.set(row.id, fact);
    }
  } finally {
    journal?.close();
  }
  return createPaymentObservationBackupFromFacts(
    base,
    [...facts.values()],
    [...copies.values()],
  );
}

export async function assertOriginalPaymentNotWithdrawn(
  db: MiseDatabase,
  commandId: string,
) {
  const raw = await db.paymentObservations.get('active'),
    count = await db.paymentObservations.count();
  if (!raw) {
    if (count) throw fail();
    return;
  }
  if (count !== 1) throw fail();
  if (reservedObservedPaymentIds(raw).has(commandId))
    throw Error(
      'This original approval was withdrawn. Keep its evidence and capture a new source before approving a replacement.',
    );
}
