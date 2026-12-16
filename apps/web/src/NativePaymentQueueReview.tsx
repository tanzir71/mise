import {ui,productLabel} from './interface-language';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { Button } from '@mise/ui/primitives.tsx';
import { formatMoney } from '@mise/core/money';
import type { SetupSnapshot } from '@mise/core/models';
import {
  readCloudConnection,
  type CloudConnection,
} from '@mise/core/cloud-connection';
import type { PhoneAuth } from './data/phone-auth';
import { resolveCloudAuthScope } from './data/cloud-auth-scope';
import { db } from './data/db';
import {
  readNativePaymentQueue,
  type NativePaymentQueueView,
} from './data/native-payment-review';
import type { NativePaymentConflictResult } from '@mise/core/native-payment-conflict';
import { NativePaymentConflictReview } from './NativePaymentConflictReview';
import { errorText } from './khata-data';
const noAuthSubscription = () => () => {};
const noAuthSnapshot = () => null;

export function NativePaymentQueueReview({
  setup,
  config,
  auth,
  online,
}: {
  setup: SetupSnapshot;
  config: CloudConnection | null;
  auth: PhoneAuth | null;
  online: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [limit, setLimit] = useState(10),
    [conflict, setConflict] = useState<{
      row: NativePaymentQueueView['rows'][number];
      result: NativePaymentConflictResult | null;
    } | null>(null);
  const conflictOwner = useRef<Awaited<
    ReturnType<
      typeof import('./data/native-payment-review-session').openNativePaymentConflictReview
    >
  > | null>(null);
  const active = useRef<AbortController | null>(null),
    alive = useRef(true),
    generation = useRef(0);
  const stop = useCallback(() => {
    generation.current++;
    active.current?.abort();
    active.current = null;
    void conflictOwner.current?.close().catch(() => {});
    conflictOwner.current = null;
  }, []);
  const authentication = useSyncExternalStore(
    auth?.subscribe ?? noAuthSubscription,
    auth?.getSnapshot ?? noAuthSnapshot,
  );
  const view = useLiveQuery(async () => {
    try {
      return { value: await readNativePaymentQueue(db, setup) };
    } catch (error) {
      return { error: errorText(error) };
    }
  }, [setup]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stop();
    };
  }, [stop]);
  useEffect(() => {
    stop();
    setConflict(null);
    setBusy(false);
    setError('');
    setNotice('');
    setLimit(10);
  }, [
    setup.business.id,
    setup.outlet.id,
    setup.owner.id,
    config?.apiUrl,
    config?.publishableKey,
    auth?.key,
    stop,
  ]);
  useEffect(() => {
    stop();
    setConflict(null);
    setBusy(false);
    return stop;
  }, [authentication?.phase, authentication?.userId, stop]);
  useEffect(() => {
    if (!online && active.current) {
      stop();
      setBusy(false);
      setConflict((value) =>
        value ? { row: value.row, result: null } : value,
      );
      setError(
        ui("Offline. Keep the original and compare its outcome again when connected."),
      );
    }
  }, [online, stop]);
  const queue = view?.value;
  async function inspect(row: NativePaymentQueueView['rows'][number]) {
    if (active.current || !online || !config || !auth) return;
    const controller = new AbortController();
    generation.current++;
    active.current = controller;
    setConflict({ row, result: null });
    setBusy(true);
    setError('');
    try {
      const current = readCloudConnection(localStorage),
        fresh = await readNativePaymentQueue(db, setup);
      if (
        current?.apiUrl !== config.apiUrl ||
        current.publishableKey !== config.publishableKey
      )
        throw Error(ui("Review the current backend connection first."));
      if (
        fresh.rows.find((r) => r.id === row.id)?.originalHash !==
        row.originalHash
      )
        throw Error(ui("Review the current original approval again."));
      const state = await db.syncSessions.get('active');
      if (!state) throw Error(ui("Review sync for this outlet first."));
      const authScope = await resolveCloudAuthScope(
        config,
        import.meta.env.BASE_URL,
        setup.business.id,
        state.authKey,
      );
      const { openNativePaymentConflictReview } =
        await import('./data/native-payment-review-session');
      controller.signal.throwIfAborted();
      const owner = await openNativePaymentConflictReview(
        db,
        {
          setup,
          config,
          auth,
          authScope,
          storage: localStorage,
          expectedToken: fresh.token,
        },
        row.id,
        controller.signal,
      );
      if (
        !alive.current ||
        controller.signal.aborted ||
        active.current !== controller
      ) {
        await owner.close();
        return;
      }
      conflictOwner.current = owner;
      setConflict({ row, result: owner.result });
    } catch (error) {
      if (alive.current && active.current === controller)
        setError(
          controller.signal.aborted
            ? ui("Review stopped. An in-flight withdrawal may have finished; inspect the original again.")
            : errorText(error),
        );
    } finally {
      if (alive.current && active.current === controller) {
        setBusy(false);
        if (!conflictOwner.current) active.current = null;
      }
    }
  }
  async function closeConflict() {
    const owner = conflictOwner.current;
    stop();
    const expected = generation.current;
    setError('');
    try {
      await owner?.close();
    } catch (error) {
      if (alive.current && generation.current === expected)
        setError(errorText(error));
    } finally {
      if (alive.current && generation.current === expected) {
        setConflict(null);
        setBusy(false);
      }
    }
  }
  async function decide(withdraw: boolean) {
    if (!conflict || busy || !online) return;
    const owner = conflictOwner.current,
      controller = active.current;
    if (!owner || !controller) {
      await inspect(conflict.row);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result =
        withdraw && conflict.result?.state === 'review'
          ? await owner.withdraw(conflict.result, true)
          : await owner.prepare();
      if (
        alive.current &&
        !controller.signal.aborted &&
        active.current === controller
      )
        setConflict({ row: conflict.row, result });
    } catch (error) {
      if (alive.current && active.current === controller) {
        const aborted = controller.signal.aborted;
        stop();
        setConflict({ row: conflict.row, result: null });
        setBusy(false);
        setError(
          aborted
            ? ui("Review stopped. Keep the original and inspect its outcome again.")
            : errorText(error),
        );
      }
    } finally {
      if (alive.current && active.current === controller) setBusy(false);
    }
  }
  async function proceed() {
    if (!queue?.canContinue || !config || !auth || active.current) return;
    const controller = new AbortController();
    generation.current++;
    active.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const current = readCloudConnection(localStorage);
      if (
        current?.apiUrl !== config.apiUrl ||
        current.publishableKey !== config.publishableKey
      )
        throw Error(ui("Review the current backend connection first."));
      const state = await db.syncSessions.get('active');
      if (!state) throw Error(ui("Review sync for this outlet first."));
      const authScope = await resolveCloudAuthScope(
        config,
        import.meta.env.BASE_URL,
        setup.business.id,
        state.authKey,
      );
      const { continueNativePaymentQueue } =
        await import('./data/native-payment-review-session');
      controller.signal.throwIfAborted();
      const result = await continueNativePaymentQueue(
        db,
        {
          setup,
          config,
          auth,
          authScope,
          storage: localStorage,
          expectedToken: queue.token,
        },
        controller.signal,
      );
      if (alive.current && active.current === controller)
        setNotice(
          result.result.blockedEntryId
            ? ui("An earlier saved action still needs review. Original requests and results are kept.")
            : ui("Original connected results are kept. Sync stays paused until the original records can be reconciled."),
        );
    } catch (error) {
      if (alive.current && active.current === controller)
        setError(
          controller.signal.aborted
            ? ui("Stopped. An in-flight request may have finished; keep its original and check again.")
            : errorText(error),
        );
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (alive.current) setBusy(false);
      }
    }
  }
  if (view?.error)
    return (
      <section
        className="native-payment-queue"
        aria-label={ui("Original payment queue")}
      >
        <h3>{ui("Keep original payment actions")}</h3>
        <p role="alert">{view.error}</p>
        <Link to="/settings/exports">{ui("Download a complete backup")}</Link>
      </section>
    );
  if (!queue?.rows.length) return null;
  return (
    <section
      className="native-payment-queue"
      aria-label={ui("Original payment queue")}
      aria-busy={busy}
    >
      <h3>{ui("Original payment actions")}</h3>
      <p>
        {ui("These are your saved approvals. An unconfirmed result does not mean the money was not recorded.")}
      </p>
      <ol>
        {queue.rows.slice(0, limit).map((row) => (
          <li key={row.id}>
            <strong>{productLabel(row.label)}</strong>
            <span>{productLabel(row.status)}</span>
            <span dir="auto">
              {row.reference || `${ui("Payment")} ${row.paymentId.slice(-8)}`}
            </span>
            <span>
              {formatMoney(row.amount, row.currency)} {ui("· Action")}{' '}
              {row.id.slice(-8)}
            </span>
            <Button
              kind="secondary"
              small
              disabled={
                busy ||
                !!conflict ||
                !online ||
                !queue.canContinue ||
                !config ||
                authentication?.phase !== 'signed-in'
              }
              onClick={() => void inspect(row)}
              aria-label={`${ui("Review original approval")} ${row.id.slice(-8)}`}
            >
              {ui("Review original approval")}
            </Button>
          </li>
        ))}
      </ol>
      {limit < queue.rows.length ? (
        <Button
          kind="secondary"
          disabled={busy}
          onClick={() => setLimit((n) => n + 10)}
        >
          {ui("Show more original actions")}
        </Button>
      ) : null}
      {!queue.canContinue ? (
        <p>
          {ui("Keep these originals for source registration and review. They cannot create a new outgoing approval.")}
        </p>
      ) : (
        <p>
          {ui("Continue the already approved payment and shop actions in their original order. Normal sync will pause; a saved result does not confirm a new sync cursor.")}
        </p>
      )}
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      <div className="order-review-actions">
        <Button
          kind="secondary"
          disabled={
            busy ||
            !!conflict ||
            !online ||
            !queue.canContinue ||
            !config ||
            authentication?.phase !== 'signed-in'
          }
          onClick={() => void proceed()}
        >
          {ui("Pause sync and continue saved queue")}
        </Button>
        {busy ? (
          <Button kind="secondary" onClick={() => active.current?.abort()}>
            {ui("Stop")}
          </Button>
        ) : null}
        <Link to="/inbox">{ui("Open original sources")}</Link>
        <Link to="/settings/exports">{ui("Complete backup")}</Link>
      </div>
      {conflict ? (
        <NativePaymentConflictReview
          key={conflict.row.id}
          row={conflict.row}
          result={conflict.result}
          busy={busy}
          error={error}
          canAct={online && authentication?.phase === 'signed-in'}
          onClose={() => void closeConflict()}
          onPrepare={() => void decide(false)}
          onWithdraw={() => void decide(true)}
        />
      ) : null}
    </section>
  );
}
