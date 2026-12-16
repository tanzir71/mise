import Dexie, { type Table } from 'dexie';
import { normalisePhone } from '@mise/core/phone';
import type { SetupSnapshot } from '@mise/core/models';
import {
  guestKey,
  guestTags,
  personalMessage,
  type Guest,
  type GuestChoice,
  type GuestLink,
  type GuestCampaign,
} from '@mise/core/guests';
import type { MiseDatabase } from './db';

const scopeChanged = () =>
  Error('This outlet or guest changed. Open Guests again.');
export async function currentManager(db: MiseDatabase, setup: SetupSnapshot) {
  const live = await db.setup();
  if (
    !live ||
    live.outlet.id !== setup.outlet.id ||
    live.business.id !== setup.business.id ||
    live.owner.id !== setup.owner.id ||
    !live.owner.active ||
    !['owner', 'manager'].includes(live.owner.role) ||
    (live.owner.role === 'manager' &&
      !live.owner.outletIds.includes(live.outlet.id))
  )
    throw scopeChanged();
  return live;
}
export class GuestStore extends Dexie {
  preferences!: Table<GuestChoice, string>;
  links!: Table<GuestLink, string>;
  campaigns!: Table<GuestCampaign, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({
      preferences: 'key,outletId',
      links: 'visitId,outletId',
      campaigns: 'id',
    });
  }
  async contact(
    db: MiseDatabase,
    setup: SetupSnapshot,
    g: Guest,
    input: {
      name: string;
      phone: string;
      choice: GuestChoice['choice'];
      matched?: string;
    },
  ) {
    const phone = normalisePhone(input.phone, setup.business.marketCode),
      name = input.name.trim();
    if (!name || name.length > 80 || !phone)
      throw Error('Check the name and complete phone number.');
    if (g.phone && phone !== g.phone)
      throw Error('Review a changed number in Customers first.');
    const c = await db.transaction('rw', db.tables, async () => {
      await currentManager(db, setup);
      const rows = await db.customers
        .where('businessId')
        .equals(setup.business.id)
        .toArray();
      const matched = rows.find((c) => c.phone === phone);
      if (matched?.archivedAt !== undefined)
        throw Error(
          'That number belongs to an archived contact. Review the profile first.',
        );
      if (
        matched &&
        matched.id !== g.profile?.id &&
        matched.id !== input.matched
      )
        throw Error('Review the existing contact before joining this number.');
      const current = g.profile
        ? rows.find((c) => c.id === g.profile!.id)
        : matched;
      if (
        g.profile &&
        (!current ||
          current.updatedAt !== g.profile.updatedAt ||
          current.archivedAt !== undefined)
      )
        throw scopeChanged();
      if (current && matched && current.id !== matched.id)
        throw Error(
          'This number belongs to another customer. Review both profiles first.',
        );
      if (!current && input.matched) throw scopeChanged();
      const tags = current?.tags ?? [],
        next = tags.filter(
          (t) =>
            ![guestTags.stop, guestTags.ask].some(
              (x) => x.toLowerCase() === t.trim().toLowerCase(),
            ),
        );
      if (input.choice === 'stop') next.push(guestTags.stop);
      if (
        current &&
        current.phone === phone &&
        JSON.stringify(next) === JSON.stringify(tags)
      )
        return current;
      return db.saveCustomer(
        {
          name: current?.name ?? name,
          nickname: current?.nickname ?? '',
          phone,
          address: current?.address ?? '',
          notes: current?.notes ?? '',
          tags: next,
        },
        current ? { id: current.id } : {},
      );
    });
    const businessId = setup.business.id,
      outletId = setup.outlet.id,
      at = Date.now();
    await this.transaction('rw', this.preferences, this.links, async () => {
      if (!g.profile && !g.phone) {
        for (const visit of g.visits) {
          const existing = await this.links.get(visit.id);
          if (existing && existing.customerId !== c.id) throw scopeChanged();
          await this.links.put({
            visitId: visit.id,
            customerId: c.id,
            at,
            businessId,
            outletId,
          });
        }
      }
      await this.preferences.put({
        key: guestKey(businessId, outletId, c.id),
        profileId: c.id,
        businessId,
        outletId,
        choice: input.choice,
        savedPhone: phone,
        at,
      });
    });
    return c;
  }
  async writeCampaign(
    setup: SetupSnapshot,
    previous: GuestCampaign | undefined,
    record: GuestCampaign,
  ) {
    if (
      !setup.owner.active ||
      !['owner', 'manager'].includes(setup.owner.role) ||
      setup.business.id !== record.businessId ||
      setup.outlet.id !== record.outletId ||
      record.id !== guestKey(record.businessId, record.outletId)
    )
      throw scopeChanged();
    if (
      !record.recipientIds.length ||
      new Set(record.recipientIds).size !== record.recipientIds.length ||
      record.skipped.some((id) => !record.recipientIds.includes(id))
    )
      throw Error('Review the guest list.');
    if (
      record.recipientIds.length !== record.reviewedPhones.length ||
      record.reviewedPhones.some(
        (phone) =>
          !phone || normalisePhone(phone, setup.business.marketCode) !== phone,
      )
    )
      throw Error('Review the guest numbers.');
    personalMessage(record.text, '', record.personalise);
    return this.transaction('rw', this.campaigns, async () => {
      const live = await this.campaigns.get(record.id);
      if (live?.revision !== previous?.revision)
        throw Error('The list changed in another window. Review it again.');
      const next = { ...record, revision: (live?.revision ?? 0) + 1 };
      await this.campaigns.put(next);
      return next;
    });
  }
}
let store: GuestStore | undefined;
export const guestStore = () =>
  (store ??= new GuestStore('mise-guest-review:' + import.meta.env.BASE_URL));
