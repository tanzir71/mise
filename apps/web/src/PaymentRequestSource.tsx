import {ui,productLabel,bangla} from './interface-language';
import { Card } from '@mise/ui/primitives.tsx';
import { formatMoney } from '@mise/core/money';
import { ownerTaskText } from '@mise/core/owner-tasks';
import type { SavedPaymentSource } from './data/payment-source-journal';
const labels = {
  capture: ui("Record observed payment"),
  link: ui("Match recorded receipt"),
  dismiss: ui("Dismiss source"),
  undo: ui("Undo last payment review"),
};
export function PaymentRequestSource({
  row,
  index,
}: {
  row: SavedPaymentSource;
  index?: number;
}) {
  const intent = row.intent,
    source = intent.type === 'capture' ? intent : row.source,
    target = intent.type === 'link' ? intent.target : null;
  return (
    <Card className="owner-task-card payment-saved-request">
      <header>
        <span>
          {index === undefined ? ui("Original request") : bangla ? `মূল অনুরোধ ${index + 1}` : `Original ${index + 1}`} ·{' '}
          {productLabel(row.receipt?.state ?? 'unconfirmed')}
        </span>
      </header>
      <h3>{labels[intent.type]}</h3>
      <p>
        {row.closeRequested
          ? ui("Closure saved on this device")
          : row.receipt?.state === 'applied'
            ? ui("Recorded")
            : row.receipt?.state === 'closed'
              ? ui("Closed")
              : ui("Unconfirmed")}
      </p>
      <details>
        <summary>{ui("Complete saved source")}</summary>
        <dl className="owner-task-saved-source">
          {source ? (
            <>
              <div>
                <dt>{ui("Amount observed")}</dt>
                <dd>
                  {formatMoney(source.amount, source.currency)} ·{' '}
                  {ownerTaskText(source.methodNameJson, 80)}
                </dd>
              </div>
              <div>
                <dt>{ui("Original details")}</dt>
                <dd dir="auto">{ownerTaskText(source.sourceJson, 16000)}</dd>
              </div>
              <div>
                <dt>{ui("Reference")}</dt>
                <dd dir="auto">
                  {ownerTaskText(source.referenceJson, 4000) || ui("None recorded")}
                </dd>
              </div>
              {source.fromPhone ? (
                <div>
                  <dt>{ui("From")}</dt>
                  <dd>{source.fromPhone}</dd>
                </div>
              ) : null}
              <div>
                <dt>{ui("Received")}</dt>
                <dd>{new Date(source.receivedAt).toLocaleString(bangla ? 'bn-BD' : undefined)}</dd>
              </div>
            </>
          ) : null}
          {target ? (
            <div>
              <dt>{ui("Selected recorded receipt")}</dt>
              <dd>
                {ownerTaskText(target.labelJson, 4000)} ·{' '}
                {formatMoney(target.amount, target.currency)} ·{' '}
                {new Date(target.at).toLocaleString(bangla ? 'bn-BD' : undefined)} {ui("· Receipt")}{' '}
                {target.financialId.slice(-6)}
              </dd>
            </div>
          ) : null}
          {intent.type === 'dismiss' ? (
            <div>
              <dt>{ui("Review reason")}</dt>
              <dd dir="auto">{ownerTaskText(intent.reasonJson, 4000)}</dd>
            </div>
          ) : null}
          <div>
            <dt>{ui("Request saved")}</dt>
            <dd>{new Date(intent.at).toLocaleString(bangla ? 'bn-BD' : undefined)}</dd>
          </div>
        </dl>
      </details>
    </Card>
  );
}
