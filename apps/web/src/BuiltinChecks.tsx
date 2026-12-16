import {ui} from './interface-language';
import { useEffect, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { moneyInputValue, parseMoney } from '@mise/core/money';
import {
  builtinRules,
  type BuiltinRule,
  type CheckSettings,
  type CheckPage,
} from '@mise/core/builtin-checks';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { assertCommandReceipt } from './data/command-request';
import type { LiveOwner } from './use-live-owner';
import './builtin-checks.css';

const notes: Record<BuiltinRule, string> = {
  kitchen: ui("Follow up on the open kitchen alarm."),
  portal: ui("Review a recovered delivery order."),
  rider: ui("Ask the desk to check the pickup."),
  payment: ui("Check the receipt and its possible matches."),
  cash: ui("Review the difference before posting a sale."),
  cod: ui("Consider an advance before packing."),
  stock: ui("Review the quantity to order in full packs."),
  short: ui("Ask the staff group about cover."),
  missed: ui("Confirm attendance with the team."),
  regular: ui("Review a guest with at least three completed orders."),
  payday: ui("Check the balance before sending a reminder."),
  channel: ui("Review portal sign-outs and existing agent alerts."),
};
const groups: Partial<Record<BuiltinRule, string>> = {
  kitchen: ui("Orders"),
  payment: ui("Money"),
  stock: ui("Stock and team"),
  regular: ui("Guests and credit"),
  channel: ui("Channel health"),
};
function Settings({
  page,
  save,
  busy,
}: {
  page: CheckPage;
  save: (settings: CheckSettings) => void;
  busy: boolean;
}) {
  const [draft, setDraft] = useState(page.settings);
  const time = draft.dinnerAt ?? 1140;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(draft);
      }}
    >
      <fieldset disabled={busy}>
        <legend className="t-small">
          {ui("Set thresholds for this outlet. Existing alarms and payment reviews keep their own settings.")}
        </legend>
        {(Object.keys(builtinRules) as BuiltinRule[]).map((rule) => {
          const [label, measure, initial, max, min] = builtinRules[rule],
            enabled = draft[rule] !== undefined;
          const count = page.counts[rule] ?? 0;
          return (
            <div key={rule}>
              {groups[rule] && <h3>{groups[rule]}</h3>}
              <div className="check-setting">
                <div>
                  <label>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={label}
                      checked={enabled}
                      onChange={(e) => {
                        const value = { ...draft };
                        if (e.target.checked)
                          value[rule] = page.settings[rule] ?? initial;
                        else {
                          delete value[rule];
                          if (rule === 'short') delete value.dinnerAt;
                        }
                        setDraft(value);
                      }}
                    />
                    <span>
                      {label}
                      <small>{notes[rule]}</small>
                    </span>
                  </label>
                  {count > 0 && <Link to="/inbox">{count} {ui("open in Inbox")}</Link>}
                </div>
                {enabled && (
                  <label>
                    {measure}
                    {rule === 'cash' || rule === 'payday' ? (
                      <>
                        {' (' + page.currency + ')'}
                        <input
                          type="text"
                          inputMode="decimal"
                          required
                          defaultValue={moneyInputValue(
                            page.settings[rule] ?? initial,
                            page.currency,
                          )}
                          onChange={(e) => {
                            const amount = parseMoney(
                              e.target.value,
                              page.currency,
                            );
                            const valid =
                              amount !== null && amount >= min && amount <= max;
                            e.target.setCustomValidity(
                              valid
                                ? ''
                                : ui('Enter a positive amount up to')+' ' +
                                    moneyInputValue(max, page.currency) +
                                    ' ' +
                                    page.currency +
                                    '.',
                            );
                            setDraft({
                              ...draft,
                              [rule]: valid ? amount : NaN,
                            });
                          }}
                        />
                      </>
                    ) : (
                      <input
                        type="number"
                        required
                        min={min}
                        max={max}
                        step={1}
                        value={Number.isNaN(draft[rule]) ? '' : draft[rule]}
                        onChange={(e) =>
                          setDraft({ ...draft, [rule]: e.target.valueAsNumber })
                        }
                      />
                    )}
                  </label>
                )}
                {enabled && rule === 'short' && (
                  <label>
                    {ui("Dinner time")}
                    <input
                      type="time"
                      required
                      value={
                        Number.isNaN(time)
                          ? ''
                          : [Math.floor(time / 60), time % 60]
                              .map((x) => String(x).padStart(2, '0'))
                              .join(':')
                      }
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          dinnerAt: e.target.valueAsNumber / 60000,
                        })
                      }
                    />
                  </label>
                )}
              </div>
            </div>
          );
        })}
      </fieldset>
      <div className="check-save">
        <p>
          {page.timezone} ·{' '}
          {page.scannedAt
            ? 'Last check ' +
              new Date(page.scannedAt).toLocaleString('en', {
                timeZone: page.timezone,
              })
            : ui("No scan recorded")}
        </p>
        <Button small disabled={busy}>
          {ui("Save checks")}
        </Button>
      </div>
    </form>
  );
}
export default function BuiltinChecks({ owner }: { owner: LiveOwner }) {
  const [page, setPage] = useState<CheckPage | null>(null),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState('');
  const request = useRef(0);
  async function load(settings?: CheckSettings) {
    if (!owner.active() || busy) return;
    const serial = ++request.current;
    setBusy(true);
    setNote('');
    try {
      let data = await owner.session.checks(
        settings && page ? { settings, revision: page.revision } : undefined,
      );
      if (!owner.active() || request.current !== serial) return;
      assertCommandReceipt(data);
      if (settings) {
        const fresh = await owner.session.checks();
        if (!owner.active() || request.current !== serial) return;
        assertCommandReceipt(fresh);
        if (fresh.revision !== data.revision) throw Error();
        data = fresh;
      }
      setPage(data);
      if (settings) setNote(ui("Checks saved."));
    } catch {
      if (owner.active() && request.current === serial) {
        setPage(null);
        setNote(ui("Refresh to check the latest outlet settings."));
      }
    } finally {
      if (owner.active() && request.current === serial) setBusy(false);
    }
  }
  useEffect(() => {
    const clear = () => {
      request.current++;
      setPage(null);
      setBusy(false);
      setNote(ui("Offline. Reconnect and refresh checks."));
    };
    if (navigator.onLine) void load();
    else clear();
    window.addEventListener('offline', clear);
    return () => {
      request.current++;
      window.removeEventListener('offline', clear);
    };
  }, [owner]);
  return (
    <Card className="builtin-checks">
      <h2>{ui("Routines and triggers")}</h2>
      <div className="check-save">
        <p role="status">
          {note ||
            (busy ? ui("Checking…") : ui("Checks run even when the agent is paused."))}
        </p>
        <Button
          small
          kind="secondary"
          disabled={busy}
          onClick={() => void load()}
        >
          {ui("Refresh checks")}
        </Button>
      </div>
      {page && (
        <Settings key={page.revision} page={page} busy={busy} save={load} />
      )}
    </Card>
  );
}
