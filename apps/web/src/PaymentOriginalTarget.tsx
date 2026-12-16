import {ui} from './interface-language';
import { Link } from 'react-router-dom';
import type { OriginalPaymentTarget } from './data/payment-inspection';

export function PaymentOriginalTarget({
  target,
}: {
  target: OriginalPaymentTarget;
}) {
  return (
    <div className="payment-original-target">
      {target.kind === 'order' ? (
        <>
          <p dir="auto">
            {ui("Order")} {target.number} · {target.customerName}
          </p>
          <Link to={'/orders/' + target.id}>{ui("Open actual order")}</Link>
        </>
      ) : target.kind === 'credit' ? (
        <>
          <p dir="auto">
            {target.name}
            {target.nickname && target.nickname !== target.name
              ? ' · ' + target.nickname
              : ''}
          </p>
          <Link
            to={
              '/khata/' +
              target.id +
              '?currency=' +
              encodeURIComponent(target.currency)
            }
          >
            {ui("Open actual customer account")}
          </Link>
        </>
      ) : (
        <>
          <p dir="auto">{target.who || ui("No customer name recorded")}</p>
          <p dir="auto">
            {target.shopName}
            {target.outletName ? ' · ' + target.outletName : ''}
          </p>
          <Link to="/counter">{ui("Open counter receipts")}</Link>
        </>
      )}
    </div>
  );
}
