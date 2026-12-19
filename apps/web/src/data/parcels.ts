import { commerceRecord } from './commerce-records';
import type { Order, OrderNote, AuditEvent } from '@mise/core/models';
import {
  readShipment,
  shipmentNote,
  trackingId,
  type Courier,
  type Shipment,
  type ShippingInput,
} from '@mise/core/parcels';
import type { MiseDatabase } from './db';

export function bookedParcels(
  notes: OrderNote[],
  events: AuditEvent[],
  outlet: string,
) {
  const bookings = new Map<string, AuditEvent>(),
    voided = new Set<string>();
  for (const e of events) {
    if (e.outletId !== outlet) continue;
    if (
      e.command === 'order.status' &&
      (e.after as Order | null)?.status === 'booked'
    )
      bookings.set(e.id, e);
    if (e.command === 'order.status-undo' && e.undoOf) voided.add(e.undoOf);
  }
  const result = new Map<string, Shipment>();
  for (const note of notes) {
    if (note.outletId !== outlet) continue;
    const shipment = readShipment(note);
    if (!shipment || voided.has(shipment.booking)) continue;
    const e = bookings.get(shipment.booking);
    if (
      !e ||
      e.orderId !== note.orderId ||
      e.orderRevision !== note.revision - 1
    )
      continue;
    result.set(note.orderId, shipment);
  }
  return result;
}
export async function readParcels(db: MiseDatabase, outlet: string) {
  const [notes, events] = await Promise.all([
    db.orderNotes.where('outletId').equals(outlet).toArray(),
    db.events
      .where('command')
      .anyOf(['order.status', 'order.status-undo'])
      .filter((e) => e.outletId === outlet)
      .toArray(),
  ]);
  return bookedParcels(notes, events, outlet);
}
export type Booking = {
  order: Order;
  options: ShippingInput;
  tracking: string;
};
export async function saveBookings(
  db: MiseDatabase,
  carrier: Courier,
  batch: Booking[],
) {
  if (
    !batch.length ||
    batch.length > 500 ||
    new Set(batch.map((b) => b.order.id)).size !== batch.length
  )
    throw Error('Choose up to 500 distinct orders.');
  batch = structuredClone(batch);
  await db.transaction('rw', db.tables, async () => {
    const setup = await db.setup();
    if (
      !setup ||
      setup.business.businessType !== 'online_shop' ||
      setup.business.marketCode !== 'BD'
    )
      throw Error('Choose a Bangladesh online shop.');
    const outlet = setup.outlet.id,
      used = await readParcels(db, outlet);
    const ids = new Set(
      [...used.values()]
        .filter((s) => s.carrier === carrier)
        .map((s) => s.tracking.toUpperCase()),
    );
    for (const { order, options, tracking } of batch) {
      const current = await db.orders.get(order.id),
        id = trackingId(tracking).toUpperCase();
      if (
        !current ||
        order.outletId !== outlet ||
        current.outletId !== outlet ||
        current.revision !== order.revision ||
        current.eventId !== order.eventId ||
        current.status !== 'packed'
      )
        throw Error(
          'An order changed. Check the current parcel details before booking.',
        );
      if (ids.has(id) || used.has(current.id))
        throw Error(
          'This parcel or consignment ID is already booked. Check the courier record.',
        );
      ids.add(id);
      const booked = await db.changeOrderStatus(
        current.id,
        'booked',
        current.revision,
      );
      await db.addOrderNote(
        booked.id,
        shipmentNote(
          current,
          carrier,
          tracking,
          options,
          outlet,
          booked.statusEventId,
        ),
        booked.revision,
        commerceRecord,
      );
    }
  });
}
