import { readNativePaymentState } from './native-payment-state';
import { readPaymentWorkingBackup } from './payment-working-backup';
import { nativePaymentCompleteWorkingBackup } from './native-payment-working-data';
import { withPaymentObservations } from './payment-observations';
import Dexie, { type Table } from 'dexie';
import { parseLocalCloudState } from '@mise/core/local-outbox';
import type { MiseDatabase } from './db';
import {
  assertNativePaymentScope,
  type NativePaymentAccess,
} from './native-payment-access';
import { readDatabaseBackup } from './backup';
import { backupToken, parseBackup } from '@mise/core/backup';
import { literalToken } from '@mise/core/literal-token';
import type { MiseBackup } from '@mise/core/backup-tables';
import { MAX_BACKUP_BYTES } from '@mise/core/backup-tables';
import {
  preparePaymentOriginalBasis,
  readPaymentOriginalBasis,
  readPaymentOriginalAction,
  verifyPaymentOriginalDelta,
  type PaymentOriginalBasis,
  type PaymentOriginalNode,
  type PaymentOriginalActionRef,
} from '@mise/core/payment-originals';
import {
  createPortableBackup,
  verifyPaymentArchive,
  paymentArchiveMaxExpandedBytes,
  type DecodedPortableBackup,
  type StoredPaymentOriginalBasis,
  type StoredPaymentOriginalNode,
} from '@mise/core/payment-archive';
import {
  sharedJsonReader,
  sharedJsonWriter,
  sharedJsonHash,
  type SharedJsonNode,
} from '@mise/core/shared-json';
/** Bound the native request queue while retaining the caller's one transaction.
 * A later batch failure still aborts every earlier archive write. */
function addArchiveRows<T>(
  table: Pick<Table<T, string>, 'bulkAdd'>,
  rows: readonly T[],
): PromiseLike<void> {
  let start = 0;
  const next = (): PromiseLike<void> => {
    const batch = rows.slice(start, start + 512);
    start += batch.length;
    return table.bulkAdd(batch).then(() => {
      if (start < rows.length) return next();
    });
  };
  // Keep empty results and each following batch in Dexie's transaction zone.
  return rows.length ? next() : Dexie.Promise.resolve();
}
const checkedArchives = new WeakMap<
  MiseDatabase,
  { token: string; nodes: PaymentOriginalNode[] }
>();
export async function readRetainedPaymentOriginals(
  db: MiseDatabase,
  current: MiseBackup,
) {
  const [stored, index, values] = await Promise.all([
    db.paymentOriginalBases.toArray(),
    db.paymentOriginalNodes.toArray(),
    db.paymentOriginalValues.toArray(),
  ]);
  const token = sharedJsonHash(
      literalToken([backupToken(current), stored, index, values]),
    ),
    known = checkedArchives.get(db);
  if (known?.token === token)
    return {
      bases: stored.map((r) => r.basis),
      nodes: structuredClone(known.nodes),
      index,
      values,
    };
  const pool = new Map(values.map((n) => [n.digest, n.json])),
    reader = sharedJsonReader(pool),
    nodes: PaymentOriginalNode[] = [];
  for (const entry of index) {
    const json = reader.read(entry.value, MAX_BACKUP_BYTES * 2 + 4098);
    if (typeof json !== 'string' || sharedJsonHash(json) !== entry.digest)
      throw Error('Keep the complete original payment records.');
    nodes.push({ digest: entry.digest, json });
  }
  reader.assertComplete();
  const bases = stored.map((r) => {
    if (r.id !== r.basis.root) throw Error('Keep the original payment root.');
    return r.basis;
  });
  verifyPaymentArchive(
    current,
    bases,
    new Map(nodes.map((n) => [n.digest, n.json])),
  );
  checkedArchives.set(db, { token, nodes: structuredClone(nodes) });
  return { bases, nodes, index, values };
}
/** Capture a reviewed complete native source before any future canonical write.
 * This stores evidence, never financial authority, and does not lift sync fences. */
export async function retainPaymentOriginal(
  db: MiseDatabase,
  source: MiseBackup,
  access?: NativePaymentAccess,
): Promise<PaymentOriginalBasis> {
  source = parseBackup(JSON.stringify(source));
  return db.transaction('rw', db.tables, async () => {
    const tx = Dexie.currentTransaction!;
    try {
      const binding = await db.cloudState.get('binding');
      if (
        binding &&
        parseLocalCloudState(binding).phase !== 'cancelled' &&
        !access
      )
        throw Error(
          'Native payment archive sync is not enabled yet. Keep the original source.',
        );
      if (access) await assertNativePaymentScope(access, db);
      const current = await readDatabaseBackup(db);
      const working =
        (await db.nativePaymentState.count()) ||
        (await db.nativePaymentValues.count()) ||
        (await db.nativePaymentWorkingFacts.count())
          ? await readPaymentWorkingBackup(db)
          : current;
      if (backupToken(working) !== backupToken(source))
        throw Error(
          'The original shop changed. Capture its latest complete payment records.',
        );
      const old = await readRetainedPaymentOriginals(db, current),
        raw = new Map(old.nodes.map((n) => [n.digest, n.json]));
      const plan = preparePaymentOriginalBasis(source, raw);
      const previous = old.bases.find((b) => b.root === plan.basis.root);
      if (previous) {
        if (access) await assertNativePaymentScope(access, db);
        return previous;
      }
      if (
        old.bases.length >= 512 ||
        old.bases.reduce(
          (n, b) => n + b.snapshotBytes,
          plan.basis.snapshotBytes,
        ) > paymentArchiveMaxExpandedBytes
      )
        throw Error(
          'Keep the retained original archive; this complete archive exceeds the bounded backup budget.',
        );
      verifyPaymentOriginalDelta(plan, (key) => raw.get(key));
      const writer = sharedJsonWriter(
          new Map(old.values.map((n) => [n.digest, n.json])),
        ),
        indices: StoredPaymentOriginalNode[] = [];
      for (const node of plan.added)
        indices.push({ digest: node.digest, value: writer.write(node.json) });
      await addArchiveRows(db.paymentOriginalValues, writer.added);
      await addArchiveRows(db.paymentOriginalNodes, indices);
      await db.paymentOriginalBases.add({
        id: plan.basis.root,
        basis: plan.basis,
      });
      if (
        backupToken(await readPaymentWorkingBackup(db)) !== backupToken(source)
      )
        throw Error(
          'The original shop changed while retaining its payment source.',
        );
      if (access) await assertNativePaymentScope(access, db);
      return plan.basis;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Preserve the original failure. */
      }
      throw error;
    }
  });
}
export async function readRetainedPaymentAction(
  db: MiseDatabase,
  ref: PaymentOriginalActionRef,
) {
  return db.transaction('r', db.tables, async () => {
    const current = await readDatabaseBackup(db),
      archive = await readRetainedPaymentOriginals(db, current),
      basis = archive.bases.find((b) => b.root === ref.root);
    if (!basis) throw Error('Keep the original payment snapshot.');
    const nodes = new Map(archive.nodes.map((n) => [n.digest, n.json]));
    return readPaymentOriginalAction(basis, (key) => nodes.get(key), ref);
  });
}
/** Legacy original-copy protocol remains exact and cannot discard a native plane. */
export async function readDatabasePortableBackup(db: MiseDatabase) {
  return db.transaction('r', db.tables, async () => {
    if (
      (await db.nativePaymentState.count()) ||
      (await db.nativePaymentValues.count()) ||
      (await db.nativePaymentWorkingFacts.count()) ||
      (await db.paymentObservations.count())
    )
      throw Error(
        'Use the complete backup for this shop’s retained native payment history.',
      );
    const current = await readDatabaseBackup(db),
      archive = await readRetainedPaymentOriginals(db, current);
    return {
      current,
      portable: createPortableBackup(current, archive.bases, archive.nodes),
    };
  });
}
/** Complete approval source for the SDK-bound native copy lane. This includes
 * logical working metadata and every original basis; product backups separately
 * retain canonical outcomes in their native format. The legacy export fence
 * above remains in force. */
export async function readNativePaymentOriginalSource(db: MiseDatabase) {
  return db.transaction('r', db.tables, async () => {
    const ordinary = await readDatabaseBackup(db),
      native = await readNativePaymentState(db),
      current =
        native || (await db.nativePaymentWorkingFacts.count())
          ? await readPaymentWorkingBackup(db)
          : ordinary,
      archive = await readRetainedPaymentOriginals(db, ordinary),
      bases = new Map<string, PaymentOriginalBasis>(),
      nodes = new Map<string, PaymentOriginalNode>();
    for (const graph of [archive, native, native?.projection.originals])
      if (graph) {
        for (const basis of graph.bases) {
          const old = bases.get(basis.root);
          if (old && literalToken(old) !== literalToken(basis))
            throw Error('Keep each complete original payment root.');
          bases.set(basis.root, basis);
        }
        for (const node of graph.nodes) {
          const old = nodes.get(node.digest);
          if (old && old.json !== node.json)
            throw Error('Keep each literal original payment node.');
          nodes.set(node.digest, node);
        }
      }
    return {
      current,
      portable: createPortableBackup(
        current,
        [...bases.values()],
        [...nodes.values()],
      ),
    };
  });
}
/** Product export includes both current ordinary money and every native source. */
export async function readDatabaseCompleteBackup(db: MiseDatabase) {
  return db.transaction('r', db.tables, async () => {
    const current = await readDatabaseBackup(db),
      archive = await readRetainedPaymentOriginals(db, current);
    const base =
      (await nativePaymentCompleteWorkingBackup(db, current, archive)) ??
      createPortableBackup(current, archive.bases, archive.nodes);
    return {
      current,
      portable: await withPaymentObservations(db, base, current, archive),
    };
  });
}
/** The caller holds the same native transaction as the domain restore. */
export async function replaceRetainedPaymentOriginals(
  db: MiseDatabase,
  copy: DecodedPortableBackup,
): Promise<void> {
  const writer = sharedJsonWriter(),
    index: StoredPaymentOriginalNode[] = [],
    bases: StoredPaymentOriginalBasis[] = copy.bases.map((basis) => ({
      id: basis.root,
      basis,
    }));
  for (const node of copy.nodes)
    index.push({ digest: node.digest, value: writer.write(node.json) });
  await Promise.all([
    db.paymentOriginalBases.clear(),
    db.paymentOriginalNodes.clear(),
    db.paymentOriginalValues.clear(),
  ]);
  await addArchiveRows(
    db.paymentOriginalValues,
    writer.added as SharedJsonNode[],
  );
  await addArchiveRows(db.paymentOriginalNodes, index);
  await addArchiveRows(db.paymentOriginalBases, bases);
}
/** Materialize only this complete frozen original; it never replaces current rows. */
export async function readRetainedPaymentSnapshot(
  db: MiseDatabase,
  root: string,
) {
  return db.transaction('r', db.tables, async () => {
    const current = await readDatabaseBackup(db),
      archive = await readRetainedPaymentOriginals(db, current),
      basis = archive.bases.find((b) => b.root === root);
    if (!basis) throw Error('Keep the original payment snapshot.');
    const nodes = new Map(archive.nodes.map((n) => [n.digest, n.json]));
    return readPaymentOriginalBasis(basis, (key) => nodes.get(key));
  });
}
