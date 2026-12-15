import type { SetupSnapshot } from '@mise/core/models';
import type { CloudConnection, KeyStorage } from '@mise/core/cloud-connection';
import { newInboxId } from '@mise/core/inbox';
import type { MiseDatabase } from './db';
import type { PhoneAuth } from './phone-auth';
import { OriginalCopyJournal } from './original-copies';
import { createNativePaymentOutboxSession } from './native-payment-session';
import { readNativePaymentQueue } from './native-payment-review';
import {
  pauseSyncSession,
  claimPausedSyncSession,
  assertPausedSyncSession,
  sessionLease,
  renewSyncSession,
  releaseSyncSession,
} from './sync-session';
import { CommandRequestError } from './command-request';
import type { NativePaymentConflictView } from '@mise/core/native-payment-conflict';
import { nativePaymentCopyJournalName } from './native-payment-copy-name';
export { nativePaymentCopyJournalName } from './native-payment-copy-name';

export interface NativePaymentQueueOptions {
  setup: SetupSnapshot;
  config: CloudConnection;
  auth: PhoneAuth;
  storage: KeyStorage;
  authScope: string;
  expectedToken: string;
  send?: typeof fetch;
}

/** Continue only persisted original approvals. Normal sync remains paused:
 * a financial outcome is not a canonical cursor or historical registration. */
async function openQueueOwner(
  db: MiseDatabase,
  options: NativePaymentQueueOptions,
  signal?: AbortSignal,
) {
  options = {
    ...options,
    setup: structuredClone(options.setup),
    config: { ...options.config },
  };
  signal?.throwIfAborted();
  const before = await readNativePaymentQueue(db, options.setup);
  if (!before.canContinue || before.token !== options.expectedToken)
    throw new CommandRequestError('review');
  await pauseSyncSession(db);
  const claimed = await claimPausedSyncSession(db, newInboxId(), Date.now());
  if (!claimed) throw new CommandRequestError('retry');
  const lease = sessionLease(claimed),
    lifetime = new AbortController(),
    abort = () => lifetime.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) lifetime.abort();
  let heartbeatFailure = false;
  let session:
    Awaited<ReturnType<typeof createNativePaymentOutboxSession>> | undefined;
  const heartbeat = setInterval(() => {
    void Promise.resolve(session?.assertCurrent())
      .then(() => assertPausedSyncSession(db, lease))
      .then(() => renewSyncSession(db, lease, Date.now()))
      .catch(() => {
        heartbeatFailure = true;
        lifetime.abort();
      });
  }, 10000);
  const journal = new OriginalCopyJournal(nativePaymentCopyJournalName(db));
  let closed = false;
  let closing: Promise<void> | undefined;
  const close = () => {
    if (closing) return closing;
    closed = true;
    closing = Promise.resolve().then(async () => {
      lifetime.abort();
      session?.stop();
      clearInterval(heartbeat);
      signal?.removeEventListener('abort', abort);
      journal.close();
      await releaseSyncSession(db, lease);
    });
    return closing;
  };
  const closeOnAbort = () => {
    void close().catch(() => {});
  };
  lifetime.signal.addEventListener('abort', closeOnAbort, { once: true });
  try {
    lifetime.signal.throwIfAborted();
    const fresh = await readNativePaymentQueue(db, options.setup);
    if (!fresh.canContinue || fresh.token !== options.expectedToken)
      throw new CommandRequestError('review');
    session = await createNativePaymentOutboxSession(db, {
      config: options.config,
      auth: options.auth,
      storage: options.storage,
      authScope: options.authScope,
      journal,
      send: options.send,
      signal: lifetime.signal,
      deliveryLease: lease,
    });
    lifetime.signal.throwIfAborted();
    const check = async () => {
      lifetime.signal.throwIfAborted();
      if (closed || heartbeatFailure) throw new CommandRequestError('retry');
      await session!.assertCurrent();
      await assertPausedSyncSession(db, lease);
      lifetime.signal.throwIfAborted();
    };
    await check();
    return { session, before, check, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Original financial retries and explicit review share exclusive paused-sync
 * ownership. A portable observation cannot create either controller. */
export async function continueNativePaymentQueue(
  db: MiseDatabase,
  options: NativePaymentQueueOptions,
  signal?: AbortSignal,
) {
  const owner = await openQueueOwner(db, options, signal);
  try {
    const result = await owner.session.deliver();
    await owner.check();
    return { result, queue: await readNativePaymentQueue(db, options.setup) };
  } finally {
    await owner.close();
  }
}

export async function openNativePaymentConflictReview(
  db: MiseDatabase,
  options: NativePaymentQueueOptions,
  actionId: string,
  signal?: AbortSignal,
) {
  const owner = await openQueueOwner(db, options, signal);
  try {
    const original = owner.before.rows.find((r) => r.id === actionId);
    if (!original) throw new CommandRequestError('review');
    const prepare = async () => {
      await owner.check();
      const result = await owner.session.reviewConflict(
        actionId,
        original.originalHash,
      );
      await owner.check();
      return result;
    };
    const result = await prepare();
    return Object.freeze({
      result,
      prepare,
      async withdraw(view: NativePaymentConflictView, confirmed: boolean) {
        await owner.check();
        const result = await owner.session.withdrawOriginal(view, confirmed);
        await owner.check();
        return result;
      },
      close: owner.close,
    });
  } catch (error) {
    await owner.close();
    throw error;
  }
}
