import {
  trackingReview,
  type StatusMapping,
  type TrackingReview,
} from '@mise/core/tracking';
import type { Courier } from '@mise/core/parcels';
import { readParcels } from './parcels';
import type { MiseDatabase } from './db';

export async function importTracking(
  db: MiseDatabase,
  outletId: string,
  file: string,
  carrier: Courier,
  mapping: StatusMapping,
  reviewed: TrackingReview[],
) {
  return db.transaction('rw', db.tables, async () => {
    const setup = await db.setup();
    if (
      !setup ||
      setup.outlet.id !== outletId ||
      setup.business.businessType !== 'online_shop' ||
      setup.business.marketCode !== 'BD' ||
      !['owner', 'manager'].includes(setup.owner.role)
    )
      throw Error('Open a Bangladesh shop as the owner or manager.');
    const [orders, bookings] = await Promise.all([
      db.orders.where('outletId').equals(outletId).toArray(),
      readParcels(db, outletId),
    ]);
    const next = trackingReview(
      file,
      carrier,
      outletId,
      mapping,
      orders,
      bookings,
    );
    if (
      !next.some((r) => r.steps.length) ||
      next.length !== reviewed.length ||
      next.some((r, i) => {
        const was = reviewed[i];
        return (
          was.tracking !== r.tracking ||
          was.reported !== r.reported ||
          was.booking !== r.booking ||
          was.order?.id !== r.order?.id ||
          was.order?.eventId !== r.order?.eventId ||
          was.order?.revision !== r.order?.revision ||
          was.reason !== r.reason ||
          was.steps.join() !== r.steps.join()
        );
      })
    )
      throw Error(
        'A parcel changed. Review the latest report before updating orders.',
      );
    let count = 0;
    for (const row of next) {
      if (!row.order || !row.steps.length) continue;
      let order = row.order;
      for (const status of row.steps)
        order = await db.changeOrderStatus(order.id, status, order.revision);
      count++;
    }
    return count;
  });
}
