import {ui,productLabel,bangla} from './interface-language';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { Modal } from '@mise/ui/Modal.tsx';
import type { Order, SetupSnapshot } from '@mise/core/models';
import { formatMoney } from '@mise/core/money';
import { parseCarrierCsv } from '@mise/core/carrier-csv';
import { couriers, type Courier } from '@mise/core/parcels';
import {
  checkStatement,
  claimMessage,
  expectedPayout,
  payoutIssue,
  readStatement,
  reconcile,
  statementHeaders,
  type Ledger,
  type Payout,
  type Selection,
} from '@mise/core/payouts';
import { dayKey, safeTotal } from '@mise/core/today';
import { db } from './data/db';
import { readLedger, recordStatement, reviewPayout } from './data/payouts';
import { errorText } from './khata-data';
import { ShopReturns } from './ShopReturns';
import './shop-money.css';

const money = (amount: number | null) =>
  amount === null ? ui("Unknown") : formatMoney(amount, 'BDT');
const fields = {
  id: ui("Consignment ID"),
  net: ui("Net payout (BDT)"),
  fee: ui("Total fees (optional)"),
  gross: ui("COD collected (optional)"),
};
function ImportPayout({
  ledger,
  today,
  close,
  done,
}: {
  ledger: Ledger;
  today: string;
  close: () => void;
  done: (n: number) => void;
}) {
  const [carrier, setCarrier] = useState<Courier>(couriers[0]),
    [day, setDay] = useState(today),
    [reference, setReference] = useState('');
  const [raw, setRaw] = useState(''),
    [head, setHead] = useState<string[]>([]),
    [cols, setCols] = useState<Selection>({
      id: -1,
      net: -1,
      fee: -1,
      gross: -1,
    });
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [reading, setReading] = useState(false);
  const [review, setReview] = useState<ReturnType<typeof reconcile>>();
  const generation = useRef(0),
    locked = useRef(false);
  async function choose(file: File) {
    const token = ++generation.current;
    setReading(true);
    setReview(undefined);
    setError('');
    setRaw('');
    setHead([]);
    try {
      if (file.size > 2000000) throw Error(ui("Choose a UTF-8 CSV up to 2 MB."));
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (token !== generation.current) return;
      const [header] = parseCarrierCsv(text);
      setHead(header);
      setCols(statementHeaders(header));
      setRaw(text);
    } catch (e) {
      if (token === generation.current) setError(errorText(e));
    } finally {
      if (token === generation.current) setReading(false);
    }
  }
  const source = { carrier, day, reference: reference.trim() };
  function preview() {
    setError('');
    try {
      checkStatement(source, today);
      setReview(reconcile(source, readStatement(raw, cols), ledger));
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function save() {
    if (!review || locked.current || review.some((r) => !r.payout)) return;
    setError('');
    locked.current = true;
    setBusy(true);
    try {
      await recordStatement(
        db,
        ledger.outletId,
        source,
        raw,
        cols,
        review.map(({ order }) => ({
          orderId: order!.id,
          eventId: order!.eventId,
          revision: order!.revision,
        })),
      );
      done(review.length);
    } catch (e) {
      setError(errorText(e));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      variant="sheet"
      title={review ? ui("Review payout") : ui("Import payout")}
      closeLabel={ui("Close payout")}
      onClose={() => {
        if (!locked.current) close();
      }}
    >
      <div className="payout-import">
        {!review ? (
          <>
            <p>
              {ui("Choose a courier’s UTF-8 CSV. Each row needs one consignment ID and the amount actually paid out after fees.")}
            </p>
            <label>
              {ui("Courier")}
              <select
                value={carrier}
                onChange={(e) => setCarrier(e.target.value as Courier)}
              >
                {couriers.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              {ui("Payout date")}
              <input
                type="date"
                max={today}
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
            <label>
              {ui("Payout reference")}
              <input
                maxLength={64}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                autoComplete="off"
              />
            </label>
            <label>
              {ui("Statement CSV")}
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  if (f) void choose(f);
                }}
              />
            </label>
            {head.length > 0 && (
              <>
                <h3>{ui("Check the columns")}</h3>
                {(Object.keys(fields) as (keyof Selection)[]).map((k) => (
                  <label key={k}>
                    {fields[k]}
                    <select
                      value={cols[k]}
                      onChange={(e) =>
                        setCols({ ...cols, [k]: Number(e.target.value) })
                      }
                    >
                      <option value={-1}>
                        {k === 'fee' || k === 'gross'
                          ? ui("Not supplied")
                          : ui("Choose a column")}
                      </option>
                      {head.map((h, i) => (
                        <option key={i} value={i}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </>
            )}
            <Button disabled={reading || !raw} onClick={preview}>
              {ui("Review parcels")}
            </Button>
          </>
        ) : (
          <>
            <h3>
              {carrier} · {source.reference} · {day}
            </h3>
            <p>
              {review.filter((r) => !r.issue).length} {ui("of")} {review.length} {ui("match. Review every difference. Recording a statement leaves sales and payments unchanged.")}
            </p>
            {review.map((r) => (
              <div key={r.row.tracking} className="payout-check">
                <strong>
                  {r.row.tracking} · {r.order?.number ?? ui("Unmatched")}
                </strong>
                <p>
                  {ui("Received")} {money(r.row.net)} {ui("· Expected")}{' '}
                  {money(r.expected ?? null)}
                </p>
                <span className={r.issue ? 'payout-alert' : 'payout-ok'}>
                  {productLabel(r.issue || 'Matched')}
                </span>
              </div>
            ))}
            {review.some((r) => !r.payout) && (
              <p role="alert">
                {ui("Resolve unknown, unfinished or previously recorded orders before saving this statement.")}
              </p>
            )}
            <Button
              disabled={busy || review.some((r) => !r.payout)}
              onClick={() => void save()}
            >
              {ui("Record payout")}
            </Button>
            <Button
              kind="secondary"
              disabled={busy}
              onClick={() => {
                setReview(undefined);
                setError('');
              }}
            >
              {ui("Edit statement")}
            </Button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
function Summary({
  list,
  ledger,
  open,
}: {
  list: Payout[];
  ledger: Ledger;
  open: () => void;
}) {
  const p = list[0],
    problems = list.filter(
      (r) => !r.accepted && payoutIssue(ledger.shipments.get(r.orderId)!, r),
    ),
    received = safeTotal(list.map((r) => r.net));
  const expected = list.map((r) =>
    expectedPayout(ledger.shipments.get(r.orderId)!, r.status),
  );
  const fees = list.map((r) => r.fee),
    gross = list.map((r) => r.gross);
  const sum = (values: (number | null)[]) =>
    values.every((x) => x !== null)
      ? money(safeTotal(values as number[]))
      : '—';
  return (
    <button className="money-row" type="button" onClick={open}>
      <span>
        <strong>{p.carrier}</strong>
        <small>
          {p.day} · {p.reference}
        </small>
      </span>
      <span>
        <span className="phone-label">{ui("Parcels")} </span>
        {list.length}
      </span>
      <span>
        <span className="phone-label">{ui("Collected")} </span>
        {sum(gross)}
      </span>
      <span>
        <span className="phone-label">{ui("Fees")} </span>
        {sum(fees)}
      </span>
      <span>
        <span className="phone-label">{ui("Expected")} </span>
        {sum(expected)}
      </span>
      <strong>
        <span className="phone-label">{ui("Received")} </span>
        {money(received)}
      </strong>
      <span className={problems.length ? 'payout-alert' : 'payout-ok'}>
        {problems.length
          ? problems.length + (bangla ? 'টি যাচাই বাকি' : ' to review')
          : list.some((r) => r.accepted)
            ? ui("Reviewed")
            : ui("Matched")}
      </span>
    </button>
  );
}
function ClaimCopy({ ledger, p }: { ledger: Ledger; p: Payout }) {
  const [feedback, setFeedback] = useState<'copied' | 'manual'>();
  const text = claimMessage(ledger.shipments.get(p.orderId)!, p);
  async function share() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback('copied');
    } catch {
      setFeedback('manual');
    }
  }
  return (
    <>
      <Button small kind="secondary" onClick={() => void share()}>
        {ui("Copy claim message")}
      </Button>
      {feedback === 'copied' && (
        <p role="status">
          {ui("Claim for")} {p.tracking} {ui("copied. Send it to the courier after review.")}
        </p>
      )}
      {feedback === 'manual' && (
        <label>
          {ui("Copy claim by hand")}
          <textarea
            readOnly
            rows={6}
            value={text}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
    </>
  );
}
function LatestClaim({
  ledger,
  p,
  open,
}: {
  ledger: Ledger;
  p: Payout;
  open: () => void;
}) {
  const shipment = ledger.shipments.get(p.orderId)!;
  return (
    <div className="money-claim">
      <strong className="payout-alert">
        {p.tracking} {ui("paid")} {money(p.net)}{ui(", expected")}{' '}
        {money(expectedPayout(shipment, p.status))}
      </strong>
      <p>
        {productLabel(payoutIssue(shipment, p))}{ui(". Check what the courier charged before you accept.")}
      </p>
      <div className="payout-actions">
        <ClaimCopy p={p} ledger={ledger} />
        <Button small kind="ghost" onClick={open}>
          {ui("Review")}
        </Button>
      </div>
    </div>
  );
}
function PayoutDetails({
  list,
  ledger,
  close,
  resolve,
}: {
  list: Payout[];
  ledger: Ledger;
  close: () => void;
  resolve: (
    order: Order,
    p: Payout,
    choice: 'accept' | 'withdraw',
  ) => Promise<void>;
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState('');
  const lock = useRef(false);
  async function apply(order: Order, p: Payout, choice: 'accept' | 'withdraw') {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await resolve(order, p, choice);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const orders = new Map(ledger.orders.map((o) => [o.id, o]));
  return (
    <Modal
      open
      variant="sheet"
      title={list[0].carrier + ' · ' + list[0].reference}
      closeLabel={ui("Close details")}
      onClose={close}
    >
      <div className="payout-import">
        {list.map((p) => {
          const shipment = ledger.shipments.get(p.orderId)!,
            o = orders.get(p.orderId)!,
            issue = payoutIssue(shipment, p);
          return (
            <div className="payout-check" key={p.orderId}>
              <strong>
                {p.tracking} · {o.number}
              </strong>
              <p>
                {ui("Received")} {money(p.net)} {ui("· Expected")}{' '}
                {money(expectedPayout(shipment, p.status))}
              </p>
              <p>
                {ui("Stated fee")} {money(p.fee)} {ui("· Quoted fee")} {money(shipment.fee)}
              </p>
              <span
                className={issue && !p.accepted ? 'payout-alert' : 'payout-ok'}
              >
                {p.accepted ? ui("Difference accepted") : productLabel(issue || 'Matched')}
              </span>
              {issue && !p.accepted && (
                <>
                  <p>{claimMessage(shipment, p)}</p>
                  <div className="payout-actions">
                    <ClaimCopy ledger={ledger} p={p} />
                    <Button
                      small
                      kind="ghost"
                      disabled={busy}
                      onClick={() => void apply(o, p, 'accept')}
                    >
                      {ui("Accept difference")}
                    </Button>
                  </div>
                </>
              )}
              {remove === p.orderId ? (
                <>
                  <p>
                    {ui("Remove this review from the totals? The order history stays intact.")}
                  </p>
                  <Button
                    disabled={busy}
                    small
                    kind="secondary"
                    onClick={() => void apply(o, p, 'withdraw')}
                  >
                    {ui("Confirm removal")}
                  </Button>
                </>
              ) : (
                <Button small kind="ghost" onClick={() => setRemove(p.orderId)}>
                  {ui("Remove from statement")}
                </Button>
              )}
            </div>
          );
        })}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
const keyFor = (p: Payout) => p.carrier + '/' + p.day + '/' + p.reference;
export default function ShopMoney({ setup }: { setup: SetupSnapshot }) {
  const ledger = useLiveQuery(
    () => readLedger(db, setup.outlet.id),
    [setup.outlet.id],
  );
  const [show, setShow] = useState(false),
    [active, setActive] = useState(''),
    [notice, setNotice] = useState('');
  if (!ledger || ledger.outletId !== setup.outlet.id)
    return <p aria-busy="true">{ui("Opening payouts…")}</p>;
  const today = dayKey(Date.now(), setup.outlet.timezone),
    month = today.slice(0, 7);
  const entries = [...ledger.payouts.values()].sort((a, b) =>
    b.day.localeCompare(a.day),
  );
  const groups = new Map<string, Payout[]>();
  for (const p of entries) {
    const key = keyFor(p);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const held = ledger.orders.filter(
      (o) =>
        o.status === 'delivered' &&
        !ledger.payouts.has(o.id) &&
        ledger.shipments.has(o.id),
    ),
    returning = ledger.orders.filter(
      (o) => o.status === 'returning' || o.status === 'returned',
    );
  const thisMonth = entries.filter((p) => p.day.startsWith(month));
  const flagged = entries.filter(
    (p) => !p.accepted && payoutIssue(ledger.shipments.get(p.orderId)!, p),
  );
  const short = safeTotal(
    flagged.map((p) =>
      Math.max(
        0,
        (expectedPayout(ledger.shipments.get(p.orderId)!, p.status) ?? p.net) -
          p.net,
      ),
    ),
  );
  const latest = flagged.find(
    (p) => entries.length && keyFor(p) === keyFor(entries[0]),
  );
  const statements = new Set(thisMonth.map(keyFor)).size;
  const stats = [
    [
      ui("Cash with couriers"),
      money(safeTotal(held.map((o) => ledger.shipments.get(o.id)!.cod))),
      held.length +
        (bangla ? 'টি পার্সেল পৌঁছেছে' : held.length === 1 ? ' delivered parcel' : ' delivered parcels'),
    ],
    [
      ui("Paid out this month"),
      money(safeTotal(thisMonth.map((p) => p.net))),
      statements + (bangla ? 'টি বিবরণী' : statements === 1 ? ' statement' : ' statements'),
    ],
    [
      ui("Reported fees"),
      thisMonth.some((p) => p.fee === null)
        ? '—'
        : money(safeTotal(thisMonth.map((p) => p.fee!))),
      thisMonth.some((p) => p.fee === null)
        ? ui("Some fees missing")
        : ui("This month"),
    ],
    [ui("Short in payouts"), money(short), flagged.length + (bangla ? 'টি যাচাই বাকি' : ' to review')],
    [
      ui("Returns in transit"),
      String(returning.filter((o) => o.status === 'returning').length),
      ui("Coming back to the shop"),
    ],
  ];
  const detail = groups.get(active);
  return (
    <div className="shop-money">
      <header className="app-page-heading">
        <div>
          <h1>{ui("Money")}</h1>
          <p>{ui("Check what each courier collected and paid out.")}</p>
        </div>
        <Button
          onClick={() => {
            setActive('');
            setNotice('');
            setShow(true);
          }}
        >
          {ui("Import payout")}
        </Button>
      </header>
      {notice && <p role="status">{notice}</p>}
      <Card className="money-stats">
        {stats.map(([name, value, subtitle]) => (
          <div key={name}>
            <span>{name}</span>
            <strong>{value}</strong>
            <small>{subtitle}</small>
          </div>
        ))}
      </Card>
      <Card className="money-card money-payouts">
        <header>
          <h2>{ui("Courier payouts")}</h2>
          <p>
            {ui("Review each statement against the collection amount and quoted fee saved at booking.")}
          </p>
        </header>
        {groups.size ? (
          <>
            <div className="money-row money-heading" aria-hidden="true">
              {[
                ui("Payout"),
                ui("Parcels"),
                ui("Collected"),
                ui("Fees"),
                ui("Expected"),
                ui("Received"),
                ui("Status"),
              ].map((k) => (
                <span key={k}>{k}</span>
              ))}
            </div>
            {[...groups].map(([key, list], index) => (
              <div key={key}>
                <Summary
                  list={list}
                  ledger={ledger}
                  open={() => setActive(key)}
                />
                {index === 0 && latest && !detail && (
                  <LatestClaim
                    key={latest.outcome}
                    p={latest}
                    ledger={ledger}
                    open={() => setActive(key)}
                  />
                )}
              </div>
            ))}
          </>
        ) : (
          <p>
            {ui("Import the first statement from your courier.")}{' '}
            <Link to="/orders?stage=booked">{ui("View booked parcels")}</Link>
          </p>
        )}
      </Card>
      <div className="money-columns">
        <ShopReturns
          outletId={setup.outlet.id}
          transit={returning.filter((o) => o.status === 'returning')}
        />
        <Card className="money-card">
          <header>
            <h2>{ui("Claims to review")}</h2>
            <p>{ui("Check the fee before accepting a difference.")}</p>
          </header>
          {flagged.length ? (
            flagged.map((p) => (
              <button
                type="button"
                key={p.orderId}
                className="money-line"
                onClick={() => setActive(keyFor(p))}
              >
                <span>
                  {p.tracking} · {money(p.net)}
                </span>
                <span className="payout-alert">
                  {productLabel(payoutIssue(ledger.shipments.get(p.orderId)!, p))}
                </span>
              </button>
            ))
          ) : (
            <p>{ui("No differences to review.")}</p>
          )}
        </Card>
      </div>
      {show && (
        <ImportPayout
          ledger={ledger}
          today={today}
          close={() => setShow(false)}
          done={(n) => {
            setShow(false);
            setNotice(
              bangla ? n + "টি পার্সেল যাচাই হয়েছে। " + ui("No sale or payment was posted.") : 'Reviewed ' +
                n +
                (n === 1 ? ' parcel.' : ' parcels.') +
                ' No sale or payment was posted.',
            );
          }}
        />
      )}
      {detail && (
        <PayoutDetails
          key={active}
          list={detail}
          ledger={ledger}
          close={() => setActive('')}
          resolve={async (o, p, c) => {
            await reviewPayout(db, o, p, c);
            setActive('');
            setNotice(
              c === 'accept'
                ? ui("Difference accepted.")
                : ui("Parcel removed from payout totals."),
            );
          }}
        />
      )}
    </div>
  );
}
