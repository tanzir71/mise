import {ui} from './interface-language';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { Card } from '@mise/ui/primitives.tsx';
import type { SetupSnapshot } from '@mise/core/models';
import { db } from './data/db';
import { usePaymentTextEnabled } from './payment-text-context';

/** Imported observations remain historical context. They never supply a
 * connected approval, accepted cursor or instruction to retry a request. */
export function PaymentObservationNotice({
  itemId,
  setup,
}: {
  itemId: string;
  setup: SetupSnapshot;
}) {
  const enabled = usePaymentTextEnabled();
  const view = useLiveQuery(async () => {
    if (!enabled) return { rows: [] };
    if (!(await db.paymentObservations.count())) return { rows: [] };
    const actual = await db.setup();
    if (
      !actual ||
      actual.business.id !== setup.business.id ||
      actual.outlet.id !== setup.outlet.id ||
      actual.owner.id !== setup.owner.id
    )
      return { rows: [] };
    try {
      const { readPaymentObservations } =
          await import('./data/payment-observations'),
        history = await readPaymentObservations(db);
      const latest = await db.setup();
      if (
        !latest ||
        latest.business.id !== setup.business.id ||
        latest.outlet.id !== setup.outlet.id ||
        latest.owner.id !== setup.owner.id
      )
        return { rows: [] };
      return {
        rows: (history?.facts ?? [])
          .filter((f) => f.invocation.command.inboxId === itemId)
          .map((f) => ({
            id: f.id,
            withdrawn: !!f.observed.withdrawalReceipt,
            requested: !!f.observed.withdrawalRequested,
            received: !!f.observed.nativeReceipt,
          })),
      };
    } catch {
      return { error: true, rows: [] };
    }
  }, [enabled, itemId, setup.business.id, setup.outlet.id, setup.owner.id]);
  if (!enabled || (!view?.rows.length && !view?.error)) return null;
  return (
    <Card
      className="inbox-local-note"
      role="region"
      aria-label={ui("Imported payment history")}
    >
      <h2>{ui("Imported payment history")}</h2>
      {view.error ? (
        <p>
          {ui("Keep the original. This imported history needs a complete backup review.")}
        </p>
      ) : (
        <ul>
          {view.rows.map((row) => (
            <li key={row.id}>
              <p>
                {ui("Action")} {row.id.slice(-8)} ·{' '}
                {row.withdrawn
                  ? ui("Backup records an original approval withdrawal.")
                  : row.received
                    ? ui("Backup keeps an observed original result.")
                    : row.requested
                      ? ui("Backup keeps an unconfirmed withdrawal request.")
                      : ui("Original observation kept.")}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p>
        {ui("Current local records are kept for review. Check the original outcome when you configure sync.")}
      </p>
      <Link to="/settings/exports">{ui("Complete backup")}</Link>
    </Card>
  );
}
