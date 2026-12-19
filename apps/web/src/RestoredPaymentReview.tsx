import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { formatMoney } from '@mise/core/money';
import { Button } from '@mise/ui/primitives.tsx';
import type { SetupSnapshot } from '@mise/core/models';
import type { CloudConnection } from '@mise/core/cloud-connection';
import { db } from './data/db';
import type { PhoneAuth } from './data/phone-auth';
import {
  historicalPayments,
  reviewHistoricalPayment,
  type HistoricalPayment,
  type HistoricalReview,
  type PaymentOutcome,
} from './data/restored-payments';
import { paymentActionLabels } from './data/native-payment-review';
import { bangla, productLabel, ui } from './interface-language';

const status = (outcome: PaymentOutcome) =>
  outcome === 'applied'
    ? ui('Original action applied')
    : outcome === 'withdrawn'
      ? ui('Original approval withdrawn')
      : ui('Outcome unconfirmed');
const empty = () => null;
const noSubscription = () => () => {};

export function RestoredPaymentReview({
  setup,
  auth,
  config,
  online,
}: {
  setup: SetupSnapshot;
  auth: PhoneAuth | null;
  config: CloudConnection | null;
  online: boolean;
}) {
  const account = useSyncExternalStore(
    auth?.subscribe ?? noSubscription,
    auth?.getSnapshot ?? empty,
  );
  const source = useLiveQuery(
    () => historicalPayments(db, setup).catch(() => null),
    [setup.business.id, setup.outlet.id, setup.owner.id],
  );
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(8);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<HistoricalReview | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    setResult(null);
    setSearch('');
    setLimit(8);
    setError(false);
    setBusy('');
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [
    setup.business.id,
    setup.outlet.id,
    setup.owner.id,
    auth,
    config?.apiUrl,
    config?.publishableKey,
    account?.phase,
    account?.userId,
    online,
  ]);
  const ready = online && config && account?.phase === 'signed-in';
  async function review(row: HistoricalPayment, register: boolean) {
    if (!ready || !config || !auth || active.current || (register && !result))
      return;
    const request = new AbortController();
    active.current = request;
    setError(false);
    setResult(null);
    setBusy(row.id);
    try {
      const reply = await reviewHistoricalPayment(
        db,
        setup,
        config,
        auth,
        row,
        register ? result : null,
        request.signal,
      );
      if (active.current === request) setResult(reply);
    } catch {
      if (active.current === request) setError(true);
    } finally {
      if (active.current === request) {
        active.current = null;
        setBusy('');
      }
    }
  }
  if (source === null)
    return (
      <p role="alert">
        {ui('Keep your complete backup and reopen the original shop.')}
      </p>
    );
  if (!source?.length) return null;
  const query = search.trim().toLowerCase();
  const visible = query
    ? source.filter((row) =>
        [row.id, row.paymentId, row.details?.reference].some((value) =>
          value?.toLowerCase().includes(query),
        ),
      )
    : source;
  return (
    <section
      className="native-payment-queue"
      aria-label={ui('Restored payments')}
    >
      <h3>{ui('Restored payments')}</h3>
      <p>
        {ui(
          'Check the original action before linking its reference. Neither step records money or restarts sync.',
        )}
      </p>
      {!ready && (
        <p>
          {ui(
            'Connect and sign in as the original operator to check these actions.',
          )}
        </p>
      )}
      <label className="restored-payment-search">
        {ui('Find by reference, payment ID or action ID')}
        <input
          type="search"
          autoComplete="off"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setLimit(8);
          }}
        />
      </label>
      {!visible.length && (
        <p role="status">{ui('No saved actions match your search.')}</p>
      )}
      <ol>
        {visible.slice(0, limit).map((row) => {
          const checked =
            result?.id === row.id &&
            result.hash === row.hash &&
            result.saved === row.saved
              ? result
              : null;
          const mismatch =
            checked &&
            row.saved !== 'unconfirmed' &&
            checked.outcome !== row.saved;
          return (
            <li key={row.id}>
              <strong>{productLabel(paymentActionLabels[row.type])}</strong>
              {row.details && (
                <span>
                  {formatMoney(row.details.amount, row.details.currency)}
                  {row.details.reference && (
                    <>
                      {' '}
                      · {ui('Reference')} <bdi>{row.details.reference}</bdi>
                    </>
                  )}
                </span>
              )}
              <span>
                {new Date(row.at).toLocaleString(bangla ? 'bn-BD' : 'en-GB', {
                  timeZone: setup.outlet.timezone,
                })}
              </span>
              <span>
                {ui('Payment')} {row.paymentId.slice(-8)} {ui('· Action')}{' '}
                {row.id.slice(-8)}
              </span>
              <span>
                {ui('Saved on device')} · {status(row.saved)}
              </span>
              <Button
                kind="secondary"
                small
                disabled={!ready || !!busy}
                onClick={() => void review(row, false)}
              >
                {ui('Check original outcome')} · {row.id.slice(-8)}
              </Button>
              {checked && (
                <>
                  <span role="status">
                    {ui('Connected shop')} · {status(checked.outcome)}
                  </span>
                  {mismatch || checked.outcome === 'unconfirmed' ? (
                    <p>
                      {ui(
                        'Compare the shop receipts by hand. Do not record the payment again.',
                      )}
                    </p>
                  ) : checked.registered ? (
                    <span>{ui('Reference linked')}</span>
                  ) : (
                    <Button
                      kind="secondary"
                      small
                      disabled={!ready || !!busy}
                      onClick={() => void review(row, true)}
                    >
                      {ui('Link historical reference')}
                    </Button>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ol>
      {busy && (
        <Button kind="secondary" onClick={() => active.current?.abort()}>
          {ui('Stop')}
        </Button>
      )}
      {error && (
        <p role="alert">
          {ui(
            'Could not confirm the original. Check your connection and outlet access, then check again.',
          )}
        </p>
      )}
      {limit < visible.length && (
        <Button kind="secondary" onClick={() => setLimit((n) => n + 8)}>
          {ui('Show more original actions')}
        </Button>
      )}
      <Link to="/settings/exports">{ui('Download a complete backup')}</Link>
    </section>
  );
}
