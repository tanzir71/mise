import {ui,productLabel,bangla} from './interface-language';
import { useEffect, useState } from 'react';
import { Button } from '@mise/ui/primitives.tsx';
import {
  activityTotals,
  measures,
  type ActivitySlice,
  type Measure,
  type PersonalReport,
  type TeamPerson,
  type TeamReport,
} from '@mise/core/performance';
import type { StaffView } from '@mise/core/staff-links';
import type { StaffOwner } from './use-staff-owner';
import type { StaffShiftSession } from './StaffShift';
import './performance.css';

const labels = {
  en: {
    seen: 'Kitchen saw orders',
    ready: 'Ready on time',
    confirm: 'Order confirmations',
    trip: 'Delivery time',
    clock: 'On-time check-ins',
  },
  bn: {
    seen: 'অর্ডার দেখার সময়',
    ready: 'সময়মতো প্রস্তুত',
    confirm: 'অর্ডার নিশ্চিত',
    trip: 'ডেলিভারির সময়',
    clock: 'সময়মতো উপস্থিতি',
  },
};
const daySpans = [1, 7, 28] as const;
type Span = (typeof daySpans)[number];
function Period({
  days,
  set,
  bn = false,
}: {
  days: Span;
  set: (s: Span) => void;
  bn?: boolean;
}) {
  return (
    <div
      className="perf-period"
      role="group"
      aria-label={bn ? 'সময়কাল' : 'Report period'}
    >
      {daySpans.map((n, i) => (
        <button
          type="button"
          key={n}
          aria-pressed={days === n}
          onClick={() => set(n)}
        >
          {
            (bn ? ['আজ', '৭ দিন', '৪ সপ্তাহ'] : ['Today', '7 days', '4 weeks'])[
              i
            ]
          }
        </button>
      ))}
    </div>
  );
}
function metric(rows: ActivitySlice[], kind: Measure, bn = false) {
  const { percent, averageMs, needed, n, measured, rushHours } = activityTotals(
    rows,
    kind,
  );
  const number = (n: number) => n.toLocaleString(bn ? 'bn-BD' : 'en-GB');
  const seconds = averageMs === null ? null : Math.round(averageMs / 1000),
    duration =
      seconds === null
        ? '—'
        : seconds < 60
          ? number(seconds) + (bn ? ' সে' : ' s')
          : seconds % 60 === 0
            ? number(seconds / 60) + (bn ? ' মি' : ' min')
            : number(Math.floor(seconds / 60)) +
              (bn ? ' মি ' : ' min ') +
              number(seconds % 60) +
              (bn ? ' সে' : ' s');
  const result = percent === null ? duration : number(percent) + '%';
  const rate = kind === 'ready' || kind === 'clock',
    sample = rate ? measured : n;
  const note =
    kind === 'ready' && n > 0 && measured === 0
      ? bn
        ? 'নির্ধারিত সময় নেই'
        : 'No scheduled pickups'
      : sample < needed
        ? bn
          ? number(sample) + ' / ' + number(needed) + 'টি রেকর্ড'
          : number(sample) + ' of ' + needed + ' records needed'
        : number(sample) +
          (bn ? 'টি রেকর্ড' : rate ? ' timed records' : ' records · avg');
  return { result, note, n, rushHours };
}
export function OwnPerformance({
  session,
  view,
  language,
}: {
  session: StaffShiftSession;
  view: StaffView;
  language: 'en' | 'bn';
}) {
  const bn = language === 'bn';
  const [open, setOpen] = useState(false),
    [value, set] = useState<PersonalReport>(),
    [error, fail] = useState(false),
    [days, period] = useState<Span>(7);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let timer: number | undefined;
    const hide = () => {
      controller.abort();
      set(undefined);
      setOpen(false);
    };
    const visibility = () => {
      if (document.hidden) hide();
    };
    async function refresh() {
      try {
        const result = await session.performance(controller.signal);
        if (controller.signal.aborted) return;
        if (
          result.memberId !== view.memberId ||
          result.outletId !== view.outletId
        )
          throw Error();
        set(result);
        timer = window.setTimeout(() => void refresh(), 15000);
      } catch {
        if (!controller.signal.aborted) {
          set(undefined);
          fail(true);
        }
      }
    }
    set(undefined);
    fail(false);
    void refresh();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('offline', hide);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('offline', hide);
    };
  }, [open, session, view.memberId, view.outletId]);
  const mine = value?.rows.filter((r) => r.age < days) ?? [];
  const items = measures.filter((kind) => mine.some((r) => r.kind === kind));
  return (
    <section className="perf-own">
      <Button
        kind="secondary"
        aria-expanded={open}
        onClick={() => {
          set(undefined);
          fail(false);
          setOpen((v) => !v);
        }}
      >
        {open
          ? bn
            ? 'ফলাফল বন্ধ করুন'
            : 'Hide results'
          : bn
            ? 'আমার কাজের ফলাফল'
            : 'My performance'}
      </Button>
      {open && (
        <>
          {error ? (
            <p role="alert">
              {bn
                ? 'সংযোগ ও অনুমতি যাচাই করুন।'
                : 'Check your connection and ask your manager to confirm access.'}
            </p>
          ) : !value ? (
            <p role="status">{bn ? 'যাচাই হচ্ছে…' : 'Checking your access…'}</p>
          ) : (
            <>
              <Period days={days} set={period} bn={bn} />
              {items.length ? (
                items.map((kind) => {
                  const { result, note, rushHours } = metric(mine, kind, bn);
                  return (
                    <div className="perf-own-item" key={kind}>
                      <span>{labels[language][kind]}</span>
                      <strong>{result}</strong>
                      <small>
                        {note}
                        {rushHours.length
                          ? ' · ' +
                            (bn ? 'ব্যস্ত সময় ' : 'Rush hours ') +
                            rushHours
                              .map((h) => String(h).padStart(2, '0') + ':00')
                              .join(', ')
                          : ''}
                      </small>
                    </div>
                  );
                })
              ) : (
                <p>
                  {bn
                    ? 'এই সময়ে কোনো রেকর্ড নেই।'
                    : 'No recorded actions in this period.'}
                </p>
              )}
              <small>
                {bn
                  ? 'এখানে শুধু আপনার রেকর্ড দেখা যায়।'
                  : 'Only your own records appear here.'}
              </small>
            </>
          )}
        </>
      )}
    </section>
  );
}
const roleNames = {
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Desk & counter',
  kitchen: 'Kitchen',
  rider: 'Rider',
};
function priorities(role: TeamPerson['role']): Measure[] {
  const key: Measure =
    role === 'kitchen' ? 'seen' : role === 'rider' ? 'trip' : 'confirm';
  return [key, ...measures.filter((k) => k !== key)];
}
function clock(h: number) {
  return bangla ? h.toLocaleString('bn-BD', {minimumIntegerDigits:2}) + ':০০' : (h % 12 || 12) + (h >= 12 ? ' pm' : ' am');
}
function valueLine(rows: ActivitySlice[], kind: Measure, bn = bangla) {
  const { result, note, n, rushHours } = metric(rows, kind, bn);
  return { kind, label: labels[bn ? 'bn' : 'en'][kind], result, note, n, rushHours };
}
export function TeamPerformance({ owner }: { owner: StaffOwner }) {
  const [data, setData] = useState<TeamReport>(),
    [days, setDays] = useState<Span>(7),
    [picked, choose] = useState(''),
    [busy, setBusy] = useState(true),
    [failed, fail] = useState(false),
    [reload, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const hide = () => {
      setData(undefined);
      setBusy(false);
      fail(true);
      controller.abort();
    };
    const visible = () => {
      if (document.hidden) hide();
      else refresh((v) => v + 1);
    };
    const sync = async () => {
      try {
        setBusy(true);
        fail(false);
        setData(undefined);
        const result = await owner.session.performance(
          AbortSignal.any([controller.signal, owner.signal]),
        );
        if (owner.active() && !controller.signal.aborted) setData(result);
      } catch {
        if (!controller.signal.aborted) fail(true);
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    };
    const timeout = window.setTimeout(() => refresh((v) => v + 1), 60000);
    void sync();
    window.addEventListener('offline', hide);
    document.addEventListener('visibilitychange', visible);
    owner.signal.addEventListener('abort', hide);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
      window.removeEventListener('offline', hide);
      document.removeEventListener('visibilitychange', visible);
      owner.signal.removeEventListener('abort', hide);
    };
  }, [owner, reload]);
  if (busy) return <p role="status">{ui("Checking this outlet’s activity…")}</p>;
  if (!data || failed)
    return (
      <div className="perf-missing">
        <p role="alert">
          {ui("Check Team access and the installation’s performance migration. Results need a current connection.")}
        </p>
        <Button kind="secondary" onClick={() => refresh((v) => v + 1)}>
          {ui("Try again")}
        </Button>
      </div>
    );
  const rows = data.rows.filter((r) => r.age < days);
  const members = data.names
    .flatMap((person) => {
      const samples = rows.filter((r) => r.memberId === person.id);
      if (!samples.length) return [];
      const facts = priorities(person.role)
        .map((k) => valueLine(samples, k))
        .filter((m) => m.n);
      return [{ ...person, samples, facts }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const selected = members.find((m) => m.id === picked) ?? members[0];
  const options: Measure[] = ['seen', 'ready', 'clock', 'confirm', 'trip'];
  const groups = [
    { title: ui("Kitchen"), roles: ['kitchen'] },
    { title: ui("Riders"), roles: ['rider'] },
    { title: ui("Order desk & counter"), roles: ['staff', 'owner', 'manager'] },
  ];
  const teamExport = () => {
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              recordedAt: new Date(data.serverAt).toISOString(),
              days,
              people: members.map((m) => ({
                name: m.name,
                role: roleNames[m.role],
                activity: m.facts.map(f => valueLine(m.samples, f.kind, false)),
              })),
            },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      ),
    );
    try {
      const el = document.createElement('a');
      el.href = url;
      el.download = 'mise-team-' + days + '-days.json';
      el.click();
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
  };
  return (
    <div className="perf">
      <div className="perf-toolbar">
        <p>{ui("Based on recorded taps. Each person sees their own results.")}</p>
        <Period days={days} set={setDays} bn={bangla} />
        <Button
          small
          kind="secondary"
          disabled={!members.length}
          onClick={teamExport}
        >
          {ui("Export")}
        </Button>
      </div>
      <div className="perf-summary">
        {options.map((kind) => {
          const info = valueLine(rows, kind);
          return (
            <div key={kind}>
              <span>{info.label}</span>
              <strong>{info.result}</strong>
              <small>{info.note}</small>
            </div>
          );
        })}
      </div>
      {!members.length ? (
        <p role="status">
          {ui("No recorded taps for this period. Switch to a longer period or check that the outlet has synced.")}
        </p>
      ) : (
        <div className="perf-body">
          <div className="perf-groups">
            <h2 className="perf-people">{ui("People")}</h2>
            {groups.map((group) => {
              const people = members.filter((m) =>
                group.roles.includes(m.role),
              );
              if (!people.length) return null;
              return (
                <section key={group.title}>
                  <h2>{group.title}</h2>
                  {people.map((m) => {
                    const top = m.facts[0],
                      rush = [
                        ...new Set(m.facts.flatMap((f) => f.rushHours)),
                      ].sort((a, b) => a - b);
                    return (
                      <button
                        type="button"
                        key={m.id}
                        onClick={() => {
                          choose(m.id);
                          if (
                            window.matchMedia('(max-width: 1100px)').matches
                          ) {
                            requestAnimationFrame(() =>
                              document
                                .querySelector<HTMLElement>('.perf-focus')
                                ?.focus(),
                            );
                          }
                        }}
                        aria-pressed={selected.id === m.id}
                      >
                        <span className="perf-avatar" aria-hidden="true">
                          {m.name
                            .trim()
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((n) => Array.from(n)[0])
                            .join('')
                            .toUpperCase()}
                        </span>
                        <span>
                          <strong>{m.name}</strong>{' '}
                          <small>{productLabel(roleNames[m.role])}</small>
                          <span className="perf-primary">
                            {top.label} · {bangla ? top.n.toLocaleString("bn-BD") + "টি রেকর্ড" : top.n + (top.n === 1 ? " record" : " records")}
                            {top.result === '—' ? '' : ' · ' + top.result}
                          </span>
                          {rush.length > 0 ? (
                            <small>{ui("Rush ·")} {rush.map(clock).join(', ')}</small>
                          ) : null}
                        </span>
                        <span aria-hidden="true">›</span>
                      </button>
                    );
                  })}
                </section>
              );
            })}
          </div>
          <section
            className="perf-focus"
            tabIndex={-1}
            aria-label={ui("Selected team member")}
          >
            <h2>{selected.name}</h2>
            <p>
              {productLabel(roleNames[selected.role])} ·{' '}
              {days === 1 ? ui("Today") : bangla ? "গত " + days + " দিন" : 'Last ' + days + ' days'}
            </p>
            {selected.facts.map((f) => {
              const trend = [3, 2, 1, 0].map((w) =>
                data.rows
                  .filter(
                    (r) =>
                      r.memberId === selected.id &&
                      Math.floor(r.age / 7) === w &&
                      r.kind === f.kind,
                  )
                  .reduce((n, r) => n + r.n, 0),
              );
              return (
                <div key={f.label} className="perf-fact">
                  <span>{f.label}</span>
                  <strong>{f.result}</strong>
                  <small>
                    {f.note}
                    {f.rushHours.length
                      ? ' ' + ui("· Rush at") + ' ' + f.rushHours.map(clock).join(', ')
                      : ''}
                  </small>
                  <small className="perf-history">
                    {ui("Recorded actions by week · last 28 days")}
                  </small>
                  <div className="perf-weeks">
                    {trend.map((count, i) => (
                      <span key={i}>
                        <i
                          aria-hidden="true"
                          style={{
                            height: (24 * count) / Math.max(...trend, 1) + 'px',
                          }}
                        />
                        {i === 3 ? ui("Latest") : 3 - i + (bangla ? ' সপ্তাহ আগে' : 'w ago')} · {count}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}
      <section className="perf-fair">
        <h2>{ui("How to read these numbers")}</h2>
        <p>
          {ui("Use this to coach. A rush hour has at least three orders and twice the outlet’s usual active-hour volume over the last four weeks. Those hours stay in the results.")}
        </p>
        <p>
          {ui("Times and rates appear after 20 relevant records or three scheduled arrivals. Ready compares with the scheduled time for pickup and dine-in orders. Trips count in-house deliveries from departure to completion. Check-ins use the first arrival for each usual shift recorded since the last profile edit.")}
        </p>
        <p>
          {ui("Activity belongs to the person who tapped. Shared kitchen stations can reflect more than one person’s work.")}
        </p>
      </section>
    </div>
  );
}
