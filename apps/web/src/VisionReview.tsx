import {ui} from './interface-language';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@mise/ui/primitives.tsx';
import { formatMoney } from '@mise/core/money';
import type { SavedImageReview } from './data/image-capture';
import type { VisionOffer } from './data/vision-read';
import './vision-review.css';

interface Props {
  review: SavedImageReview;
  busy: boolean;
  draft: boolean;
  start: (offer: VisionOffer) => void;
}
export function VisionReview({ review, busy, draft, start }: Props) {
  const [offer, setOffer] = useState<VisionOffer>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);
  function close() {
    request.current?.abort();
    request.current = undefined;
    setChecking(false);
    setOffer(undefined);
    setError(false);
  }
  async function check() {
    if (request.current || busy) return;
    const current = new AbortController();
    request.current = current;
    setChecking(true);
    setError(false);
    try {
      const { prepareVisionRead } = await import('./data/vision-read');
      const result = await prepareVisionRead(review, current.signal);
      if (!current.signal.aborted) setOffer(result);
    } catch {
      if (!current.signal.aborted) setError(true);
    } finally {
      if (request.current === current) {
        request.current = undefined;
        setChecking(false);
      }
    }
  }
  const q = offer?.quote;
  const left = q ? Math.max(0, q.capMinor - q.spentMinor) : 0;
  const available = q && left >= q.priceMinor;
  return (
    <section
      className="vision-review"
      aria-label={ui("Online image reader")}
      aria-busy={checking}
    >
      <div className="vision-intro">
        <div>
          <h2>{ui("Try the online reader")}</h2>
          <p>{ui("Checking the cost sends no image.")}</p>
        </div>
        {offer || checking ? (
          <Button kind="ghost" onClick={close}>
            {ui("Cancel")}
          </Button>
        ) : (
          <Button kind="secondary" disabled={busy} onClick={() => void check()}>
            {ui("Check cost")}
          </Button>
        )}
      </div>
      {checking ? <p role="status">{ui("Checking this outlet’s allowance…")}</p> : null}
      {error ? (
        <p role="status">
          {ui("Online reading is unavailable. Check your connection and shop setup, or use the on-device reader.")}
        </p>
      ) : null}
      {offer && q ? (
        <div className="vision-quote" aria-live="polite">
          <dl>
            <div>
              <dt>{ui("Per attempt")}</dt>
              <dd>{formatMoney(q.priceMinor, q.currency)}</dd>
            </div>
            <div>
              <dt>{ui("Monthly limit")}</dt>
              <dd>{formatMoney(q.capMinor, q.currency)}</dd>
            </div>
            <div>
              <dt>{ui("Remaining")}</dt>
              <dd>{formatMoney(left, q.currency)}</dd>
            </div>
          </dl>
          <p>
            {new Date(q.month + '-01T00:00:00Z').toLocaleDateString('en', {
              month: 'long',
              year: 'numeric',
              timeZone: 'UTC',
            })}{' '}
            {ui("· Resets on the first of each month at 00:00 UTC.")}
          </p>
          {available ? (
            <>
              <p>
                {ui("Send the full original image, including any personal details, to")}{' '}
                <strong>{q.provider}</strong> {ui("through your shop’s server. Only send images you have permission to share.")}
              </p>
              <p>
                {ui("Each attempt uses the amount shown, even if it fails or you stop it.")}{draft ? (" "+ui("A successful read replaces unsaved edits.")) : ''}
              </p>
              <Button
                disabled={busy}
                onClick={() => {
                  close();
                  start(offer);
                }}
              >
                {ui("Send image for")} {formatMoney(q.priceMinor, q.currency)}
              </Button>
            </>
          ) : (
            <p role="status">
              {ui("This outlet has too little left for another read. Use the on-device reader or enter the details by hand.")}
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}
