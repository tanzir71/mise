import 'fake-indexeddb/auto';
import { beforeAll, afterAll, afterEach, it, expect } from 'vitest';
import { nativeCanonicalHarness } from './fixtures/native-canonical-harness';
import { MiseDatabase } from '../apps/web/src/data/db';
import { readPaymentWorkingRecords } from '../apps/web/src/data/payment-working-records';
import {
  openSavedPaymentSource,
  compareSavedPaymentMoneyUndo,
} from '../apps/web/src/data/payment-capture';
import { createNativePaymentBackup } from '../packages/core/native-payment-backup';
import { newInboxId } from '../packages/core/inbox';
import { backupToken } from '../packages/core/backup';
import { creditBalance } from '../packages/core/khata';

const h = nativeCanonicalHarness(
  {
    apiUrl: 'https://payment-working-records.test',
    publishableKey: 'sb_publishable_working_test',
  },
  'https://shop.test',
);
beforeAll(async () => {
  await h.start();
}, 30000);
afterEach(async () => {
  await h.cleanup();
});
afterAll(async () => {
  await h.close();
});

for (const kind of ['counter', 'order', 'credit'] as const)
  it(
    'complete restored ' +
      kind +
      ' history compares genuine current money without restoring authority',
    async () => {
      const f = await h.fixture(kind),
        download = await h.download(f),
        view = await download.read(),
        wire = await createNativePaymentBackup(
          view.current,
          view.records,
          (link) => f.sources.read(link.id),
        ),
        text = JSON.stringify(wire),
        cold = new MiseDatabase('payment-working-cold-' + newInboxId());
      h.stores.push(cold);
      await cold.restoreBackup(text, await cold.previewRestore(text));
      const setup = (await cold.setup())!,
        before = backupToken(await cold.readBackup()),
        context = await readPaymentWorkingRecords(cold, setup),
        payment = context.payments[0],
        posting = payment.postings![0],
        source = await openSavedPaymentSource(cold, payment.inboxId, {
          businessId: setup.business.id,
          outletId: setup.outlet.id,
          actorId: setup.owner.id,
        }),
        undo = await compareSavedPaymentMoneyUndo(cold, source);
      expect(payment).toEqual(f.recorded.payment);
      expect(context.local.payments).toHaveLength(0);
      expect(undo.preview.receiptId).toBe(posting.receipt.id);
      expect(undo.preview.alreadyUndone).toBe(false);
      if (posting.target.kind === 'credit') {
        const account = context.records.accounts.find(
          (a) => a.id === posting.target.id,
        )!;
        expect(creditBalance(account, [...context.records.entries])).toBe(98475);
      } else {
        expect(
          context.records.sales.find((s) => s.id === posting.receipt.id),
        ).toBeDefined();
        if (posting.target.kind === 'order')
          expect(
            context.records.orders.find((o) => o.id === posting.target.id)!
              .payment.saleId,
          ).toBe(posting.receipt.id);
      }
      expect(backupToken(await cold.readBackup())).toBe(before);
      expect(await cold.nativePaymentActions.count()).toBe(0);
      expect(await cold.outbox.count()).toBe(0);
      expect(await cold.cloudState.count()).toBe(0);
      expect(await cold.syncCanonical.count()).toBe(0);
    },
    60000,
  );
