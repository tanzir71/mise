import type { MiseDatabase } from './db';
import type { MiseBackup } from '@mise/core/backup-tables';
import {
  createNativePaymentBackup,
  parseNativePaymentBackup,
  type NativePaymentLegacyArchive,
} from '@mise/core/native-payment-backup';
import {
  parseNativePaymentWorkingFactsGraph,
  createNativePaymentWorkingFactsGraph,
  createNativePaymentWorkingBackup,
} from '@mise/core/native-payment-working-backup';
import {
  parseNativePaymentWorkingFact,
  type NativePaymentWorkingFact,
} from '@mise/core/native-payment-working-facts';
import { parseNativePaymentOutbox } from '@mise/core/native-payment-outbox';
import {
  preparePaymentOriginalBasis,
  type PaymentOriginalBasis,
  type PaymentOriginalNode,
} from '@mise/core/payment-originals';
import { literalToken } from '@mise/core/literal-token';
import type { OriginalCopyPlan } from '@mise/core/original-copy';
import Dexie from 'dexie';
import {
  readNativePaymentState,
  currentNativePaymentBackup,
} from './native-payment-state';
import { readPaymentWorkingBackup } from './payment-working-backup';
import { OriginalCopyJournal } from './original-copies';
import { nativePaymentCopyJournalName } from './native-payment-copy-name';

type Native = Awaited<ReturnType<typeof readNativePaymentState>>;
const fail = () =>
  Error(
    'Keep every complete original working payment and its retained source copy.',
  );

/** Historical data is separate from the private outgoing journal. Every actual
 * node is checked again; neither its root nor observed receipt grants a send. */
export async function readNativePaymentHistoricalFacts(
  db: MiseDatabase,
  native: Native,
) {
  const raw = await db.nativePaymentWorkingFacts.get('active'),
    count = await db.nativePaymentWorkingFacts.count();
  if (!raw) {
    if (count) throw fail();
    return null;
  }
  if (count !== 1 || !native) throw fail();
  return parseNativePaymentWorkingFactsGraph(raw, native);
}

/** Complete portable data for pending work, including known unconfirmed
 * receipts and the exact local copy bytes. Transfer identities and private
 * envelopes stay in their original databases and are never exported. */
export async function nativePaymentCompleteWorkingBackup(
  db: MiseDatabase,
  current: MiseBackup,
  legacy: NativePaymentLegacyArchive,
) {
  const native = await readNativePaymentState(db),
    historical = await readNativePaymentHistoricalFacts(db, native);
  if (!native) return null;
  const accepted = new Set([
      ...native.projection.actions.map((a) => a.invocation.command.id),
      ...(native.projection.withdrawals ?? []).map(
        (w) => w.invocation.command.id,
      ),
    ]),
    pending = (await db.nativePaymentActions.toArray())
      .map(parseNativePaymentOutbox)
      .filter((r) => !accepted.has(r.id));
  if (!pending.length && !historical)
    return currentNativePaymentBackup(db, current, legacy);
  const source = await readPaymentWorkingBackup(db),
    bases = new Map<string, PaymentOriginalBasis>(),
    nodes = new Map<string, PaymentOriginalNode>();
  for (const graph of [legacy, native, native.projection.originals]) {
    for (const basis of graph.bases) {
      const old = bases.get(basis.root);
      if (old && literalToken(old) !== literalToken(basis)) throw fail();
      bases.set(basis.root, basis);
    }
    for (const node of graph.nodes) {
      const old = nodes.get(node.digest);
      if (old && old.json !== node.json) throw fail();
      nodes.set(node.digest, node);
    }
  }
  const plan = preparePaymentOriginalBasis(
    source,
    new Map([...nodes].map(([key, value]) => [key, value.json])),
  );
  bases.set(plan.basis.root, plan.basis);
  for (const node of plan.added) nodes.set(node.digest, node);
  const facts = new Map<string, NativePaymentWorkingFact>(
      (historical?.facts ?? []).map((f) => [f.id, f]),
    ),
    copies = new Map<string, OriginalCopyPlan>(
      (historical?.copies ?? []).map((p) => [p.manifest.id, p]),
    );
  let journal: OriginalCopyJournal | undefined;
  try {
    for (const row of pending) {
      if (facts.has(row.id)) throw fail();
      let copy: Awaited<ReturnType<OriginalCopyJournal['localSource']>> = null;
      if (row.seal) {
        journal ??= new OriginalCopyJournal(nativePaymentCopyJournalName(db));
        copy = await Dexie.waitFor(journal.localSource(row.seal.copyId));
        if (!copy) throw fail();
      }
      if (copy) {
        const old = copies.get(copy.plan.manifest.id),
          sorted = (p: OriginalCopyPlan) => ({
            manifest: p.manifest,
            nodes: p.nodes
              .slice()
              .sort((a, b) => a.digest.localeCompare(b.digest)),
          });
        if (
          old &&
          literalToken(sorted(old)) !== literalToken(sorted(copy.plan))
        )
          throw fail();
        copies.set(copy.plan.manifest.id, copy.plan);
      }
      const c = row.original.invocation.command;
      facts.set(
        row.id,
        parseNativePaymentWorkingFact({
          id: row.id,
          version: row.withdrawalRequested || row.withdrawalReceipt ? 2 : 1,
          invocation: row.original.invocation,
          changes: row.original.changes,
          source: row.seal?.ref ?? {
            root: plan.basis.root,
            paymentId: c.paymentId,
            revision: c.revision + 1,
            eventId: c.id,
          },
          observed: {
            copyId: copy?.plan.manifest.id ?? null,
            copyReceipt: row.copyReceipt ?? copy?.receipt ?? null,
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
      );
    }
  } finally {
    journal?.close();
  }
  const base = await createNativePaymentBackup(
      current,
      native.records,
      native.loadOriginal,
      { bases: [...bases.values()], nodes: [...nodes.values()] },
    ),
    decoded = await parseNativePaymentBackup(base),
    graph = createNativePaymentWorkingFactsGraph(
      decoded,
      plan.basis.root,
      [...facts.values()],
      [...copies.values()],
    );
  return createNativePaymentWorkingBackup(base, graph);
}
