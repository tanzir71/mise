import {ui,bangla} from './interface-language';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import type { SetupSnapshot } from '@mise/core/models';
import {
  serviceChecklist,
  type ServiceCheck,
  type ServiceProblem,
  type ServiceCheckState,
  type ServiceFix,
} from '@mise/core/service-health';
import { useLiveOwner, type LiveOwner } from './use-live-owner';
import { blankServiceView, createServiceMonitor } from './data/service-monitor';
import './start-service.css';

const stateText: Record<ServiceCheckState, string> = {
  ready: ui("Connected"),
  listening: ui("Listening"),
  opening: ui("Opening…"),
  'signed-out': ui("Sign-in needed"),
  'recipe-broken': ui("Portal layout changed"),
  permission: ui("Permission needed"),
  muted: ui("Notifications muted"),
  stopped: ui("Stopped"),
  battery: ui("Battery saver is on"),
  sound: ui("Sound is off"),
  unknown: ui("No report yet"),
  waiting: ui("Waiting for a reply"),
  expired: ui("Pairing expired"),
  stale: ui("No recent report"),
  disconnected: ui("Offline"),
  unavailable: ui("Check the device first"),
};
const fixText: Record<ServiceFix, string> = {
  pair: ui("Pair the device again at this outlet."),
  'check-device':
    ui("Check the connection, open Mise and check that this device is signed in."),
  'sign-in':
    ui("Open the portal on the shop PC and sign in there. Keep passwords and codes on that computer."),
  'check-permission': ui("Allow access on the reporting device, then reopen Mise."),
  'enable-sound': ui("Turn on sound on the device and check its volume."),
  'disable-battery-saver':
    ui("Allow Mise to run in the background on the order phone."),
  unmute: ui("Unmute the staff group and allow notifications on the order phone."),
  'check-recipe':
    ui("Review new orders in the portal by hand until the portal reader is updated."),
  'check-source':
    ui("Open the source on its device and check for new orders by hand."),
};
const deviceIcons = {
  extension: 'globe',
  'order-phone': 'phone',
  kitchen: 'utensils',
  counter: 'wallet',
};
function detail(check: ServiceCheck, device: string) {
  if (check.source) return device + ' · ' + stateText[check.state];
  if (!check.ready) return stateText[check.state];
  if (check.kind === 'extension') return ui("Mise extension running");
  if (check.kind === 'order-phone') return ui("Phone reporting");
  if (check.kind === 'counter') return ui("Online · staff access checked");
  return ui("Online · sound on");
}

function Row({ check, device }: { check: ServiceCheck; device: string }) {
  const status = check.ready
    ? check.source
      ? ui("Listening")
      : ui("Ready")
    : check.fix
      ? ui("Needs you")
      : check.state === 'unavailable'
        ? ui("On hold")
        : ui("Checking");
  return (
    <li className="service-row">
      <span className="service-mark" aria-hidden="true">
        {check.source ? (
          <span>{check.name.charAt(0)}</span>
        ) : (
          <MiseIcon name={deviceIcons[check.kind]} size={16} />
        )}
      </span>
      <div>
        <h3>
          {check.source === 'calls' ? ui("Missed calls") : check.source === 'staff-group' ? ui("Staff group") : check.source === 'calls' ? ui("Missed calls") : check.name}
          {check.source && check.kind === 'extension' ? ' '+ui('tab') : ''}
        </h3>
        <p>{detail(check, device)}</p>
      </div>
      <span
        className={
          'service-state ' +
          (check.ready ? 'service-ok' : check.fix ? 'service-warning' : '')
        }
      >
        {check.ready ? (
          <MiseIcon name="checkCircle" size={18} />
        ) : check.fix ? (
          <span aria-hidden="true">●</span>
        ) : null}
        <span>{status}</span>
      </span>
    </li>
  );
}
function FixTask({
  task,
  device,
  refresh,
  busy,
}: {
  task: ServiceProblem;
  device: string;
  refresh: () => void;
  busy: boolean;
}) {
  const [sharing, setSharing] = useState(false),
    [feedback, setFeedback] = useState(''),
    [reminder, setReminder] = useState<'off' | 'set' | 'due'>('off');
  const subject = task.source ? (bangla?device+' · '+task.name:task.name + ' on ' + device) : device;
  const message =
    subject + ' — ' + stateText[task.state] + '. ' + fixText[task.fix];
  useEffect(() => {
    if (reminder !== 'set') return;
    const timer = window.setTimeout(() => setReminder('due'), 600000);
    return () => window.clearTimeout(timer);
  }, [reminder]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setFeedback(ui("Copied. Send it to the desk in your usual app."));
    } catch {
      setFeedback(ui("Select and copy the message above."));
    }
  }
  return (
    <Card className="service-task">
      <h2>
        {subject} · {stateText[task.state]}
      </h2>
      <p>{fixText[task.fix]}</p>
      <div className="service-actions">
        {task.fix === 'pair' ? (
          <Link to="/settings/devices" className="button button-secondary">
            {ui("Pair again")}
          </Link>
        ) : null}
        <Button
          kind="secondary"
          aria-expanded={sharing}
          onClick={() => setSharing(!sharing)}
        >
          <MiseIcon name="send" size={16} />
          {ui("Ask the desk")}
        </Button>
        <Button
          kind="ghost"
          onClick={() => setReminder(reminder === 'set' ? 'off' : 'set')}
        >
          <MiseIcon name="clock" size={16} />
          {reminder === 'set' ? ui("Cancel reminder") : ui("Remind me in 10 min")}
        </Button>
      </div>
      {sharing ? (
        <div className="service-share">
          <p dir="auto">{message}</p>
          <div className="service-actions">
            <Button kind="secondary" onClick={() => void copy()}>
              <MiseIcon name="copy" size={16} />
              {ui("Copy")}
            </Button>
            <Button
              kind="secondary"
              onClick={() => {
                setFeedback(
                  ui("Marked as sent here. Waiting for the device to report."),
                );
                setSharing(false);
              }}
            >
              {ui("I sent it")}
            </Button>
          </div>
        </div>
      ) : null}
      {feedback ? <p role="status">{feedback}</p> : null}
      {reminder !== 'off' ? (
        <p role="status">
          {reminder === 'set'
            ? ui("Keep this page open for the reminder.")
            : bangla?subject+' আবার দেখার সময় হয়েছে।':'Time to check ' + subject + ' again.'}
        </p>
      ) : null}
      {reminder === 'due' || sharing ? (
        <Button kind="ghost" disabled={busy} onClick={refresh}>
          {ui("Check again")}
        </Button>
      ) : null}
    </Card>
  );
}
function PhoneFallback() {
  const [expanded, setExpanded] = useState(false);
  return (
    <Card className="service-fallback">
      <h2>{ui("Shop PC is off?")}</h2>
      <p>
        {ui("An Android order phone can read notifications. Portal tabs still need the shop PC.")}
      </p>
      <Button
        kind="secondary"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <MiseIcon name="phone" size={16} />
        {ui("Listen on this phone")}
      </Button>
      {expanded ? (
        <div className="service-phone-help">
          <p>
            {ui("Open Mise on your paired Android order phone, allow notification access and tap Start listening. This browser can’t read other apps’ notifications.")}
          </p>
          <p>{ui("Until the phone reports here, check each order yourself.")}</p>
        </div>
      ) : null}
      <Link to="/inbox/new">{ui("Save an order by hand")}</Link>
    </Card>
  );
}
function Intro({ setup }: { setup: SetupSnapshot }) {
  return (
    <div>
      <p className="service-greeting">
        {setup.outlet.name} · {setup.owner.name}
      </p>
      <h1>{ui("Start service")}</h1>
      <p>
        {ui("Open the shop PC’s portal tabs and ask the order phone to check in. Mise checks each device and channel at this outlet.")}
      </p>
    </div>
  );
}
function Access({
  setup,
  checking,
  message,
  refresh,
}: {
  setup: SetupSnapshot;
  checking: boolean;
  message: string;
  refresh: () => void;
}) {
  return (
    <div className="service-desk">
      <header className="service-header">
        <Intro setup={setup} />
      </header>
      <Card className="service-empty">
        <h2>{checking ? ui("Checking access…") : ui("Check your connection")}</h2>
        <p role="status">{message}</p>
        {!checking ? (
          <div className="service-actions">
            <Link className="button button-primary" to="/settings/sync">
              {ui("Sync setup")}
            </Link>
            <Button kind="secondary" onClick={refresh}>
              {ui("Check again")}
            </Button>
          </div>
        ) : null}
      </Card>
      <PhoneFallback />
    </div>
  );
}
function useOutletHealth(owner: LiveOwner) {
  const [view, setView] = useState(blankServiceView),
    [, tick] = useState(0);
  const monitor = useRef<ReturnType<typeof createServiceMonitor> | null>(null);
  useEffect(() => {
    const instance = createServiceMonitor(owner.session.service, setView);
    monitor.current = instance;
    const foreground = () =>
      void instance.foreground(
        document.visibilityState === 'visible' &&
          navigator.onLine &&
          owner.active(),
      );
    const poll = window.setInterval(() => void instance.refresh(), 10000);
    const elapsed = window.setInterval(() => {
      if (document.visibilityState === 'visible') tick((t) => t + 1);
    }, 1000);
    window.addEventListener('online', foreground);
    window.addEventListener('offline', foreground);
    document.addEventListener('visibilitychange', foreground);
    foreground();
    return () => {
      instance.close();
      monitor.current = null;
      window.clearInterval(poll);
      window.clearInterval(elapsed);
      window.removeEventListener('online', foreground);
      window.removeEventListener('offline', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [owner]);
  const { snapshot } = view;
  const refresh = () => void monitor.current?.refresh();
  const board = snapshot
    ? serviceChecklist(
        snapshot,
        Math.max(0, performance.now() - view.since),
        navigator.onLine,
      )
    : null;
  return { board, view, refresh, monitor };
}

export function LiveChannels({owner}:{owner:LiveOwner}) {
  const {board,view,refresh} = useOutletHealth(owner);
  const devices = board?.checks.filter(c=>!c.source && (c.kind==='extension'||c.kind==='order-phone')) ?? [];
  return <>
    {!board ? <p className="live-note" role="status">{view.busy ? ui("Checking access…") :
      (bangla?'চ্যানেলের অবস্থা দেখা যায়নি। আবার চেষ্টা করুন।':'Channel reports unavailable. Check again.')}</p> : null}
    {board && !devices.length && <p className="live-note">
      {bangla?'কোনো দোকানের পিসি বা অর্ডার ফোন যুক্ত নেই।':'No shop PC or order phone paired.'}
    </p>}
    {devices.map(device=><section className="live-channel-device" key={device.key}>
      <div><strong dir="auto">{device.name}</strong><span>{detail(device,device.name)}</span></div>
      {board?.checks.filter(c=>c.deviceId===device.deviceId&&c.source).map(c=>
        <div key={c.key}><span dir="auto">{c.source==='staff-group'?ui("Staff group"):c.source==='calls'?ui("Missed calls"):c.name}</span>
        <span>{stateText[c.state]}</span></div>)}
    </section>)}
    <div>
      <Link to="/start">{ui("Check service")}</Link>
      <Button kind="ghost" small disabled={!!view.busy} onClick={refresh}>{ui("Check again")}</Button>
    </div>
  </>;
}

function OutletChecklist({
  setup,
  owner,
  renew,
}: {
  setup: SetupSnapshot;
  owner: LiveOwner;
  renew: () => void;
}) {
  const {board, view, refresh, monitor} = useOutletHealth(owner);
  const { snapshot, message, busy } = view;
  const waiting = board?.checks.some(
    (c) => c.state === 'waiting' || c.state === 'opening',
  );
  const devices = board?.checks.filter((c) => !c.source) ?? [],
    sources = board?.checks.filter((c) => c.source) ?? [];
  const names = new Map(devices.map((d) => [d.deviceId, d.name]));
  const row = (check: ServiceCheck) => (
    <Row key={check.key} check={check} device={names.get(check.deviceId)!} />
  );
  const started = snapshot?.request
    ? new Intl.DateTimeFormat(bangla?'bn-BD':'en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: setup.outlet.timezone,
      }).format(snapshot.request.at)
    : null;
  const progress = board ? (bangla?board.total+'টির মধ্যে '+board.ready+'টি প্রস্তুত':board.ready + ' of ' + board.total + ' ready') : '';
  return (
    <div className="service-desk">
      <header className="service-header">
        <Intro setup={setup} />
        {board?.canStart ? (
          <div className="service-command">
            <Button
              onClick={() => void monitor.current?.start()}
              disabled={!!busy || !!waiting}
            >
              <MiseIcon name="zap" size={18} />
              {busy === 'start'
                ? ui("Sending…")
                : waiting
                  ? ui('Opening…')+' '+progress
                  : view.retry
                    ? ui("Retry start")
                    : ui("Start service")}
            </Button>
            {started ? <p>{ui("Requested")} {started}</p> : null}
          </div>
        ) : null}
      </header>
      {message ? <p role="status">{message}</p> : null}
      {!board ? (
        <Card className="service-empty">
          <h2>{busy ? ui("Checking devices…") : ui("Live status unavailable")}</h2>
          {!busy ? (
            <div className="service-actions">
              <Button kind="secondary" onClick={refresh}>
                {ui("Refresh")}
              </Button>
              <Button kind="ghost" onClick={renew}>
                {ui("Refresh access")}
              </Button>
              <Link to="/settings/sync">{ui("Sync setup")}</Link>
            </div>
          ) : null}
        </Card>
      ) : null}
      {board?.total ? (
        <>
          <Card className="service-progress">
            <div>
              <h2>{progress}</h2>
              {started ? <p>{ui("Requested")} {started}</p> : null}
            </div>
            <progress
              aria-label={ui("Ready checks")}
              value={board.ready}
              max={board.total}
            />
          </Card>
          <div className="service-grid">
            <section
              className="service-channels"
              aria-label={ui("Chats and portals")}
            >
              <header>
                <h2>{ui("Chats and portals")}</h2>
                <p>{ui("Only sources paired with this outlet appear here.")}</p>
              </header>
              {sources.length ? (
                <ul>{sources.map(row)}</ul>
              ) : (
                <p className="service-empty-channels">
                  {ui("No chats or portals paired yet.")}
                </p>
              )}
              <footer>
                <MiseIcon name="lock" size={14} />
                {ui("Sign in on the device. Keep passwords and codes there.")}
              </footer>
            </section>
            <section className="service-devices" aria-label={ui("Devices")}>
              <header>
                <h2>{ui("Devices")}</h2>
              </header>
              <ul>{devices.map(row)}</ul>
            </section>
          </div>
        </>
      ) : board ? (
        <Card className="service-empty">
          <h2>{ui("No devices paired yet")}</h2>
          <p>
            {ui("Pair a shop PC, order phone, kitchen screen or counter screen. Each device will show its status here after it checks in.")}
          </p>
        </Card>
      ) : null}
      {board ? (
        <div className="service-tools">
          <Link to="/settings/devices">{ui("Manage devices")}</Link>
          <Button kind="ghost" disabled={!!busy} onClick={refresh}>
            <MiseIcon name="refresh" size={16} />
            {ui("Refresh")}
          </Button>
        </div>
      ) : null}
      <div className="service-fixes">
        {board?.problems.map((task) => (
          <FixTask
            key={task.key + '/' + task.fix}
            task={task}
            device={names.get(task.deviceId)!}
            busy={!!busy}
            refresh={refresh}
          />
        ))}
        <PhoneFallback />
      </div>
      {board?.total ? (
        <Card className="service-during">
          <h2>{ui("During service")}</h2>
          <div>
            <div>
              <h3>{ui("A device goes quiet")}</h3>
              <p>
                {ui("After 90 seconds without a report, check the device and its connection.")}
              </p>
            </div>
            <div>
              <h3>{ui("A portal signs out")}</h3>
              <p>
                {ui("Sign in on the shop PC. Review orders directly in the portal while you wait.")}
              </p>
            </div>
            <div>
              <h3>{ui("Notifications stop")}</h3>
              <p>
                {ui("Check notification access and battery settings on the paired order phone.")}
              </p>
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
export default function StartService({ setup }: { setup: SetupSnapshot }) {
  const owner = useLiveOwner(setup);
  if (!owner.ready)
    return (
      <Access
        setup={setup}
        checking={owner.checking}
        message={
          owner.error ||
          'Checking the signed-in owner or manager for this outlet.'
        }
        refresh={owner.refresh}
      />
    );
  return (
    <OutletChecklist
      key={owner.ready.ticket}
      owner={owner.ready}
      setup={setup}
      renew={owner.refresh}
    />
  );
}
