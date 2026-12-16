import type {
  AuditEvent,
  Customer,
  Order,
  Sale,
  SetupSnapshot,
} from './models';
import { dayKey } from './today';
import { normalisePhone } from './phone';
import { handoffEventSession } from './handoff';
export type GuestFilter =
  'all' | 'regular' | 'new' | 'drifting' | 'unreachable';
export interface GuestVisit {
  at: number;
  id: string;
  name: string;
  channel: string;
  table: string;
  identity?: string;
  phone?: string;
  order?: Order;
}
export interface Guest {
  key: string;
  name: string;
  alias: string[];
  phone?: string;
  profile?: Customer;
  visits: GuestVisit[];
  last: number;
  days: number;
  channels: string[];
  regular: boolean;
  recent: boolean;
  drifting: boolean;
  unreachable: boolean;
  permission: 'allowed' | 'ask' | 'stop';
  sentAt?: number;
  ask: boolean;
}
export const guestTags = { stop: 'No offers', ask: 'Ask next visit' };
const tag = (c: Customer | undefined, label: string) =>
  c?.tags.some((t) => t.trim().toLowerCase() === label.toLowerCase());
export function guestPermission(
  c?: Customer,
  preference?: GuestChoice,
): Guest['permission'] {
  if (tag(c, guestTags.stop) || preference?.choice === 'stop') return 'stop';
  if (
    c?.phone &&
    preference?.profileId === c.id &&
    preference.businessId === c.businessId &&
    preference.choice === 'allowed' &&
    preference.savedPhone === c.phone &&
    preference.at >= c.consent.savedAt
  )
    return 'allowed';
  return 'ask';
}
export function guestAge(at: number, now: number, zone: string) {
  return Math.round(
    (Date.parse(dayKey(now, zone)) - Date.parse(dayKey(at, zone))) / 86400000,
  );
}
export function guestSends(events: AuditEvent[], outletId: string) {
  const reverted = new Set(
    events
      .filter(
        (e) => e.outletId === outletId && e.command === 'handoff.undo-sent',
      )
      .map((e) => e.undoOf),
  );
  const sent = new Map<string, number>();
  for (const event of events) {
    if (
      event.outletId !== outletId ||
      event.command !== 'handoff.sent' ||
      reverted.has(event.id)
    )
      continue;
    const { draft, progress } = handoffEventSession(event);
    if (
      draft.source.kind !== 'customer' ||
      draft.purpose !== 'win-back' ||
      draft.part !== draft.parts ||
      progress.sentAt === undefined
    )
      continue;
    sent.set(
      draft.source.id,
      Math.max(sent.get(draft.source.id) ?? 0, progress.sentAt),
    );
  }
  return sent;
}
export function guestBook(
  setup: SetupSnapshot,
  customers: Customer[],
  orders: Order[],
  sales: Sale[],
  events: AuditEvent[],
  at = Date.now(),
  choices: GuestChoice[] = [],
  links: GuestLink[] = [],
): Guest[] {
  const { outlet, business } = setup;
  const exact = (input?: string) =>
    input
      ? (normalisePhone(input, business.marketCode) ?? undefined)
      : undefined;
  const members = customers.filter((c) => c.businessId === business.id);
  const byId = new Map(members.map((c) => [c.id, c]));
  const byPhone = new Map<string, Customer | null>();
  for (const c of members)
    if (c.phone) byPhone.set(c.phone, byPhone.has(c.phone) ? null : c);
  const sent = guestSends(events, outlet.id);
  const belongs = (row: { outletId: string; businessId: string }) =>
    row.businessId === business.id && row.outletId === outlet.id;
  const savedLinks = new Map(
    links.filter(belongs).map((l) => [l.visitId, l.customerId]),
  );
  const preferences = new Map(
    choices.filter(belongs).map((c) => [c.profileId, c]),
  );
  const groups = new Map<
    string,
    { profile?: Customer; phone?: string; visits: GuestVisit[] }
  >();
  const add = (v: GuestVisit) => {
    if (v.at > at) return;
    const linked = v.identity
      ? byId.get(v.identity)
      : v.phone
        ? undefined
        : byId.get(savedLinks.get(v.id) ?? '');
    if ((v.identity && !linked) || linked?.archivedAt !== undefined) return;
    const raw = exact(v.phone);
    // If a stored profile has changed number, never direct the original guest's history to its new number.
    const changed = linked && raw && linked.phone !== raw;
    const phone = changed ? undefined : (raw ?? linked?.phone);
    const match = phone ? byPhone.get(phone) : undefined;
    if (match?.archivedAt !== undefined) return;
    const ambiguous =
      match === null || !!(linked && match && linked.id !== match.id);
    const profile =
      changed || ambiguous ? undefined : (linked ?? match ?? undefined);
    const safe = ambiguous ? undefined : phone;
    const key = safe
      ? 'tel/' + safe
      : profile
        ? 'customer/' + profile.id
        : 'visit/' + v.id;
    const current = groups.get(key) ?? {
      profile,
      phone: safe,
      visits: [] as GuestVisit[],
    };
    current.visits.push(v);
    groups.set(key, current);
  };
  const seen = new Set<string>();
  for (const o of orders) {
    if (o.outletId !== outlet.id || seen.has(o.id)) continue;
    seen.add(o.id);
    if (['cancelled', 'returned', 'returning'].includes(o.status)) continue;
    add({
      id: o.id,
      name: o.customer.name,
      at: o.createdAt,
      table: o.table,
      channel: o.source,
      identity: o.customer.id,
      phone: o.customer.phone,
      order: o,
    });
  }
  for (const sale of sales) {
    if (
      sale.outletId !== outlet.id ||
      sale.voidedAt !== undefined ||
      sale.orderId ||
      !sale.customerId ||
      seen.has(sale.id)
    )
      continue;
    seen.add(sale.id);
    add({
      id: sale.id,
      at: sale.createdAt,
      name: byId.get(sale.customerId)?.name ?? '',
      identity: sale.customerId,
      channel: 'counter',
      table: '',
    });
  }
  const guests: Guest[] = [];
  for (const [key, { profile, phone, visits }] of groups) {
    visits.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
    const alias = [
      ...new Set(
        visits
          .map((v) => v.name.trim())
          .filter((n) => n && !/^walk[- ]in$|^customer$/i.test(n)),
      ),
    ];
    const last = visits[0].at,
      days = guestAge(last, at, outlet.timezone);
    const name =
      profile?.nickname ||
      profile?.name ||
      alias[0] ||
      (visits[0].table ? 'Guest at table ' + visits[0].table : 'Walk-in guest');
    const permission = guestPermission(
      profile,
      profile ? preferences.get(profile.id) : undefined,
    );
    guests.push({
      key,
      profile,
      name,
      alias,
      phone,
      visits,
      last,
      days,
      channels: [...new Set(visits.map((v) => v.channel))],
      regular: visits.length >= 3,
      recent: guestAge(visits[visits.length - 1].at, at, outlet.timezone) < 7,
      drifting: days >= 30,
      unreachable: !phone,
      permission,
      ask: permission !== 'stop' && (!phone || !!tag(profile, guestTags.ask)),
      sentAt: profile ? sent.get(profile.id) : undefined,
    });
  }
  return guests.sort((a, b) => b.last - a.last || a.key.localeCompare(b.key));
}
export function matchGuest(g: Guest, filter: GuestFilter, query: string) {
  const term = query.trim().toLowerCase();
  return (
    (filter === 'all' || (filter === 'new' ? g.recent : g[filter])) &&
    (!term ||
      [
        g.name,
        ...g.alias,
        ...g.visits.map((v) => v.table),
        g.phone?.slice(-4) ?? '',
      ].some((v) => v.toLowerCase().includes(term)))
  );
}
export function maskedGuestPhone(phone: string) {
  return (
    phone.slice(0, Math.min(6, phone.length - 4)) + '••••' + phone.slice(-2)
  );
}
export type GuestChoice = {
  key: string;
  profileId: string;
  businessId: string;
  outletId: string;
  choice: 'allowed' | 'stop' | 'ask';
  savedPhone?: string;
  at: number;
};
export type GuestLink = {
  outletId: string;
  businessId: string;
  visitId: string;
  customerId: string;
  at: number;
};
export type GuestCampaign = {
  id: string;
  businessId: string;
  outletId: string;
  startedAt: number;
  revision: number;
  text: string;
  personalise: boolean;
  recipientIds: string[];
  reviewedPhones: string[];
  skipped: string[];
};
export const guestKey = (
  business: string,
  outlet: string,
  ...parts: string[]
) => JSON.stringify([business, outlet, ...parts]);
export function personalMessage(
  text: string,
  name: string,
  personalise: boolean,
) {
  const base = text.trim();
  const message = personalise ? name.trim() + ', ' + base : base;
  if (personalise && base.length > 518)
    throw Error(
      'Use up to 518 characters to leave room for each guest’s name.',
    );
  if (!base || message.length > 600)
    throw Error(
      'Write a message up to 600 characters, including the guest’s name.',
    );
  return message;
}
export function outreach(guest: Guest, now: number, timezone: string) {
  if (guest.permission === 'stop') return 'Opted out';
  if (!guest.drifting) return 'Visited recently';
  if (!guest.phone || guest.ask) return 'Ask at next visit';
  if (!guest.profile || guest.permission !== 'allowed')
    return 'Check permission';
  if (guest.sentAt !== undefined && guestAge(guest.sentAt, now, timezone) < 14)
    return 'Sent recently';
  return 'Ready';
}
export function guestProgress(
  list: GuestCampaign,
  groups: Guest[],
  now: number,
  timezone: string,
  confirmed?: Map<string, number>,
) {
  const current = new Map(
    groups.filter((g) => g.profile).map((g) => [g.profile!.id, g]),
  );
  const rows = list.recipientIds.map((id, index) => {
    const guest = current.get(id);
    const sentAt = confirmed?.get(id) ?? guest?.sentAt;
    const status =
      sentAt !== undefined && sentAt >= list.startedAt
        ? 'Sent'
        : list.skipped.includes(id)
          ? 'Skipped'
          : guest?.phone && guest.phone === list.reviewedPhones[index]
            ? outreach(guest, now, timezone)
            : 'Contact changed';
    return { id, guest, status };
  });
  const used = confirmed
    ? [...confirmed.values()].filter((at) => guestAge(at, now, timezone) === 0)
        .length
    : groups.reduce(
        (sum, g) =>
          sum +
          (g.sentAt !== undefined && guestAge(g.sentAt, now, timezone) === 0
            ? 1
            : 0),
        0,
      );
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now),
  );
  const hold =
    used >= 15
      ? 'Today’s 15 guest reminders are complete.'
      : hour < 9 || hour >= 22
        ? 'Quiet hours · resume between 9 am and 10 pm.'
        : '';
  return {
    rows,
    hold,
    remaining: rows.filter((r) => r.status === 'Ready').length,
    sent: rows.filter((r) => r.status === 'Sent').length,
    next: rows.find((r) => r.status === 'Ready'),
  };
}
