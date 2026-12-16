import { ui, bangla } from './interface-language';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSearchParams } from 'react-router-dom';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { Modal } from '@mise/ui/Modal.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import { dayKey } from '@mise/core/today';
import { marketPacks } from '@mise/core/packs';
import {
  stockQuantityText,
  parseStockQuantity,
} from '@mise/core/stock-quantity';
import {
  askForCover,
  forecast,
  planDay,
  rosterSlots,
  slotLabel as englishSlot,
  checkPrep,
  type Assignment,
  type PlanRecord,
  type PrepLine,
} from '@mise/core/plan';
import type { SetupSnapshot } from '@mise/core/models';
import { useStaffOwner } from './use-staff-owner';
import { useStaffTeamEnabled } from './staff-context';
import { db } from './data/db';
import { planning, freshPlan } from './data/planning';
import { MessageHandoff } from './MessageHandoff';
import { errorText } from './khata-data';
import './plan.css';

type TeamPerson = {
  memberId: string;
  name: string;
  role: string;
  hours: number[];
};
function downloadPrep(sheet: import('@mise/core/plan').PrepSheet) {
  const { v, businessId, outletId, day, timezone, publishedAt, lines } = sheet;
  const blob = new Blob(
    [
      JSON.stringify(
        { v, businessId, outletId, day, timezone, publishedAt, lines },
        null,
        2,
      ),
    ],
    { type: 'application/json' },
  );
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = 'mise-prep-' + day + '.json';
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
type Panel = 'forecast' | 'assign' | 'prep' | 'publish' | 'cover';
function slotLabel(hour: number) {
  if (!bangla) return englishSlot(hour);
  const time = hour % 24;
  const period =
    time < 5 || time >= 20
      ? 'রাত'
      : time < 12
        ? 'সকাল'
        : time < 15
          ? 'দুপুর'
          : time < 18
            ? 'বিকেল'
            : 'সন্ধ্যা';
  return period + ' ' + (time % 12 || 12) + 'টা';
}
const hours = Array.from({ length: 24 }, (_, i) => i);
function dateName(day: string, style: 'long' | 'short' = 'long') {
  return new Intl.DateTimeFormat(bangla ? 'bn-BD' : 'en-GB', {
    weekday: style,
    day: 'numeric',
    month: style,
    timeZone: 'UTC',
  }).format(new Date(day + 'T00:00:00Z'));
}
function dateOffset(start: string, end: string) {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86400000);
}
function Roster({
  setup,
  day,
  set,
}: {
  setup: SetupSnapshot;
  day: string;
  set: (people: TeamPerson[]) => void;
}) {
  const { ready } = useStaffOwner(setup);
  useEffect(() => {
    let active = true;
    set([]);
    if (!ready) return;
    const load = async () => {
      let cursor: string | null = null;
      const members: TeamPerson[] = [];
      for (let i = 0; i < 25; i++) {
        const result = await ready.session.page(cursor, 40, ready.signal);
        if (!active || !ready.active()) return;
        for (const { staff } of result.entries) {
          const m = staff.member;
          if (
            !m.active ||
            m.role === 'agent' ||
            m.businessId !== setup.business.id ||
            !m.outletIds.includes(setup.outlet.id)
          )
            continue;
          members.push({
            memberId: m.id,
            name: m.name,
            role: staff.profile.station || m.role,
            hours: rosterSlots(staff.profile.shift, day),
          });
        }
        cursor = result.next;
        if (!cursor) {
          set(members);
          return;
        }
      }
    };
    void load().catch(() => {
      if (active) set([]);
    });
    return () => {
      active = false;
    };
  }, [ready, day, setup.business.id, setup.outlet.id, set]);
  return null;
}
export default function Plan({ setup }: { setup: SetupSnapshot }) {
  const [search, update] = useSearchParams(),
    [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const today = dayKey(now, setup.outlet.timezone);
  let day = today;
  try {
    const requested = planDay(search.get('day') ?? today);
    if (Math.abs(dateOffset(today, requested)) <= 365) day = requested;
  } catch {
    /* Invalid links return to today. */
  }
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay(),
    start = planDay(day, -((weekday + 1) % 7));
  const span = Array.from({ length: 7 }, (_, i) => planDay(start, i));
  const eventDays = useLiveQuery(async () => {
    const stored = await planning().days.bulkGet(
      Array.from(
        { length: 7 },
        (_, i) => freshPlan(setup, planDay(start, i)).id,
      ),
    );
    return new Set(stored.flatMap((d) => (d?.events.length ? [d.day] : [])));
  }, [start, setup.business.id, setup.outlet.id]);
  const choose = (key: string) => update({ day: key });
  return (
    <div className="plan-page">
      <div className="app-page-heading">
        <div>
          <h1>
            {ui('Plan')} <span>· {dateName(day)}</span>
          </h1>
          <p>
            {ui('From the last four matching weekdays and your local events.')}
          </p>
        </div>
        <div className="plan-week-controls">
          <Button
            small
            kind="secondary"
            aria-label={ui('Previous week')}
            disabled={dateOffset(today, day) < -358}
            onClick={() => choose(planDay(day, -7))}
          >
            ‹
          </Button>
          <Button small kind="secondary" onClick={() => choose(today)}>
            {ui('Today')}
          </Button>
          <Button
            small
            kind="secondary"
            aria-label={ui('Next week')}
            disabled={dateOffset(today, day) > 358}
            onClick={() => choose(planDay(day, 7))}
          >
            ›
          </Button>
        </div>
      </div>
      <nav aria-label={ui('Planning week')} className="plan-week">
        {span.map((d) => (
          <button
            key={d}
            aria-label={
              dateName(d) + (eventDays?.has(d) ? ui(', event planned') : '')
            }
            data-event={eventDays?.has(d) || undefined}
            disabled={Math.abs(dateOffset(today, d)) > 365}
            aria-pressed={d === day}
            onClick={() => choose(d)}
          >
            <span>
              {new Date(d + 'T00:00:00Z').toLocaleDateString(
                bangla ? 'bn-BD' : 'en-GB',
                {
                  timeZone: 'UTC',
                  weekday: 'short',
                },
              )}
            </span>
            <strong>{Number(d.slice(-2))}</strong>
          </button>
        ))}
      </nav>
      <Day key={day} setup={setup} day={day} today={today} now={now} />
    </div>
  );
}

function orderCount(n: number) {
  return bangla ? n + 'টি অর্ডার' : n + ' ' + (n === 1 ? 'order' : 'orders');
}
function Day({
  setup,
  day,
  today,
  now,
}: {
  setup: SetupSnapshot;
  day: string;
  today: string;
  now: number;
}) {
  const key = freshPlan(setup, day).id,
    teamEnabled = useStaffTeamEnabled();
  const data = useLiveQuery(async () => {
    const [saved, orders, members, sheet] = await Promise.all([
      planning().days.get(key),
      db.orders.where('outletId').equals(setup.outlet.id).toArray(),
      db.members.toArray(),
      planning().kitchen.get(key),
    ]);
    return { saved: saved ?? freshPlan(setup, day), orders, members, sheet };
  }, [key]);
  const [people, setPeople] = useState<TeamPerson[]>([]),
    [hour, setHour] = useState<number>(),
    [modal, setModal] = useState<{
      panel: Panel;
      record: PlanRecord;
      lines: PrepLine[];
      hour: number;
      short: number;
    }>(),
    [message, setMessage] = useState(''),
    [error, setError] = useState('');
  const computed = useMemo(() => {
    if (!data) return;
    const { saved } = data,
      team = new Map(
        data.members
          .filter(
            (m) =>
              m.active &&
              m.businessId === setup.business.id &&
              m.outletIds.includes(setup.outlet.id) &&
              m.role !== 'agent',
          )
          .map((m) => [
            m.id,
            {
              memberId: m.id,
              name: m.name,
              role: m.role as string,
              hours: [] as number[],
            },
          ]),
      );
    for (const p of people) team.set(p.memberId, p);
    const usual: Assignment[] = people.flatMap((p) =>
      p.hours.map((h) => ({
        memberId: p.memberId,
        name: p.name,
        role: p.role,
        firstHour: h,
        endHour: h + 1,
      })),
    );
    const board = forecast(
      { ...saved, assignments: [...saved.assignments, ...usual] },
      data.orders,
      setup.outlet.timezone,
      now,
    );
    return { board, team: [...team.values()] };
  }, [
    data,
    people,
    now,
    setup.business.id,
    setup.outlet.id,
    setup.outlet.timezone,
  ]);
  if (!data || !computed) return <p aria-busy="true">{ui('Loading plan…')}</p>;
  const { board, team } = computed,
    { saved, sheet } = data;
  const peak = [...board.hourly].sort((a, b) => b.count - a.count)[0];
  const current =
    board.hourly[
      hour ??
        board.hourly.find((h) => h.short)?.hour ??
        (peak.count ? peak.hour : 12)
    ];
  const lines = saved.customPrep ?? board.prep;
  const start = Math.min(
    10,
    ...board.hourly.filter((h) => h.count || h.have).map((h) => h.hour),
  );
  const end = Math.max(
    22,
    ...board.hourly.filter((h) => h.count || h.have).map((h) => h.hour),
  );
  const slots = board.hourly.slice(start, end + 1),
    max = Math.max(
      1,
      ...slots.map((h) => Math.max(h.count, h.have * saved.capacity)),
    );
  const attendees = [
    ...new Map(
      [...current.scheduled].reverse().map((a) => [a.memberId, a]),
    ).values(),
  ];
  function open(panel: Panel) {
    setMessage('');
    setError('');
    setModal({
      panel,
      record: saved,
      lines,
      hour: current.hour,
      short: current.short,
    });
  }
  const changed =
    modal &&
    (modal.record.revision !== saved.revision ||
      (modal.panel === 'publish' &&
        JSON.stringify(modal.lines) !== JSON.stringify(lines)));
  const availableDay = day >= today && day <= planDay(today, 7);
  async function remove(assignment: Assignment) {
    try {
      const live = await db.setup();
      if (
        !live ||
        live.owner.id !== setup.owner.id ||
        live.outlet.id !== setup.outlet.id
      )
        throw Error(ui('Reopen this plan as the current operator.'));
      await planning().save(live, {
        ...saved,
        assignments: saved.assignments.filter((a) => a !== assignment),
      });
      setMessage(ui('Assignment removed.'));
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <>
      {teamEnabled && <Roster setup={setup} day={day} set={setPeople} />}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {saved.events.map((e, i) => (
        <p key={i} className="plan-event">
          <MiseIcon name="calendar" size={16} />
          {e.name} · {slotLabel(e.firstHour)} {ui('to')} {slotLabel(e.endHour)}{' '}
          · {e.percent > 0 ? '+' : ''}
          {e.percent}%
        </p>
      ))}
      <Card className="plan-stats">
        <div>
          <span>{ui('Forecast orders')}</span>
          <strong>{board.total}</strong>
          <small>
            {board.observed} {ui('of 4 days with orders')}
          </small>
        </div>
        <div>
          <span>{ui('Peak hour')}</span>
          <strong>{peak.count ? slotLabel(peak.hour) : '—'}</strong>
          <small>{orderCount(peak.count)}</small>
        </div>
        <div>
          <span>{ui('Hours short')}</span>
          <strong>{board.hourly.filter((h) => h.short).length}</strong>
          <small>{ui('Based on scheduled cover')}</small>
        </div>
      </Card>
      <section className="plan-compact" aria-label={ui('People needed')}>
        <header>
          <h2>
            {bangla
              ? day === today
                ? 'আজ যতজন প্রয়োজন'
                : 'সেদিন যতজন প্রয়োজন'
              : 'People needed ' + (day === today ? 'today' : 'that day')}
          </h2>
          <Button kind="secondary" small onClick={() => open('forecast')}>
            {ui('Adjust forecast')}
          </Button>
        </header>
        <Card className="plan-shifts">
          {board.hourly
            .filter((h) => h.count || h.have || h.hour === current.hour)
            .map((h) => (
              <button
                key={h.hour}
                type="button"
                onClick={() => setHour(h.hour)}
                aria-pressed={h.hour === current.hour}
              >
                <span>
                  {slotLabel(h.hour)} {ui('to')} {slotLabel(h.hour + 1)}
                </span>
                <span
                  className={
                    h.short
                      ? 'plan-gap'
                      : h.have === h.need && h.have
                        ? 'plan-covered'
                        : ''
                  }
                >
                  {h.short
                    ? h.short + (bangla ? ' জন কম' : ' short')
                    : h.have > h.need
                      ? h.have - h.need + (bangla ? ' জন বেশি' : ' extra')
                      : h.need
                        ? ui('Covered')
                        : ui('Open')}
                </span>
                <span className="plan-units">
                  <span aria-hidden="true">
                    {Array.from(
                      { length: Math.min(7, Math.max(h.need, h.have)) },
                      (_, i) => (
                        <i
                          key={i}
                          className={
                            i >= h.have ? 'missing' : i >= h.need ? 'extra' : ''
                          }
                        />
                      ),
                    )}
                  </span>
                  {ui('Need')} {h.need} {ui('· Have')} {h.have} ·{' '}
                  {orderCount(h.count)}
                </span>
              </button>
            ))}
          <label>
            {ui('Choose another hour')}
            <select
              aria-label={ui('Planning hour')}
              value={current.hour}
              onChange={(e) => setHour(Number(e.target.value))}
            >
              {board.hourly.map((h) => (
                <option value={h.hour} key={h.hour}>
                  {slotLabel(h.hour)} {ui('to')} {slotLabel(h.hour + 1)}
                </option>
              ))}
            </select>
          </label>
        </Card>
      </section>
      <div className="plan-grid">
        <Card className="plan-card plan-demand">
          <header>
            <div>
              <h2>{ui('Orders and people by hour')}</h2>
              <p>
                {bangla
                  ? 'একজন প্রতি ঘণ্টায় ' +
                    saved.capacity +
                    'টি অর্ডার সামলাতে পারেন।'
                  : 'One person covers ' + saved.capacity + ' orders per hour.'}
              </p>
            </div>
            <Button small kind="secondary" onClick={() => open('forecast')}>
              {ui('Adjust forecast')}
            </Button>
          </header>
          <div
            className="plan-bars"
            role="group"
            aria-label={ui('Orders by hour')}
          >
            {slots.map((h) => (
              <button
                type="button"
                key={h.hour}
                aria-pressed={h.hour === current.hour}
                aria-label={
                  slotLabel(h.hour) +
                  ', ' +
                  h.count +
                  (bangla ? 'টি অর্ডার, প্রয়োজন ' : ' orders, need ') +
                  h.need +
                  (bangla ? ', আছেন ' : ', have ') +
                  h.have
                }
                onClick={() => setHour(h.hour)}
              >
                <small>{h.count}</small>
                <span>
                  <i style={{ height: (100 * h.count) / max + '%' }} />
                  <b
                    style={{
                      bottom: (100 * h.have * saved.capacity) / max + '%',
                    }}
                  />
                </span>
                <small>
                  {bangla
                    ? h.hour
                    : slotLabel(h.hour).replace(' am', 'a').replace(' pm', 'p')}
                </small>
              </button>
            ))}
          </div>
          <div className="plan-legend">
            <span>{ui('Orders')}</span>
            <span>{ui('Scheduled capacity')}</span>
          </div>
        </Card>
        <Card className="plan-card plan-why">
          <header>
            <h2>{ui('Why this forecast?')}</h2>
          </header>
          <p>
            {ui('At')} {slotLabel(current.hour)}
            {ui(', the four-week average is')} {orderCount(current.typical)}
            {ui('. Already booked ·')} {current.booked}.
          </p>
          <p>
            {board.observed === 4
              ? ui('All four matching weekdays have records.')
              : ui(
                  'Days without recorded orders count as zero. Check the estimate before assigning staff.',
                )}
          </p>
          <p>
            {ui(
              'Events apply only to their selected hours. Booked orders set a minimum.',
            )}
          </p>
        </Card>
        <Card className="plan-card plan-staff">
          <header>
            <div>
              <h2>
                {slotLabel(current.hour)} {ui('to')}{' '}
                {slotLabel(current.hour + 1)}
              </h2>
              <p>
                {ui('Need')} {current.need} {ui('· Have')} {current.have}
              </p>
            </div>
            <strong className={current.short ? 'plan-gap' : 'plan-covered'}>
              {current.short
                ? current.short + (bangla ? ' জন কম' : ' short')
                : current.have > current.need
                  ? current.have -
                    current.need +
                    (bangla ? ' জন বেশি' : ' extra')
                  : ui('Covered')}
            </strong>
          </header>
          {attendees.length ? (
            attendees.map((a) => (
              <div className="plan-person" key={a.memberId}>
                <span className="plan-profile">
                  <span aria-hidden="true" className="plan-initial">
                    {a.name
                      .trim()
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((s) => Array.from(s)[0])
                      .join('')
                      .toUpperCase()}
                  </span>
                  <span>
                    <strong>{a.name}</strong>
                    <small>
                      {a.role} ·{' '}
                      {saved.assignments.includes(a)
                        ? ui('Assigned')
                        : ui('Usual shift')}
                    </small>
                  </span>
                </span>
                {saved.assignments.includes(a) && (
                  <Button small kind="ghost" onClick={() => void remove(a)}>
                    {ui('Remove')}
                  </Button>
                )}
              </div>
            ))
          ) : (
            <p>
              {current.short
                ? ui('Open slot · Assign someone or ask the staff group.')
                : ui('No one scheduled for this hour.')}
            </p>
          )}
          <footer>
            {current.short > 0 && (
              <Button small kind="secondary" onClick={() => open('cover')}>
                {ui('Ask in staff group')}
              </Button>
            )}
            <Button small onClick={() => open('assign')}>
              {ui('Assign')}
            </Button>
          </footer>
        </Card>
        <Card className="plan-card plan-prep">
          <header>
            <div>
              <h2>{ui('Prep for the day')}</h2>
              <p>
                {saved.customPrep
                  ? ui('Adjusted by the shop')
                  : ui('From orders and event adjustments')}
              </p>
            </div>
            <Button small kind="secondary" onClick={() => open('prep')}>
              {ui('Edit prep')}
            </Button>
          </header>
          {lines.length ? (
            lines.map((line, i) => (
              <div className="plan-person" key={i}>
                <strong className="plan-profile">
                  <span className="plan-item-icon">
                    <MiseIcon
                      name={
                        setup.business.businessType === 'restaurant' ||
                        setup.business.businessType === 'food_stall'
                          ? 'utensils'
                          : 'package'
                      }
                      size={16}
                    />
                  </span>
                  {line.name}
                </strong>
                <span>
                  {stockQuantityText(line.quantity)} {line.unit}
                </span>
              </div>
            ))
          ) : (
            <p>{ui('Add prep by hand or record some orders.')}</p>
          )}
          {sheet && (
            <p>
              {ui('Published')}{' '}
              {new Date(sheet.publishedAt).toLocaleTimeString('en-GB', {
                timeZone: setup.outlet.timezone,
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              · {sheet.lines.length}{' '}
              {sheet.lines.length === 1 ? 'item' : 'items'}
              {JSON.stringify(sheet.lines) !== JSON.stringify(lines)
                ? ' ' + ui('· Unpublished changes')
                : ''}
            </p>
          )}
          <footer>
            {sheet && availableDay && (
              <Button
                small
                kind="secondary"
                onClick={() => downloadPrep(sheet)}
              >
                {ui('Download published list')}
              </Button>
            )}
            {availableDay ? (
              <Button
                small
                disabled={!lines.length}
                onClick={() => open('publish')}
              >
                {ui('Send to kitchen')}
              </Button>
            ) : (
              <p>{ui('Publish from today through the next seven days.')}</p>
            )}
          </footer>
        </Card>
      </div>
      {modal &&
        (modal.panel === 'cover' ? (
          <MessageHandoff
            title={ui('Ask in staff group')}
            draft={{
              source: { kind: 'shop', id: setup.outlet.id },
              purpose: 'reminder',
              target: 'share',
              text: askForCover(day, modal.hour, modal.short),
            }}
            onClose={() => setModal(undefined)}
          />
        ) : (
          <EditPlan
            setup={setup}
            panel={modal.panel}
            dayPlan={modal.record}
            lines={modal.lines}
            team={team}
            hour={modal.hour}
            changed={!!changed}
            close={() => setModal(undefined)}
            done={(text) => {
              setModal(undefined);
              setMessage(text);
            }}
          />
        ))}
    </>
  );
}
const panelTitle = {
  assign: ui('Assign cover'),
  forecast: ui('Adjust forecast'),
  prep: ui('Edit prep'),
  publish: ui('Send to kitchen'),
};
function EditPlan({
  setup,
  panel,
  dayPlan,
  lines,
  team,
  hour,
  changed,
  close,
  done,
}: {
  setup: SetupSnapshot;
  panel: keyof typeof panelTitle;
  dayPlan: PlanRecord;
  lines: PrepLine[];
  team: TeamPerson[];
  hour: number;
  changed: boolean;
  close: () => void;
  done: (text: string) => void;
}) {
  const [first, setFirst] = useState(hour),
    [end, setEnd] = useState(hour + 1);
  const [who, setWho] = useState(''),
    [name, setName] = useState(''),
    [role, setRole] = useState(''),
    [event, setEvent] = useState(''),
    [percent, setPercent] = useState('0'),
    [events, setEvents] = useState(dayPlan.events),
    [capacity, setCapacity] = useState(String(dayPlan.capacity));
  const [items, setItems] = useState(
    lines.map((l) => ({ ...l, quantity: String(l.quantity) })),
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false);
  const scheduledHours = (
    <div className="plan-pair">
      <label>
        {ui('From')}
        <select
          value={first}
          onChange={(e) => {
            const value = Number(e.target.value);
            setFirst(value);
            setEnd(Math.max(end, value + 1));
          }}
        >
          {hours.map((h) => (
            <option key={h} value={h}>
              {slotLabel(h)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {ui('Until')}
        <select value={end} onChange={(e) => setEnd(Number(e.target.value))}>
          {[...hours, 24]
            .filter((h) => h > first)
            .map((h) => (
              <option key={h} value={h}>
                {slotLabel(h)}
                {h === 24 ? (bangla ? ' পরের দিন' : ' next day') : ''}
              </option>
            ))}
        </select>
      </label>
    </div>
  );
  const market = marketPacks[setup.business.marketCode];
  async function save(reset = false) {
    if (lock.current || changed) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const next = { ...dayPlan };
      if (panel === 'assign') {
        const member = team.find((p) => p.memberId === who);
        if (who && !member) throw Error(ui('Choose a current team member.'));
        const person = member ?? {
          memberId: 'manual/' + name.trim().toLowerCase().replace(/\s+/g, ' '),
          name: name.trim(),
          role: role.trim() || 'Cover',
        };
        if (!person.name || person.name.length > 80 || end <= first)
          throw Error(ui('Choose a person and check their hours.'));
        if (
          dayPlan.assignments.some(
            (a) =>
              a.memberId === person.memberId &&
              first < a.endHour &&
              end > a.firstHour,
          )
        )
          throw Error(ui('This person already has an overlapping assignment.'));
        next.assignments = [
          ...dayPlan.assignments,
          {
            memberId: person.memberId,
            name: person.name,
            role: person.role,
            firstHour: first,
            endHour: end,
          },
        ];
      } else if (panel === 'forecast') {
        if (!/^\d+$/.test(capacity) || !/^[-+]?\d+$/.test(percent))
          throw Error(ui('Use whole numbers for capacity and demand change.'));
        if (!event.trim() && Number(percent) !== 0)
          throw Error(ui('Name the event for this change.'));
        next.capacity = Number(capacity);
        next.events = event.trim()
          ? [
              ...events,
              {
                name: event.trim(),
                firstHour: first,
                endHour: end,
                percent: Number(percent),
              },
            ]
          : events;
      } else if (panel === 'prep') {
        next.customPrep = reset
          ? undefined
          : checkPrep(
              items.map((item) => ({
                ...item,
                quantity: parseStockQuantity(item.quantity) ?? 0,
              })),
            );
      }
      const current = await db.setup();
      if (
        !current ||
        setup.owner.id !== current.owner.id ||
        setup.outlet.id !== current.outlet.id
      )
        throw Error(ui('Reopen this plan as the current operator.'));
      await planning().save(
        current,
        next,
        panel === 'publish' ? lines : undefined,
      );
      done(
        panel === 'publish'
          ? ui('Prep published for this outlet on this device.')
          : panel === 'assign'
            ? ui('Cover assigned.')
            : panel === 'prep'
              ? ui('Prep saved.')
              : ui('Forecast updated.'),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      variant="sheet"
      title={panelTitle[panel]}
      onClose={() => {
        if (!lock.current) close();
      }}
      closeLabel={ui('Close plan')}
    >
      <div className="plan-editor">
        <strong>{dateName(dayPlan.day)}</strong>
        {panel === 'forecast' ? (
          <>
            <label>
              {ui('Orders per person per hour')}
              <input
                inputMode="numeric"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </label>
            {events.map((v, i) => (
              <div key={i} className="plan-person">
                <span>
                  {v.name} · {v.percent}% · {slotLabel(v.firstHour)} {ui('to')}{' '}
                  {slotLabel(v.endHour)}
                </span>
                <Button
                  small
                  kind="ghost"
                  onClick={() =>
                    setEvents(events.filter((_, index) => index !== i))
                  }
                >
                  {ui('Remove')}
                </Button>
              </div>
            ))}
            <label>
              {ui('Local event')}
              <input
                list="market-events"
                value={event}
                onChange={(e) => setEvent(e.target.value)}
                maxLength={80}
              />
            </label>
            <datalist id="market-events">
              {market['calendar/events'].map((e) => (
                <option key={e} value={e} />
              ))}
            </datalist>
            <label>
              {ui('Expected demand change (%)')}
              <input
                type="number"
                step="1"
                min="-100"
                max="500"
                value={percent}
                onChange={(e) => setPercent(e.target.value)}
              />
            </label>
            {scheduledHours}
          </>
        ) : panel === 'assign' ? (
          <>
            <label>
              {ui('Team member')}
              <select value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">{ui('Enter a name')}</option>
                {team.map((p) => (
                  <option key={p.memberId} value={p.memberId}>
                    {p.name} · {p.role}
                  </option>
                ))}
              </select>
            </label>
            {!who && (
              <>
                <label>
                  {ui('Name')}
                  <input
                    value={name}
                    maxLength={80}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  {ui('Station or role')}
                  <input
                    value={role}
                    maxLength={60}
                    onChange={(e) => setRole(e.target.value)}
                  />
                </label>
              </>
            )}
            {scheduledHours}
            <p>
              {ui(
                'Assigning someone changes this day’s plan. Ask them to confirm separately.',
              )}
            </p>
          </>
        ) : panel === 'prep' ? (
          <>
            {items.map((item, index) => (
              <fieldset key={index}>
                <legend>
                  {ui('Item')} {index + 1}
                </legend>
                {(['name', 'quantity', 'unit'] as const).map((k) => (
                  <label key={k}>
                    {k === 'name'
                      ? ui('Item name')
                      : k === 'unit'
                        ? ui('Unit')
                        : ui('Quantity')}
                    <input
                      maxLength={k === 'name' ? 120 : 24}
                      inputMode={k === 'quantity' ? 'decimal' : 'text'}
                      value={item[k]}
                      onChange={(e) =>
                        setItems(
                          items.map((line, i) =>
                            i === index
                              ? { ...line, [k]: e.target.value }
                              : line,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
                <Button
                  small
                  kind="ghost"
                  onClick={() => setItems(items.filter((_, i) => i !== index))}
                >
                  {ui('Remove item')}
                </Button>
              </fieldset>
            ))}
            <Button
              kind="secondary"
              disabled={items.length >= 200}
              onClick={() =>
                setItems([
                  ...items,
                  { name: '', unit: 'portions', quantity: '' },
                ])
              }
            >
              {ui('Add prep item')}
            </Button>
            {dayPlan.customPrep && (
              <Button
                kind="ghost"
                disabled={busy || changed}
                onClick={() => void save(true)}
              >
                {ui('Use forecast instead')}
              </Button>
            )}
          </>
        ) : (
          <>
            <p>
              {ui(
                'Publish this list for this outlet on this device. For another kitchen device, transfer a copy using the prep file.',
              )}
            </p>
            {lines.map((l, i) => (
              <div className="plan-person" key={i}>
                <span>{l.name}</span>
                <strong>
                  {l.quantity} {l.unit}
                </strong>
              </div>
            ))}
          </>
        )}
        {(error || changed) && (
          <p role="alert">
            {changed
              ? ui('This plan changed. Close and review the latest version.')
              : error}
          </p>
        )}
        <Button disabled={busy || changed} onClick={() => void save()}>
          {panel === 'assign'
            ? ui('Save assignment')
            : panel === 'forecast'
              ? ui('Save forecast')
              : panel === 'prep'
                ? ui('Save prep')
                : ui('Publish prep')}
        </Button>
      </div>
    </Modal>
  );
}
