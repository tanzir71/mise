import {ui} from './interface-language';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Modal } from '@mise/ui/Modal.tsx';
import { Button } from '@mise/ui/primitives.tsx';
import { formatMoney } from '@mise/core/money';
import type { NativePaymentConflictResult } from '@mise/core/native-payment-conflict';
import type { NativePaymentQueueView } from './data/native-payment-review';
import './native-payment-conflict.css';

export function NativePaymentConflictReview({
  row,
  result,
  busy,
  error,
  canAct,
  onClose,
  onPrepare,
  onWithdraw,
}: {
  row: NativePaymentQueueView['rows'][number];
  result: NativePaymentConflictResult | null;
  busy: boolean;
  error: string;
  canAct: boolean;
  onClose: () => void;
  onPrepare: () => void;
  onWithdraw: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false),
    [copyNotice, setCopyNotice] = useState('');
  const details = [
    row.label,
    `Action ${row.id}`,
    `Payment ${row.paymentId}`,
    formatMoney(row.amount, row.currency),
    row.reference,
  ]
    .filter(Boolean)
    .join('\n');
  async function copy() {
    try {
      await navigator.clipboard.writeText(details);
      setCopyNotice(ui("Approval details copied."));
    } catch {
      setCopyNotice(ui("Select and copy the approval details below."));
    }
  }
  return (
    <Modal
      open
      title={ui("Review original approval")}
      closeLabel={ui("Close original approval review")}
      onClose={onClose}
      variant="sheet"
      focusTitle
      className="native-payment-conflict"
    >
      <div className="khata-form" aria-busy={busy}>
        <section aria-label={ui("Original approval")}>
          <h3>{row.label}</h3>
          <p>
            {formatMoney(row.amount, row.currency)}
            {row.reference ? ` · ${row.reference}` : ''}
          </p>
          <p>{ui("Action")} {row.id.slice(-8)} {ui("· Original source and history kept")}</p>
        </section>
        {result?.state === 'review' ? (
          <>
            <section aria-label={ui("Current server record")}>
              <h3>{ui("Current server record")}</h3>
              {result.current.payment ? (
                <p>
                  {formatMoney(
                    result.current.payment.amount,
                    result.current.payment.currency,
                  )}{' '}
                  {ui("· Revision")} {result.current.payment.revision}
                  {result.current.payment.voided ? (" "+ui("· Voided")) : ''}
                </p>
              ) : (
                <p>{ui("This approval has no current payment record.")}</p>
              )}
              <p>
                {result.sourceMatches
                  ? ui("The current source matches the original.")
                  : ui("The current source differs from the saved approval.")}
              </p>
              <p>
                {result.canRetryOriginal
                  ? ui("The original approval can still be processed.")
                  : ui("This approval needs review against the current records.")}
              </p>
            </section>
            <p>
              {ui("Withdrawal closes this saved approval. Any recorded money stays for a separate receipt review. Local records stay until sync verifies the original outcome.")}
            </p>
            <label className="payment-checked">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy || !canAct}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              {ui("I checked this original approval and want to withdraw it")}
            </label>
          </>
        ) : result?.state === 'withdrawn' ? (
          <p role="status">
            {ui("Original approval withdrawn. Its source and history are kept. Resume sync to verify the original outcome before local records are reconciled.")}
          </p>
        ) : result?.state === 'applied' ? (
          <p role="status">
            {ui("The original result is already recorded. Open the source to review its original receipt.")}
          </p>
        ) : (
          <p role="status">
            {busy
              ? ui("Checking the original approval and current records…")
              : ui("Compare this original approval against the current records.")}
          </p>
        )}
        {error ? <p role="alert">{error}</p> : null}
        <details>
          <summary>{ui("Copy approval details")}</summary>
          <textarea
            readOnly
            rows={5}
            aria-label={ui("Original approval details")}
            value={details}
          />
          <Button type="button" kind="secondary" onClick={() => void copy()}>
            {ui("Copy details")}
          </Button>
          {copyNotice ? <p role="status">{copyNotice}</p> : null}
        </details>
        <footer className="sheet-actions">
          {result?.state === 'review' ? (
            <Button
              type="button"
              disabled={busy || !canAct || !confirmed}
              onClick={() => {
                setConfirmed(false);
                onWithdraw();
              }}
            >
              {ui("Withdraw this approval")}
            </Button>
          ) : null}
          {!result || result.state === 'review' ? (
            <Button
              type="button"
              kind="secondary"
              disabled={busy || !canAct}
              onClick={() => {
                setConfirmed(false);
                onPrepare();
              }}
            >
              {ui("Compare again")}
            </Button>
          ) : null}
          <Button type="button" kind="secondary" onClick={onClose}>
            {busy ? ui("Stop review") : ui("Back to saved queue")}
          </Button>
          <div className="native-payment-conflict-links">
            <Link to={`/inbox/${row.itemId}`} onClick={onClose}>
              {ui("Open original source")}
            </Link>
            <Link to="/settings/exports" onClick={onClose}>
              {ui("Complete backup")}
            </Link>
          </div>
        </footer>
      </div>
    </Modal>
  );
}
