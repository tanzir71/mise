import {ui,productLabel,bangla} from './interface-language';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { liveQuery } from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link,useNavigate } from 'react-router-dom';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import type { SetupSnapshot } from '@mise/core/models';
import {
  readCloudConnection,
  type CloudConnection,
} from '@mise/core/cloud-connection';
import { parseSyncSession, syncSessionLabel, type SyncSession } from '@mise/core/sync-session';
import { db } from './data/db';
import { getPhoneAuth, type PhoneAuth } from './data/phone-auth';
import { resolveCloudAuthScope } from './data/cloud-auth-scope';
import { CloudUploadJournal } from './data/cloud-upload';
import { createSyncRuntime } from './data/sync-runtime';
import { watchSyncRealtime } from './data/sync-realtime';
import { enableSync } from './data/sync-enable';
import {
  syncAccountMatches,
  syncBindingMatches,
  requestSync,
  pauseSyncSession,
  freshSyncDownload,
} from './data/sync-session';
import { newInboxId } from '@mise/core/inbox';
import {syncWaitingCount} from './data/native-payment-sync-source';
import './cloud-sync.css';
import {OrderActionReview} from './OrderActionReview';
import {hasSavedOrderReview} from './data/order-review-session';
import {MoneyActionReview} from './MoneyActionReview';
import {hasSavedMoneyReview} from './data/money-review-session';
import {PurchaseActionReview} from './PurchaseActionReview';
import {hasSavedPurchaseReview} from './data/purchase-review-session';
import {StockActionReview} from './StockActionReview';
import {hasSavedStockReview} from './data/stock-review-session';
import {CustomerActionReview} from './CustomerActionReview';
import {hasSavedCustomerReview} from './data/customer-review-session';
import {ClosingActionReview} from './ClosingActionReview';
import { RestoredPaymentReview } from './RestoredPaymentReview';
import {NativePaymentQueueReview} from './NativePaymentQueueReview';
import {usePaymentTextEnabled} from './payment-text-context';
import {hasSavedClosingReview} from './data/closing-review-session';

async function readSyncView(business: string, outlet: string, actor: string, role: string) {
  const [raw,binding,unsent,canonical] = await Promise.all([
    db.syncSessions.get('active'),
    db.cloudState.get('binding'),
    syncWaitingCount(db),
    db.syncCanonical.where('id').equals('active').count(),
  ]);
  const state = raw ? parseSyncSession(raw) : null;
  const forThisOutlet = !!state && state.target.businessId === business &&
    state.target.outletId === outlet && state.target.actorId === actor &&
    state.target.role === role && await syncBindingMatches(db,state);
  return {state, unsent, binding, forThisOutlet, canRecover:canonical > 0};
}

// Review panels are only mounted on the setup screen. A session heartbeat
// must not read six copies of the outbox just to update the header.
function useSavedReviews(uploadId: string | undefined) {
  const result = useLiveQuery(async () => {
    if (!uploadId) return null;
    const [hasOrderReview, hasMoneyReview, hasPurchaseReview, hasStockReview, hasCustomerReview, hasClosingReview] = await Promise.all([
      hasSavedOrderReview(db,uploadId),
      hasSavedMoneyReview(db,uploadId),
      hasSavedPurchaseReview(db,uploadId),
      hasSavedStockReview(db,uploadId),
      hasSavedCustomerReview(db,uploadId),
      hasSavedClosingReview(db,uploadId),
    ]);
    return {uploadId, hasOrderReview, hasMoneyReview, hasPurchaseReview, hasStockReview, hasCustomerReview, hasClosingReview};
  }, [uploadId]);
  return result?.uploadId === uploadId ? result : null;
}

// The header and settings screen observe the same proof. Keep one Dexie
// subscription per mounted workspace. Authentication remains per consumer.
type Snapshot = {value:Awaited<ReturnType<typeof readSyncView>>} | {error:unknown};
type View = {listeners:Set<() => void>; snapshot?:Snapshot; stop:() => void};
const views = new Map<string,View>();
function observeSyncView(...scope: Parameters<typeof readSyncView>) {
  const key = JSON.stringify(scope);
  function subscribe(listener: () => void) {
    let view = views.get(key);
    if (!view) {
      const created: View = {listeners:new Set(),stop:() => {}};
      const publish = (snapshot:Snapshot) => {
        created.snapshot = snapshot;
        for (const notify of created.listeners) notify();
      };
      const subscription = liveQuery(() => readSyncView(...scope)).subscribe({
        next: value => publish({value}),
        error: (error:unknown) => publish({error}),
      });
      created.stop = () => subscription.unsubscribe();
      views.set(key,created);
      view = created;
    }
    const current = view;
    current.listeners.add(listener);
    return () => {
      current.listeners.delete(listener);
      if (!current.listeners.size && views.get(key) === current) {
        views.delete(key);
        current.stop();
      }
    };
  }
  return { subscribe, snapshot: () => views.get(key)?.snapshot };
}

function useSyncView(setup: SetupSnapshot) {
  const business = setup.business.id, outlet = setup.outlet.id, actor = setup.owner.id, role = setup.owner.role;
  const view = useMemo(() => observeSyncView(business,outlet,actor,role),[business,outlet,actor,role]);
  const snapshot = useSyncExternalStore(view.subscribe,view.snapshot);
  if (snapshot && 'error' in snapshot) throw snapshot.error;
  return snapshot?.value;
}
function sameConnection(config: CloudConnection) {
  try {
    const current = readCloudConnection(localStorage);
    return (
      current?.apiUrl === config.apiUrl &&
      current.publishableKey === config.publishableKey
    );
  } catch {
    return false;
  }
}
const noAuth = () => null;
const noSubscription = () => () => {};
function watchConnection(listener: () => void) {
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}
// The same storage key can hold another person's sign-in after an account switch.
function useSyncAccess(
  state: SyncSession | null | undefined,
  scope: string,
  auth: PhoneAuth | null,
  config: CloudConnection | null,
) {
  const account = useSyncExternalStore(auth?.subscribe ?? noSubscription, auth?.getSnapshot ?? noAuth);
  const connected = useSyncExternalStore(watchConnection, () => !!config && sameConnection(config));
  const [verified, setVerified] = useState<{auth: PhoneAuth; userId: string; key: string} | null>(null);
  const key = state && [state.sessionId, state.generation, state.authKey, state.target.accountHash, state.target.targetHash, scope].join('|');
  const userId = account?.phase === 'signed-in' ? account.userId : null;
  useEffect(() => {
    let current = true;
    setVerified(null);
    if (key && state && auth && config && connected && userId) {
      void syncAccountMatches(state, config, scope, auth.key, userId).then(matches => {
        if (current && matches) setVerified({auth, userId, key});
      }).catch(() => {});
    }
    return () => { current = false; };
  }, [key, auth, config?.apiUrl, config?.publishableKey, connected, userId]);
  return !!userId && connected && (!state || (!!verified && verified.auth === auth &&
    verified.key === key && verified.userId === userId));
}
export function CloudSyncStatus({
  setup,
  online,
}: {
  setup: SetupSnapshot;
  online: boolean;
}) {
  const view = useSyncView(setup),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    [connection, setConnection] = useState<{auth: PhoneAuth; config: CloudConnection} | null>(null),
    state = view?.state,
    scope = import.meta.env.BASE_URL + setup.business.id;
  const sessionId = state?.sessionId,
    generation = state?.generation,
    forThisOutlet = view?.forThisOutlet,
    verified = useSyncAccess(state, scope, connection?.auth ?? null, connection?.config ?? null);
  useEffect(() => {
    let current = true,
      stop: (() => Promise<void>) | undefined;
    setBusy(false);
    setFailed(false);
    setConnection(null);
    if (!sessionId || !forThisOutlet) return;
    void (async () => {
      const config = readCloudConnection(localStorage);
      if (!config){if(current)setFailed(true);return;}
      const authScope = await resolveCloudAuthScope(
        config,
        import.meta.env.BASE_URL,
        setup.business.id,
        state!.authKey,
      );
      const auth = await getPhoneAuth(config, authScope);
      if (!current) return;
      setConnection({auth,config});
      const journal = new CloudUploadJournal(
          'mise-cloud-uploads:' + import.meta.env.BASE_URL,
        ),
        runtime = createSyncRuntime(db, {
          config,
          scope,
          auth,
          storage:localStorage,
          nativeAuthScope:authScope,
          journal,
          realtime: (wake, disconnected, signal) =>
            watchSyncRealtime(
              {
                config,
                scope,
                auth,
                journal,
                connectionCurrent: () => sameConnection(config),
              },
              state!,
              wake,
              disconnected,
              signal,
            ),
          connectionCurrent: () => sameConnection(config),
          onBusy: (value) => {
            if (current) setBusy(value);
          },
          onFailure: () => {
            if (current) setFailed(true);
          },
        });
      stop = async () => {
        try {
          await runtime.stop();
        } finally {
          journal.close();
        }
      };
    })().catch(() => {
      if (current) setFailed(true);
    });
    return () => {
      current = false;
      if (stop) void stop().catch(() => {});
    };
  }, [sessionId, generation, forThisOutlet, scope]);
  const label =
    failed || (state && !forThisOutlet)
      ? ui("Needs review")
      : state && !state.paused && online && !verified
        ? ui('Sign in')
      : syncSessionLabel(
          forThisOutlet ? (state ?? null) : null,
          online,
          view?.unsent ?? 0,
          busy || !!state && !view?.canRecover,
        );
  return (
    <Link
      className="sync-chip"
      to="/settings/sync"
      aria-label={bangla ? `সিঙ্ক · ${productLabel(label)}${view?.unsent ? `, পাঠানো হয়নি ${view.unsent}টি` : ''}` : `Sync: ${label}${view?.unsent ? `, ${view.unsent} unsent` : ''}`}
    >
      <span role="status">{productLabel(label)}{view?.unsent ? ', ' : ''}</span>
      {view?.unsent ? (
        <span className="sync-unsent" aria-hidden="true">
          {view.unsent}
        </span>
      ) : null}
    </Link>
  );
}
export function CloudSyncControls({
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
  const navigate=useNavigate(),paymentTextEnabled=usePaymentTextEnabled();
  const hasHistory = useLiveQuery(async () => !!(await db.payments.count() ||
    await db.nativePaymentState.count() || await db.nativePaymentActions.count() ||
    await db.paymentOriginalBases.count() || await db.paymentObservations.count()));
  const view = useSyncView(setup),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    mounted = useRef(true),
    active = useRef<AbortController | null>(null),
    scope = import.meta.env.BASE_URL + setup.business.id;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
    };
  }, []);
  const state = view?.state,
    reviews = useSavedReviews(state ? view?.binding?.uploadId : undefined),
    transferOnly = hasHistory && !state && (!view?.binding || view.binding.phase==='cancelled'),
    needsRebind = !!state && !view?.forThisOutlet,
    verified = useSyncAccess(state, scope, auth, config),
    label = needsRebind ? ui('Needs review')
      : state && online && !state.paused && !verified ? ui('Sign in')
      : syncSessionLabel(state ?? null, online, view?.unsent ?? 0, !!state && !view?.canRecover);
  async function start() {
    if (!config || !auth || busy) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    const journal = new CloudUploadJournal(
      'mise-cloud-uploads:' + import.meta.env.BASE_URL,
    );
    try {
      await enableSync(
        db,
        {
          setup,
          config,
          scope,
          auth,
          journal,
          connectionCurrent: () => sameConnection(config),
        },
        controller.signal,
      );
    } catch {
      if (mounted.current)
        setError(
          controller.signal.aborted
            ? ui("Transfer stopped. Your local records and saved review are kept.")
            : ui("Sync could not finish. Keep your local records, check your account and saved review, then try again."),
        );
    } finally {
      journal.close();
      active.current = null;
      if (mounted.current) setBusy(false);
    }
  }
  async function action(run: () => Promise<void>) {
    setError('');
    try {
      await run();
    } catch {
      setError(
        ui("This step could not finish. Keep your local records and try again."),
      );
    }
  }
  return (
    <Card className="app-panel cloud-sync-controls">
      <header>
        <MiseIcon name="link" size={20} />
        <h2>{ui("Sync this outlet")}</h2>
      </header>
      <p className="sync-state" role="status">
        {busy ? ui("Starting sync…") : productLabel(label)}
        {view?.unsent
          ? bangla ? ` · ${view.unsent}টি সংরক্ষিত কাজ অপেক্ষায়` : ` · ${view.unsent} saved ${view.unsent === 1 ? 'action' : 'actions'} waiting`
          : ''}
      </p>
      <p>
        {ui("Your local shop stays available offline. Keep a separate JSON backup too.")}
      </p>
      {!state ? (
        <p>
          {view?.binding?.phase === 'uploading'
            ? ui("Resume the original upload after checking your phone sign-in.")
            : transferOnly ? ui("Sign in and use Private shop backups to move all payment evidence. Live sync needs the original outlet. Keep your JSON backup too.") : ui("Prepare the record review above, then verify your phone to turn on sync.")}
        </p>
      ) : state.problem === 'auth' ? (
        <p>
          {ui("Sign in with the original account, review your operator and choose Resume sync.")}
        </p>
      ) : state.problem === 'review' ? (
        <p>
          {ui("Some saved work needs review. Your local records and downloaded pages are kept.")}
        </p>
      ) : state.problem === 'retry' ? (
        <p>
          {ui("Sync will retry when the connection is ready. You can keep working.")}
        </p>
      ) : null}
      <footer>
        {view&&!state&&paymentTextEnabled?<RestoredPaymentReview setup={setup} config={config} auth={auth} online={online}/>:null}
        {state&&paymentTextEnabled?<NativePaymentQueueReview setup={setup} config={config} auth={auth} online={online}/>:null}
        {state&&reviews?.hasOrderReview?<OrderActionReview setup={setup} config={config} auth={auth} online={online}/>:null}
        {state&&reviews?.hasMoneyReview?<MoneyActionReview setup={setup} config={config} auth={auth} online={online}/>:null}
        {state&&reviews?.hasPurchaseReview?<PurchaseActionReview setup={setup} config={config} auth={auth} online={online}/>:null}
        {state&&reviews?.hasStockReview?<StockActionReview setup={setup} config={config} auth={auth} online={online}/>:null}
        {state&&reviews?.hasCustomerReview?<CustomerActionReview setup={setup} config={config} auth={auth} online={online}/>:null}
        {state&&reviews?.hasClosingReview?<ClosingActionReview setup={setup} config={config} auth={auth} online={online}/>:null}
        {view?.binding&&view.canRecover&&state?.problem==='review'?<Button kind="secondary" disabled={busy} onClick={()=>navigate('/settings/recovery')}>{ui("Review outlet access")}</Button>:null}
        {view?.binding?.version===1&&view.binding.phase==='ready'&&!view.canRecover&&(state?.problem==='review'||state?.problem==='auth'||needsRebind)?<Button kind="secondary" disabled={busy} onClick={()=>navigate('/settings/owner-recovery')}>{ui("Review original connection")}</Button>:null}
        {transferOnly ? null : !state || state.problem === 'auth' || needsRebind ? (
          <Button
            disabled={busy || !online || !verified || !config}
            onClick={() => void start()}
          >
            {view?.binding?.phase === 'uploading'
              ? ui("Resume upload")
              : state
                ? ui("Resume sync")
                : ui("Turn on sync")}
          </Button>
        ) : (
          <>
            <Button
              disabled={
                busy || !online || !verified || (!!state.lease && !state.paused)
              }
              onClick={() => void action(() => requestSync(db, true))}
            >
              {state.paused ? ui("Resume sync") : ui("Sync now")}
            </Button>
            {!state.paused ? (
              <Button
                kind="secondary"
                onClick={() => void action(() => pauseSyncSession(db))}
              >
                {ui("Pause sync")}
              </Button>
            ) : null}
            {state.problem === 'review' ? (
              <Button
                kind="secondary"
                disabled={!!state.lease || !online || !verified}
                onClick={() =>
                  void action(() => freshSyncDownload(db, newInboxId()))
                }
              >
                {ui("Start a fresh check")}
              </Button>
            ) : null}
          </>
        )}
        {busy ? (
          <Button kind="secondary" onClick={() => active.current?.abort()}>
            {ui("Stop transfer")}
          </Button>
        ) : null}
        <Link className="button button-secondary" to="/settings/exports">
          {ui("Download a JSON backup")}
        </Link>
      </footer>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
