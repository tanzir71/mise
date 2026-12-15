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
  ready: 'Connected',
  listening: 'Listening',
  opening: 'Opening…',
  'signed-out': 'Sign-in needed',
  'recipe-broken': 'Portal layout changed',
  permission: 'Permission needed',
  muted: 'Notifications muted',
  stopped: 'Stopped',
  battery: 'Battery saver is on',
  sound: 'Sound is off',
  unknown: 'No report yet',
  waiting: 'Waiting for a reply',
  expired: 'Pairing expired',
  stale: 'No recent report',
  disconnected: 'Offline',
  unavailable: 'Check the device first',
};
const fixText: Record<ServiceFix, string> = {
  pair: 'Pair the device again at this outlet.',
  'check-device':
    'Check the connection, open Mise and check that this device is signed in.',
  'sign-in':
    'Open the portal on the shop PC and sign in there. Keep passwords and codes on that computer.',
  'check-permission': 'Allow access on the reporting device, then reopen Mise.',
  'enable-sound': 'Turn on sound on the device and check its volume.',
  'disable-battery-saver':
    'Allow Mise to run in the background on the order phone.',
  unmute: 'Unmute the staff group and allow notifications on the order phone.',
  'check-recipe':
    'Review new orders in the portal by hand until the portal reader is updated.',
  'check-source':
    'Open the source on its device and check for new orders by hand.',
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
  if (check.kind === 'extension') return 'Mise extension running';
  if (check.kind === 'order-phone') return 'Phone reporting';
  if (check.kind === 'counter') return 'Online · staff access checked';
  return 'Online · sound on';
}

function Row({ check, device }: { check: ServiceCheck; device: string }) {
  const status = check.ready
    ? check.source
      ? 'Listening'
      : 'Ready'
    : check.fix
      ? 'Needs you'
      : check.state === 'unavailable'
        ? 'On hold'
        : 'Checking';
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
          {check.name}
          {check.source && check.kind === 'extension' ? ' tab' : ''}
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
  const subject = task.source ? task.name + ' on ' + device : device;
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
      setFeedback('Copied. Send it to the desk in your usual app.');
    } catch {
      setFeedback('Select and copy the message above.');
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
            Pair again
          </Link>
        ) : null}
        <Button
          kind="secondary"
          aria-expanded={sharing}
          onClick={() => setSharing(!sharing)}
        >
          <MiseIcon name="send" size={16} />
          Ask the desk
        </Button>
        <Button
          kind="ghost"
          onClick={() => setReminder(reminder === 'set' ? 'off' : 'set')}
        >
          <MiseIcon name="clock" size={16} />
          {reminder === 'set' ? 'Cancel reminder' : 'Remind me in 10 min'}
        </Button>
      </div>
      {sharing ? (
        <div className="service-share">
          <p dir="auto">{message}</p>
          <div className="service-actions">
            <Button kind="secondary" onClick={() => void copy()}>
              <MiseIcon name="copy" size={16} />
              Copy
            </Button>
            <Button
              kind="secondary"
              onClick={() => {
                setFeedback(
                  'Marked as sent here. Waiting for the device to report.',
                );
                setSharing(false);
              }}
            >
              I sent it
            </Button>
          </div>
        </div>
      ) : null}
      {feedback ? <p role="status">{feedback}</p> : null}
      {reminder !== 'off' ? (
        <p role="status">
          {reminder === 'set'
            ? 'Keep this page open for the reminder.'
            : 'Time to check ' + subject + ' again.'}
        </p>
      ) : null}
      {reminder === 'due' || sharing ? (
        <Button kind="ghost" disabled={busy} onClick={refresh}>
          Check again
        </Button>
      ) : null}
    </Card>
  );
}
function PhoneFallback() {
  const [expanded, setExpanded] = useState(false);
  return (
    <Card className="service-fallback">
      <h2>Shop PC is off?</h2>
      <p>
        An Android order phone can read notifications. Portal tabs still need
        the shop PC.
      </p>
      <Button
        kind="secondary"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <MiseIcon name="phone" size={16} />
        Listen on this phone
      </Button>
      {expanded ? (
        <div className="service-phone-help">
          <p>
            Open Mise on your paired Android order phone, allow notification
            access and tap Start listening. This browser can’t read other apps’
            notifications.
          </p>
          <p>Until the phone reports here, check each order yourself.</p>
        </div>
      ) : null}
      <Link to="/inbox/new">Save an order by hand</Link>
    </Card>
  );
}
function Intro({ setup }: { setup: SetupSnapshot }) {
  return (
    <div>
      <p className="service-greeting">
        {setup.outlet.name} · {setup.owner.name}
      </p>
      <h1>Start service</h1>
      <p>
        Open the shop PC’s portal tabs and ask the order phone to check in. Mise
        checks each device and channel at this outlet.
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
        <h2>{checking ? 'Checking access…' : 'Check your connection'}</h2>
        <p role="status">{message}</p>
        {!checking ? (
          <div className="service-actions">
            <Link className="button button-primary" to="/settings/sync">
              Sync setup
            </Link>
            <Button kind="secondary" onClick={refresh}>
              Check again
            </Button>
          </div>
        ) : null}
      </Card>
      <PhoneFallback />
    </div>
  );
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
  const { snapshot, message, busy } = view;
  const refresh = () => void monitor.current?.refresh();
  const board = snapshot
    ? serviceChecklist(
        snapshot,
        Math.max(0, performance.now() - view.since),
        navigator.onLine,
      )
    : null;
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
    ? new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: setup.outlet.timezone,
      }).format(snapshot.request.at)
    : null;
  const progress = board ? board.ready + ' of ' + board.total + ' ready' : '';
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
                ? 'Sending…'
                : waiting
                  ? 'Opening… ' + progress
                  : view.retry
                    ? 'Retry start'
                    : 'Start service'}
            </Button>
            {started ? <p>Requested {started}</p> : null}
          </div>
        ) : null}
      </header>
      {message ? <p role="status">{message}</p> : null}
      {!board ? (
        <Card className="service-empty">
          <h2>{busy ? 'Checking devices…' : 'Live status unavailable'}</h2>
          {!busy ? (
            <div className="service-actions">
              <Button kind="secondary" onClick={refresh}>
                Refresh
              </Button>
              <Button kind="ghost" onClick={renew}>
                Refresh access
              </Button>
              <Link to="/settings/sync">Sync setup</Link>
            </div>
          ) : null}
        </Card>
      ) : null}
      {board?.total ? (
        <>
          <Card className="service-progress">
            <div>
              <h2>{progress}</h2>
              {started ? <p>Requested {started}</p> : null}
            </div>
            <progress
              aria-label="Ready checks"
              value={board.ready}
              max={board.total}
            />
          </Card>
          <div className="service-grid">
            <section
              className="service-channels"
              aria-label="Chats and portals"
            >
              <header>
                <h2>Chats and portals</h2>
                <p>Only sources paired with this outlet appear here.</p>
              </header>
              {sources.length ? (
                <ul>{sources.map(row)}</ul>
              ) : (
                <p className="service-empty-channels">
                  No chats or portals paired yet.
                </p>
              )}
              <footer>
                <MiseIcon name="lock" size={14} />
                Sign in on the device. Keep passwords and codes there.
              </footer>
            </section>
            <section className="service-devices" aria-label="Devices">
              <header>
                <h2>Devices</h2>
              </header>
              <ul>{devices.map(row)}</ul>
            </section>
          </div>
        </>
      ) : board ? (
        <Card className="service-empty">
          <h2>No devices paired yet</h2>
          <p>
            Pair a shop PC, order phone, kitchen screen or counter screen.
            Each device will show its status here after it checks in.
          </p>
        </Card>
      ) : null}
      {board ? (
        <div className="service-tools">
          <Link to="/settings/devices">Manage devices</Link>
          <Button kind="ghost" disabled={!!busy} onClick={refresh}>
            <MiseIcon name="refresh" size={16} />
            Refresh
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
          <h2>During service</h2>
          <div>
            <div>
              <h3>A device goes quiet</h3>
              <p>
                After 90 seconds without a report, check the device and its
                connection.
              </p>
            </div>
            <div>
              <h3>A portal signs out</h3>
              <p>
                Sign in on the shop PC. Review orders directly in the portal
                while you wait.
              </p>
            </div>
            <div>
              <h3>Notifications stop</h3>
              <p>
                Check notification access and battery settings on the paired
                order phone.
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
