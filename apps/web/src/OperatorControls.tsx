import {ui,bangla} from './interface-language';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  operatorModes,
  operatorTasks,
  workStates,
  type OperatorPage,
  type OperatorChange,
  type OperatorSettings,
  type TaskKey,
} from '@mise/core/operator-policy';
import { moneyInputValue, parseMoney } from '@mise/core/money';
import { ownerTaskText } from '@mise/core/owner-tasks';
import type { SetupSnapshot } from '@mise/core/models';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { ActivityFeed } from './ActivityFeed';
import { useLiveOwner, type LiveOwner } from './use-live-owner';
import { assertCommandReceipt } from './data/command-request';
import { useAgentSetup, useBuiltinChecks } from './activity-context';
import BuiltinChecks from './BuiltinChecks';
import './operator-controls.css';

const clock = (time: number) =>
  [Math.floor(time / 60), time % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
type Submit = (change: OperatorChange) => void;
function Rules({
  page,
  busy,
  submit,
}: {
  page: OperatorPage;
  busy: boolean;
  submit: Submit;
}) {
  const { settings: s, currency, revision } = page;
  const [modes, setModes] = useState(s.modes);
  const [values, setValues] = useState({
    cap: moneyInputValue(s.cap, currency),
    refundCap: moneyInputValue(s.refundCap, currency),
    discountBps: moneyInputValue(s.discountBps, 'USD'),
    quietStart: clock(s.quietStart),
    quietEnd: clock(s.quietEnd),
  });
  const [error, setError] = useState('');
  function save() {
    const cap = parseMoney(values.cap, currency),
      refundCap = parseMoney(values.refundCap, currency),
      discountBps = parseMoney(values.discountBps, 'USD');
    if (
      cap === null ||
      refundCap === null ||
      discountBps === null ||
      discountBps > 10000 ||
      !values.quietStart ||
      !values.quietEnd
    ) {
      setError(
        ui("Use positive amounts or zero, a discount from 0 to 100% and both times."),
      );
      return;
    }
    const value: OperatorSettings = {
      ...s,
      modes,
      cap,
      refundCap,
      discountBps,
      quietStart: minutes(values.quietStart),
      quietEnd: minutes(values.quietEnd),
    };
    setError('');
    submit({ action: 'save', revision, value });
  }
  const field = (key: keyof typeof values, label: string, time = false) => (
    <label className="op-row">
      <span>{label}</span>
      <input
        required
        aria-label={label}
        type={time ? 'time' : 'text'}
        inputMode={time ? undefined : 'decimal'}
        value={values[key]}
        onChange={(e) => setValues({ ...values, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <form
      className="op-rules"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <fieldset disabled={busy}>
        <legend>{ui("What it may do")}</legend>
        <Card className="op-options">
          {(Object.keys(operatorTasks) as TaskKey[]).map((key) => (
            <div className="op-row" key={key}>
              <span id={'op-' + key}>{ui(operatorTasks[key])}</span>
              <div
                className="op-toggle"
                role="group"
                aria-labelledby={'op-' + key}
              >
                {operatorModes.map((mode) => (
                  <button
                    type="button"
                    key={mode}
                    aria-pressed={modes[key] === mode}
                    onClick={() => setModes({ ...modes, [key]: mode })}
                  >
                    {bangla ? ui(mode) : mode[0].toUpperCase() + mode.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </Card>
        <Card className="op-options">
          {field('cap', ui('Per action (') + currency + ')')}
          {field('refundCap', ui('Refund per order (') + currency + ')')}
          {field('discountBps', ui("Discount up to (%)"))}
          <div className="op-row">
            <span>{ui("Never")}</span>
            <span>{ui("Cancel paid orders or change prices")}</span>
          </div>
        </Card>
        <Card className="op-options">
          {field('quietStart', ui("Quiet from"), true)}
          {field('quietEnd', ui("Quiet until"), true)}
          <p>{page.timezone} {ui("· Equal times turn quiet hours off.")}</p>
        </Card>
        <p>
          {ui("Watch only observes. Ask sends a question to Inbox. Alone permits work within these limits. Saving changes releases current holds.")}
        </p>
        {error && <p role="alert">{error}</p>}
        <Button type="submit">{ui("Save permissions")}</Button>
      </fieldset>
    </form>
  );
}

type RecordProps = import('./OperatorPresence').PresenceProps;
export function RecordPresence({ setup, kind, id }: RecordProps) {
  const { ready } = useLiveOwner(setup);
  return ready ? (
    <Connected key={ready.ticket} owner={ready} record={{ kind, id }} />
  ) : null;
}

function Connected({
  owner,
  record,
}: {
  owner: LiveOwner;
  record?: Pick<RecordProps, 'kind' | 'id'>;
}) {
  const [page, setPage] = useState<OperatorPage | null>(null);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const serial = useRef(0),
    writing = useRef(false);
  async function run(change?: OperatorChange) {
    if (writing.current || !owner.active()) return;
    const ticket = ++serial.current;
    if (change) {
      writing.current = true;
      setBusy(true);
      setMessage('');
    }
    try {
      const result = await owner.session.operator(change);
      if (ticket !== serial.current || !owner.active()) return;
      assertCommandReceipt(result);
      setPage(result);
      if (change)
        setMessage(
          change.action === 'take'
            ? ui("Taken over. The operator stepped back.")
            : ui("Permissions saved."),
        );
    } catch {
      if (ticket === serial.current && owner.active()) {
        setPage(null);
        setMessage(
          ui("Could not verify permissions. Refresh to check the latest state before changing anything."),
        );
      }
    } finally {
      if (change) {
        writing.current = false;
        if (owner.active()) setBusy(false);
      }
    }
  }
  useEffect(() => {
    void run();
    const timer = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) void run();
    }, 12000);
    const clear = () => {
      serial.current++;
      setPage(null);
      setMessage(ui("Offline. Reconnect to check permissions."));
    };
    const refresh = () => {
      if (!document.hidden) {
        setMessage('');
        void run();
      }
    };
    window.addEventListener('offline', clear);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      serial.current++;
      clearInterval(timer);
      window.removeEventListener('offline', clear);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [owner]);
  if (record) {
    const row = page?.work.find(
      (w) => w.subject === record.kind && w.subjectId === record.id,
    );
    if (!page || !row) return null;
    const held = ['ready', 'waiting'].includes(row.state);
    return (
      <Card className="op-record" role="region" aria-label={ui("Who’s handling")}>
        <p>
          <bdi>{ownerTaskText(row.agentJson, 200)}</bdi> ·{' '}
          {workStates[row.state]}
          {!held && row.state !== 'used' ? (" "+ui("· Stepped back")) : ''}
        </p>
        {held && (
          <Button
            kind="secondary"
            disabled={busy}
            onClick={() =>
              void run({
                action: 'take',
                revision: page.revision,
                value: row.id,
              })
            }
          >
            {ui("Take over")}
          </Button>
        )}
      </Card>
    );
  }
  if (!page)
    return (
      <Card className="op-status">
        <p role="status">{message || 'Checking outlet access…'}</p>
        {message && (
          <Button
            kind="secondary"
            onClick={() => {
              setMessage('');
              void run();
            }}
          >
            {ui("Refresh")}
          </Button>
        )}
      </Card>
    );
  const active = page.work.filter((w) =>
    ['waiting', 'ready'].includes(w.state),
  );
  const take = (value: string | null) =>
    void run({ action: 'take', revision: page.revision, value });
  const paused = page.settings.paused;
  return (
    <>
      <Card className="op-status">
        <div className="op-summary">
          <strong>
            {paused
              ? ui("Operator paused")
              : active.length
                ? ui("Working")
                : ui("Permissions active")}
          </strong>
          <p>
            {active.length
              ? active.length + ' ' + ui('in progress')
              : ui("No active requests")}
          </p>
        </div>
        <div className="op-buttons">
          <Button
            kind="secondary"
            disabled={busy || !active.length}
            onClick={() => take(null)}
          >
            {ui("Take over now")}
          </Button>
          <Button
            kind="ghost"
            disabled={busy}
            onClick={() =>
              void run({
                action: 'save',
                revision: page.revision,
                value: { ...page.settings, paused: !paused },
              })
            }
          >
            {paused ? ui("Resume agent") : ui("Pause agent")}
          </Button>
        </div>
        {message && <p role="status">{message}</p>}
      </Card>
      <Rules key={page.revision} page={page} submit={run} busy={busy} />
      <Card className="op-presence">
        <header>
          <h2>{ui("Who’s handling")}</h2>
          <Button disabled={busy} kind="ghost" onClick={() => void run()}>
            {ui("Refresh")}
          </Button>
        </header>
        {page.work.length === 0 && (
          <p>
            {ui("No chats or orders are held. When you update one, the operator steps back.")}
          </p>
        )}
        {page.work.map((w) => (
          <div className="op-row" key={w.id}>
            <div>
              <strong dir="auto">{w.label}</strong>
              <p>
                <bdi>{ownerTaskText(w.agentJson, 200)}</bdi> ·{' '}
                {workStates[w.state]}
                {!['waiting', 'ready', 'used'].includes(w.state)
                  ? (" "+ui("· Stepped back"))
                  : ''}
              </p>
              <p>
                {['ready', 'waiting', 'declined'].includes(w.state)
                  ? ui("Expires")
                  : ''}
                {new Date(w.at).toLocaleString('en', {
                  timeZone: page.timezone,
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </p>
            </div>
            {['waiting', 'ready'].includes(w.state) && (
              <div>
                {w.state === 'waiting' && <Link to="/inbox">{ui("Open Inbox")}</Link>}
                <Button
                  small
                  kind="secondary"
                  disabled={busy}
                  onClick={() => take(w.id)}
                >
                  {ui("Take over")}
                </Button>
              </div>
            )}
          </div>
        ))}
      </Card>
    </>
  );
}

export default function OperatorControls({ setup }: { setup: SetupSnapshot }) {
  const agentSetup = useAgentSetup();
  const checks = useBuiltinChecks();
  const { ready, checking, error, refresh } = useLiveOwner(setup);
  return (
    <div className="operator-activity op-board">
      <header className="app-page-heading">
        <div>
          <h1>{ui("Operator")}</h1>
          <p>{setup.outlet.name}</p>
          {agentSetup && <Link to="/settings/operator">{ui("Connect an agent")}</Link>}
        </div>
      </header>
      {ready ? (
        <Connected key={ready.ticket} owner={ready} />
      ) : (
        <Card className="op-status">
          <p role="status">
            {checking
              ? ui("Checking outlet access…")
              : error || 'Sign in through Sync setup to manage permissions.'}
          </p>
          {!checking && (
            <Button kind="secondary" onClick={refresh}>
              {ui("Refresh access")}
            </Button>
          )}
        </Card>
      )}
      {checks && ready && (
        <BuiltinChecks owner={ready} key={'checks-' + ready.ticket} />
      )}
      <Card className="activity-card">
        <header>
          <h2>{ui("Live activity")}</h2>
          <span>{ui("This device")}</span>
        </header>
        <ActivityFeed setup={setup} />
      </Card>
    </div>
  );
}
