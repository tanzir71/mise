import {ui,bangla} from './interface-language';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import type { SetupSnapshot } from '@mise/core/models';
import { ownerTaskText } from '@mise/core/owner-tasks';
import {
  codexSetup,
  connectorAddress,
  operatorPrompt,
  cycleStatus,
  testPrompt,
  type MonitorChange,
  type MonitorPage,
} from '@mise/core/agent-setup';
import { assertCommandReceipt } from './data/command-request';
import { useLiveOwner, type LiveOwner } from './use-live-owner';
import './agent-setup.css';

const clients = {
  Claude: ui("Claude app, browser or Cowork"),
  Codex: ui("Codex CLI, IDE or desktop app"),
  Other: ui("Any client with remote MCP"),
};
type Client = keyof typeof clients;
const guides: Record<Client, string> = {
  Claude:
    ui("Open Connectors in Claude. Choose + Add, then Add custom connector. Paste the address, continue and sign in to Mise."),
  Codex:
    ui("Run both lines on the shop computer. Sign in when prompted, then check the server with codex mcp list."),
  Other:
    ui("Add a remote Streamable HTTP connector, paste this address and authorize it with your shop account."),
};
const schedules: Record<Client, string> = {
  Claude:
    ui("In Cowork, use /schedule and paste the one-cycle prompt. If the shortest interval is hourly, keep a live session for 15-minute coverage."),
  Codex:
    ui("Schedule the one-cycle prompt in a Codex chat every 10 minutes during opening hours. Keep the shop computer awake for local tools."),
  Other:
    ui("Use a scheduler supported by your agent. Ask for one check-in every 10 minutes while the shop is open."),
};
const clock = (n: number) =>
  [Math.floor(n / 60), n % 60].map((x) => String(x).padStart(2, '0')).join(':');
const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
const icon = (name: string) => <MiseIcon name={name} size={16} />;
function Step({
  n,
  title,
  short,
  sub,
  children,
}: {
  n: number;
  title: string;
  short?: string;
  sub?: string;
  children: ReactNode;
}) {
  return (
    <Card className="connect-step">
      <header>
        <span aria-hidden="true">{n}</span>
        <div>
          <h2>
            {short ? (
              <>
                <span className="connect-wide">{title}</span>
                <span className="connect-phone">{short}</span>
              </>
            ) : (
              title
            )}
          </h2>
          {sub && <p className="connect-wide">{sub}</p>}
        </div>
      </header>
      {children}
    </Card>
  );
}
function Copy({
  text,
  children,
  primary = false,
  share = false,
}: {
  text: string | null;
  children: ReactNode;
  primary?: boolean;
  share?: boolean;
}) {
  const [note, setNote] = useState(''),
    [manual, setManual] = useState(false);
  const ticket = useRef(0);
  useEffect(() => {
    ticket.current++;
    setNote('');
    setManual(false);
    return () => {
      ticket.current++;
    };
  }, [text]);
  async function run() {
    if (!text) return;
    const id = ++ticket.current;
    setManual(false);
    setNote('');
    try {
      if (share && navigator.share) {
        await navigator.share({ title: ui("Mise connector setup"), text });
        if (id === ticket.current) setNote(ui("Share sheet closed."));
        return;
      }
      await navigator.clipboard.writeText(text);
      if (id === ticket.current)
        setNote(
          share ? ui("Copied. Paste these lines on the shop computer.") : ui("Copied."),
        );
    } catch (e) {
      if (id === ticket.current && (e as Error)?.name !== 'AbortError') {
        setManual(true);
        setNote(ui("Select and copy the text below."));
      }
    }
  }
  return (
    <div className="connect-copy">
      <Button
        small
        kind={primary ? 'primary' : share ? 'ghost' : 'secondary'}
        disabled={!text}
        onClick={() => void run()}
      >
        {icon(share ? 'send' : 'copy')}
        {children}
      </Button>
      {note && <span role="status">{note}</span>}
      {manual && (
        <textarea
          aria-label={ui("Copy manually")}
          readOnly
          onFocus={(e) => e.target.select()}
          value={text ?? ''}
        />
      )}
    </div>
  );
}
function Instructions({ ready }: { ready: ReturnType<typeof useLiveOwner> }) {
  const [client, setClient] = useState<Client>('Claude'),
    [browser, setBrowser] = useState(false),
    [raw, setRaw] = useState('');
  const [schedule, setSchedule] = useState(false),
    [live, setLive] = useState(true),
    [trigger, setTrigger] = useState(false);
  const address = connectorAddress(raw),
    lines = codexSetup(raw);
  const consoleUrl = new URL(
    import.meta.env.BASE_URL + 'agent?flags=agentConsole',
    window.location.origin,
  ).href;
  const prompt = operatorPrompt(browser, false);
  return (
    <>
      <Step
        n={1}
        title={ui("Choose the agent")}
        sub={ui("Any agent that can use MCP tools works. These two have step-by-step help.")}
      >
        <div className="connect-grid connect-choices">
          {(Object.keys(clients) as Client[]).map((name) => (
            <button
              className="connect-option"
              key={name}
              aria-pressed={client === name}
              onClick={() => setClient(name)}
            >
              <span>
                {icon('sparkles')}
                {name === 'Other' ? ui('Other') : name}
                {name === 'Other' && (
                  <span className="connect-wide">{ui("agent")}</span>
                )}
                {client === name && icon('check')}
              </span>
              <small className="connect-wide">{clients[name]}</small>
            </button>
          ))}
        </div>
      </Step>
      <Step
        n={2}
        title={ui("Connect it to Mise")}
        sub={ui("Use the Mise connector, or let your agent work in the browser.")}
      >
        <div className="connect-grid connect-path">
          <div className="connect-option" data-on={!browser}>
            <button aria-pressed={!browser} onClick={() => setBrowser(false)}>
              {icon('link')}{ui("Mise connector (MCP)")}
              <small className="connect-wide connect-good">{ui("Recommended")}</small>
            </button>
            <div
              className={browser ? 'connect-wide connect-body' : 'connect-body'}
            >
              <p>{guides[client]}</p>
              <label className="connect-address">
                <span>{ui("Connector address")}</span>
                <input
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={raw}
                  placeholder="https://…/mcp"
                  onChange={(e) => setRaw(e.target.value)}
                  aria-invalid={!!raw && !address}
                />
              </label>
              {raw && !address && (
                <p role="alert">
                  {ui("Use a public HTTPS address ending in /mcp. Leave out sign-in details and query parameters.")}
                </p>
              )}
              <Copy text={address}>{ui("Copy address")}</Copy>
              {(client === 'Codex' || !!lines) && (
                <div className={client === 'Codex' ? '' : 'connect-wide'}>
                  <p>{ui("On the shop computer, add Mise and sign in.")}</p>
                  {lines && <pre>{lines}</pre>}
                </div>
              )}
              <div className="connect-buttons">
                {client === 'Codex' && (
                  <Copy text={lines}>{ui("Copy both lines")}</Copy>
                )}
                <Copy share text={lines}>
                  {ui("Send Codex setup to the PC")}
                </Copy>
              </div>
            </div>
          </div>
          <div className="connect-option" data-on={browser}>
            <button aria-pressed={browser} onClick={() => setBrowser(true)}>
              {icon('globe')}{ui("Browser only")}
              <small className="connect-wide">{ui("Fallback")}</small>
            </button>
            <div
              className={browser ? 'connect-body' : 'connect-wide connect-body'}
            >
              <p>
                {ui("Use the Agent console in a browser with a separate agent sign-in. It shows today’s tasks, the playbook and the actions allowed at this outlet.")}
              </p>
              <pre>{consoleUrl}</pre>
              <Copy text={consoleUrl}>{ui("Copy console link")}</Copy>
              <small>
                {ui("Requires the shop’s sign-in proxy. Keep the computer awake.")}
              </small>
            </div>
          </div>
        </div>
      </Step>
      <Step
        n={3}
        title={ui("Start it the first time")}
        short={ui("Start it once")}
        sub={ui("Open the agent and paste this prompt to begin one live shift.")}
      >
        <pre
          className="connect-prompt"
          tabIndex={0}
          role="region"
          aria-label={ui("Start prompt")}
        >
          {prompt}
        </pre>
        <div className="connect-buttons">
          <Copy text={prompt} primary>
            {ui("Copy start prompt")}
          </Copy>
          {client === 'Claude' && (
            <a
              className="button button-small button-secondary"
              href="https://claude.ai/"
              target="_blank"
              rel="noreferrer"
            >
              {icon('external')}{ui("Open Claude")}
            </a>
          )}
          {client === 'Codex' && (
            <p>{ui("Open Codex on the computer where you added Mise.")}</p>
          )}
        </div>
      </Step>
      <Step
        n={4}
        title={ui("Keep it running")}
        sub={ui("Choose how the agent checks in. Open a guide to set it up in your agent or on your server.")}
      >
        <div className="connect-grid connect-wake">
          <Wake
            name={ui("Scheduled check-ins")}
            symbol="clock"
            open={schedule}
            toggle={() => setSchedule(!schedule)}
            hint={ui("Run one short cycle at a time.")}
          >
            <p>{schedules[client]}</p>
            <Copy text={operatorPrompt(browser, true)}>
              {ui("Copy one-cycle prompt")}
            </Copy>
          </Wake>
          <Wake
            name={ui("One live session per shift")}
            symbol="refresh"
            open={live}
            toggle={() => setLive(!live)}
            hint={ui("Stay ready between tasks.")}
          >
            <p>
              {browser
                ? ui("Keep the console open. Ask the agent to refresh during the shift.")
                : ui("Use the start prompt. The agent calls wait_for_work and waits up to five minutes for each update.")}
            </p>
          </Wake>
          <Wake
            name={ui("Trigger link")}
            symbol="zap"
            open={trigger}
            toggle={() => setTrigger(!trigger)}
            hint={ui("Wake the agent for urgent events.")}
          >
            <p>
              {ui("Save the private trigger URL in the monitor environment. Enable urgent triggers below. Never paste a trigger secret into this page.")}
            </p>
          </Wake>
        </div>
        <aside>
          {icon('alert')}{ui("Keep urgent Inbox alerts on for people. Opening a guide doesn’t start a schedule.")}
        </aside>
      </Step>
      <Step n={5} title={ui("Test and watch")} short={ui("Test it")}>
        {ready.ready ? (
          <Monitor
            key={ready.ready.ticket}
            owner={ready.ready}
            browser={browser}
          />
        ) : (
          <div className="connect-body">
            <p role="status">
              {ready.checking
                ? ui("Checking outlet access…")
                : ready.error || 'Sign in through Sync setup to test an agent.'}
            </p>
            {!ready.checking && (
              <div className="connect-buttons">
                <Link to="/settings/sync">{ui("Sync setup")}</Link>
                <Button small kind="secondary" onClick={ready.refresh}>
                  {ui("Refresh access")}
                </Button>
              </div>
            )}
          </div>
        )}
      </Step>
    </>
  );
}
function Wake({
  open,
  toggle,
  symbol,
  name,
  hint,
  children,
}: {
  open: boolean;
  toggle: () => void;
  symbol: string;
  name: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <div className="connect-option" data-on={open}>
      <button aria-expanded={open} onClick={toggle}>
        {icon(symbol)}
        {name}
        <span aria-hidden="true" className="connect-toggle">
          {open && icon('check')}
        </span>
      </button>
      {open ? (
        <div className="connect-body">{children}</div>
      ) : (
        <small>{hint}</small>
      )}
    </div>
  );
}
function WatchSettings({
  page,
  busy,
  submit,
}: {
  page: MonitorPage;
  busy: boolean;
  submit: (value: MonitorChange) => void;
}) {
  const [agentId, setAgent] = useState(
    page.agentId ?? page.agents[0]?.id ?? '',
  );
  const [opens, setOpens] = useState(
      page.opens === null ? '' : clock(page.opens),
    ),
    [closes, setCloses] = useState(
      page.closes === null ? '' : clock(page.closes),
    );
  const [watch, setWatch] = useState(page.watch),
    [wake, setWake] = useState(page.wake);
  const active = page.agents.some((a) => a.id === agentId);
  if (!page.agents.length)
    return (
      <p>
        {ui("Ask the shop owner to")}{' '}
        <a
          href="https://github.com/tanzir71/mise/blob/main/docs/mcp-server.md#authorize-one-outlet"
          target="_blank"
          rel="noreferrer"
        >
          {ui("authorize an agent key")}
        </a>{' '}
        {ui("for this outlet. Then refresh here.")}
      </p>
    );
  return (
    <details open={!page.agentId || !active}>
      <summary>{ui("Agent and opening hours ·")} {page.timezone}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!active || !opens || !closes) return;
          submit({
            action: 'save',
            revision: page.revision,
            value: {
              agentId,
              opens: minutes(opens),
              closes: minutes(closes),
              watch,
              wake,
            },
          });
        }}
      >
        <div className="connect-fields">
          <label>
            {ui("Agent key")}
            <select
              value={agentId}
              onChange={(e) => setAgent(e.target.value)}
              required
            >
              {!active && <option value="">{ui("Choose a current key")}</option>}
              {page.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {ownerTaskText(a.nameJson, 200)} · {a.id.slice(-6)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {ui("Opens")}
            <input
              type="time"
              value={opens}
              required
              onChange={(e) => setOpens(e.target.value)}
            />
          </label>
          <label>
            {ui("Closes")}
            <input
              type="time"
              value={closes}
              required
              onChange={(e) => setCloses(e.target.value)}
            />
          </label>
        </div>
        <small>
          {ui("Daily in the outlet’s time zone. Equal times mean open 24 hours.")}
        </small>
        <label>
          <input
            type="checkbox"
            checked={watch}
            onChange={(e) => setWatch(e.target.checked)}
          />
          {ui("Alert managers after 15 minutes without a check-in")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={wake}
            onChange={(e) => setWake(e.target.checked)}
          />
          {ui("Allow the server to call the private urgent trigger")}
        </label>
        <Button small disabled={busy || !active || !opens || !closes}>
          {ui("Save monitoring")}
        </Button>
      </form>
    </details>
  );
}
function Monitor({ owner, browser }: { owner: LiveOwner; browser: boolean }) {
  const [page, setPage] = useState<MonitorPage | null>(null),
    [message, setMessage] = useState('Checking agent access…');
  const [busy, setBusy] = useState(false),
    pending = useRef(false),
    serial = useRef(0);
  async function run(change?: MonitorChange) {
    if (!owner.active() || pending.current || !navigator.onLine) return;
    const id = ++serial.current;
    if (change) {
      pending.current = true;
      setBusy(true);
    }
    try {
      const result = await owner.session.monitor(change);
      if (!owner.active() || id !== serial.current) return;
      assertCommandReceipt(result);
      setPage(result);
      setMessage(change?.action === 'save' ? ui("Monitoring saved.") : '');
    } catch {
      if (owner.active() && id === serial.current) {
        setPage(null);
        setMessage(
          ui("Could not verify this outlet. Refresh before trying again."),
        );
      }
    } finally {
      if (change) {
        pending.current = false;
        if (owner.active()) setBusy(false);
      }
    }
  }
  const state = page ? cycleStatus(page) : 'idle';
  useEffect(() => {
    const offline = () => {
      serial.current++;
      setPage(null);
      setMessage(ui("Offline. Reconnect to check the agent."));
    };
    const refresh = () => {
      if (!document.hidden && navigator.onLine) void run();
    };
    if (navigator.onLine) refresh();
    else offline();
    const timer = window.setInterval(
      refresh,
      state === 'waiting' ? 4000 : 30000,
    );
    window.addEventListener('offline', offline);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      serial.current++;
      clearInterval(timer);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [owner, state]);
  const refresh = (
    <Button small kind="secondary" disabled={busy} onClick={() => void run()}>
      {icon('refresh')}{ui("Refresh status")}
    </Button>
  );
  if (!page)
    return (
      <div className="connect-buttons">
        <p role="status">{message}</p>
        {refresh}
      </div>
    );
  const agent = page.agents.find((a) => a.id === page.agentId);
  const testTitle = {
    idle: ui("No test yet"),
    waiting: ui("Test in progress"),
    passed: ui("Test passed"),
    failed: ui("Test failed"),
    unavailable: ui("Test unavailable"),
  }[state];
  const elapsed = (t: number | null) =>
    t === null
      ? ui("No check-in yet")
      : page.now - t < 60000
        ? ui("Just now")
        : Math.floor((page.now - t) / 60000) + ' '+ui('min ago');
  const timing = (v: number) =>
    new Date(v).toLocaleTimeString('en', {
      timeZone: page.timezone,
      hour: 'numeric',
      minute: '2-digit',
    });
  return (
    <>
      <div className="connect-stats">
        <div role="status">
          <strong className={state === 'passed' ? 'connect-good' : ''}>
            {icon(state === 'passed' ? 'checkCircle' : 'activity')}
            {testTitle}
          </strong>
          <small>
            {state === 'idle'
              ? ui("Check the shift and task list.")
              : state === 'unavailable'
                ? ui("Review access and permissions.")
                : state === 'passed'
                  ? ui('Check-in received ·')+' ' +
                    page.chats +
                    (bangla ? 'টি চ্যাট তালিকায় আছে।' : ' chat' + (page.chats === 1 ? '' : 's') + ' listed.')
                  : (page.pingAt ? ui("Check-in received") : ui("Missing check-in")) +
                    ' · ' +
                    (page.listAt ? ui("Task list read") : ui("Missing task list")) +
                    (state === 'failed' ? (bangla ? ' ৫ মিনিট পরে।' : ' after 5 min.') : '')}
          </small>
        </div>
        <div>
          <strong>{icon('clock')}{ui("Last check-in")}</strong>
          <small>
            {elapsed(agent?.lastAt ?? null)}
            {agent?.onShift ? (" "+ui("· On shift")) : ''}
          </small>
        </div>
        <div>
          <strong>{icon('bell')}{ui("15-minute alert")}</strong>
          <small>
            {page.paused
              ? ui("Agent paused")
              : !agent || !page.watch
                ? ui("Off")
                : !page.scanAt || page.now - page.scanAt > 180000
                  ? ui("Waiting for server checks")
                  : ui("Watching during opening hours")}
            {page.alertAt ? ' '+ui('· Last alert at')+' ' + timing(page.alertAt) : ''}
          </small>
        </div>
        <div>
          <strong>{icon('shield')}{ui("Agent key")}</strong>
          <small>
            {agent ? (
              <bdi>{ownerTaskText(agent.nameJson, 200)}</bdi>
            ) : page.agentId ? (
              ui("Key no longer available")
            ) : (
              ui("Choose a key")
            )}
          </small>
        </div>
      </div>
      <WatchSettings key={page.revision} page={page} busy={busy} submit={run} />
      {page.paused && (
        <p>
          {ui("Resume the agent in")} <Link to="/operator">{ui("Operator permissions")}</Link>{' '}
          {ui("before testing.")}
        </p>
      )}
      {agent && !agent.canTest && (
        <p>{ui("This key needs start_shift, ping and next_tasks to run the test.")}</p>
      )}
      {state === 'waiting' && (
        <div className="connect-body">
          {browser ? (
            <p>
              {ui("In the signed-in Agent console, start a shift if needed, then choose Refresh tasks within five minutes.")}
            </p>
          ) : (
            <>
              <p>
                {ui("Send this test to the connected agent within five minutes. It will leave the shift open.")}
              </p>
              <pre>{testPrompt}</pre>
              <Copy text={testPrompt}>{ui("Copy test prompt")}</Copy>
            </>
          )}
        </div>
      )}
      <div className="connect-buttons">
        <Button
          small
          kind="secondary"
          disabled={
            busy || !agent?.canTest || page.paused || state === 'waiting'
          }
          onClick={() =>
            void run({ action: 'test', revision: page.revision, value: null })
          }
        >
          {icon('refresh')}
          {page.testAt ? ui("Run another test") : ui("Run test cycle")}
        </Button>
        {refresh}
        {message && <p role="status">{message}</p>}
      </div>
    </>
  );
}
export default function AgentSetup({ setup }: { setup: SetupSnapshot }) {
  const ready = useLiveOwner(setup);
  return (
    <div className="agent-setup">
      <header>
        <h1>
          <span className="connect-wide">
            {ui("Settings › Connect an AI operator")}
          </span>
          <span className="connect-phone">{ui("Connect an agent")}</span>
        </h1>
        <p>
          {ui("Mise can’t start an agent on its own. Connect one, start it once, then choose what wakes it up.")}
        </p>
      </header>
      <Instructions key={setup.outlet.id} ready={ready} />
    </div>
  );
}
