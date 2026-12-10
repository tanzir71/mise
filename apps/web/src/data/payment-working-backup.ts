import { createBackup } from '@mise/core/backup';
import type { MiseDatabase } from './db';
import { readDatabaseBackup } from './backup';
import { readPaymentWorkingRecords } from './payment-working-records';

/** Complete native source for original sealing. The ordinary financial tables
 * remain independently current; this logical snapshot is never installed into
 * them or used as an outgoing approval. */
export async function readPaymentWorkingBackup(db: MiseDatabase) {
  return db.transaction('r', db.tables, async () => {
    const current = await readDatabaseBackup(db);
    if (
      !(await db.nativePaymentState.count()) &&
      !(await db.nativePaymentValues.count())
    ) {
      if (await db.nativePaymentWorkingFacts.count())
        throw Error('Keep the complete native history with its working facts.');
      return current;
    }
    const setup = await db.setup();
    if (!setup)
      throw Error(
        'Open the actual shop before retaining native working history.',
      );
    const working = await readPaymentWorkingRecords(db, setup),
      payments = new Map(current.tables.payments.map((p) => [p.id, p])),
      events = new Map(current.tables.events.map((e) => [e.id, e]));
    for (const p of working.payments) payments.set(p.id, p);
    for (const e of working.records.events) events.set(e.id, e);
    return createBackup(
      {
        ...current.tables,
        payments: [...payments.values()],
        events: [...events.values()],
      },
      current.exportedAt,
    );
  });
}
