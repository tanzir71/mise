import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { afterEach, test, expect } from 'vitest';
import {
  guestAge,
  guestBook,
  guestPermission,
  outreach,
  guestKey,
  guestProgress,
  matchGuest,
  guestSends,
  personalMessage,
  type GuestCampaign,
} from '../packages/core/guests';
import { GuestStore } from '../apps/web/src/data/guest-review';
import { MiseDatabase } from '../apps/web/src/data/db';
import { orderFixture } from './order-fixture';
import type { Customer, Order } from '../packages/core/models';
const { order, context, input } = orderFixture('restaurant'),
  { setup } = context;
const day = 86400000,
  at = Date.parse('2026-11-20T08:00:00Z'),
  zone = 'Asia/Dhaka';
const buyer: Customer = {
  id: 'contact',
  businessId: setup.business.id,
  name: 'Rina',
  nickname: '',
  phone: '+8801711222482',
  notes: '',
  address: '',
  tags: [],
  consent: { savedAt: 1, source: 'manual' },
  createdAt: 1,
  updatedAt: 1,
};
const purchase = (id: string, age: number, phone?: string): Order => ({
  ...order,
  id,
  customer: { name: 'Rina', phone },
  createdAt: at - age * day,
  status: 'delivered',
});
const stores: Array<MiseDatabase | GuestStore> = [];
afterEach(async () => {
  await Promise.all(stores.splice(0).map((s) => s.delete()));
});
test('joins exact phone numbers across channels and never joins names or table numbers', () => {
  const a = purchase('a', 35, '01711222482'),
    b = { ...purchase('b', 30, buyer.phone), source: 'paste' as const },
    c = { ...purchase('c', 40, buyer.phone), source: 'walk_in' as const };
  const data = guestBook(
    setup,
    [buyer],
    [
      a,
      b,
      c,
      { ...a },
      { ...a, id: 'wrong', outletId: 'outside' },
      purchase('d', 0),
      purchase('e', 0),
      { ...a, id: 'returned', status: 'returned' },
      { ...c, id: 'cancel', status: 'cancelled' },
    ],
    [],
    [],
    at,
  );
  expect(data).toHaveLength(3);
  const regular = data.find((g) => g.regular)!;
  expect(regular.visits).toHaveLength(3);
  expect(regular).toMatchObject({
    phone: buyer.phone,
    days: 30,
    permission: 'ask',
    drifting: true,
    unreachable: false,
    channels: ['paste', 'phone', 'walk_in'],
  });
  expect(data.filter((g) => g.unreachable && g.ask && g.recent)).toHaveLength(
    2,
  );
  expect(matchGuest(regular, 'regular', '2482')).toBe(true);
  expect(matchGuest(regular, 'new', 'Rina')).toBe(false);
});
test('uses the outlet date for seven and thirty day boundaries including midnight', () => {
  const start = Date.parse('2026-11-15T17:59:59Z');
  expect(guestAge(start, start + 1000, zone)).toBe(1);
  expect(guestBook(setup, [], [purchase('a', 6)], [], [], at)[0].recent).toBe(
    true,
  );
  expect(guestBook(setup, [], [purchase('a', 7)], [], [], at)[0].recent).toBe(
    false,
  );
  expect(
    guestBook(setup, [], [purchase('a', 29)], [], [], at)[0].drifting,
  ).toBe(false);
});
test('excludes archived profiles and blocks reassigned numbers and withdrawn offers', () => {
  const original = {
    ...purchase('a', 32, buyer.phone),
    customer: { name: 'Rina', id: buyer.id, phone: buyer.phone },
  };
  const choice = {
    profileId: buyer.id,
    key: 'k',
    savedPhone: buyer.phone,
    outletId: setup.outlet.id,
    businessId: setup.business.id,
    choice: 'allowed' as const,
    at,
  };
  expect(
    guestBook(setup, [{ ...buyer, archivedAt: at }], [original], [], [], at),
  ).toHaveLength(0);
  const changed = guestBook(
    setup,
    [{ ...buyer, phone: '+8801711222483' }],
    [original],
    [],
    [],
    at,
    [choice],
  );
  expect(changed[0].phone).toBeUndefined();
  expect(changed[0].permission).toBe('ask');
  expect(guestPermission({ ...buyer, tags: ['No offers'] }, choice)).toBe(
    'stop',
  );
  expect(
    guestPermission(
      { ...buyer, consent: { savedAt: at + 1, source: 'manual' } },
      choice,
    ),
  ).toBe('ask');
  expect(
    guestBook(setup, [buyer], [original], [], [], at, [
      { ...choice, outletId: 'elsewhere' },
    ])[0].permission,
  ).toBe('ask');
});
test('saves a reviewed profile, checks the actual opt-in and never counts Copy or an undone send', async () => {
  const db = new MiseDatabase('customers-' + randomUUID()),
    store = new GuestStore('outreach-' + randomUUID());
  stores.push(db, store);
  await db.saveSetup({
    name: 'Lunch',
    phone: '01712345482',
    marketCode: 'BD',
    businessType: 'restaurant',
  });
  const live = (await db.setup())!,
    visit = await db.saveOrder({ ...input, name: 'Rina', phone: '' });
  const later = Date.now() + 32 * day;
  const load = async () =>
    guestBook(
      live,
      await db.customers.toArray(),
      [visit],
      [],
      await db.events.toArray(),
      later,
      await store.preferences.toArray(),
      await store.links.toArray(),
    );
  const [g] = await load();
  expect(g.ask).toBe(true);
  const c = await store.contact(db, live, g, {
    phone: '01711222482',
    name: g.name,
    choice: 'allowed',
  });
  const [saved] = await load();
  expect(saved.profile?.id).toBe(c.id);
  expect(outreach(saved, later, zone)).toBe('Ready');
  expect((await db.orders.get(visit.id))!.customer.phone).toBeUndefined();
  const msg = await db.prepareHandoff({
    source: { kind: 'customer', id: c.id },
    purpose: 'win-back',
    text: 'Hello',
    phone: c.phone,
    target: 'whatsapp',
    part: 1,
    parts: 1,
  });
  const copy = await db.changeHandoff(msg.id, msg.progress.revision, {
    type: 'copy',
  });
  const sent = async () =>
    guestSends(await db.events.toArray(), live.outlet.id);
  expect((await sent()).size).toBe(0);
  const marked = await db.changeHandoff(msg.id, copy.progress.revision, {
    type: 'sent',
  });
  expect((await sent()).get(c.id)).toBe(marked.progress.sentAt);
  await db.changeHandoff(msg.id, marked.progress.revision, {
    type: 'undo-sent',
  });
  expect((await sent()).size).toBe(0);
  await store.contact(db, live, saved, {
    phone: c.phone!,
    name: c.name,
    choice: 'stop',
  });
  expect((await load())[0].permission).toBe('stop');
});
test('resumes the reviewed list, blocks stale changes and respects the 14-day gap and quiet hours', async () => {
  const store = new GuestStore('list-' + randomUUID());
  stores.push(store);
  const id = guestKey(setup.business.id, setup.outlet.id),
    campaign: GuestCampaign = {
      id,
      businessId: setup.business.id,
      outletId: setup.outlet.id,
      revision: 0,
      startedAt: at,
      text: 'Welcome back',
      personalise: false,
      recipientIds: [buyer.id],
      reviewedPhones: [buyer.phone!],
      skipped: [],
    };
  const g = {
    ...guestBook(
      setup,
      [buyer],
      [purchase('a', 38, buyer.phone)],
      [],
      [],
      at,
    )[0],
    permission: 'allowed' as const,
  };
  const current = await store.writeCampaign(setup, undefined, campaign);
  expect(guestProgress(current, [g], at, zone).next?.id).toBe(buyer.id);
  expect(
    guestProgress(current, [{ ...g, phone: '+8801711222483' }], at, zone).next,
  ).toBeUndefined();
  const sentToday = new Map(
    Array.from({ length: 15 }, (_, i) => [String(i), at] as const),
  );
  expect(guestProgress(current, [g], at, zone, sentToday).hold).toContain(
    '15 guest',
  );
  expect(() => personalMessage('x'.repeat(519), 'Ri', true)).toThrow('518');
  expect(personalMessage('x'.repeat(518), 'R'.repeat(80), true)).toHaveLength(
    600,
  );
  expect(guestProgress(current, [g], at + 9 * 3600000, zone).hold).toContain(
    'Quiet hours',
  );
  expect(
    guestProgress(current, [{ ...g, sentAt: at - 13 * day }], at, zone).next,
  ).toBeUndefined();
  expect(guestProgress(current, [{ ...g, sentAt: at }], at, zone).sent).toBe(1);
  await store.writeCampaign(setup, current, {
    ...current,
    skipped: [buyer.id],
  });
  await expect(store.writeCampaign(setup, current, current)).rejects.toThrow(
    'changed',
  );
  const restored = (await store.campaigns.get(id))!;
  expect(guestProgress(restored, [g], at, zone).next).toBeUndefined();
  expect(personalMessage('Hello', 'Asha', true)).toBe('Asha, Hello');
  expect(() => personalMessage('x'.repeat(600), 'Asha', true)).toThrow();
});
