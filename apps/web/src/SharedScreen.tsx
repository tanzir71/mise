import {ui,bangla} from './interface-language';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import {
  parseCloudConnection,
  type CloudConnection,
} from '@mise/core/cloud-connection';
import {
  deviceVerification,
  type DeviceDirectory,
  type StaffDeviceAccess,
} from '@mise/core/device-access';
import { decodeScreenSetupHash } from '@mise/core/device-screen-link';
import type { ScreenJournalRecord } from '@mise/core/device-screen-state';
import {
  openScreenJournal,
  ScreenStorageError,
  type ScreenJournal,
} from './data/device-screen-journal';
import { createDeviceScreenSession } from './data/device-screen-session';
import { watchServiceScreen } from './data/service-screen-reporter';
import { DeviceScreenRequestError } from './data/device-screen-remote';
import { watchScreenProfile } from './data/screen-profile';
import { ConnectionForm } from './CloudAuthForms';
import { CheckInGate, OrderPhoneAddress, usePhoneCheckIn } from './PhoneCheckIn';
import { installApp, useAppInstall } from './app-install';
import './device-access.css';
const KitchenScreen=lazy(()=>import('./KitchenSavedTaps').then(module=>({default:module.KitchenWorkspace})));
const StaffDeviceScreen=lazy(()=>import('./StaffDeviceScreen').then(module=>({default:module.StaffDeviceScreen})));

type Session = ReturnType<typeof createDeviceScreenSession>;
interface Runtime {
  journal: ScreenJournal;
  screen: Session;
  active: boolean;
}
const digits = (value: string) =>
  value
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .replace(/[^0-9]/g, '');
function setupLink(hash: string) {
  try {
    return { link: decodeScreenSetupHash(hash), error: '' };
  } catch {
    return {
      link: null,
      error: ui("Use the complete screen setup link from the owner."),
    };
  }
}
const problem = (error: unknown) =>
  error instanceof ScreenStorageError ||
  error instanceof DeviceScreenRequestError ||
  error instanceof Error
    ? error.message
    : ui("This screen could not finish the step. Keep its saved setup and try again.");

export function SharedScreen({ setupHash = '', kitchenEnabled = false,staffEnabled=false }: { setupHash?: string; kitchenEnabled?: boolean;staffEnabled?:boolean }) {
  const [incoming] = useState(() => setupLink(setupHash.startsWith('#mise-check-in=') ? '' : setupHash)),
    [connection, setConnection] = useState<CloudConnection | null>(
      incoming.link?.connection ?? null,
    ),
    [pairingId, setPairingId] = useState(incoming.link?.pairingId ?? null),
    [first, setFirst] = useState(incoming.link?.code.slice(0, 3) ?? ''),
    [last, setLast] = useState(incoming.link?.code.slice(3) ?? '');
  const [saved, setSaved] = useState<ScreenJournalRecord | null>(null),
    [loading, setLoading] = useState(true),
    [working, setWorking] = useState(false),
    [error, setError] = useState(incoming.error),
    [notice, setNotice] = useState(''),
    [blocked, setBlocked] = useState(false),
    [directory, setDirectory] = useState<DeviceDirectory | null>(null),
    [members, setMembers] = useState<DeviceDirectory['members']>([]),
    [memberId, setMemberId] = useState(''),
    [pin, setPin] = useState(''),
    [access, setAccess] = useState<StaffDeviceAccess | null>(null),
    [online, setOnline] = useState(navigator.onLine),
    [now, setNow] = useState(Date.now()),
    [retryAt, setRetryAt] = useState<number | null>(null),
    [remove, setRemove] = useState(false);
  const runtime = useRef<Runtime | null>(null),
    preferredMember = useRef<string|null>(null),
    observer = useRef<Session | null>(null),
    poll = useRef<() => Promise<void>>(async () => {}),
    busy = useRef(false),
    snapshot = useRef<ScreenJournalRecord | null>(null),
    lastInput = useRef<HTMLInputElement>(null),
    install = useAppInstall(),
    [accessRevision, setAccessRevision] = useState(0);
  snapshot.current = saved;
  function accept(value: ScreenJournalRecord) {
    snapshot.current = value;
    setSaved(value);
    setAccess(null);
    setDirectory(null);
    setMembers([]);
    setMemberId('');
    setPin('');
    setRemove(false);
  }
  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      const current = runtime.current;
      if (!current || !current.active || busy.current) return;
      try {
        const next = await current.screen.load();
        if (!mounted || !current.active) return;
        setBlocked(false);
        if (snapshot.current?.revision !== next.revision) accept(next);
      } catch (error) {
        if (!mounted || !current.active) return;
        setAccess(null);
        setError(problem(error));
        if (error instanceof ScreenStorageError && error.kind === 'owner') {
          setBlocked(true);
          try {
            const next = await current.screen.loadForCleanup();
            if (mounted && current.active) accept(next);
          } catch {
            /* Preserve the storage error and original records. */
          }
        }
      }
    };
    void openScreenJournal(import.meta.env.BASE_URL)
      .then(async (journal) => {
        if (!mounted) {
          journal.close();
          return;
        }
        const current: Runtime = {
          journal,
          screen: createDeviceScreenSession(journal),
          active: true,
        };
        runtime.current = current;
        await refresh();
        if (mounted) setLoading(false);
      })
      .catch((error) => {
        if (mounted) {
          setError(problem(error));
          setLoading(false);
        }
      });
    const stop = watchScreenProfile(import.meta.env.BASE_URL, () => {
        setAccess(null);
        setAccessRevision((value) => value + 1);
        void refresh();
      }),
      changed = () => {
        setOnline(navigator.onLine);
        setAccess(null);
        setAccessRevision((value) => value + 1);
        void refresh();
      },
      storage = () => {
        setAccess(null);
        setAccessRevision((value) => value + 1);
        void refresh();
      };
    window.addEventListener('online', changed);
    window.addEventListener('offline', changed);
    window.addEventListener('storage', storage);
    const timer = setInterval(() => {
      setNow(Date.now());
      void refresh();
    }, 2000);
    return () => {
      mounted = false;
      stop();
      clearInterval(timer);
      window.removeEventListener('online', changed);
      window.removeEventListener('offline', changed);
      window.removeEventListener('storage', storage);
      observer.current?.dispose();
      observer.current = null;
      const current = runtime.current;
      if (current) {
        current.active = false;
        current.screen.dispose();
        current.journal.close();
        runtime.current = null;
      }
    };
  }, []);
  async function run(
    action: (current: Runtime, source: ScreenJournalRecord) => Promise<void>,
  ) {
    const current = runtime.current,
      source = snapshot.current;
    if (!current || !current.active || !source || busy.current) return;
    busy.current = true;
    observer.current?.dispose();
    observer.current = null;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      await action(current, source);
    } catch (error) {
      if (current.active) {
        setAccess(null);
        setError(problem(error));
        if (
          error instanceof DeviceScreenRequestError &&
          error.kind === 'backoff'
        )
          setRetryAt(error.retryAt);
        try {
          accept(await current.screen.loadForCleanup());
        } catch {
          /* Keep original storage for manual recovery. */
        }
      }
    } finally {
      busy.current = false;
      if (current.active) {
        setWorking(false);
        setAccessRevision((value) => value + 1);
      }
    }
  }
  async function pair() {
    await run(async (current, source) => {
      const result = await current.screen.pair(source);
      if (!current.active) return;
      if (result.saved.revision !== source.revision) accept(result.saved);
      setNotice(
        result.outcome === 'approved'
          ? ui("Screen paired. Choose your name and enter your PIN.")
          : result.outcome === 'waiting'
            ? ui("Ask the owner to compare the verification below and approve this screen.")
            : result.outcome === 'expired'
              ? ui("This pairing code expired. Ask the owner for a new one.")
              : ui("This pairing was cancelled. Ask the owner for a new code."),
      );
    });
  }
  poll.current = pair;
  const visit = usePhoneCheckIn(saved, setupHash, staffEnabled);
  const phase = visit.valid && !visit.locked ? saved?.state.phase : undefined;
  useEffect(() => {
    if (!visit.phone) return;
    const clear = () => { if (document.hidden) { setPin(''); setMemberId(''); } };
    document.addEventListener('visibilitychange', clear);
    return () => document.removeEventListener('visibilitychange', clear);
  }, [visit.phone]);
  useEffect(() => {
    if (phase !== 'pairing' || !online || blocked) return;
    const timer = setInterval(() => {
      if (!busy.current) void poll.current();
    }, 2500);
    void poll.current();
    return () => clearInterval(timer);
  }, [phase, online, blocked]);
  useEffect(() => {
    if (!saved || phase !== 'signed-in' || !online || blocked || kitchenEnabled || visit.phone) {
      setAccess(null);
      return;
    }
    const owner = runtime.current;
    if (!owner) return;
    const reader = createDeviceScreenSession(owner.journal);
    const reporting = saved.state.phase==='signed-in' && saved.state.credential.device.mode==='counter'
      ? watchServiceScreen(owner.journal,saved) : undefined;
    observer.current = reader;
    let active = true,
      inflight = false;
    const read = async () => {
      const current = runtime.current,
        source = snapshot.current;
      if (!current || !current.active || !source || busy.current) return;
      if (document.hidden || inflight || observer.current !== reader) return;
      inflight = true;
      try {
        const value = await reader.access(source);
        if (
          active && !document.hidden &&
          current.active &&
          observer.current === reader &&
          snapshot.current?.revision === source.revision
        ) {
          setAccess(value);
          if (value.mode==='counter' && (value.permissions.includes('counter.sell')||value.permissions.includes('orders.read')))
            reporting?.confirmed('ready');
          setError('');
        }
      } catch (error) {
        if (active && current.active && observer.current === reader) {
          setAccess(null);
          setError(problem(error));
        }
      } finally {
        inflight = false;
      }
    };
    void read();
    const visible=()=>{
      if(document.visibilityState==='visible')void read();
      else {setAccess(null);reporting?.hidden();}
    };
    document.addEventListener('visibilitychange',visible);
    const timer = setInterval(() => void read(), 10000);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange',visible);
      reporting?.stop();
      reader.dispose();
      if (observer.current === reader) observer.current = null;
      clearInterval(timer);
    };
  }, [saved?.revision, phase, online, blocked, accessRevision, kitchenEnabled, visit.phone]);
  useEffect(() => {
    if (phase !== 'enrolled' || blocked || !online) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = () => {
      if (!active) return;
      if (busy.current) {
        timer = setTimeout(read, 100);
        return;
      }
      void run(async (current, source) => {
        const page = await current.screen.directory(source);
        if (active && current.active) {
          setDirectory(page);
          setMembers(page.members);
          setMemberId(preferredMember.current&&page.members.some(m=>m.id===preferredMember.current)?preferredMember.current:'');preferredMember.current=null;
        }
      });
    };
    timer = setTimeout(read, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [saved?.revision, phase, blocked, online]);
  async function prepare(event: FormEvent) {
    event.preventDefault();
    if (!connection) {
      setError(ui("Scan the owner’s setup QR, or enter the connection below."));
      return;
    }
    await run(async (current, source) => {
      accept(
        await current.screen.prepare(
          source,
          connection,
          first + last,
          pairingId,
        ),
      );
    });
  }
  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (phase !== 'enrolled') return;
    const unlock = visit.startPin();
    const originalPin = digits(pin);
    setPin('');
    await run(async (current, source) => {
      const next = await current.screen.signIn(source, memberId, originalPin, visit.phone);
      if (!current.active) return;
      unlock(next.revision);
      accept(next);
      setRetryAt(null);
      setNotice(ui("PIN accepted. Checking current staff access…"));
    });
  }
  async function reset(forget = false) {
    setAccess(null);
    setPin('');
    await run(async (current, source) => {
      accept(await current.screen.reset(source, forget));
      setBlocked(false);
      setNotice(
        forget
          ? ui("Screen sign-in removed from this browser.")
          : ui("Signed out. Choose your name to sign in again."),
      );
    });
  }
  async function switchMember(id:string){preferredMember.current=id;await reset();}
  async function moreStaff() {
    await run(async (current, source) => {
      if (!directory?.next) return;
      const page = await current.screen.directory(source, directory.next);
      if (current.active) {
        setDirectory(page);
        setMembers((previous) => [...previous, ...page.members]);
      }
    });
  }
  const state = saved?.state,
    enrolled =
      state && state.phase !== 'empty' && state.phase !== 'pairing'
        ? state
        : null,
    outlet = enrolled ? (JSON.parse(enrolled.outletNameJson) as string) : '',
    wait = retryAt ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : 0;
  if (visit.locked || (visit.phone && (blocked || !visit.valid))) {
    return <CheckInGate waiting={loading || visit.checking} locked={visit.valid && visit.locked && !blocked}
      empty={!blocked && state?.phase === 'empty'} busy={working || !online}
      error={error || (!online ? ui("Reconnect to confirm staff access.") : '')} retry={() => void reset()} />;
  }
  const title = visit.phone ? ui("Check in for your shift") : access
    ? `${access.mode === 'kitchen' ? ui("Kitchen") : ui("Counter")} ${bangla ? "ব্যবহারের অনুমতি যাচাই হয়েছে" : "access verified"}`
    : enrolled
      ? ui("Sign in on this screen")
      : ui("Turn this device into a shared screen");
  if(staffEnabled&&!blocked&&saved?.state.phase==='signed-in'&&runtime.current?.active)return <Suspense fallback={<main className="coming-soon" aria-busy="true"><p>{ui("Opening attendance…")}</p></main>}><StaffDeviceScreen key={saved.revision} journal={runtime.current.journal} source={saved} startOnMyShift={visit.phone} kitchenEnabled={!visit.phone && kitchenEnabled} onSignOut={()=>reset()} onSwitchMember={switchMember}/></Suspense>;
  if(kitchenEnabled&&!blocked&&saved?.state.phase==='signed-in'&&runtime.current?.active)return <Suspense fallback={<main className="coming-soon" aria-busy="true"><p>{ui("Opening kitchen tickets…")}</p></main>}><KitchenScreen key={saved.revision} journal={runtime.current.journal} source={saved} onSignOut={()=>reset()}/></Suspense>;
  return (
    <main className="shared-screen">
      <a className="app-skip" href="#screen-main">
        {ui("Skip to screen setup")}
      </a>
      <div className={visit.phone ? 'shared-screen-layout phone-pin' : 'shared-screen-layout'}>
        <Card className="screen-setup-card">
          <header className="screen-brand">
            <span className="screen-mark" aria-hidden="true">
              m
            </span>
            <span>{ui("mise · shared screen")}</span>
            <small>{ui("Tablet, phone or laptop")}</small>
          </header>
          <div id="screen-main" tabIndex={-1}>
            <h1>{title}</h1>
            <p className="screen-lead">
              {enrolled ? (
                <>
                  {enrolled.credential.device.name} · {outlet}
                </>
              ) : (
                ui("Pair this browser once. Staff use their own four-digit PIN.")
              )}
            </p>
            {loading ? (
              <p role="status">{ui("Checking this screen’s saved setup…")}</p>
            ) : null}
            {error ? (
              <p className="device-error" role="alert">
                {error}
              </p>
            ) : null}
            {notice ? (
              <p className="device-notice" role="status">
                {notice}
              </p>
            ) : null}
            {!online ? (
              <p className="device-notice" role="status">
                {ui("Offline. Connect to pair, sign in or check current access.")}
              </p>
            ) : null}
            {blocked ? (
              <section className="screen-step">
                <h2>{ui("Keep the owner’s shop in this profile")}</h2>
                <p>
                  {ui("Use a separate blank browser profile for a shared screen. Existing shop records and incoming shares stay here.")}
                </p>
                {state?.phase === 'pairing' ? (
                  <Button
                    kind="secondary"
                    disabled={working}
                    onClick={() =>
                      void run(async (current, source) => {
                        accept(await current.screen.forgetPairing(source));
                        location.assign(import.meta.env.BASE_URL);
                      })
                    }
                  >
                    {ui("Remove pending screen setup")}
                  </Button>
                ) : enrolled ? (
                  <Button
                    kind="secondary"
                    disabled={working}
                    onClick={() => void reset(true)}
                  >
                    {ui("Close and remove screen sign-in")}
                  </Button>
                ) : (
                  <Link className="button button-secondary" to="/">
                    {ui("Return to your shop")}
                  </Link>
                )}
              </section>
            ) : state?.phase === 'empty' ? (
              <>
                <form onSubmit={prepare} className="screen-pair-form">
                  <section className="screen-step">
                    <span className="screen-step-number" aria-hidden="true">
                      1
                    </span>
                    <div>
                      <h2>{ui("Enter the pairing code")}</h2>
                      <p>
                        {ui("From Mise → More → Shared screens on the owner’s device, or scan its setup QR.")}
                      </p>
                      <fieldset className="pairing-digits" disabled={working}>
                        <legend className="sr-only">
                          {ui("Six-digit pairing code")}
                        </legend>
                        <input
                          aria-label={ui("First three pairing digits")}
                          inputMode="numeric"
                          autoComplete="off"
                          pattern="[0-9]{3}"
                          required
                          value={first}
                          maxLength={9}
                          onChange={(event) => {
                            const next = digits(event.target.value);
                            setFirst(next.slice(0, 3));
                            if (next.length > 3) setLast(next.slice(3, 6));
                            if (next.length >= 3) lastInput.current?.focus();
                          }}
                        />
                        <input
                          ref={lastInput}
                          aria-label={ui("Last three pairing digits")}
                          inputMode="numeric"
                          autoComplete="off"
                          pattern="[0-9]{3}"
                          required
                          value={last}
                          maxLength={3}
                          onChange={(event) =>
                            setLast(digits(event.target.value).slice(0, 3))
                          }
                        />
                      </fieldset>
                    </div>
                  </section>
                  <section className="screen-step">
                    <span className="screen-step-number" aria-hidden="true">
                      2
                    </span>
                    <div>
                      <h2>{ui("Compare with the owner")}</h2>
                      <p>
                        {ui("The next step shows a verification on both screens. The owner approves only when every group matches.")}
                      </p>
                      <Button
                        type="submit"
                        disabled={working || !online || !connection}
                      >
                        {working ? ui("Saving screen setup…") : ui("Request pairing")}
                      </Button>
                    </div>
                  </section>
                </form>
                {connection ? (
                  <p className="device-muted">
                    {ui("Connection supplied for this screen.")}{' '}
                    <button
                      className="text-button"
                      onClick={() => setConnection(null)}
                    >
                      {ui("Change")}
                    </button>
                  </p>
                ) : (
                  <details className="screen-manual-connection" open>
                    <summary>{ui("Enter connection by hand")}</summary>
                    <ConnectionForm
                      config={null}
                      saving={working}
                      onSave={async (input) => {
                        try {
                          setConnection(parseCloudConnection(input));
                          setError('');
                        } catch (error) {
                          setError(problem(error));
                        }
                      }}
                    />
                  </details>
                )}
              </>
            ) : state?.phase === 'pairing' ? (
              <section className="screen-step">
                <span className="screen-step-number" aria-hidden="true">
                  1
                </span>
                <div>
                  <h2>{ui("Compare this verification")}</h2>
                  <p>
                    {ui("Ask the owner to open the matching pairing request. Every group below must match before approval.")}
                  </p>
                  <output
                    className="screen-verification"
                    aria-label={ui("Screen verification")}
                  >
                    {deviceVerification(state.source.tokenHash)}
                  </output>
                  <p className="device-muted">
                    {ui("Pairing code")} {state.source.code.slice(0, 3)}{' '}
                    {state.source.code.slice(3)}
                    {state.receipt
                      ? ` · ${Math.max(0, Math.ceil((state.receipt.expiresAt - now) / 60000))} ${bangla ? "মিনিট বাকি" : "min remaining"}`
                      : ''}
                  </p>
                  <div className="device-actions">
                    <Button
                      disabled={working || !online}
                      onClick={() => void pair()}
                    >
                      {ui("Check approval")}
                    </Button>
                    <Button
                      kind="secondary"
                      disabled={working}
                      onClick={() =>
                        void run(async (current, source) => {
                          accept(await current.screen.forgetPairing(source));
                          setConnection(null);
                          setPairingId(null);
                          setFirst('');
                          setLast('');
                          setNotice(ui("Enter a new setup link or pairing code."));
                        })
                      }
                    >
                      {ui("Use a new code")}
                    </Button>
                  </div>
                </div>
              </section>
            ) : state?.phase === 'enrolled' ? (
              <form className="screen-step screen-pin-form" onSubmit={signIn}>
                {!visit.phone && <span className="screen-step-number" aria-hidden="true">2</span>}
                <div>
                  <h2>{ui("Your name and PIN")}</h2>
                  <p>
                    {visit.phone
                      ? ui("Check the outlet above. Sign in with your own PIN, then tap I’m here to record your arrival.")
                      : ui("Use the PIN the owner set for you. Staff see only this outlet and screen’s permitted work.")}
                  </p>
                  <fieldset disabled={working || !online || wait > 0}>
                    <label>
                      {ui("Your name")}
                      <select
                        required
                        value={memberId}
                        onChange={(event) => {
                          setMemberId(event.target.value);
                          setPin('');
                        }}
                      >
                        <option value="">{ui("Choose your name")}</option>
                        {members.map((member) => (
                          <option key={member.id} value={member.id}>
                            {JSON.parse(member.nameJson) as string}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {ui("Four-digit PIN")}
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        value={pin}
                        required
                        minLength={4}
                        maxLength={4}
                        pattern="[0-9০-৯]{4}"
                        onChange={(event) => setPin(event.target.value)}
                      />
                    </label>
                    <Button
                      type="submit"
                      disabled={!memberId || pin.length !== 4}
                    >
                      {ui("Sign in")}
                    </Button>
                  </fieldset>
                  {wait > 0 ? (
                    <p role="status">
                      {bangla ? wait + " সেকেন্ড পরে পিন দিয়ে আবার চেষ্টা করুন।" : "Wait " + wait + " seconds before another PIN try."}
                    </p>
                  ) : null}
                  {directory?.next ? (
                    <Button
                      type="button"
                      kind="secondary"
                      disabled={working || !online}
                      onClick={() => void moreStaff()}
                    >
                      {ui("More staff")}
                    </Button>
                  ) : null}
                  {directory && !members.length ? (
                    <p>
                      {ui("No eligible staff PINs are available. Ask the owner to check your PIN and outlet assignment.")}
                    </p>
                  ) : null}
                </div>
              </form>
            ) : state?.phase === 'signing-in' ||
              state?.phase === 'resetting' ? (
              <section className="screen-step">
                <span className="screen-step-number" aria-hidden="true">
                  2
                </span>
                <div>
                  <h2>
                    {state.phase === 'signing-in'
                      ? ui("Recover the previous sign-in")
                      : ui("Finish the previous sign-out")}
                  </h2>
                  <p>
                    {ui("The last request is unconfirmed. Close that screen’s sign-ins before entering a PIN again.")}
                  </p>
                  <Button
                    disabled={working || !online}
                    onClick={() =>
                      void reset(state.phase === 'resetting' && state.forget)
                    }
                  >
                    {working ? ui("Confirming sign-out…") : ui("Retry sign-out")}
                  </Button>
                </div>
              </section>
            ) : state?.phase === 'signed-in' ? (
              <section className="screen-step">
                <span className="screen-step-number" aria-hidden="true">
                  3
                </span>
                <div>
                  <h2>
                    {access ? ui("Staff access checked") : ui("Checking staff access")}
                  </h2>
                  <p>
                    {access
                      ? ui("This screen is paired and your PIN session is current.")
                      : ui("Connect to check this screen’s current staff access.")}
                  </p>
                  <Button
                    kind="secondary"
                    disabled={working}
                    onClick={() => void reset()}
                  >
                    {ui("Sign out")}
                  </Button>
                </div>
              </section>
            ) : !loading ? (
              <Button onClick={() => location.reload()}>
                {ui("Retry screen setup")}
              </Button>
            ) : null}
            {staffEnabled && !visit.phone && !blocked && state?.phase === 'enrolled'
              ? <OrderPhoneAddress credential={state.credential} /> : null}
            {enrolled && !blocked && !visit.phone ? (
              <section className="screen-remove">
                <button
                  className="text-button"
                  disabled={working}
                  onClick={() => setRemove((value) => !value)}
                >
                  {ui("Remove this screen from this browser")}
                </button>
                {remove ? (
                  <>
                    <p>
                      {ui("This closes staff sign-ins and removes this browser’s pairing. Pair again with the owner to use it later.")}
                    </p>
                    <div className="device-actions">
                      <Button
                        kind="secondary"
                        disabled={working}
                        onClick={() => setRemove(false)}
                      >
                        {ui("Keep screen")}
                      </Button>
                      <Button
                        disabled={working}
                        onClick={() => void reset(true)}
                      >
                        {ui("Remove screen")}
                      </Button>
                    </div>
                  </>
                ) : null}
              </section>
            ) : null}
          </div>
        </Card>
        {!visit.phone && <aside className="screen-readiness">
          <Card>
            <header>
              <h2>{ui("This screen’s access")}</h2>
              <p>{ui("Checked as you complete setup")}</p>
            </header>
            <ul>
              <li>
                <MiseIcon name="link" size={20} />
                <div>
                  <strong>{ui("Paired by the owner")}</strong>
                  <p>
                    {ui("A code selects the request. The owner compares and approves it.")}
                  </p>
                </div>
                <span className={enrolled ? 'device-positive' : 'device-muted'}>
                  {enrolled ? ui("Paired") : ui("Waiting")}
                </span>
              </li>
              <li>
                <MiseIcon name="checkCircle" size={20} />
                <div>
                  <strong>{ui("Your staff PIN")}</strong>
                  <p>
                    {ui("Sign in as yourself. No owner phone sign-in is needed here.")}
                  </p>
                </div>
                <span className={access ? 'device-positive' : 'device-muted'}>
                  {access ? ui("Verified") : ui("Waiting")}
                </span>
              </li>
              <li>
                <MiseIcon name="store" size={20} />
                <div>
                  <strong>{ui("One outlet")}</strong>
                  <p>
                    {enrolled
                      ? outlet
                      : ui("The owner chooses the outlet and screen mode.")}
                  </p>
                </div>
                <span className="device-muted">
                  {enrolled
                    ? enrolled.credential.device.mode === 'kitchen'
                      ? ui("Kitchen")
                      : ui("Counter")
                    : ui("Not paired")}
                </span>
              </li>
            </ul>
            <section>
              <h2>{ui("Optional: install")}</h2>
              <p>
                {install.installed
                  ? ui("Installed in this browser.")
                  : ui("Add Mise to your home screen for a full-screen icon. The browser link works too.")}
              </p>
              {install.canPrompt && !install.installed ? (
                <Button
                  kind="secondary"
                  disabled={install.busy}
                  onClick={() => void installApp()}
                >
                  {ui("Install on this device")}
                </Button>
              ) : null}
              {install.message ? <p role="status">{install.message}</p> : null}
            </section>
            <footer>
              <MiseIcon name="checkCircle" size={18} />
              <p>
                {ui("The owner can revoke a paired screen at any time. PIN digits are never saved on it.")}
              </p>
            </footer>
          </Card>
        </aside>}
      </div>
    </main>
  );
}
