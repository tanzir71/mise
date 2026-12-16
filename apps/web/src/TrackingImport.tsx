import { useRef, useState } from 'react';
import { Button } from '@mise/ui/primitives.tsx';
import { Modal } from '@mise/ui/Modal.tsx';
import { orderStatusLabels } from '@mise/core/orders';
import { couriers, type Courier, type Shipment } from '@mise/core/parcels';
import {
  trackingHeaders,
  statusValues,
  trackingReview,
  transitStatuses,
  type StatusMapping,
  type TrackingReview,
  type Transit,
} from '@mise/core/tracking';
import type { Order } from '@mise/core/models';
import { errorText } from './khata-data';
import { importTracking } from './data/tracking';
import { db } from './data/db';
import './tracking.css';
type Mapped = Transit | 'ignore';
export function TrackingImport({
  orders,
  shipments,
  outletId,
  close,
  done,
}: {
  orders: Order[];
  shipments: Map<string, Shipment>;
  outletId: string;
  close: () => void;
  done: (count: number) => void;
}) {
  const [carrier, setCarrier] = useState<Courier>(couriers[0]),
    [data, setData] = useState<ReturnType<typeof trackingHeaders>>(),
    [raw, setRaw] = useState(''),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  const [labels, setLabels] = useState<string[]>([]),
    [cols, setCols] = useState<StatusMapping>({
      id: -1,
      status: -1,
      values: new Map(),
    });
  const [review, setReview] = useState<TrackingReview[]>(),
    [busy, setBusy] = useState(false);
  const generation = useRef(0),
    lock = useRef(false);
  function changeColumn(rows: string[][], status: number, id: number) {
    setCols({ status, id, values: new Map() });
    setLabels([]);
    setError('');
    if (status >= 0)
      try {
        setLabels(statusValues(rows, status));
      } catch (e) {
        setError(errorText(e));
      }
  }
  async function load(file: File) {
    const token = ++generation.current;
    setData(undefined);
    setLoading(true);
    setError('');
    setReview(undefined);
    setRaw('');
    setLabels([]);
    try {
      if (file.size > 2000000) throw Error('Choose a CSV up to 2 MB.');
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (token !== generation.current) return;
      const parsed = trackingHeaders(raw);
      setData(parsed);
      setRaw(raw);
      changeColumn(parsed.rows, parsed.status, parsed.id);
    } catch (e) {
      if (token === generation.current) setError(errorText(e));
    } finally {
      if (token === generation.current) setLoading(false);
    }
  }
  async function save() {
    if (lock.current || !review) return;
    setBusy(true);
    lock.current = true;
    setError('');
    try {
      done(await importTracking(db, outletId, raw, carrier, cols, review));
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const changes = review?.filter((r) => r.steps.length).length ?? 0;
  return (
    <Modal
      open
      variant="sheet"
      title={review ? 'Review parcel updates' : 'Update tracking'}
      onClose={() => {
        if (!lock.current) close();
      }}
      closeLabel="Close tracking"
    >
      <div className="tracking-form">
        {!review ? (
          <>
            <p>
              Choose the courier’s latest CSV. Match each label yourself. Only
              mark a return received after you inspect it at the shop.
            </p>
            <label>
              Courier
              <select
                value={carrier}
                onChange={(e) => {
                  setCarrier(e.target.value as Courier);
                  setCols({ ...cols, values: new Map() });
                }}
              >
                {couriers.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Tracking CSV
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  if (file) void load(file);
                }}
              />
            </label>
            {data && (
              <>
                {(['id', 'status'] as const).map((key) => (
                  <label key={key}>
                    {key === 'id' ? 'Consignment column' : 'Status column'}
                    <select
                      value={cols[key]}
                      onChange={(e) =>
                        key === 'id'
                          ? setCols({ ...cols, id: Number(e.target.value) })
                          : changeColumn(
                              data.rows,
                              Number(e.target.value),
                              cols.id,
                            )
                      }
                    >
                      <option value={-1}>Choose a column</option>
                      {data.head.map((h, i) => (
                        <option value={i} key={i}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                {labels.length > 0 && <h3>Match the courier’s labels</h3>}
                {labels.map((label) => (
                  <label key={label}>
                    {label}
                    <select
                      value={cols.values.get(label) ?? ''}
                      onChange={(e) => {
                        const next = new Map(cols.values);
                        if (!e.target.value) next.delete(label);
                        else next.set(label, e.target.value as Mapped);
                        setCols({ ...cols, values: next });
                      }}
                    >
                      <option value="">Choose meaning</option>
                      {transitStatuses.map((s) => (
                        <option key={s} value={s}>
                          {orderStatusLabels[s]}
                        </option>
                      ))}
                      <option value="ignore">Skip</option>
                    </select>
                  </label>
                ))}
              </>
            )}
            <Button
              disabled={loading || !data || !labels.length}
              onClick={() => {
                setError('');
                try {
                  setReview(
                    trackingReview(
                      raw,
                      carrier,
                      outletId,
                      cols,
                      orders,
                      shipments,
                    ),
                  );
                } catch (e) {
                  setError(errorText(e));
                }
              }}
            >
              Review tracking
            </Button>
          </>
        ) : (
          <>
            <strong>
              {carrier} · {changes} of {review.length} parcels will change
            </strong>
            <p>
              Handing a parcel to the courier deducts linked variants from
              stock. Unmatched and unchanged rows stay as they are. Payments and
              refunds stay separate.
            </p>
            {review.map((r) => (
              <div className="tracking-line" key={r.tracking}>
                <strong>
                  {r.tracking}
                  {r.order ? ' · ' + r.order.number : ''}
                </strong>
                <span>Reported · {r.reported}</span>
                <span>
                  {r.reason ||
                    (r.order &&
                      [r.order.status, ...r.steps]
                        .map((s) => orderStatusLabels[s])
                        .join(' → '))}
                </span>
              </div>
            ))}
            <Button disabled={!changes || busy} onClick={() => void save()}>
              Update {changes} {changes === 1 ? 'parcel' : 'parcels'}
            </Button>
            <Button
              kind="secondary"
              disabled={busy}
              onClick={() => {
                setError('');
                setReview(undefined);
              }}
            >
              Edit mapping
            </Button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
