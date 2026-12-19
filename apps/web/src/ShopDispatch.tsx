import {ui,productLabel,bangla} from './interface-language';
import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import { Modal } from '@mise/ui/Modal.tsx';
import { formatMoney, moneyInputValue } from '@mise/core/money';
import { orderSourceLabels } from '@mise/core/orders';
import type { Order, SetupSnapshot, OrderStatus } from '@mise/core/models';
import {
  buyerHistory,
  isCod,
  orderRequest,
  parcelMessage,
  shopOrderCsv,
  shopStages,
  shopStage,
  type ShopStage,
} from '@mise/core/shop-dispatch';
import { HandOff } from './HandOff';
import { errorText } from './khata-data';
import { db } from './data/db';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookParcels, downloadOrderFile } from './BookParcels';
import type { Shipment } from '@mise/core/parcels';
import { readParcels } from './data/parcels';
import { TrackingImport } from './TrackingImport';
import './shop-dispatch.css';

const stages = Object.keys(shopStages) as ShopStage[];
const icon = (name: string) => <MiseIcon name={name} size={16} />;
const amount = (o: Order) =>
  o.total === null ? ui("Price pending") : formatMoney(o.total, o.currency);
const items = (o: Order) =>
  o.lines
    .filter((l) => !l.unavailable)
    .map((l) => l.qty + '× ' + l.name)
    .join(', ');
function historyLabel(history: ReturnType<ReturnType<typeof buyerHistory>>) {
  if (bangla) {
    if (history.flag) return 'শেষ ' + history.recent + 'টির মধ্যে ' + history.returned + 'টি ফেরত';
    if (!history.total) return ui("No delivery history");
    return history.total + 'টি ডেলিভারি · ' + (history.prior ? history.prior + 'টি ফেরত' : 'ফেরত নেই');
  }
  if (history.flag)
    return 'Returned ' + history.returned + ' of the last ' + history.recent;
  if (!history.total) return ui("No delivery history");
  if (!history.prior) return history.total + ' delivered · no returns';
  return history.prior + ' returns in ' + history.total + ' deliveries';
}
type Batch = { kind: 'call' | 'confirm' | 'advance' | 'tracking'; queue: Order[] };
function Contact({
  batch,
  shipment,
  setup,
  done,
  close,
}: {
  batch: Batch;
  shipment?: Shipment;
  setup: SetupSnapshot;
  done: () => void;
  close: () => void;
}) {
  const order = batch.queue[0],
    tracking = batch.kind === 'tracking',
    call = batch.kind === 'call',
    advance = batch.kind === 'advance';
  const [sum, setSum] = useState(
      order.deliveryFee
        ? moneyInputValue(order.deliveryFee, order.currency)
        : '',
    ),
    [phone, setPhone] = useState('');
  const [review, setReview] = useState(!advance);
  const [notice, setNotice] = useState('');
  let text = '',
    error = '';
  try {
    if (tracking) {
      if (!shipment) throw Error(ui("Review the current parcel before sharing."));
      text = parcelMessage(order,shipment,setup);
    }
    else if (call)
      text = order.customer.phone || 'Spoke with the customer in person.';
    else if (review)
      text = orderRequest(
        order,
        setup,
        advance ? { amount: sum, phone } : undefined,
      );
  } catch (e) {
    error = errorText(e);
  }
  return (
    <Modal
      open
      variant="sheet"
      title={
        (tracking ? ui("Share tracking") : call
          ? ui("Call customer")
          : advance
            ? ui("Ask for an advance")
            : ui("Request confirmation")) +
        ' · ' +
        order.number
      }
      closeLabel={ui("Close handoff")}
      onClose={close}
    >
      <div className="dispatch-contact">
        <p>
          <strong>{order.customer.name}</strong> · {amount(order)}
          {batch.queue.length > 1
            ? ' · ' + batch.queue.length + (bangla ? 'টি যাচাই বাকি' : ' to review')
            : ''}
        </p>
        <p>
          {tracking ? ui("Check the parcel number and status before sharing with the buyer.") : call
            ? ui("Confirm the items, price and delivery address with the buyer.")
            : ui("Sending a request leaves the order unconfirmed and the payment unchanged.")}
        </p>
        {advance && (!review || error) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setReview(true);
            }}
          >
            <label>
              {ui("Advance (BDT)")}
              <input
                required
                inputMode="decimal"
                autoComplete="off"
                value={sum}
                onChange={(e) => {
                  setSum(e.target.value);
                  setReview(false);
                }}
              />
            </label>
            <label>
              {ui("Shop’s bKash number")}
              <input
                required
                type="tel"
                autoComplete="off"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setReview(false);
                }}
              />
            </label>
            <p>
              {ui("This number goes into the customer message. Check it before sharing.")}
            </p>
            <Button>{ui("Review request")}</Button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {text && (
          <HandOff
            draft={{
              source: { kind: 'order', id: order.id },
              purpose: call ? 'call' : tracking ? 'message' : 'quote',
              target: order.customer.phone
                ? call
                  ? 'call'
                  : 'whatsapp'
                : 'copy',
              phone: order.customer.phone,
              text,
              part: 1,
              parts: 1,
            }}
            completion={{ kind: 'order', revision: order.revision }}
            previewLabel={call ? ui("Call note") : ui("Message preview")}
            confirmLabel={call ? ui("I called / spoke to them") : ui("I sent it")}
            doneLabel={batch.queue.length > 1 ? ui("Next order") : ui("Done")}
            onComplete={done}
          />
        )}
        {advance && review && !error && (
          <Button
            kind="secondary"
            onClick={() => {
              setReview(false);
              setNotice(ui("Check both details again."));
            }}
          >
            {ui("Edit payment details")}
          </Button>
        )}
        {notice && <p role="status">{notice}</p>}
      </div>
    </Modal>
  );
}

function ExportOrders({
  orders,
  setup,
  close,
}: {
  orders: Order[];
  setup: SetupSnapshot;
  close: () => void;
}) {
  const [personal, setPersonal] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      await downloadOrderFile(
        shopOrderCsv(orders, setup.outlet.id, personal),
        'mise-orders.csv',
        orders.length,
        setup,
        personal,
      );
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open title={ui("Export orders")} closeLabel={ui("Close export")} onClose={close}>
      <div className="dispatch-contact">
        <p>
          {ui("Prepare a private CSV for")} {orders.length}{' '}
          {bangla ? 'অর্ডার' : orders.length === 1 ? 'order' : 'orders'}{ui(". The activity log records the file details.")}
        </p>
        <label>
          <input
            type="checkbox"
            checked={personal}
            onChange={(e) => setPersonal(e.target.checked)}
          />{' '}
          {ui("Include phone numbers and delivery addresses")}
        </label>
        {error && <p role="alert">{error}</p>}
        <Button disabled={busy} onClick={() => void save()}>
          {ui("Download order CSV")}
        </Button>
      </div>
    </Modal>
  );
}

export default function ShopDispatch({
  records,
  setup,
  pasteEnabled,
}: {
  records: Order[];
  setup: SetupSnapshot;
  pasteEnabled: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const current = params.get('stage');
  const grouped = useMemo(() => {
    const groups = new Map<ShopStage, Order[]>(stages.map((k) => [k, []]));
    for (const o of records) {
      const s = shopStage(o);
      if (s && o.outletId === setup.outlet.id) groups.get(s)!.push(o);
    }
    for (const rows of groups.values())
      rows.sort((a, b) => b.sequence - a.sequence);
    return groups;
  }, [records, setup.outlet.id]);
  const [initialStage] = useState<ShopStage>(() =>
    grouped.get('confirm')!.length
      ? 'confirm'
      : (stages.find((s) => grouped.get(s)!.length) ?? 'new'),
  );
  const stage =
    current && Object.hasOwn(shopStages, current)
      ? (current as ShopStage)
      : initialStage;
  const visible = grouped.get(stage)!;
  const [booking, setBooking] = useState<Order[] | null>(null),
    [exportRows, setExportRows] = useState<Order[] | null>(null);
  const shipments = useLiveQuery(
    () => readParcels(db, setup.outlet.id),
    [setup.outlet.id],
  );
  const [tracking, setTracking] = useState(false);
  const [expanded, setExpanded] = useState('');
  const [active, setActive] = useState(''),
    [checked, setChecked] = useState<string[]>([]),
    [batch, setBatch] = useState<Batch | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const lock = useRef(false);
  const history = useMemo(
    () => buyerHistory(records, setup.outlet.id),
    [records, setup.outlet.id],
  );
  const selected = visible.find((o) => o.id === active) ?? visible[0];
  const marked = visible.filter((o) => checked.includes(o.id));
  const eligible = (o: Order) =>
    setup.business.marketCode === 'BD' &&
    o.type === 'delivery' &&
    o.currency === 'BDT' &&
    o.status === 'packed';
  const changed = (group: Order[]) =>
    group.some(
      (r) =>
        !visible.some(
          (o) =>
            o.id === r.id &&
            o.eventId === r.eventId &&
            o.revision === r.revision,
        ),
    );
  const shippingLabel = (order: Order) => {
    const record = shipments?.get(order.id);
    return record ? (
      <span className="dispatch-tracking">
        {record.carrier} · {record.tracking}
      </span>
    ) : null;
  };
  function choose(s: ShopStage) {
    const next = new URLSearchParams(params);
    next.set('stage', s);
    setParams(next);
    setExpanded('');
    setActive('');
    setChecked([]);
    setError('');
    setNotice('');
  }
  async function advance(order: Order, target: OrderStatus) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await db.changeOrderStatus(order.id, target, order.revision);
      setChecked((ids) => ids.filter((id) => id !== order.id));
      setNotice(
        order.number +
          (target === 'to_confirm'
            ? ' ' + ui("is ready for confirmation.")
            : target === 'confirmed'
              ? (" "+ui("confirmed. Ready to pack."))
              : bangla ? ' প্যাক হয়েছে।' : ' packed.'),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function contact(kind: Batch['kind'], queue: Order[]) {
    setNotice('');
    setError('');
    if (
      !queue.length ||
      queue.some((o) => kind !== 'call' && kind !== 'tracking' && o.total === null)
    ) {
      setError(ui("Price each order before sharing a request."));
      return;
    }
    setBatch({ kind, queue });
  }
  function finished() {
    if (!batch) return;
    const [first, ...rest] = batch.queue;
    setChecked((ids) => ids.filter((id) => id !== first.id));
    setBatch(rest.length ? { ...batch, queue: rest } : null);
    setNotice(
      first.number + ' · ' + (batch.kind==='tracking' ? ui("Tracking handoff saved.") : ui("Contact logged. Check the customer’s reply before confirming.")),
    );
  }
  const canAdvance = (o: Order) =>
    history(o).flag &&
    o.currency === 'BDT' &&
    setup.business.marketCode === 'BD' &&
    o.total !== null &&
    o.total > 0;
  function actions(o: Order) {
    if (stage === 'new')
      return o.total === null ? (
        <Link to={'/orders/' + o.id + '/price'}>{ui("Set price")}</Link>
      ) : (
        <Button
          small
          disabled={busy}
          onClick={() => void advance(o, 'to_confirm')}
        >
          {ui("Move to confirm")}
        </Button>
      );
    if (stage === 'confirm')
      return (
        <>
          <Button
            small
            kind="secondary"
            className="dispatch-call"
            onClick={() => contact('call', [o])}
          >
            {icon('phone')}{ui("Call")}
          </Button>
          {canAdvance(o) && (
            <Button
              small
              kind="secondary"
              onClick={() => contact('advance', [o])}
            >
              {icon('wallet')}{ui("Ask for advance")}
            </Button>
          )}
          {o.total !== null ? (
            <>
              <Button
                small
                kind="secondary"
                className="dispatch-request"
                onClick={() => contact('confirm', [o])}
              >
                {icon('send')}{ui("Send request")}
              </Button>
              <Button
                small
                disabled={busy}
                className="dispatch-confirm"
                onClick={() => void advance(o, 'confirmed')}
              >
                {icon('check')}{ui("Confirm")}
              </Button>
            </>
          ) : (
            <Link to={'/orders/' + o.id + '/price'}>{ui("Set price")}</Link>
          )}
        </>
      );
    if (stage === 'pack')
      return (
        <Button small disabled={busy} onClick={() => void advance(o, 'packed')}>
          {ui("Mark packed")}
        </Button>
      );
    return (
      <>
        {shipments?.has(o.id) && stage !== 'ship' && <Button small kind="secondary" onClick={() => contact('tracking', [o])}>
          {ui("Share tracking")}
        </Button>}
        {eligible(o) && (
          <Button small onClick={() => setBooking([o])}>
            {icon('package')}{ui("Ship parcel")}
          </Button>
        )}
        <Link
          className="button button-secondary button-small"
          to={'/orders/' + o.id}
        >
          {ui("Manage order")}
        </Link>
      </>
    );
  }

  const preview = batch?.queue[0];
  const stale =
    preview &&
    !visible.some(
      (o) => o.id === preview.id && o.revision === preview.revision,
    );
  return (
    <div className="shop-dispatch">
      <header className="app-page-heading">
        <div>
          <h1>{ui("Orders")}</h1>
          <p>
            {ui("Work one stage at a time. Review each request before it goes out.")}
          </p>
        </div>
        <div className="dispatch-tools">
          <Link to="/orders?view=all">{ui("All orders")}</Link>
          {setup.business.marketCode === 'BD' &&
            ['owner', 'manager'].includes(setup.owner.role) &&
            shipments &&
            shipments.size > 0 && (
              <Button small kind="secondary" onClick={() => setTracking(true)}>
                {ui("Update tracking")}
              </Button>
            )}
          {pasteEnabled && <Link to="/orders/paste">{ui("Paste")}</Link>}
          <Button
            small
            kind="secondary"
            disabled={!visible.length}
            onClick={() => setExportRows(marked.length ? marked : visible)}
          >
            {icon('download')}{ui("Export")} {marked.length || ''}
          </Button>
          <Link className="button button-primary button-small" to="/orders/new">
            {ui("New order")}
          </Link>
        </div>
      </header>
      {tracking && shipments && (
        <TrackingImport
          shipments={shipments}
          orders={records}
          outletId={setup.outlet.id}
          close={() => setTracking(false)}
          done={(n) => {
            setTracking(false);
            setChecked([]);
            setNotice(
              n === 1 ? ui("Updated one parcel.") : bangla ? n + 'টি পার্সেল হালনাগাদ হয়েছে।' : 'Updated ' + n + ' parcels.',
            );
          }}
        />
      )}
      <nav className="dispatch-tabs" aria-label={ui("Order stages")}>
        {stages.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={stage === s}
            onClick={() => choose(s)}
          >
            {ui(shopStages[s])} <span>{grouped.get(s)!.length}</span>
          </button>
        ))}
      </nav>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {visible.length ? (
        <div className="dispatch-main">
          <section
            className="dispatch-list"
            aria-label={ui(shopStages[stage]) + (bangla ? ' অর্ডার' : ' orders')}
          >
            <div
              className={
                'dispatch-tools dispatch-selection' +
                (marked.length ? '' : ' none-selected')
              }
            >
              <label>
                <input
                  type="checkbox"
                  aria-label={ui("Select all visible orders")}
                  checked={visible.length === marked.length}
                  onChange={(e) =>
                    setChecked(e.target.checked ? visible.map((o) => o.id) : [])
                  }
                />
                {marked.length ? marked.length + ' ' + ui("selected") : ui("Select all")}
              </label>
              {stage === 'ship' &&
                marked.length > 0 &&
                marked.every(eligible) && (
                  <Button small onClick={() => setBooking(marked)}>
                    {ui("Ship selected ·")} {marked.length}
                  </Button>
                )}
              {stage === 'confirm' && marked.length > 0 && (
                <>
                  <Button small onClick={() => contact('confirm', marked)}>
                    {ui("Send requests ·")} {marked.length}
                  </Button>
                  <Button
                    small
                    kind="secondary"
                    onClick={() => contact('call', marked)}
                  >
                    {icon('phone')}{ui("Call list")}
                  </Button>
                </>
              )}
              {marked.length > 0 && (
                <button type="button" onClick={() => setChecked([])}>
                  {ui("Clear")}
                </button>
              )}
            </div>
            <div className="dispatch-row dispatch-head" aria-hidden="true">
              <span />
              <span>{ui("Order")}</span>
              <span>{ui("Customer")}</span>
              <span>{ui("Items")}</span>
              <span>{ui("Amount")}</span>
              <span>{ui("Area")}</span>
            </div>
            {visible.map((o) => {
              const stats = history(o),
                phone = o.customer.phone;
              return (
                <article
                  key={o.id}
                  aria-label={o.number}
                  className={
                    'dispatch-row' +
                    (stats.flag ? ' is-risk' : '') +
                    (selected === o ? ' is-selected' : '')
                  }
                >
                  <input
                    aria-label={ui("Select") + " " + o.number}
                    type="checkbox"
                    checked={checked.includes(o.id)}
                    onChange={(e) =>
                      setChecked(
                        e.target.checked
                          ? [...checked, o.id]
                          : checked.filter((id) => id !== o.id),
                      )
                    }
                  />
                  <button
                    className="dispatch-select"
                    aria-label={ui("Review") + " " + o.number}
                    type="button"
                    aria-pressed={selected === o}
                    onClick={() => setActive(o.id)}
                  >
                    {o.number}
                  </button>
                  <Link className="dispatch-number" to={'/orders/' + o.id}>
                    {o.number}
                  </Link>
                  <small className="dispatch-source">
                    {productLabel(orderSourceLabels[o.source])} ·{' '}
                    {isCod(o) ? 'COD' : ui(o.payment.status)}
                  </small>
                  <div className="dispatch-buyer">
                    {o.customer.name}
                    <span className="dispatch-location">
                      {' '}
                      · {o.address || ui("Pickup")}
                      {shippingLabel(o)}
                    </span>
                    {phone && (
                      <span>
                        {' '}
                        · {phone.slice(0, 6)}••••{phone.slice(-2)}
                      </span>
                    )}
                    <small className={stats.flag ? 'dispatch-risk' : ''}>
                      {historyLabel(stats)}
                    </small>
                  </div>
                  <span className="dispatch-lines">{items(o)}</span>
                  <strong className="dispatch-price">
                    {amount(o)}
                    <small>{isCod(o) ? 'COD' : ui(o.payment.status)}</small>
                  </strong>
                  <span className="dispatch-area">
                    {o.address || ui("Pickup")}
                    {shippingLabel(o)}
                  </span>
                  <span
                    className={
                      'dispatch-history' + (stats.flag ? ' dispatch-risk' : '')
                    }
                  >
                    {historyLabel(stats)}
                  </span>
                  {stage === 'confirm' && o.total !== null && (
                    <button
                      type="button"
                      aria-label={ui("More actions for") + " " + o.number}
                      aria-expanded={expanded === o.id}
                      className="dispatch-more"
                      onClick={() => setExpanded(expanded === o.id ? '' : o.id)}
                    >
                      {expanded === o.id ? ui("Less") : ui("More")}
                    </button>
                  )}
                  <div
                    className={
                      'dispatch-actions' +
                      (stage === 'confirm' &&
                      o.total !== null &&
                      expanded !== o.id
                        ? ' compact'
                        : '') +
                      (canAdvance(o) ? ' with-advance' : '')
                    }
                  >
                    {actions(o)}
                  </div>
                </article>
              );
            })}
            <footer>
              {ui("History uses completed deliveries and returns at this outlet. Export this stage or select specific orders. Choose whether to include contact details before downloading.")}
            </footer>
          </section>
          <Card className="dispatch-detail">
            <div>
              <small>
                {productLabel(orderSourceLabels[selected.source])} ·{' '}
                {isCod(selected) ? ui("Cash on delivery") : ui(selected.payment.status)}
              </small>
              <h2>
                <Link to={'/orders/' + selected.id}>
                  {selected.number} · {selected.customer.name}
                </Link>
              </h2>
              <p>
                {items(selected)} · {amount(selected)}
              </p>
              <p>{selected.address || ui("Pickup")}</p>
              {shippingLabel(selected)}
            </div>
            <div>
              <h3>{ui("Delivery history")}</h3>
              <p className={history(selected).flag ? 'dispatch-risk' : ''}>
                {historyLabel(history(selected))}
              </p>
              {canAdvance(selected) && (
                <p>
                  {ui("Check the address by phone or ask for an advance before packing.")}
                </p>
              )}
            </div>
            <div>
              <h3>{ui(shopStages[stage])}</h3>
              {stage === 'confirm' && (
                <p>
                  {ui("Confirm after the buyer agrees to the items, price and address.")}
                </p>
              )}
              {stage === 'confirm' &&
                selected.total !== null &&
                selected.total >= 0 &&
                selected.currency === setup.outlet.currency && (
                  <>
                    <h3>{ui("Confirmation message")}</h3>
                    <p className="dispatch-preview">
                      {orderRequest(selected, setup)}
                    </p>
                  </>
                )}
              <div className="dispatch-actions">{actions(selected)}</div>
              {['new', 'pack', 'confirm'].includes(stage) && (
                <Link to={'/orders/' + selected.id}>{ui("Open order")}</Link>
              )}
            </div>
          </Card>
        </div>
      ) : (
        <Card className="dispatch-empty">
          <h2>{ui(shopStages[stage])}</h2>
          <p>{ui("No orders at this stage.")}</p>
          <Link to="/orders?view=all">{ui("Search all orders")}</Link>
        </Card>
      )}
      {booking && !changed(booking) && (
        <BookParcels
          orders={booking}
          setup={setup}
          close={() => setBooking(null)}
          complete={(count) => {
            setBooking(null);
            setChecked([]);
            setNotice(
              count === 1 ? ui("One parcel booked.") : count + (bangla ? 'টি পার্সেল বুক হয়েছে।' : ' parcels booked.'),
            );
          }}
        />
      )}
      {exportRows && !changed(exportRows) && (
        <ExportOrders
          setup={setup}
          orders={exportRows}
          close={() => setExportRows(null)}
        />
      )}
      {((booking && changed(booking)) ||
        (exportRows && changed(exportRows))) && (
        <Modal
          open
          title={ui("Selection changed")}
          closeLabel={ui("Close review")}
          onClose={() => {
            setBooking(null);
            setExportRows(null);
          }}
        >
          <p>{ui("Review the latest orders before continuing.")}</p>
        </Modal>
      )}
      {batch &&
        preview &&
        (stale ? (
          <Modal
            open
            title={ui("Order changed")}
            closeLabel={ui("Close handoff")}
            onClose={() => setBatch(null)}
          >
            <p role="alert">
              {ui("Review the updated order before contacting this customer.")}
            </p>
            <Button onClick={() => setBatch(null)}>{ui("Back to orders")}</Button>
          </Modal>
        ) : (
          <Contact
            key={preview.id}
            batch={batch}
            shipment={shipments?.get(preview.id)}
            setup={setup}
            done={finished}
            close={() => setBatch(null)}
          />
        ))}
    </div>
  );
}
