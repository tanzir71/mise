import { useEffect, useState, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { Modal } from '@mise/ui/Modal.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import {
  guestBook,
  guestSends,
  guestProgress,
  guestKey,
  matchGuest,
  maskedGuestPhone,
  outreach,
  personalMessage,
  type Guest,
  type GuestCampaign,
  type GuestFilter,
  type GuestChoice,
} from '@mise/core/guests';
import { normalisePhone } from '@mise/core/phone';
import type { Customer, SetupSnapshot } from '@mise/core/models';
import { guestStore, currentManager } from './data/guest-review';
import { HandOff } from './HandOff';
import { db } from './data/db';
import { errorText } from './khata-data';
import './guests.css';

const cards = [
  ['regular', 'Regulars', '3 or more orders'],
  ['new', 'New this week', 'First order in 7 days'],
  ['drifting', 'Drifting away', 'No order in 30+ days'],
  ['unreachable', 'No contact yet', 'No phone on file'],
] as const;
const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => Array.from(s)[0])
    .join('')
    .toUpperCase();
const contactTitle = (g: Guest) =>
  g.profile ? 'Review contact' : g.phone ? 'Save contact' : 'Add phone';
const timeSince = (days: number) =>
  days ? (days === 1 ? 'yesterday' : days + ' days ago') : 'today';
const channelNames: Record<string, string> = {
  phone: 'Phone',
  walk_in: 'Walk-in',
  table: 'Table',
  paste: 'Pasted order',
  other: 'Other',
  foodpanda: 'foodpanda',
  pathao: 'Pathao',
  counter: 'Counter',
  link: 'Shop link',
  whatsapp: 'WhatsApp',
  messenger: 'Messenger',
};

export default function Guests({ setup }: { setup: SetupSnapshot }) {
  const { outlet, business } = setup,
    scope = guestKey(business.id, outlet.id);
  const [now, setNow] = useState(Date.now),
    [filter, select] = useState<GuestFilter>('all'),
    [query, search] = useState(''),
    [limit, more] = useState(20);
  const [panel, show] = useState<'compose' | 'send' | 'review'>(),
    [guest, view] = useState<Guest>(),
    [status, notice] = useState('');
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(t);
  }, []);
  const snapshot = useLiveQuery(async () => {
    const store = guestStore();
    const [contacts, orders, sales, events, choices, links, campaign] =
      await Promise.all([
        db.customers.where('businessId').equals(business.id).toArray(),
        db.orders.where('outletId').equals(outlet.id).toArray(),
        db.sales.where('outletId').equals(outlet.id).toArray(),
        db.events
          .where('outletId')
          .equals(outlet.id)
          .filter(
            (e) =>
              e.handoffId !== undefined &&
              (e.command === 'handoff.sent' ||
                e.command === 'handoff.undo-sent'),
          )
          .toArray(),
        store.preferences.where('outletId').equals(outlet.id).toArray(),
        store.links.where('outletId').equals(outlet.id).toArray(),
        store.campaigns.get(scope),
      ]);
    return {
      contacts,
      campaign,
      confirmed: guestSends(events, outlet.id),
      guests: guestBook(
        setup,
        contacts,
        orders,
        sales,
        events,
        Date.now(),
        choices,
        links,
      ),
      scope,
    };
  }, [scope, now]);
  if (!snapshot || snapshot.scope !== scope)
    return <p aria-busy="true">Opening guests…</p>;
  const { guests, contacts, campaign } = snapshot;
  const filtered = guests.filter((g) => matchGuest(g, filter, query));
  const drift = guests.filter((g) => g.drifting),
    eligible = drift.filter(
      (g) => outreach(g, now, outlet.timezone) === 'Ready',
    );
  const review = drift.filter((g) =>
    ['Ask at next visit', 'Check permission'].includes(
      outreach(g, now, outlet.timezone),
    ),
  );
  const open = campaign
    ? guestProgress(campaign, guests, now, outlet.timezone, snapshot.confirmed)
    : null;
  const choose = (value: GuestFilter) => {
    select(value);
    more(20);
    search('');
  };
  const reset = () => {
    show(undefined);
    view(undefined);
    setNow(Date.now());
  };
  const profile = (g: Guest) => {
    notice('');
    view(g);
    show('review');
  };
  const joined = guests.filter((g) => g.channels.length > 1),
    known = guests.filter((g) => g.phone);
  return (
    <div className="guest-page">
      <header className="app-page-heading">
        <div>
          <h1>Guests</h1>
          <p>
            {guests.length} guest groups · {joined.length} across channels
          </p>
        </div>
        <label className="guest-search">
          <MiseIcon name="search" size={17} />
          <input
            type="search"
            placeholder="Search name, last 4 digits or table"
            aria-label="Search guests"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              more(20);
            }}
          />
        </label>
      </header>
      {status && <p role="status">{status}</p>}
      <div className="guest-metrics" role="group" aria-label="Guest groups">
        {cards.map(([id, label, detail]) => (
          <button
            type="button"
            key={id}
            aria-pressed={filter === id}
            onClick={() => choose(filter === id ? 'all' : id)}
          >
            <span>{label}</span>
            <strong>
              {guests.filter((g) => matchGuest(g, id, '')).length}
            </strong>
            <small>{detail}</small>
          </button>
        ))}
      </div>
      <div className="guest-layout">
        <Card className="guest-knowing">
          <h2>Knowing who’s who</h2>
          <p>
            One number brings orders together across channels. A shared number
            can cover a household.
          </p>
          <div className="guest-sources">
            <div>
              <h3>Phone numbers</h3>
              <div className="guest-track">
                <i
                  style={{
                    width:
                      (guests.length
                        ? (known.length * 100) / guests.length
                        : 0) + '%',
                  }}
                />
              </div>
              <p>
                {known.length} known · {guests.length - known.length} without a
                number
              </p>
            </div>
            <div>
              <h3>Across channels</h3>
              <p>
                {joined.length
                  ? joined.length +
                    ' linked by a number or saved contact. Open a name to check the order sources.'
                  : 'Mise uses exact phone numbers and saved contacts. Similar names stay separate.'}
              </p>
            </div>
            <div>
              <h3>Ask at next visit</h3>
              <p>
                {guests.filter((g) => g.ask).length} waiting for contact
                details. Ask before saving a number or sending offers.
              </p>
            </div>
          </div>
        </Card>
        <Card className="guest-bring">
          <h2>
            Bring back {drift.length} {drift.length === 1 ? 'guest' : 'guests'}
          </h2>
          <p>
            Review one chat at a time. Only guests who agreed to offers can
            receive one.
          </p>
          {(
            [
              ['WhatsApp ready', eligible.length],
              ['Check contact or ask later', review.length],
              [
                'Opted out or recently sent',
                drift.length - review.length - eligible.length,
              ],
            ] as const
          ).map(([label, count]) => (
            <div className="guest-meter" key={label}>
              <span>{label}</span>
              <span className="guest-track">
                <i
                  style={{
                    width:
                      (drift.length ? (count * 100) / drift.length : 0) + '%',
                  }}
                />
              </span>
              <strong>{count}</strong>
            </div>
          ))}
          {open && campaign && (
            <>
              <p>
                {open.sent} of {campaign.recipientIds.length} sent ·{' '}
                {open.remaining} ready
              </p>
              <Button onClick={() => show('send')}>
                {open.next ? 'Continue messages' : 'Review progress'}
              </Button>
            </>
          )}
          {(!open || !open.next) && (
            <Button disabled={!eligible.length} onClick={() => show('compose')}>
              <MiseIcon name="send" size={16} />
              Prepare message
            </Button>
          )}
          {!eligible.length && (
            <p>Review a drifting guest’s contact to record their choice.</p>
          )}
        </Card>
        <section className="guest-results">
          <header>
            <h2>
              {filter === 'all'
                ? 'Recent guests'
                : cards.find(([id]) => id === filter)?.[1]}{' '}
              · {filtered.length}
            </h2>
            {(filter !== 'all' || query) && (
              <Button small kind="ghost" onClick={() => choose('all')}>
                Show all
              </Button>
            )}
          </header>
          <Card className="guest-list">
            {filtered.slice(0, limit).map((g) => (
              <button type="button" key={g.key} onClick={() => profile(g)}>
                <span className="guest-avatar" aria-hidden="true">
                  {initials(g.name)}
                </span>
                <span>
                  <strong>{g.name}</strong>
                  <small>
                    {g.visits.length}{' '}
                    {g.visits.length === 1 ? 'order' : 'orders'} ·{' '}
                    {timeSince(g.days)}
                  </small>
                  <small>
                    {g.phone ? maskedGuestPhone(g.phone) + ' · ' : ''}
                    {g.channels.map((c) => channelNames[c] ?? c).join(', ')}
                  </small>
                </span>
                <span className={g.drifting ? 'guest-risk' : ''}>
                  {g.permission === 'stop'
                    ? 'Opted out'
                    : g.ask
                      ? 'Ask at next visit'
                      : g.drifting
                        ? 'Drifting'
                        : g.regular
                          ? 'Regular'
                          : g.recent
                            ? 'New'
                            : 'Review'}
                </span>
              </button>
            ))}
            {!filtered.length && (
              <p>
                {guests.length
                  ? 'No guest matches that search or group.'
                  : 'Guests appear here after the first order or customer sale.'}
              </p>
            )}
            {filtered.length > limit && (
              <Button kind="secondary" onClick={() => more(limit + 20)}>
                Show more
              </Button>
            )}
          </Card>
        </section>
      </div>
      {panel === 'review' && guest && (
        <GuestContact
          setup={setup}
          guest={guest}
          contacts={contacts}
          close={reset}
          complete={() => {
            reset();
            notice('Contact choice saved.');
          }}
        />
      )}
      {panel === 'compose' && (
        <CreateList
          setup={setup}
          recipients={eligible}
          previous={campaign}
          close={reset}
          sent={() => show('send')}
        />
      )}
      {panel === 'send' && campaign && (
        <SendList
          key={campaign.startedAt}
          list={campaign}
          groups={guests}
          confirmed={snapshot.confirmed}
          now={now}
          close={reset}
          setup={setup}
        />
      )}
    </div>
  );
}
function GuestContact({
  setup,
  guest: g,
  contacts,
  close,
  complete,
}: {
  setup: SetupSnapshot;
  guest: Guest;
  contacts: Customer[];
  close: () => void;
  complete: () => void;
}) {
  const [phone, change] = useState(g.phone ?? ''),
    [name, rename] = useState(g.name),
    [choice, select] = useState<GuestChoice['choice']>(g.permission),
    [consent, confirm] = useState(false);
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    lock = useRef(false);
  const exact = normalisePhone(phone, setup.business.marketCode);
  const match = exact
    ? contacts.find((c) => c.phone === exact && c.id !== g.profile?.id)
    : undefined;
  async function save() {
    if (lock.current || !consent) return;
    lock.current = true;
    wait(true);
    fail('');
    try {
      await guestStore().contact(db, setup, g, {
        phone,
        name,
        choice,
        matched: match?.id,
      });
      complete();
    } catch (e) {
      fail(errorText(e));
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  return (
    <Modal
      open
      title={contactTitle(g)}
      variant="sheet"
      closeLabel="Close guest"
      onClose={() => {
        if (!lock.current) close();
      }}
    >
      <div className="guest-form">
        <h3>{g.name}</h3>
        <p>
          {g.visits.length} {g.visits.length === 1 ? 'order' : 'orders'} · Last
          order {timeSince(g.days)}
        </p>
        <p>{g.channels.map((c) => channelNames[c] ?? c).join(' · ')}</p>
        {g.alias.length > 1 && (
          <p>Names on these orders · {g.alias.join(', ')}</p>
        )}
        {!g.profile && (
          <label>
            Guest name
            <input
              maxLength={80}
              value={name}
              onChange={(e) => {
                rename(e.target.value);
                confirm(false);
              }}
            />
          </label>
        )}
        <label>
          Phone number
          <input
            type="tel"
            value={phone}
            readOnly={!!g.phone}
            placeholder="Enter a complete number"
            onChange={(e) => {
              change(e.target.value);
              confirm(false);
              select('ask');
            }}
          />
        </label>
        {match && (
          <p role="status">
            This number belongs to {match.name}. Saving will group this visit
            with that contact. Check the person and their current permission
            first.
          </p>
        )}
        <label>
          Offers
          <select
            value={choice}
            onChange={(e) => {
              select(e.target.value as GuestChoice['choice']);
              confirm(false);
            }}
          >
            <option value="ask">Ask first</option>
            <option value="allowed">Guest agreed to offers</option>
            <option value="stop">No offers</option>
          </select>
        </label>
        <p>
          If a household shares a number, use a name and permission that the
          guest confirmed. A change of number needs a fresh review.
        </p>
        <label className="guest-check">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => confirm(e.target.checked)}
          />
          {match
            ? 'I checked this match and the guest’s current choice.'
            : choice === 'allowed'
              ? 'The guest agreed to save this number and receive offers.'
              : 'I checked the number and the guest’s preference.'}
        </label>
        <Button disabled={busy || !consent} onClick={() => void save()}>
          Save contact choice
        </Button>
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

const en =
  'We’d love to see you again. Reply here if we can help with your next order.';
const bn = 'আবার আপনার অর্ডার পেলে ভালো লাগবে। কিছু লাগলে আমাদের জানাবেন।';
function CreateList({
  setup,
  recipients,
  previous,
  close,
  sent,
}: {
  setup: SetupSnapshot;
  recipients: Guest[];
  previous?: GuestCampaign;
  close: () => void;
  sent: () => void;
}) {
  const [text, edit] = useState(
      setup.business.languages.includes('bn') ? bn + '\n\n' + en : en,
    ),
    [personalise, custom] = useState(false);
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    lock = useRef(false);
  const [reviewedPhones] = useState(() => recipients.map((g) => g.phone!));
  const [snapshot] = useState(() => recipients.map((g) => g.profile!.id));
  async function start() {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    fail('');
    try {
      const { business, outlet } = await currentManager(db, setup);
      if (
        recipients.some((g, i) => g.phone !== reviewedPhones[i]) ||
        JSON.stringify(snapshot) !==
          JSON.stringify(recipients.map((g) => g.profile!.id))
      )
        throw Error('The recipient list changed. Reopen the message.');
      for (const g of recipients) personalMessage(text, g.name, personalise);
      await guestStore().writeCampaign(setup, previous, {
        id: guestKey(business.id, outlet.id),
        startedAt: Date.now(),
        businessId: business.id,
        outletId: outlet.id,
        text: text.trim(),
        revision: 0,
        personalise,
        recipientIds: snapshot,
        reviewedPhones,
        skipped: [],
      });
      sent();
    } catch (e) {
      fail(errorText(e));
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  return (
    <Modal
      open
      variant="sheet"
      title={
        'Prepare for ' +
        snapshot.length +
        (snapshot.length === 1 ? ' guest' : ' guests')
      }
      closeLabel="Close message list"
      onClose={() => {
        if (!lock.current) close();
      }}
    >
      <div className="guest-form">
        <p>
          Review each chat before sending. You can return to this saved list on
          this device.
        </p>
        <label>
          Message
          <textarea
            value={text}
            maxLength={personalise ? 518 : 600}
            rows={5}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        <div className="guest-languages">
          {[
            ['English', en],
            ['বাংলা', bn],
            ['বাংলা + English', bn + '\n\n' + en],
          ].map(([title, value]) => (
            <button
              type="button"
              key={title}
              onClick={() => edit(value)}
              aria-pressed={text === value}
            >
              {title}
            </button>
          ))}
        </div>
        <label className="guest-check">
          <input
            type="checkbox"
            checked={personalise}
            onChange={(e) => custom(e.target.checked)}
          />
          Add their name
        </label>
        <p>WhatsApp · {snapshot.length} ready</p>
        <p>
          Send between 9 am and 10 pm, up to 15 guests a day and once per guest
          every 14 days.
        </p>
        {previous && (
          <p>
            This will replace the previous queue. Confirmed messages stay in
            history.
          </p>
        )}
        <Button
          disabled={busy || !text.trim() || !snapshot.length}
          onClick={() => void start()}
        >
          Review first guest
        </Button>
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

function SendList({
  setup,
  list,
  groups,
  confirmed,
  now,
  close,
}: {
  confirmed: Map<string, number>;
  setup: SetupSnapshot;
  list: GuestCampaign;
  groups: Guest[];
  now: number;
  close: () => void;
}) {
  const [error, fail] = useState(''),
    [busy, wait] = useState(false),
    lock = useRef(false);
  const progress = guestProgress(
      list,
      groups,
      now,
      setup.outlet.timezone,
      confirmed,
    ),
    { next } = progress;
  async function skip(id?: string) {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    fail('');
    try {
      const live = await currentManager(db, setup);
      await guestStore().writeCampaign(live, list, {
        ...list,
        skipped: id ? [...list.skipped, id] : [],
      });
    } catch (e) {
      fail(errorText(e));
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  const guest = next?.guest;
  return (
    <Modal
      open
      title={
        'Send to ' +
        list.recipientIds.length +
        (list.recipientIds.length === 1 ? ' guest' : ' guests')
      }
      variant="sheet"
      closeLabel="Close win-back"
      onClose={() => {
        if (!lock.current) close();
      }}
    >
      <div className="guest-form">
        <div role="status">
          {progress.sent} of {list.recipientIds.length} sent ·{' '}
          {list.skipped.length} skipped
        </div>
        <span className="guest-track">
          <i
            style={{
              width: (100 * progress.sent) / list.recipientIds.length + '%',
            }}
          />
        </span>
        {progress.hold && guest ? (
          <p>{progress.hold}</p>
        ) : guest?.profile && guest.phone ? (
          <>
            <h3>Next · {guest.name}</h3>
            <p>WhatsApp · {maskedGuestPhone(guest.phone)}</p>
            <HandOff
              key={guest.profile.id + guest.phone}
              draft={{
                source: { kind: 'customer', id: guest.profile.id },
                purpose: 'win-back',
                target: 'whatsapp',
                phone: guest.phone,
                part: 1,
                parts: 1,
                text: personalMessage(list.text, guest.name, list.personalise),
                template: 'guest-list/' + list.startedAt,
              }}
              onSkip={() => void skip(guest.profile!.id)}
              onComplete={() => {
                fail('');
              }}
            />
          </>
        ) : (
          <>
            <h3>No more guests ready</h3>
            <p>
              Recent visits, changed contacts and withdrawn permissions stay out
              of the queue.
            </p>
          </>
        )}
        {list.skipped.length > 0 && (
          <Button disabled={busy} kind="secondary" onClick={() => void skip()}>
            Review skipped guests
          </Button>
        )}
        {error && <p role="alert">{error}</p>}
        <p>
          Copying or opening a chat keeps the message pending. Tap “I sent it”
          only after you send it. You can stop and come back here.
        </p>
        <Button kind="secondary" disabled={busy} onClick={close}>
          Save and close
        </Button>
      </div>
    </Modal>
  );
}
