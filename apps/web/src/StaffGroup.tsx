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
  if (r.kind === 'check-in') return 'Arrived at the shop';
  if (r.kind === 'low-stock') return r.item + ' is running low';
  return r.minutes === null ? 'Running late' : r.minutes + ' min late';
}
const effects = {
  'check-in': 'Record this arrival on the duty board.',
  'low-stock': 'Add an Inbox task to check the quantity.',
  late: 'Keep a delay note in the group history.',
};
const summary = {
  'check-in': 'Checked in',
  'low-stock': 'Stock check added to Inbox',
  late: 'Delay noted',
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
  const format = new Intl.DateTimeFormat('en-GB', {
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
                ? 'Group saved. Match it on the order phone.'
                : 'Group capture is off.'
              : choice.action === 'dismiss'
                ? 'Report dismissed.'
                : summary[
                    page.reports.find((r) => r.id === choice.reportId)!.kind
                  ] + '.',
          );
        }
      } catch {
        if (!active.current || !owner.active()) return;
        setProblem(
          choice
            ? 'The decision could not be verified. Refresh to check the latest result or retry the same decision.'
            : 'Cannot check this group. Check your access and connection, or use the manual controls.',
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
            {view ? group || 'Choose a staff group' : 'Staff group reports'}
          </strong>
          <p>
            {group && view
              ? appName(view.app) + ' · ' + view.pending + ' waiting for review'
              : view
                ? 'Capture is off. Choose one group for this outlet.'
                : 'Checking group access…'}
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
              {group ? 'Change group' : 'Set up group'}
            </Button>
          ) : null}
          <Button
            kind="secondary"
            small
            disabled={busy}
            onClick={() => void run()}
          >
            Refresh reports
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
                setNotice('Enter the exact group name in up to 80 characters.');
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
            <h2>Match the order phone</h2>
            <p>
              Choose the same app and exact group name on both devices. A change
              stops confirmation of reports from the previous group.
            </p>
            <label>
              Messaging app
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
              Group name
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
                Save group
              </Button>
              <Button
                type="button"
                disabled={busy}
                kind="secondary"
                onClick={() => setEdit(null)}
              >
                Cancel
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
                  Stop group capture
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
              Retry same decision
            </Button>
          ) : null}
        </Card>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {unfinished ? (
        <p role="status">
          Finish the saved Team change before reviewing group reports.
        </p>
      ) : null}
      <div className="group-layout">
        <div className="group-column">
          <h2>Coming in</h2>
          {!pending.length ? (
            <Card className="group-help">
              <p>
                {view
                  ? 'No reports waiting for review.'
                  : 'Refresh to check for incoming reports.'}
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
                    : 'Previous group. Check by hand or dismiss.'}
                </p>
                <div className="group-controls">
                  <Button
                    small
                    kind="secondary"
                    disabled={disabled}
                    onClick={() => decide(r, 'dismiss')}
                    aria-label={'Dismiss ' + r.member + ' · ' + label(r)}
                  >
                    Dismiss
                  </Button>
                  <Button
                    small
                    disabled={disabled || !group || !r.sameGroup}
                    onClick={() => decide(r, 'confirm')}
                    aria-label={'Confirm ' + r.member + ' · ' + label(r)}
                  >
                    Confirm
                  </Button>
                </div>
              </div>
            </Card>
          ))}
          {view && view.pending > pending.length ? (
            <p>
              Showing the oldest {pending.length} of {view.pending} reports.
              Review these to see more.
            </p>
          ) : null}
          {recent.length ? (
            <>
              <h2>Recent decisions</h2>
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
                      {r.state === 'confirmed' ? summary[r.kind] : 'Dismissed'}
                    </StatusWord>
                  </div>
                ))}
              </Card>
            </>
          ) : null}
        </div>
        <div className="group-column">
          <h2>Going out</h2>
          <Card className="group-help">
            <strong>Shift reminder</strong>
            <p>
              Mise prepares the text. Choose the group yourself and mark it sent
              after posting.
            </p>
            {handoffs && group ? (
              <div className="group-controls">
                <Button kind="secondary" small onClick={() => setDraft('en')}>
                  Draft in English
                </Button>
                <Button kind="secondary" small onClick={() => setDraft('bn')}>
                  Draft in Bangla
                </Button>
              </div>
            ) : (
              <p>
                {group
                  ? 'Enable HandOff to prepare a reminder.'
                  : 'Choose a group to prepare a reminder.'}
              </p>
            )}
          </Card>
          <Card className="group-help">
            <strong>When the group can’t be read</strong>
            <p>
              Pair an order phone with Staff group selected. Check that group
              notifications show the sender’s number. In Members, turn on group
              reports for each person with their own WhatsApp number.
            </p>
            <p>
              Use a unique group name. Verify each report before confirming it.
              Unmatched senders and personal chat are skipped.
            </p>
            <Link to="/team/members">Review members</Link>
          </Card>
          <Card className="group-help">
            <strong>Heard it out loud?</strong>
            <p>Record it by hand if the order phone missed a message.</p>
            <div className="group-controls">
              <Link className="button button-secondary button-small" to="/team">
                Check-in
              </Link>
              <Link
                className="button button-secondary button-small"
                to="/stock"
              >
                Stock
              </Link>
            </div>
          </Card>
        </div>
      </div>
      {draft && group ? (
        <MessageHandoff
          title={'Reminder for ' + group}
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
