import {ui,bangla} from './interface-language';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Card, StatusWord } from '@mise/ui/primitives.tsx';
import type { SetupSnapshot } from '@mise/core/models';
import { newInboxId } from '@mise/core/inbox';
import {
  validGroupTitle,
  type GroupApp,
  type GroupChoice,
  type GroupReview,
  type StaffReport,
} from '@mise/core/staff-group-review';
import { useHandoffs } from './handoff-context';
import { MessageHandoff } from './MessageHandoff';
import type { StaffOwner } from './use-staff-owner';
import './staff-group.css';

function label(r: StaffReport) {
  if (r.kind === 'check-in') return ui("Arrived at the shop");
  if (r.kind === 'low-stock') return r.item + ' ' + ui("is running low");
  return r.minutes === null ? ui("Running late") : r.minutes + ' ' + ui("min late");
}
const effects = {
  'check-in': ui("Record this arrival on the duty board."),
  'low-stock': ui("Add an Inbox task to check the quantity."),
  late: ui("Keep a delay note in the group history."),
};
const summary = {
  'check-in': ui("Checked in"),
  'low-stock': ui("Stock check added to Inbox"),
  late: ui("Delay noted"),
};
const appName = (a: GroupApp) =>
  a === 'whatsapp' ? 'WhatsApp' : 'WhatsApp Business';
type Props = { owner: StaffOwner; setup: SetupSnapshot; unfinished: boolean };
export function StaffGroup({ owner, setup, unfinished }: Props) {
  const [view, setView] = useState<GroupReview | null>(null);
  const [edit, setEdit] = useState<{
    title: string;
    app: GroupApp;
    previous: string | null;
  } | null>(null);
  const [notice, setNotice] = useState(''),
    [problem, setProblem] = useState(''),
    [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<'en' | 'bn' | null>(null),
    [retry, setRetry] = useState<GroupChoice | null>(null);
  const active = useRef(false),
    lock = useRef(false),
    handoffs = useHandoffs();
  const format = new Intl.DateTimeFormat(bangla ? 'bn-BD' : 'en-GB', {
    timeZone: setup.outlet.timezone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const run = useCallback(
    async (choice: GroupChoice | null = null, automatic = false) => {
      if (lock.current || !owner.active()) return;
      lock.current = true;
      setBusy(true);
      if (!automatic) setNotice('');
      try {
        const page = await owner.session.group(choice, owner.signal);
        if (!active.current || !owner.active()) return;
        setView(page);
        setProblem('');
        setRetry(null);
        if (choice) {
          setEdit(null);
          setNotice(
            choice.action === 'configure'
              ? page.title
                ? ui("Group saved. Match it on the order phone.")
                : ui("Group capture is off.")
              : choice.action === 'dismiss'
                ? ui("Report dismissed.")
                : summary[
                    page.reports.find((r) => r.id === choice.reportId)!.kind
                  ] + '.',
          );
        }
      } catch {
        if (!active.current || !owner.active()) return;
        setProblem(
          choice
            ? ui("The decision could not be verified. Refresh to check the latest result or retry the same decision.")
            : ui("Cannot check this group. Check your access and connection, or use the manual controls."),
        );
        if (choice) setRetry(choice);
      } finally {
        lock.current = false;
        if (active.current) setBusy(false);
      }
    },
    [owner],
  );
  useEffect(() => {
    active.current = true;
    void run();
    return () => {
      active.current = false;
    };
  }, [run]);
  useEffect(() => {
    if (edit || retry || draft) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') void run(null, true);
    };
    const timer = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [edit, retry, draft, run]);
  const disabled = !!problem || busy || unfinished || !!edit;
  const pending = view?.reports.filter((r) => r.state === 'pending') ?? [];
  const recent = view?.reports.filter((r) => r.state !== 'pending') ?? [];
  const decide = (r: StaffReport, action: 'confirm' | 'dismiss') =>
    void run({ action, reportId: r.id, eventId: newInboxId() });
  const group = view?.title;
  const reminder =
    draft === 'bn'
      ? 'আজকের শিফট মনে করিয়ে দিচ্ছি। দোকানে পৌঁছে গ্রুপে লিখুন “আমি এসেছি”। দেরি হলে কত মিনিট লাগবে জানান।'
      : 'For today’s shift, please write “here” in this group when you arrive. If you’re running late, tell us how many minutes.';
  return (
    <div className="staff-group">
      <Card className="group-overview">
        <div>
          <strong>
            {view ? group || ui("Choose a staff group") : ui("Staff group reports")}
          </strong>
          <p>
            {group && view
              ? appName(view.app) + ' · ' + view.pending + " " + ui("waiting for review")
              : view
                ? ui("Capture is off. Choose one group for this outlet.")
                : ui("Checking group access…")}
          </p>
        </div>
        <div className="group-controls">
          {view ? (
            <Button
              kind="secondary"
              small
              disabled={busy || !!problem || !!edit || unfinished}
              onClick={() =>
                setEdit({
                  title: view.title,
                  app: view.app,
                  previous: view.revision,
                })
              }
            >
              {group ? ui("Change group") : ui("Set up group")}
            </Button>
          ) : null}
          <Button
            kind="secondary"
            small
            disabled={busy}
            onClick={() => void run()}
          >
            {ui("Refresh reports")}
          </Button>
        </div>
      </Card>
      {edit ? (
        <Card className="group-config">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const title = edit.title.trim();
              if (!title || !validGroupTitle(title)) {
                setNotice(ui("Enter the exact group name in up to 80 characters."));
                return;
              }
              void run({
                ...edit,
                title,
                action: 'configure',
                eventId: newInboxId(),
              });
            }}
          >
            <h2>{ui("Match the order phone")}</h2>
            <p>
              {ui("Choose the same app and exact group name on both devices. A change stops confirmation of reports from the previous group.")}
            </p>
            <label>
              {ui("Messaging app")}
              <select
                value={edit.app}
                disabled={busy}
                onChange={(e) =>
                  setEdit({ ...edit, app: e.target.value as GroupApp })
                }
              >
                <option value="whatsapp">WhatsApp</option>
                <option value="whatsapp-business">WhatsApp Business</option>
              </select>
            </label>
            <label>
              {ui("Group name")}
              <input
                required
                value={edit.title}
                maxLength={80}
                disabled={busy}
                autoComplete="off"
                onChange={(e) => setEdit({ ...edit, title: e.target.value })}
              />
            </label>
            <div className="group-controls">
              <Button
                type="submit"
                disabled={
                  busy ||
                  !!problem ||
                  unfinished ||
                  (edit.title.trim() === view?.title && edit.app === view.app)
                }
              >
                {ui("Save group")}
              </Button>
              <Button
                type="button"
                disabled={busy}
                kind="secondary"
                onClick={() => setEdit(null)}
              >
                {ui("Cancel")}
              </Button>
              {group ? (
                <Button
                  type="button"
                  kind="ghost"
                  disabled={busy || !!problem || unfinished}
                  onClick={() =>
                    void run({
                      action: 'configure',
                      eventId: newInboxId(),
                      previous: edit.previous,
                      app: view!.app,
                      title: '',
                    })
                  }
                >
                  {ui("Stop group capture")}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
      {problem ? (
        <Card className="group-help">
          <p role="alert">{problem}</p>
          {retry ? (
            <Button
              disabled={busy || unfinished}
              kind="secondary"
              onClick={() => void run(retry)}
            >
              {ui("Retry same decision")}
            </Button>
          ) : null}
        </Card>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {unfinished ? (
        <p role="status">
          {ui("Finish the saved Team change before reviewing group reports.")}
        </p>
      ) : null}
      <div className="group-layout">
        <div className="group-column">
          <h2>{ui("Coming in")}</h2>
          {!pending.length ? (
            <Card className="group-help">
              <p>
                {view
                  ? ui("No reports waiting for review.")
                  : ui("Refresh to check for incoming reports.")}
              </p>
            </Card>
          ) : null}
          {pending.map((r) => (
            <Card key={r.id} className="group-report">
              <div className="group-person">
                <strong>{r.member}</strong>
                <time dateTime={new Date(r.at).toISOString()}>
                  {format.format(r.at)}
                </time>
              </div>
              <span className="group-phrase">{label(r)}</span>
              <div className="group-decision">
                <p>
                  <span aria-hidden="true">→ </span>
                  {r.sameGroup
                    ? effects[r.kind]
                    : ui("Previous group. Check by hand or dismiss.")}
                </p>
                <div className="group-controls">
                  <Button
                    small
                    kind="secondary"
                    disabled={disabled}
                    onClick={() => decide(r, 'dismiss')}
                    aria-label={'Dismiss ' + r.member + ' · ' + label(r)}
                  >
                    {ui("Dismiss")}
                  </Button>
                  <Button
                    small
                    disabled={disabled || !group || !r.sameGroup}
                    onClick={() => decide(r, 'confirm')}
                    aria-label={'Confirm ' + r.member + ' · ' + label(r)}
                  >
                    {ui("Confirm")}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
          {view && view.pending > pending.length ? (
            <p>
              {ui("Showing the oldest")} {pending.length} {ui("of")} {view.pending} {ui("reports. Review these to see more.")}
            </p>
          ) : null}
          {recent.length ? (
            <>
              <h2>{ui("Recent decisions")}</h2>
              <Card className="group-recent">
                {recent.map((r) => (
                  <div className="group-entry" key={r.id}>
                    <div>
                      <strong>{r.member}</strong>
                      <p>
                        {label(r)} · {format.format(r.at)}
                      </p>
                    </div>
                    <StatusWord
                      tone={r.state === 'confirmed' ? 'positive' : 'neutral'}
                    >
                      {r.state === 'confirmed' ? summary[r.kind] : ui("Dismissed")}
                    </StatusWord>
                  </div>
                ))}
              </Card>
            </>
          ) : null}
        </div>
        <div className="group-column">
          <h2>{ui("Going out")}</h2>
          <Card className="group-help">
            <strong>{ui("Shift reminder")}</strong>
            <p>
              {ui("Mise prepares the text. Choose the group yourself and mark it sent after posting.")}
            </p>
            {handoffs && group ? (
              <div className="group-controls">
                <Button kind="secondary" small onClick={() => setDraft('en')}>
                  {ui("Draft in English")}
                </Button>
                <Button kind="secondary" small onClick={() => setDraft('bn')}>
                  {ui("Draft in Bangla")}
                </Button>
              </div>
            ) : (
              <p>
                {group
                  ? ui("Enable HandOff to prepare a reminder.")
                  : ui("Choose a group to prepare a reminder.")}
              </p>
            )}
          </Card>
          <Card className="group-help">
            <strong>{ui("When the group can’t be read")}</strong>
            <p>
              {ui("Pair an order phone with Staff group selected. Check that group notifications show the sender’s number. In Members, turn on group reports for each person with their own WhatsApp number.")}
            </p>
            <p>
              {ui("Use a unique group name. Verify each report before confirming it. Unmatched senders and personal chat are skipped.")}
            </p>
            <Link to="/team/members">{ui("Review members")}</Link>
          </Card>
          <Card className="group-help">
            <strong>{ui("Heard it out loud?")}</strong>
            <p>{ui("Record it by hand if the order phone missed a message.")}</p>
            <div className="group-controls">
              <Link className="button button-secondary button-small" to="/team">
                {ui("Check-in")}
              </Link>
              <Link
                className="button button-secondary button-small"
                to="/stock"
              >
                {ui("Stock")}
              </Link>
            </div>
          </Card>
        </div>
      </div>
      {draft && group ? (
        <MessageHandoff
          title={ui("Reminder for") + ' ' + group}
          draft={{
            source: { kind: 'shop', id: setup.outlet.id },
            purpose: 'reminder',
            target: 'share',
            template: view?.revision + ' ' + reminder,
            text: reminder,
          }}
          onClose={() => setDraft(null)}
        />
      ) : null}
    </div>
  );
}
