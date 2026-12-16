import {ui,productLabel} from './interface-language';
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { Button } from '@mise/ui/primitives.tsx';
import { formatMoney } from '@mise/core/money';
import { orderStatusLabels } from '@mise/core/orders';
import { parseSyncSession } from '@mise/core/sync-session';
import {
  readCloudConnection,
  type CloudConnection,
} from '@mise/core/cloud-connection';
import type { SetupSnapshot, Order } from '@mise/core/models';
import type { OrderReviewOutcome } from '@mise/core/order-review-journal';
import { db } from './data/db';
import type { PhoneAuth } from './data/phone-auth';
import { cycleAccount } from './data/sync-cycle';
import { OrderFinancialProposal } from './OrderFinancialProposal';
import {
  prepareSavedOrderReview,
  decideSavedOrderReview,
  readOrderReviewWorkspace,
  type OrderReviewWorkspace,
  type OrderReviewOptions,
} from './data/order-review-session';

const names: Record<string, string> = {
  'order.create': ui("Save order"),
  'order.update': ui("Update order"),
  'order.payment': ui("Record payment"),
  'order.payment-undo': ui("Undo payment"),
  'order.refund': ui("Record refund"),
  'order.refund-undo': ui("Undo refund"),
  'order.status': ui("Change order status"),
  'order.status-undo': ui("Undo status change"),
  'order.note': ui("Add order note"),
  'order.communication': ui("Record sent message"),
};
export function OrderActionReview({
  setup,
  config,
  auth,
  online,
}: {
  setup: SetupSnapshot;
  config: CloudConnection | null;
  auth: PhoneAuth | null;
  online: boolean;
}) {
  const [open, setOpen] = useState(false),
    [workspace, setWorkspace] = useState<OrderReviewWorkspace | null>(null),
    [working, setWorking] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [version, setVersion] = useState(0);
  const active = useRef<AbortController | null>(null),
    mounted = useRef(true),
    selected = useRef<string | undefined>(undefined);
  // Subscribe to control metadata only. Complete source/Blob verification runs
  // outside the live query, and only when the operator opens this review.
  const selectedId = workspace?.source.review.id;
  const change = useLiveQuery(async () => {
    const observations = await db.syncActionReviews.toArray(),
      review = selectedId ? await db.orderReviews.get(selectedId) : null,
      operator = await db.operatorState.get('active');
    return JSON.stringify([
      observations.map((v) => [v.id, v.observations, v.receiptHash]),
      review?.revision,
      operator,
    ]);
  }, [selectedId]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
    };
  }, []);
  useEffect(() => {
    active.current?.abort();
    setWorkspace(null);
    selected.current = undefined;
    setOpen(false);
    setError('');
    setNotice('');
  }, [
    setup.business.id,
    setup.outlet.id,
    setup.owner.id,
    config?.apiUrl,
    config?.publishableKey,
    auth?.key,
  ]);
  useEffect(() => {
    if (!online) active.current?.abort();
  }, [online]);
  useEffect(() => {
    if (!auth) return;
    const stop = auth.subscribe(() => {
      if (auth.getSnapshot().phase !== 'signed-in') active.current?.abort();
      setVersion((v) => v + 1);
    });
    return () => {
      stop();
    };
  }, [auth]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    void readOrderReviewWorkspace(db, selected.current)
      .then((value) => {
        if (current) {
          setWorkspace(value);
          if (value) selected.current = value.source.review.id;
        }
      })
      .catch(() => {
        if (current)
          setError(
            ui("Use the original outlet and keep the complete saved action. A JSON backup is available below."),
          );
      });
    return () => {
      current = false;
    };
  }, [open, change, version]);
  async function options(): Promise<OrderReviewOptions> {
    if (!config || !auth) throw Error(ui("Verify the original connection."));
    const state = parseSyncSession(await db.syncSessions.get('active')),
      original = config;
    if (
      state.target.businessId !== setup.business.id ||
      state.target.outletId !== setup.outlet.id ||
      state.target.actorId !== setup.owner.id
    )
      throw Error(ui("Use the original selected outlet."));
    return {
      config: original,
      account: cycleAccount(
        {
          config: original,
          scope: import.meta.env.BASE_URL + setup.business.id,
          auth,
          connectionCurrent: () => {
            try {
              const current = readCloudConnection(localStorage);
              return (
                current?.apiUrl === original.apiUrl &&
                current.publishableKey === original.publishableKey
              );
            } catch {
              return false;
            }
          },
        },
        state,
      ),
    };
  }
  async function run(kind: string, outcome?: OrderReviewOutcome) {
    if (active.current || !workspace) return;
    const controller = new AbortController();
    active.current = controller;
    setWorking(kind);
    setError('');
    setNotice('');
    const id = workspace.source.review.id,
      revision = workspace.record?.revision ?? null;
    try {
      const access = await options();
      if (outcome && revision !== null) {
        const result = await decideSavedOrderReview(
          db,
          id,
          revision,
          outcome,
          access,
          controller.signal,
        );
        if (mounted.current)
          setNotice(
            result.changed
              ? ui("The shop values changed. Review the updated comparison before choosing again.")
              : ui("The server outcome is saved. Your local view updates when sync completes."),
          );
      } else {
        const result = await prepareSavedOrderReview(
          db,
          id,
          revision,
          access,
          controller.signal,
        );
        if (mounted.current)
          setNotice(
            result.phase === 'confirmed'
              ? ui("The server already recorded this action. Its actual outcome is saved.")
              : ui("Current shop values are ready to review."),
          );
      }
    } catch {
      if (mounted.current)
        setError(
          ui("This check or decision is unconfirmed on this device. Your original action and chosen values are kept. Verify the original phone account and check the saved outcome again."),
        );
    } finally {
      if (active.current === controller) active.current = null;
      if (mounted.current) {
        setWorking('');
        setVersion((v) => v + 1);
      }
    }
  }
  const source = workspace?.source,
    record = workspace?.record,
    quote = record?.quote,
    command = source?.command;
  const savedOrder = source?.entry.changes
    .filter(
      (v) =>
        v.table === 'orders' &&
        v.key === ('orderId' in source.command ? source.command.orderId : ''),
    )
    .at(-1)?.after as Order | undefined;
  const currency = quote?.proposal.enabled
    ? quote.proposal.currency
    : (quote?.current.order?.currency ??
      savedOrder?.currency ??
      setup.outlet.currency);
  const currencyChanged =
    !!quote?.proposal.enabled &&
    !!savedOrder &&
    savedOrder.currency !== quote.proposal.currency;
  const money = (value: number | null | undefined) =>
    value === null || value === undefined
      ? ui("Not priced")
      : formatMoney(value, currency);
  const ready =
      online &&
      !!config &&
      auth?.getSnapshot().phase === 'signed-in' &&
      !working,
    canCheck =
      online &&
      !!config &&
      !!auth &&
      !working &&
      !['signed-out', 'closed', 'code'].includes(auth.getSnapshot().phase),
    unconfirmed = record && ['deciding', 'unconfirmed'].includes(record.phase);
  const actual = record?.receipt,
    completed = record?.phase === 'confirmed';
  const createManually =
    completed &&
    actual?.type === 'command.resolved' &&
    actual.outcome === 'withdrawn' &&
    quote?.current.order === null;
  return (
    <section className="order-action-review" aria-label={ui("Saved order review")}>
      <Button
        kind="secondary"
        aria-expanded={open}
        disabled={!!working}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? ui("Close review") : ui("Review saved order action")}
      </Button>
      {open ? (
        <>
          <header>
            <h3 id="saved-order-review-title">{ui("Review saved order action")}</h3>
          </header>
          <p>
            {ui("Your original action and complete source stay on this device. Every decision checks the server’s actual outcome first.")}
          </p>
          {!workspace && !error ? (
            <p role="status">
              {ui("No rejected order action is ready here. Other saved work stays queued; use the original outlet connection and keep a JSON backup.")}
            </p>
          ) : null}
          {workspace && command ? (
            <>
              <p className="review-action-name">
                {names[command.type] ?? 'Saved order action'}
                {savedOrder?.number ? ' · ' + savedOrder.number : ''}
              </p>
              <p>
                {ui("Saved")}{' '}
                {new Date(
                  'occurredAt' in command
                    ? command.occurredAt
                    : source!.entry.at,
                ).toLocaleString('en-GB')}{' '}
                {ui("on this device.")}
              </p>
              <div className="order-review-comparison">
                <div>
                  <h4>{ui("Saved on this device")}</h4>
                  <dl>
                    <div>
                      <dt>
                        {ui("Order total")}
                        {savedOrder ? ' (' + savedOrder.currency + ')' : ''}
                      </dt>
                      <dd className="money">
                        {savedOrder?.total === null ||
                        savedOrder?.total === undefined
                          ? ui("Not priced")
                          : formatMoney(savedOrder.total, savedOrder.currency)}
                      </dd>
                    </div>
                    <div>
                      <dt>{ui("Payment")}</dt>
                      <dd>{savedOrder?.payment.status ?? 'Pending'}</dd>
                    </div>
                    <div>
                      <dt>{ui("Method")}</dt>
                      <dd>
                        {savedOrder?.payment.wallet ??
                          savedOrder?.payment.method ??
                          'Unspecified'}
                      </dd>
                    </div>
                    <div>
                      <dt>{ui("Customer")}</dt>
                      <dd>
                        {savedOrder?.customer.name || ui("Not named")}
                        {savedOrder?.customer.phone ? (
                          <>
                            <br />
                            {savedOrder.customer.phone}
                          </>
                        ) : null}
                      </dd>
                    </div>
                    <div>
                      <dt>{ui("Order status")}</dt>
                      <dd>
                        {savedOrder
                          ? productLabel(orderStatusLabels[savedOrder.status])
                          : ui("Unconfirmed")}
                      </dd>
                    </div>
                  </dl>
                </div>
                <div>
                  <h4>{ui("Last checked online")}</h4>
                  {quote ? (
                    <>
                      <dl>
                        <div>
                          <dt>
                            {ui("Order total")}
                            {quote.current.order
                              ? ' (' + quote.current.order.currency + ')'
                              : ''}
                          </dt>
                          <dd className="money">
                            {quote.current.order
                              ? money(quote.current.order.total)
                              : ui("No order yet")}
                          </dd>
                        </div>
                        <div>
                          <dt>{ui("Payment")}</dt>
                          <dd>
                            {quote.current.order?.payment.status ??
                              'No order yet'}
                          </dd>
                        </div>
                        <div>
                          <dt>{ui("Method")}</dt>
                          <dd>
                            {quote.current.order?.payment.wallet ??
                              quote.current.order?.payment.method ??
                              'No order yet'}
                          </dd>
                        </div>
                        <div>
                          <dt>{ui("Customer")}</dt>
                          <dd>
                            {quote.current.order?.customer.name || ui("Not named")}
                            {quote.current.order?.customer.phone ? (
                              <>
                                <br />
                                {quote.current.order.customer.phone}
                              </>
                            ) : null}
                          </dd>
                        </div>
                        <div>
                          <dt>{ui("Order status")}</dt>
                          <dd>
                            {quote.current.order
                              ? productLabel(orderStatusLabels[quote.current.order.status])
                              : ui("No order yet")}
                          </dd>
                        </div>
                        {quote.current.balance !== null ? (
                          <>
                            <div>
                              <dt>
                                {ui("Khata for")}{' '}
                                {quote.current.creditCustomer?.name ||
                                  ui("selected customer")}{' '}
                                ({quote.current.creditCurrency})
                              </dt>
                              <dd className="money">
                                {formatMoney(
                                  quote.current.balance,
                                  quote.current.creditCurrency!,
                                )}
                              </dd>
                            </div>
                            {quote.current.creditCustomer?.phone ? (
                              <div>
                                <dt>{ui("Khata contact")}</dt>
                                <dd>{quote.current.creditCustomer.phone}</dd>
                              </div>
                            ) : null}
                            <div>
                              <dt>{ui("Credit limit")}</dt>
                              <dd className="money">
                                {formatMoney(
                                  quote.current.limit!,
                                  quote.current.creditCurrency!,
                                )}
                              </dd>
                            </div>
                          </>
                        ) : null}
                      </dl>
                      <p>
                        {ui("Checked")} {new Date(quote.at).toLocaleString('en-GB')}{ui(". Values are checked again before applying.")}
                      </p>
                    </>
                  ) : (
                    <p>
                      {ui("Check the current shop values to compare them with this saved action.")}
                    </p>
                  )}
                </div>
              </div>
              {savedOrder ? (
                <details>
                  <summary>{ui("Saved order lines")}</summary>
                  <ul className="order-review-lines">
                    {savedOrder.lines.map((line) => (
                      <li key={line.id}>
                        <span>
                          {line.qty} {line.unit} · {line.name}
                        </span>
                        <span className="money">
                          {line.lineTotal === null
                            ? ui("Not priced")
                            : formatMoney(line.lineTotal, savedOrder.currency)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {command.type === 'order.note' ||
              command.type === 'order.communication' ? (
                <details>
                  <summary>{ui("Saved message")}</summary>
                  <pre className="order-review-source">
                    {command.type === 'order.note'
                      ? command.text
                      : command.input.text}
                  </pre>
                </details>
              ) : null}
              {quote?.current.order ? (
                <details>
                  <summary>{ui("Current order lines")}</summary>
                  <ul className="order-review-lines">
                    {quote.current.order.lines.map((line) => (
                      <li key={line.id}>
                        <span>
                          {line.qty} {line.unit} · {line.name}
                        </span>
                        <span className="money">{money(line.lineTotal)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {completed ? (
                <p className="review-outcome" role="status">
                  {actual?.type === 'command.resolved'
                    ? actual.outcome === 'withdrawn'
                      ? ui("The saved action was withdrawn. Current shop money was left unchanged.")
                      : ui("The reviewed action was recorded using the checked shop values.")
                    : ui("The original action was already recorded by the server.")}{' '}
                  {ui("Original details stay in history.")}
                </p>
              ) : (
                <>
                  {unconfirmed ? (
                    <p role="status">
                      {ui("Your choice to")}{' '}
                      {record.choice === 'withdrawn'
                        ? ui("withdraw this action")
                        : ui("apply the reviewed action")}{' '}
                      {ui("is saved here. Its server outcome is unconfirmed. Check what happened, or deliberately retry that same decision.")}
                    </p>
                  ) : null}
                  {quote?.proposal.enabled ? (
                    <p>
                      {ui("The reviewed order total is")}{' '}
                      <span className="money">
                        {money(quote.proposal.total)}
                      </span>
                      {ui(". Applying this action leaves the order")}{' '}
                      {productLabel(orderStatusLabels[quote.proposal.status]).toLowerCase()}{ui(". The original saved time and related records are kept.")}
                    </p>
                  ) : quote ? (
                    <p>
                      {ui("This action cannot be applied to the checked shop values. You can withdraw it, then open the order to record the correct action manually.")}
                    </p>
                  ) : null}
                  {currencyChanged ? (
                    <p role="status">
                      {ui("The saved currency is")} {savedOrder!.currency}{ui("; the checked currency is")} {currency}{ui(". Withdraw this saved action and record the correct amount manually in")} {currency}.
                    </p>
                  ) : null}
                  {quote?.proposal.enabled && !currencyChanged ? (
                    <OrderFinancialProposal quote={quote} />
                  ) : null}
                  {command.type === 'order.refund' ? (
                    <p>
                      {ui("Refund amount:")}{' '}
                      <span className="money">
                        {money(command.input.amount)}
                      </span>
                      .
                    </p>
                  ) : null}
                  {quote &&
                  !currencyChanged &&
                  command.type === 'order.payment' &&
                  command.input.method === 'cash' ? (
                    <p>
                      {command.input.given !== undefined ? (
                        <>
                          {ui("Cash given:")}{' '}
                          <span className="money">
                            {money(command.input.given)}
                          </span>
                          .{' '}
                          {quote.proposal.enabled &&
                          quote.proposal.total !== null ? (
                            <>
                              {ui("Change using checked values:")}{' '}
                              <span className="money">
                                {money(
                                  command.input.given - quote.proposal.total,
                                )}
                              </span>
                              .
                            </>
                          ) : null}
                        </>
                      ) : (
                        <>
                          {ui("Cash to record:")}{' '}
                          <span className="money">
                            {money(
                              quote.proposal.enabled
                                ? quote.proposal.total
                                : null,
                            )}
                          </span>
                          .
                        </>
                      )}{' '}
                      {ui("Check the actual cash before applying.")}
                    </p>
                  ) : null}
                  <div className="order-review-actions">
                    <Button
                      kind="secondary"
                      disabled={!canCheck}
                      onClick={() => void run('check')}
                    >
                      {unconfirmed
                        ? ui("Check saved outcome")
                        : quote
                          ? ui("Check current values again")
                          : ui("Check current values")}
                    </Button>
                    {unconfirmed ? (
                      <Button
                        disabled={
                          !ready ||
                          (record.choice === 'replaced' && currencyChanged)
                        }
                        onClick={() => void run('retry', record.choice!)}
                      >
                        {ui("Retry saved decision")}
                      </Button>
                    ) : quote && record?.phase === 'review' ? (
                      <>
                        <Button
                          disabled={
                            !ready || !quote.proposal.enabled || currencyChanged
                          }
                          onClick={() => void run('apply', 'replaced')}
                        >
                          {ui("Apply reviewed action")}
                        </Button>
                        <Button
                          kind="secondary"
                          disabled={!ready}
                          onClick={() => void run('withdraw', 'withdrawn')}
                        >
                          {ui("Withdraw saved action")}
                        </Button>
                      </>
                    ) : null}
                  </div>
                  <p>
                    {ui("Withdrawal leaves the shop’s current money unchanged and keeps the original action in history.")}
                  </p>
                </>
              )}
              {record?.attempts.length ? (
                <details>
                  <summary>{ui("Saved review choices")}</summary>
                  <ol>
                    {record.attempts.map((attempt, index) => (
                      <li key={index}>
                        {attempt.outcome === 'withdrawn'
                          ? ui("Withdraw saved action")
                          : ui("Apply reviewed action")}{' '}
                        · {new Date(attempt.at).toLocaleString('en-GB')}
                      </li>
                    ))}
                  </ol>
                </details>
              ) : null}
              <Link
                to={
                  createManually
                    ? '/orders/new'
                    : '/orders/' + ('orderId' in command ? command.orderId : '')
                }
              >
                {createManually
                  ? ui("Create correct order manually")
                  : ui("Open order for manual changes")}
              </Link>
            </>
          ) : null}
          {working ? (
            <>
              <p aria-live="polite" role="status">
                {working === 'check'
                  ? ui("Checking the actual server outcome and current values…")
                  : ui("Confirming your saved decision…")}
              </p>
              <Button kind="secondary" onClick={() => active.current?.abort()}>
                {ui("Stop check")}
              </Button>
            </>
          ) : null}
          {notice ? (
            <p role="status" aria-live="polite">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          {!online ? (
            <p>
              {ui("Offline. Your saved source, last checked values and choice stay here. Reconnect before checking or sending a decision.")}
            </p>
          ) : null}
          <Link to="/settings/exports">{ui("Download a JSON backup")}</Link>
        </>
      ) : null}
    </section>
  );
}
