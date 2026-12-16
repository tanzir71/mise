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
  Claude: 'Claude app, browser or Cowork',
  Codex: 'Codex CLI, IDE or desktop app',
  Other: 'Any client with remote MCP',
};
type Client = keyof typeof clients;
const guides: Record<Client, string> = {
  Claude:
    'Open Connectors in Claude. Choose + Add, then Add custom connector. Paste the address, continue and sign in to Mise.',
  Codex:
    'Run both lines on the shop computer. Sign in when prompted, then check the server with codex mcp list.',
  Other:
    'Add a remote Streamable HTTP connector, paste this address and authorize it with your shop account.',
};
const schedules: Record<Client, string> = {
  Claude:
    'In Cowork, use /schedule and paste the one-cycle prompt. If the shortest interval is hourly, keep a live session for 15-minute coverage.',
  Codex:
    'Schedule the one-cycle prompt in a Codex chat every 10 minutes during opening hours. Keep the shop computer awake for local tools.',
  Other:
    'Use a scheduler supported by your agent. Ask for one check-in every 10 minutes while the shop is open.',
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
        await navigator.share({ title: 'Mise connector setup', text });
        if (id === ticket.current) setNote('Share sheet closed.');
        return;
      }
      await navigator.clipboard.writeText(text);
      if (id === ticket.current)
        setNote(
          share ? 'Copied. Paste these lines on the shop computer.' : 'Copied.',
        );
    } catch (e) {
      if (id === ticket.current && (e as Error)?.name !== 'AbortError') {
        setManual(true);
        setNote('Select and copy the text below.');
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
          aria-label="Copy manually"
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
        title="Choose the agent"
        sub="Any agent that can use MCP tools works. These two have step-by-step help."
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
                {name}
                {name === 'Other' && (
                  <span className="connect-wide">agent</span>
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
        title="Connect it to Mise"
        sub="Use the Mise connector, or let your agent work in the browser."
      >
        <div className="connect-grid connect-path">
          <div className="connect-option" data-on={!browser}>
            <button aria-pressed={!browser} onClick={() => setBrowser(false)}>
              {icon('link')}Mise connector (MCP)
              <small className="connect-wide connect-good">Recommended</small>
            </button>
            <div
              className={browser ? 'connect-wide connect-body' : 'connect-body'}
            >
              <p>{guides[client]}</p>
              <label className="connect-address">
                <span>Connector address</span>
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
                  Use a public HTTPS address ending in /mcp. Leave out sign-in
                  details and query parameters.
                </p>
              )}
              <Copy text={address}>Copy address</Copy>
              {(client === 'Codex' || !!lines) && (
                <div className={client === 'Codex' ? '' : 'connect-wide'}>
                  <p>On the shop computer, add Mise and sign in.</p>
                  {lines && <pre>{lines}</pre>}
                </div>
              )}
              <div className="connect-buttons">
                {client === 'Codex' && (
                  <Copy text={lines}>Copy both lines</Copy>
                )}
                <Copy share text={lines}>
                  Send Codex setup to the PC
                </Copy>
              </div>
            </div>
          </div>
          <div className="connect-option" data-on={browser}>
            <button aria-pressed={browser} onClick={() => setBrowser(true)}>
              {icon('globe')}Browser only
              <small className="connect-wide">Fallback</small>
            </button>
            <div
              className={browser ? 'connect-body' : 'connect-wide connect-body'}
            >
              <p>
                Use the Agent console in a browser with a separate agent
                sign-in. It shows today’s tasks, the playbook and the actions
                allowed at this outlet.
              </p>
              <pre>{consoleUrl}</pre>
              <Copy text={consoleUrl}>Copy console link</Copy>
              <small>
                Requires the shop’s sign-in proxy. Keep the computer awake.
              </small>
            </div>
          </div>
        </div>
      </Step>
      <Step
        n={3}
        title="Start it the first time"
        short="Start it once"
        sub="Open the agent and paste this prompt to begin one live shift."
      >
        <pre
          className="connect-prompt"
          tabIndex={0}
          role="region"
          aria-label="Start prompt"
        >
          {prompt}
        </pre>
        <div className="connect-buttons">
          <Copy text={prompt} primary>
            Copy start prompt
          </Copy>
          {client === 'Claude' && (
            <a
              className="button button-small button-secondary"
              href="https://claude.ai/"
              target="_blank"
              rel="noreferrer"
            >
              {icon('external')}Open Claude
            </a>
          )}
          {client === 'Codex' && (
            <p>Open Codex on the computer where you added Mise.</p>
          )}
        </div>
      </Step>
      <Step
        n={4}
        title="Keep it running"
        sub="Choose how the agent checks in. Open a guide to set it up in your agent or on your server."
      >
        <div className="connect-grid connect-wake">
          <Wake
            name="Scheduled check-ins"
            symbol="clock"
            open={schedule}
            toggle={() => setSchedule(!schedule)}
            hint="Run one short cycle at a time."
          >
            <p>{schedules[client]}</p>
            <Copy text={operatorPrompt(browser, true)}>
              Copy one-cycle prompt
            </Copy>
          </Wake>
          <Wake
            name="One live session per shift"
            symbol="refresh"
            open={live}
            toggle={() => setLive(!live)}
            hint="Stay ready between tasks."
          >
            <p>
              {browser
                ? 'Keep the console open. Ask the agent to refresh during the shift.'
                : 'Use the start prompt. The agent calls wait_for_work and waits up to five minutes for each update.'}
            </p>
          </Wake>
          <Wake
            name="Trigger link"
            symbol="zap"
            open={trigger}
            toggle={() => setTrigger(!trigger)}
            hint="Wake the agent for urgent events."
          >
            <p>
              Save the private trigger URL in the monitor environment. Enable
              urgent triggers below. Never paste a trigger secret into this
              page.
            </p>
          </Wake>
        </div>
        <aside>
          {icon('alert')}Keep urgent Inbox alerts on for people. Opening a guide
          doesn’t start a schedule.
        </aside>
      </Step>
      <Step n={5} title="Test and watch" short="Test it">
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
                ? 'Checking outlet access…'
                : ready.error || 'Sign in through Sync setup to test an agent.'}
            </p>
            {!ready.checking && (
              <div className="connect-buttons">
                <Link to="/settings/sync">Sync setup</Link>
                <Button small kind="secondary" onClick={ready.refresh}>
                  Refresh access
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
        Ask the shop owner to{' '}
        <a
          href="https://github.com/tanzir71/mise/blob/main/docs/mcp-server.md#authorize-one-outlet"
          target="_blank"
          rel="noreferrer"
        >
          authorize an agent key
        </a>{' '}
        for this outlet. Then refresh here.
      </p>
    );
  return (
    <details open={!page.agentId || !active}>
      <summary>Agent and opening hours · {page.timezone}</summary>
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
            Agent key
            <select
              value={agentId}
              onChange={(e) => setAgent(e.target.value)}
              required
            >
              {!active && <option value="">Choose a current key</option>}
              {page.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {ownerTaskText(a.nameJson, 200)} · {a.id.slice(-6)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Opens
            <input
              type="time"
              value={opens}
              required
              onChange={(e) => setOpens(e.target.value)}
            />
          </label>
          <label>
            Closes
            <input
              type="time"
              value={closes}
              required
              onChange={(e) => setCloses(e.target.value)}
            />
          </label>
        </div>
        <small>
          Daily in the outlet’s time zone. Equal times mean open 24 hours.
        </small>
        <label>
          <input
            type="checkbox"
            checked={watch}
            onChange={(e) => setWatch(e.target.checked)}
          />
          Alert managers after 15 minutes without a check-in
        </label>
        <label>
          <input
            type="checkbox"
            checked={wake}
            onChange={(e) => setWake(e.target.checked)}
          />
          Allow the server to call the private urgent trigger
        </label>
        <Button small disabled={busy || !active || !opens || !closes}>
          Save monitoring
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
      setMessage(change?.action === 'save' ? 'Monitoring saved.' : '');
    } catch {
      if (owner.active() && id === serial.current) {
        setPage(null);
        setMessage(
          'Could not verify this outlet. Refresh before trying again.',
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
      setMessage('Offline. Reconnect to check the agent.');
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
      {icon('refresh')}Refresh status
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
    idle: 'No test yet',
    waiting: 'Test in progress',
    passed: 'Test passed',
    failed: 'Test failed',
    unavailable: 'Test unavailable',
  }[state];
  const elapsed = (t: number | null) =>
    t === null
      ? 'No check-in yet'
      : page.now - t < 60000
        ? 'Just now'
        : Math.floor((page.now - t) / 60000) + ' min ago';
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
              ? 'Check the shift and task list.'
              : state === 'unavailable'
                ? 'Review access and permissions.'
                : state === 'passed'
                  ? 'Check-in received · ' +
                    page.chats +
                    ' chat' +
                    (page.chats === 1 ? '' : 's') +
                    ' listed.'
                  : (page.pingAt ? 'Check-in received' : 'Missing check-in') +
                    ' · ' +
                    (page.listAt ? 'Task list read' : 'Missing task list') +
                    (state === 'failed' ? ' after 5 min.' : '')}
          </small>
        </div>
        <div>
          <strong>{icon('clock')}Last check-in</strong>
          <small>
            {elapsed(agent?.lastAt ?? null)}
            {agent?.onShift ? ' · On shift' : ''}
          </small>
        </div>
        <div>
          <strong>{icon('bell')}15-minute alert</strong>
          <small>
            {page.paused
              ? 'Agent paused'
              : !agent || !page.watch
                ? 'Off'
                : !page.scanAt || page.now - page.scanAt > 180000
                  ? 'Waiting for server checks'
                  : 'Watching during opening hours'}
            {page.alertAt ? ' · Last alert at ' + timing(page.alertAt) : ''}
          </small>
        </div>
        <div>
          <strong>{icon('shield')}Agent key</strong>
          <small>
            {agent ? (
              <bdi>{ownerTaskText(agent.nameJson, 200)}</bdi>
            ) : page.agentId ? (
              'Key no longer available'
            ) : (
              'Choose a key'
            )}
          </small>
        </div>
      </div>
      <WatchSettings key={page.revision} page={page} busy={busy} submit={run} />
      {page.paused && (
        <p>
          Resume the agent in <Link to="/operator">Operator permissions</Link>{' '}
          before testing.
        </p>
      )}
      {agent && !agent.canTest && (
        <p>This key needs start_shift, ping and next_tasks to run the test.</p>
      )}
      {state === 'waiting' && (
        <div className="connect-body">
          {browser ? (
            <p>
              In the signed-in Agent console, start a shift if needed, then
              choose Refresh tasks within five minutes.
            </p>
          ) : (
            <>
              <p>
                Send this test to the connected agent within five minutes. It
                will leave the shift open.
              </p>
              <pre>{testPrompt}</pre>
              <Copy text={testPrompt}>Copy test prompt</Copy>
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
          {page.testAt ? 'Run another test' : 'Run test cycle'}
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
            Settings › Connect an AI operator
          </span>
          <span className="connect-phone">Connect an agent</span>
        </h1>
        <p>
          Mise can’t start an agent on its own. Connect one, start it once, then
          choose what wakes it up.
        </p>
      </header>
      <Instructions key={setup.outlet.id} ready={ready} />
    </div>
  );
}
