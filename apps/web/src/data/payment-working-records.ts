import type { AuditEvent, Payment, SetupSnapshot } from '@mise/core/models';
import type { PaymentFinanceRecords } from '@mise/core/payment-finance';
import { literalToken } from '@mise/core/literal-token';
import type { MiseDatabase } from './db';
import { readNativePaymentState } from './native-payment-state';

export interface PaymentWorkingRecords {
  records: PaymentFinanceRecords;
  payments: Payment[];
  /** The independent ordinary history used by its existing strict validator. */
  local: { payments: Payment[]; events: AuditEvent[] };
}

const fail = () =>
  Error(
    'Keep the current shop and complete accepted payment history for review.',
  );

/** Read the actual current financial records together with checked native
 * metadata. Original financial snapshots never replace current money. This
 * value is comparison data, not a connected write or acknowledgement proof. */
export async function readPaymentWorkingRecords(
  db: MiseDatabase,
  expected: SetupSnapshot,
): Promise<PaymentWorkingRecords> {
  return db.transaction('r', db.tables, async () => {
    const setup = await db.setup();
    if (!setup || literalToken(setup) !== literalToken(expected)) throw fail();
    const [
      orders,
      sales,
      entries,
      accounts,
      customers,
      refunds,
      payments,
      events,
      native,
    ] = await Promise.all([
      db.orders.where('outletId').equals(setup.outlet.id).toArray(),
      db.sales.where('outletId').equals(setup.outlet.id).toArray(),
      db.creditEntries.where('outletId').equals(setup.outlet.id).toArray(),
      db.creditAccounts.where('outletId').equals(setup.outlet.id).toArray(),
      db.customers.where('businessId').equals(setup.business.id).toArray(),
      db.orderRefunds.where('outletId').equals(setup.outlet.id).toArray(),
      db.payments.where('outletId').equals(setup.outlet.id).toArray(),
      db.events.where('outletId').equals(setup.outlet.id).toArray(),
      readNativePaymentState(db),
    ]);
    const current = new Map(payments.map((p) => [p.id, p])),
      history = new Map(events.map((e) => [e.id, e]));
    if (native) {
      if (
        native.projection.businessId !== setup.business.id ||
        native.projection.outletId !== setup.outlet.id
      )
        throw fail();
      for (const p of native.projection.payments) {
        // A duplicate ID requires the explicit working-overlay verifier. Never
        // choose either copy merely because its revision is higher.
        if (current.has(p.id)) throw fail();
        current.set(p.id, p);
      }
      for (const e of native.projection.events) {
        const existing = history.get(e.id);
        if (existing && literalToken(existing) !== literalToken(e))
          throw fail();
        history.set(e.id, e);
      }
    }
    return {
      records: {
        setup,
        orders,
        sales,
        entries,
        accounts,
        customers,
        refunds,
        events: [...history.values()],
      },
      payments: [...current.values()],
      local: { payments, events },
    };
  });
}
