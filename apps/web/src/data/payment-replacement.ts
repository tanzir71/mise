import Dexie from 'dexie';
import {
  captureInboxCommand,
  claimInboxCommand,
  inboxSnapshot,
  type InboxBackupItem,
} from '@mise/core/inbox';
import { inboxCaptureIntent } from '@mise/core/inbox-intent';
import { literalToken } from '@mise/core/literal-token';
import { nativePaymentId } from '@mise/core/payment-invocations';
import { paymentOriginalReader } from '@mise/core/payment-originals';
import type { SetupSnapshot } from '@mise/core/models';
import { parseLocalCloudState } from '@mise/core/local-outbox';
import type { MiseDatabase } from './db';
import {
  captureImageHashes,
  portableInboxItems,
  type StoredInboxItem,
} from './inbox';
import { withOutboxIntent } from './outbox-capture';
import { readNativePaymentState } from './native-payment-state';
import { readPaymentWorkingRecords } from './payment-working-records';
import {
  readCanonicalState,
  assertCanonicalState,
} from './cloud-canonical-state';
import {
  assertNativePaymentScope,
  assertNativePaymentAccess,
  type NativePaymentAccess,
} from './native-payment-access';

const fail = () =>
  Error('Open the current source and check its withdrawn approval again.');
const same = (a: unknown, b: unknown) => literalToken(a) === literalToken(b);

// Sorting and archiving can change independently of the original message.
// Copies keep the source clock, literal text and every original byte.
function payload(item: InboxBackupItem) {
  const { title, text, url, createdAt, outletId, images } = item;
  return { title, text, url, createdAt, outletId, images };
}

async function complete(item: StoredInboxItem): Promise<InboxBackupItem> {
  if (!item.images.length) return { ...item, images: [] };
  if (
    item.images.some(
      (i) =>
        !(i.blob instanceof Blob) ||
        i.blob.size !== i.size ||
        i.blob.type !== i.type,
    )
  )
    throw fail();
  return (await Dexie.waitFor(portableInboxItems([item])))[0];
}

/** A replacement is a new, unclassified Inbox capture. No old payment choices,
 * consent, accepted event or financial instruction is copied to the new item. */
export async function captureReplacementSource(
  db: MiseDatabase,
  setup: SetupSnapshot,
  item: StoredInboxItem,
  expectedNativeToken: string,
  access?: NativePaymentAccess,
) {
  const tx = Dexie.currentTransaction;
  if (!tx || tx.db !== db || tx.mode !== 'readwrite' || item.archived)
    throw fail();
  const native = await readNativePaymentState(db);
  if (
    !native ||
    native.token !== expectedNativeToken ||
    native.projection.businessId !== setup.business.id ||
    native.projection.outletId !== setup.outlet.id ||
    item.outletId !== setup.outlet.id
  )
    throw fail();
  const binding = await db.cloudState.get('binding');
  const canonical = access ? await Dexie.waitFor(readCanonicalState(db)) : null;
  if (access && canonical) {
    const identity = await assertNativePaymentScope(access, db);
    const scope = canonical.base.snapshot.scope;
    if (
      native.state.mode !== 'canonical' ||
      canonical.native?.token !== native.token ||
      scope.businessId !== identity.businessId ||
      scope.outletId !== identity.outletId ||
      scope.actorId !== identity.actorId ||
      scope.accountHash !== identity.accountHash ||
      canonical.binding.targetHash !== identity.targetHash
    )
      throw fail();
  } else if (
    native.state.mode !== 'restored' ||
    (binding && parseLocalCloudState(binding).phase !== 'cancelled')
  )
    throw fail();

  const captureId = nativePaymentId(item.id, 'capture');
  const withdrawal = native.projection.withdrawals?.find(
    (w) => w.receipt.commandId === captureId,
  );
  if (
    !withdrawal ||
    withdrawal.invocation.command.type !== 'payment.capture' ||
    withdrawal.invocation.command.inboxId !== item.id
  )
    throw fail();
  const { bases, nodes } = native.projection.originals;
  const basis = bases.find((b) => b.root === withdrawal.receipt.ref.root);
  if (!basis) throw fail();
  const byDigest = new Map(nodes.map((n) => [n.digest, n.json]));
  const original = paymentOriginalReader(basis, (key) =>
    byDigest.get(key),
  ).read(withdrawal.receipt.ref);
  if (
    !same(original.invocation, withdrawal.invocation) ||
    !same(payload(await complete(item)), payload(original.source))
  )
    throw fail();
  const current = await readPaymentWorkingRecords(db, setup);
  if (current.payments.some((p) => p.inboxId === item.id)) throw fail();

  // One stable successor per withdrawn capture, even after reload or when two
  // tabs both pressed the button. A subsequent withdrawal has its own successor.
  const nextId = nativePaymentId(captureId, 'replacement-inbox');
  const eventId = nativePaymentId(captureId, 'replacement-event');
  const imageId = (index: number) =>
    nativePaymentId(captureId, 'replacement-image-' + index);
  const existing = await db.inboxItems.get(nextId);
  const previous = await db.events.get(eventId);
  const { title, text, url } = original.source;
  const images = item.images.map((image, index) => ({
    ...image,
    id: imageId(index),
  }));
  const pending = captureInboxCommand(
    { title, text, url, images },
    null,
    item.createdAt,
    nextId,
  );
  const command = claimInboxCommand(
    pending.item,
    setup,
    previous?.at ?? Date.now(),
    () => eventId,
  );
  if (existing || previous) {
    const expected = payload(original.source);
    expected.images = expected.images.map((i, index) => ({
      ...i,
      id: imageId(index),
    }));
    if (
      !existing ||
      !previous ||
      previous.command !== 'inbox.capture' ||
      previous.inboxId !== nextId ||
      previous.inboxRevision !== 1 ||
      previous.outletId !== setup.outlet.id ||
      previous.before !== null ||
      previous.at !== command.item.updatedAt ||
      previous.actor.type !== 'member' ||
      !same(previous.after, inboxSnapshot(command.item)) ||
      !same(payload(await complete(existing)), expected)
    )
      throw fail();
  } else {
    const write = async () => {
      await db.inboxItems.add(command.item);
      await db.events.add(command.event);
    };
    if (access) {
      const hashes = images.length
        ? await Dexie.waitFor(captureImageHashes(images))
        : [];
      if (!hashes) throw fail();
      await withOutboxIntent(
        db,
        inboxCaptureIntent(command.item, command.event, hashes),
        write,
      );
    } else {
      await write();
    }
  }
  if (access && canonical) {
    await assertCanonicalState(db, canonical);
    await assertNativePaymentScope(access, db);
    assertNativePaymentAccess(access, db, {
      businessId: setup.business.id,
      outletId: setup.outlet.id,
      actorId: setup.owner.id,
    });
  }
  return nextId;
}
