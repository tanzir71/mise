import Dexie, { type Table } from 'dexie';
import {
  checkPrep,
  forecast,
  planKey,
  readPrepSheet,
  type PlanRecord,
  type PrepLine,
  type PrepSheet,
} from '@mise/core/plan';
import type { SetupSnapshot } from '@mise/core/models';

export const freshPlan = (setup: SetupSnapshot, day: string): PlanRecord => ({
  id: planKey(setup.business.id, setup.outlet.id, day),
  businessId: setup.business.id,
  outletId: setup.outlet.id,
  day,
  assignments: [],
  events: [],
  capacity: 6,
  revision: 0,
});
type KitchenCopy = PrepSheet & { id: string; source: 'shop' | 'file' };
export class PlanningStore extends Dexie {
  days!: Table<PlanRecord, string>;
  kitchen!: Table<KitchenCopy, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ days: 'id,outletId', kitchen: 'id,outletId,day' });
  }
  async save(setup: SetupSnapshot, plan: PlanRecord, publish?: PrepLine[]) {
    const { business, owner, outlet } = setup;
    if (
      !owner.active ||
      !['owner', 'manager'].includes(owner.role) ||
      business.id !== outlet.businessId ||
      business.id !== owner.businessId ||
      (owner.role === 'manager' && !owner.outletIds.includes(outlet.id)) ||
      plan.businessId !== business.id ||
      plan.outletId !== outlet.id ||
      plan.id !== planKey(business.id, outlet.id, plan.day)
    )
      throw Error('Open the current outlet as owner or manager.');
    if (plan.events.length > 30 || plan.assignments.length > 500)
      throw Error('Review up to 30 events and 500 assignments per day.');
    forecast(plan, [], outlet.timezone);
    const customPrep = plan.customPrep ? checkPrep(plan.customPrep) : undefined;
    return this.transaction('rw', this.days, this.kitchen, async () => {
      const live = await this.days.get(plan.id);
      if ((live?.revision ?? 0) !== plan.revision)
        throw Error('This plan changed. Reopen the day before saving.');
      const next: PlanRecord = {
        ...plan,
        customPrep,
        publishedAt: live?.publishedAt,
        revision: plan.revision + 1,
      };
      if (publish) {
        const now = Date.now(),
          sheet = readPrepSheet(
            {
              v: 1,
              businessId: business.id,
              outletId: outlet.id,
              day: plan.day,
              timezone: outlet.timezone,
              publishedAt: now,
              lines: publish,
            },
            { businessId: business.id, outletId: outlet.id },
            now,
          );
        const previous = await this.kitchen.get(plan.id);
        if (previous && previous.publishedAt > now)
          throw Error('Review the device clock and latest prep list.');
        await this.kitchen.put({ ...sheet, id: plan.id, source: 'shop' });
        next.publishedAt = now;
      }
      await this.days.put(next);
      return next;
    });
  }
  async receive(
    sheet: PrepSheet,
    scope: { businessId: string; outletId: string; expiresAt: number },
  ) {
    return this.transaction('rw', this.kitchen, async () => {
      const now = Date.now();
      if (now >= scope.expiresAt) throw Error('Sign in to the kitchen again.');
      const parsed = readPrepSheet(sheet, scope, now);
      const id = planKey(scope.businessId, scope.outletId, parsed.day);
      const previous = await this.kitchen.get(id);
      if (previous && previous.publishedAt >= parsed.publishedAt)
        throw Error('This screen already has that list or a newer one.');
      await this.kitchen.put({ ...parsed, id, source: 'file' });
    });
  }
}
let instance: PlanningStore | undefined;
export function planning() {
  return (instance ??= new PlanningStore(
    'mise-plan:' + import.meta.env.BASE_URL,
  ));
}
