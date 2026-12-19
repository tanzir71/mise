import { OwnerArchive } from './OwnerArchive';
import {ui,productLabel} from './interface-language';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import {
  cloudConnectionStorageKey,
  readCloudConnection,
  saveCloudConnection,
  type CloudConnection,
} from '@mise/core/cloud-connection';
import { newInboxId } from '@mise/core/inbox';
import type { SetupSnapshot } from '@mise/core/models';
import { cloudBackupTableNames } from '@mise/core/cloud-records';
import {
  CloudUploadJournal,
  type LocalUploadReview,
} from './data/cloud-upload';
import {
  forgetPhoneAuth,
  getPhoneAuth,
  type PhoneAuth,
  type PhoneAuthState,
} from './data/phone-auth';
import { db } from './data/db';
import { CloudSyncControls } from './CloudSync';
import { ConnectionForm, PhoneSignIn } from './CloudAuthForms';
import { resolveCloudAuthScope } from './data/cloud-auth-scope';
import './cloud-setup.css';
const emptyAuth: PhoneAuthState = {
  phase: 'checking',
  phone: null,
  userId: null,
  message: '',
  busy: false,
  resendAt: 0,
  persistent: true,
};
const labels: Record<string, string> = {
  businesses: ui("Business"),
  outlets: ui("Outlet"),
  members: ui("Members"),
  categories: ui("Categories"),
  items: ui("Catalogue items"),
  customers: ui("Customers"),
  creditAccounts: ui("Khata accounts"),
  creditEntries: ui("Khata entries"),
  orders: ui("Orders"),
  sales: ui("Sales and payments"),
  orderNotes: ui("Order notes"),
  orderCommunications: ui("Order messages"),
  orderRefunds: ui("Refunds"),
  suppliers: ui("Suppliers"),
  stockItems: ui("Stock items"),
  stockMoves: ui("Stock movements"),
  supplierMessages: ui("Supplier messages"),
  dayClosings: ui("Day closings"),
  purchases: ui("Invoices"),
  inboxItems: ui("Shared sources"),
  events: ui("Audit records"),
};
function errorText(error: unknown) {
  return error instanceof Error
    ? productLabel(error.message)
    : ui("This step could not finish. Keep your local copy and try again.");
}
export function CloudSetup({
  setup,
  online,
  syncEnabled = false,
}: {
  setup: SetupSnapshot;
  online: boolean;
  syncEnabled?: boolean;
}) {
  const [config, setConfig] = useState<CloudConnection | null>(null),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [version, setVersion] = useState(0),
    [manager, setManager] = useState<PhoneAuth | null>(null),
    [auth, setAuth] = useState<PhoneAuthState>(emptyAuth);
  const [editing, setEditing] = useState(false),
    [saving, setSaving] = useState(false),
    busy = useRef(false);
  const binding = useLiveQuery(() => db.cloudState.get('binding')),
    operator = useLiveQuery(async () => ({
      state: await db.operatorState.get('active'),
    })),
    scope = import.meta.env.BASE_URL + setup.business.id;
  useEffect(() => {
    const read = () => {
      try {
        setConfig(readCloudConnection(localStorage));
        setError('');
      } catch (error) {
        setError(errorText(error));
      }
      setLoaded(true);
    };
    read();
    const changed = (event: StorageEvent) => {
      if (event.key === cloudConnectionStorageKey || event.key === null) {
        setNotice(ui("Connection settings changed in another tab."));
        read();
      }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  useEffect(() => {
    let current = true,
      unsubscribe: (() => void) | undefined;
    setManager(null);
    setAuth(emptyAuth);
    if (config && operator !== undefined)
      void resolveCloudAuthScope(
        config,
        import.meta.env.BASE_URL,
        setup.business.id,
        operator.state?.connection?.authKey,
      )
        .then((authScope) => (current ? getPhoneAuth(config, authScope) : null))
        .then((value) => {
          if (!current || !value) return;
          setManager(value);
          const update = () => {
            if (current) setAuth(value.getSnapshot());
          };
          unsubscribe = value.subscribe(update);
          update();
          void value.check();
        })
        .catch(() => {
          if (current)
            setError(
              ui("The saved connection could not be opened. Review its settings."),
            );
        });
    return () => {
      current = false;
      unsubscribe?.();
    };
  }, [
    config,
    scope,
    version,
    operator === undefined,
    operator?.state?.connection?.authKey,
  ]);
  async function save(input: CloudConnection) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const next = saveCloudConnection(localStorage, input);
      await forgetPhoneAuth();
      setConfig(next);
      setEditing(false);
      setVersion((v) => v + 1);
      setNotice(ui("Connection saved on this device."));
    } catch (error) {
      setError(errorText(error));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  async function forget() {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      localStorage.removeItem(cloudConnectionStorageKey);
      setConfig(null);
      await forgetPhoneAuth();
      setNotice(
        ui("Connection forgotten on this device. Your shop records are kept."),
      );
    } catch {
      setError(
        ui("This browser could not forget the saved connection. Try again."),
      );
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  async function signOut() {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      await forgetPhoneAuth();
      setVersion((v) => v + 1);
      setNotice(ui("Signed out on this device. Your local records are kept."));
    } catch {
      setError(ui("Sign-out could not finish. Try again."));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return (
    <div className="cloud-setup" aria-busy={!loaded}>
      <header className="app-page-heading">
        <h1>{ui("Settings › Sync setup")}</h1>
        <p>
          {ui("Connect this device, verify your phone and review your local shop.")}
        </p>
      </header>
      <p className="cloud-preview-note">
        {syncEnabled
          ? ui("Sync is opt-in. Review your records and keep a backup before starting.")
          : ui("Setup is still in progress. Your records stay on this device until an upload is available.")}
      </p>
      <div className="cloud-setup-cards">
        <Card className="app-panel cloud-connection">
          <header>
            <MiseIcon name="link" size={20} />
            <h2>{ui("Connection")}</h2>
          </header>
          {!config || editing ? (
            <ConnectionForm
              key={JSON.stringify(config)}
              config={config}
              saving={saving || auth.busy}
              onSave={save}
              onCancel={config ? () => setEditing(false) : undefined}
            />
          ) : (
            <>
              <p>{ui("Connection saved on this device.")}</p>
              <p>{ui("These settings stay separate from your shop’s JSON backup.")}</p>
              <footer>
                <Button
                  kind="secondary"
                  disabled={saving || auth.busy}
                  onClick={() => setEditing(true)}
                >
                  {ui("Edit connection")}
                </Button>
                <Button
                  kind="ghost"
                  disabled={saving || auth.busy}
                  onClick={() => void forget()}
                >
                  {ui("Forget connection")}
                </Button>
              </footer>
            </>
          )}
        </Card>
        <Card className="app-panel cloud-phone">
          <header>
            <MiseIcon name="phone" size={20} />
            <h2>{ui("Phone sign-in")}</h2>
          </header>
          {config && manager ? (
            <PhoneSignIn
              manager={manager}
              state={auth}
              market={setup.business.marketCode}
              initialPhone={setup.owner.phone ?? ''}
              online={online}
              onSignOut={signOut}
              saving={saving}
            />
          ) : (
            <p>
              {config
                ? ui("Opening your saved sign-in…")
                : ui("Save a connection to verify your phone.")}
            </p>
          )}
        </Card>
        {syncEnabled && config && manager && !editing && auth.phase==='signed-in' && setup.owner.role==='owner' && operator && !operator.state && (!binding || binding.phase==='cancelled') &&
          <OwnerArchive key={manager.key+auth.userId+setup.business.id+setup.owner.id} config={config} auth={manager} setup={setup} disabled={!online||saving}/>}
        {binding?.version === 2 ? (
          <Card className="app-panel cloud-review">
            <h2>{ui("This device has joined the outlet")}</h2>
            <p>
              {ui("The verified local copy and original images are ready. Turn on sync below to keep this device up to date.")}
            </p>
          </Card>
        ) : (
          <UploadReview setup={setup} />
        )}
        {syncEnabled ? (
          <CloudSyncControls
            setup={setup}
            config={config}
            auth={manager}
            online={online}
          />
        ) : null}
      </div>
      {notice ? (
        <p role="status" className="cloud-notice">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      <p className="cloud-backup-link">
        <Link to="/settings/exports">{ui("Open exports and JSON backup")}</Link>
        <Link to="/">{ui("Back to the local shop")}</Link>
      </p>
    </div>
  );
}
function UploadReview({ setup }: { setup: SetupSnapshot }) {
  const hasHistory = useLiveQuery(async () => !!(await db.payments.count() ||
    await db.nativePaymentState.count() || await db.nativePaymentActions.count() ||
    await db.paymentOriginalBases.count() || await db.paymentObservations.count()));
  const [value, setValue] = useState<LocalUploadReview | null>(null),
    [error, setError] = useState(''),
    [readError, setReadError] = useState(false),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const journal = useRef<CloudUploadJournal>(),
    preparing = useRef(false);
  useEffect(() => {
    const cache = new CloudUploadJournal(
      'mise-cloud-uploads:' + import.meta.env.BASE_URL,
    );
    journal.current = cache;
    preparing.current = false;
    setBusy(false);
    setLoading(true);
    setError('');
    setReadError(false);
    setValue(null);
    const stop = cache.watchReview(
      db,
      (next) => {
        setValue(next);
        setReadError(false);
        setError('');
        setLoading(false);
      },
      () => {
        setValue(null);
        setReadError(true);
        setLoading(false);
      },
    );
    return () => {
      stop();
      cache.close();
      if (journal.current === cache) journal.current = undefined;
    };
  }, [setup.business.id, setup.outlet.id, setup.owner.id]);
  async function prepare() {
    const cache = journal.current;
    if (preparing.current || !cache) return;
    preparing.current = true;
    setBusy(true);
    setError('');
    try {
      if (!readError) await cache.prepare(db, newInboxId());
      const next = await cache.review(db);
      if (journal.current === cache) {
        setValue(next);
        setReadError(false);
      }
    } catch {
      if (journal.current === cache)
        setError(
          ui("The local review could not be saved or read. Keep your local copy and JSON backup, then try again."),
        );
    } finally {
      if (journal.current === cache) {
        preparing.current = false;
        setBusy(false);
      }
    }
  }
  if (hasHistory && value?.phase==='review') return <Card className="app-panel cloud-review">
    <h2>{ui("Transfer payment history")}</h2>
    <p>{ui("Sign in and use Private shop backups to move all payment evidence. Live sync needs the original outlet. Keep your JSON backup too.")}</p>
    <Link to="/settings/exports">{ui("Download a complete backup")}</Link>
  </Card>;
  const review = value?.snapshot,
    bound = value?.phase === 'uploading' || value?.phase === 'ready';
  const status =
    value?.phase === 'ready'
      ? ui("Upload receipt saved. Later local changes remain in the change queue.")
      : value?.phase === 'uploading'
        ? ui("Original upload review retained. Later local changes remain in the change queue.")
        : ui("Review saved on this device. No upload has started.");
  return (
    <Card className="app-panel cloud-review" aria-busy={busy || loading}>
      <header>
        <MiseIcon name="database" size={20} />
        <h2>{ui("Review the local shop")}</h2>
      </header>
      <p>
        {setup.business.name} · {setup.outlet.name}
      </p>
      <p>{ui("Prepare a saved review of your records before setting up an upload.")}</p>
      {review ? (
        <>
          <div className="cloud-review-totals">
            <strong>
              {review.manifest.records.toLocaleString('en')} {ui("records")}
            </strong>
            <span>{review.manifest.images} {ui("original images")}</span>
          </div>
          <dl className="cloud-review-counts">
            {cloudBackupTableNames.map((name) => (
              <div key={name}>
                <dt>{labels[name] ?? name}</dt>
                <dd>{review.manifest.counts[name].toLocaleString('en')}</dd>
              </div>
            ))}
          </dl>
          <p role="status">{status}</p>
        </>
      ) : null}
      <footer>
        <Button
          kind="secondary"
          disabled={busy || loading || bound}
          onClick={() => void prepare()}
        >
          {busy
            ? ui("Preparing review…")
            : loading
              ? ui("Reading saved review…")
              : readError
                ? ui("Read saved review again")
                : bound
                  ? ui("Original review retained")
                  : review
                    ? ui("Review the latest records")
                    : ui("Prepare local review")}
        </Button>
      </footer>
      {readError ? (
        <p role="alert" className="form-error">
          {ui("The original upload review needs recovery. Keep your local copy and JSON backup. Reading it again will not replace it.")}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
