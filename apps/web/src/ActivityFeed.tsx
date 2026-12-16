import {ui,productLabel,bangla} from './interface-language';
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { SetupSnapshot } from '@mise/core/models';
import type { LiveDetail } from '@mise/core/live-store';
import { activityIcon, activityLabel } from '@mise/core/activity';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { readActivity, undoActivity, type ActivityRow } from './data/activity';
import { db } from './data/db';
import './activity-feed.css';

type Remote = LiveDetail['activity'][number];
type Props = {
  setup: SetupSnapshot;
  remote?: Remote[];
  zone?: string;
  guard?: (eventId: string) => Promise<void>;
  allowLocal?: boolean;
};
function remoteRow(r: Remote, verified: ActivityRow | undefined): ActivityRow {
  if (
    verified &&
    r.actorType === verified.actorType &&
    r.command === verified.command &&
    r.orderId === verified.orderId
  )
    return verified;
  return {
    id: r.id,
    at: r.at,
    actor:
      r.actorName ||
      (r.actorType === 'system'
        ? 'Mise'
        : r.actorType === 'agent'
          ? ui("Agent")
          : ui("Member")),
    actorType: r.actorType,
    command: r.command,
    orderId: r.orderId,
    title: activityLabel(r.command),
    detail: '',
    confirmation: null,
  };
}
const time = (at: number, zone: string) =>
  new Intl.DateTimeFormat(bangla?'bn-BD':'en', {
    timeZone: zone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
const day = (at: number, zone: string) =>
  new Intl.DateTimeFormat(bangla?'bn-BD':'en', {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(at);

export function ActivityFeed({
  setup,
  remote,
  zone = setup.outlet.timezone,
  guard,
  allowLocal = true,
}: Props) {
  const [limit, setLimit] = useState(30),
    [version, refresh] = useState(0),
    [notice, setNotice] = useState(''),
    [chosen, choose] = useState<ActivityRow | null>(null),
    [busy, setBusy] = useState(false);
  const pending = useRef(false),
    confirm = useRef<HTMLButtonElement>(null),
    last = useRef<HTMLButtonElement | null>(null),
    feedback = useRef<HTMLParagraphElement>(null);
  const key = JSON.stringify([
    setup.business.id,
    setup.owner.id,
    setup.outlet.id,
    allowLocal,
    remote?.map((r) => r.id),
  ]);
  const result = useLiveQuery(async () => {
    if (!allowLocal) return { key, events: [], more: false, failed: false };
    try {
      return {
        key,
        ...(await readActivity(
          db,
          setup,
          remote?.length ?? limit,
          remote?.map((r) => r.id),
        )),
        failed: false,
      };
    } catch {
      return { key, events: [], more: false, failed: true };
    }
  }, [key, limit, version]);
  useEffect(() => {
    const tick = window.setInterval(() => refresh((n) => n + 1), 15000);
    return () => window.clearInterval(tick);
  }, []);
  useEffect(() => {
    if (chosen) confirm.current?.focus();
  }, [chosen]);
  const local = result?.key === key ? result : undefined;
  const events = remote
    ? remote.map((r) =>
        remoteRow(
          r,
          local?.events.find((e) => e.id === r.id),
        ),
      )
    : (local?.events ?? []);
  function cancel() {
    choose(null);
    last.current?.focus();
  }
  async function undo(row: ActivityRow) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      await guard?.(row.id);
      await undoActivity(db, setup, row);
      setNotice(
        row.command === 'handoff.sent' || row.command === 'supplier.sent'
          ? ui("Sent mark removed. The original message is unchanged.")
          : ui("Undone. Both actions are saved in history."),
      );
    } catch {
      setNotice(
        ui("Nothing changed. Review the latest activity and try again if Undo is available."),
      );
    } finally {
      pending.current = false;
      setBusy(false);
      choose(null);
      refresh((n) => n + 1);
      requestAnimationFrame(() => feedback.current?.focus());
    }
  }
  return (
    <div
      className="activity-feed"
      onKeyDown={(event) => {
        if (chosen && event.key === 'Escape' && !busy) {
          event.stopPropagation();
          cancel();
        }
      }}
    >
      <p
        role="status"
        className="activity-feedback"
        ref={feedback}
        tabIndex={-1}
      >
        {notice}
      </p>
      {!local && !remote ? (
        <p className="activity-empty">{ui("Reading activity…")}</p>
      ) : local?.failed && !remote ? (
        <p className="activity-empty">{ui("Reopen this shop to see its activity.")}</p>
      ) : !events.length ? (
        <p className="activity-empty">{ui("No activity recorded yet.")}</p>
      ) : null}
      {remote && !allowLocal ? (
        <p className="activity-empty">
          {ui("Open this outlet on its shop device to review changes.")}
        </p>
      ) : null}
      <ol aria-label={ui("Recorded actions")}>
        {events.map((row) => {
          const open = chosen?.id === row.id;
          return (
            <li key={row.id} className={open ? 'is-reviewing' : ''}>
              <div className="activity-main">
                <span className="activity-symbol" aria-hidden="true">
                  <MiseIcon
                    name={
                      row.actorType === 'agent'
                        ? 'sparkles'
                        : activityIcon(row.command)
                    }
                    size={17}
                  />
                </span>
                <div className="activity-copy">
                  <strong>{row.title===activityLabel(row.command)?productLabel(row.title):row.title}</strong>
                  {row.detail ? <span>{row.detail}</span> : null}
                  <small>
                    {row.actor} ·{' '}
                    <time dateTime={new Date(row.at).toISOString()}>
                      {day(row.at, zone) === day(Date.now(), zone)
                        ? ''
                        : day(row.at, zone) + ' · '}
                      {time(row.at, zone)}
                    </time>
                  </small>
                </div>
                {open ? null : row.confirmation ? (
                  <Button
                    small
                    kind="ghost"
                    disabled={busy}
                    aria-label={ui('Undo')+' '+(row.title===activityLabel(row.command)?productLabel(row.title):row.title)}
                    onClick={(event) => {
                      last.current = event.currentTarget;
                      setNotice('');
                      choose(row);
                    }}
                  >
                    {ui("Undo")}
                  </Button>
                ) : (
                  <span className="activity-locked">{ui("Not undoable")}</span>
                )}
              </div>
              {open ? (
                <div
                  className="activity-confirm"
                  role="group"
                  aria-label={ui("Review undo")}
                >
                  <p>{chosen.confirmation}</p>
                  <div>
                    <button
                      ref={confirm}
                      type="button"
                      disabled={busy}
                      onClick={cancel}
                    >
                      {ui("Cancel")}
                    </button>
                    <Button
                      small
                      disabled={busy}
                      onClick={() => void undo(chosen)}
                    >
                      {busy ? ui("Saving…") : ui("Confirm undo")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {!remote && local?.more ? (
        <Button kind="secondary" small onClick={() => setLimit((n) => n + 30)}>
          {ui("Show earlier activity")}
        </Button>
      ) : null}
    </div>
  );
}

export default function OperatorActivity({ setup }: { setup: SetupSnapshot }) {
  return (
    <div className="operator-activity">
      <header className="app-page-heading">
        <div>
          <h1>{ui("Operator")}</h1>
          <p>{setup.outlet.name} {ui("· This device")}</p>
        </div>
      </header>
      <Card className="activity-card">
        <header>
          <h2>{ui("Live activity")}</h2>
          <span>{ui("Latest first")}</span>
        </header>
        <ActivityFeed setup={setup} />
      </Card>
      <p className="activity-help">
        {ui("Undo adds a correction to the history. Availability depends on the action, its time limit and any later changes.")}
      </p>
    </div>
  );
}
