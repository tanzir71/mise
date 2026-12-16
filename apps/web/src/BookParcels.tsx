import {ui,bangla} from './interface-language';
import { useRef, useState } from 'react';
import type { Order, SetupSnapshot } from '@mise/core/models';
import { formatMoney, parseMoney } from '@mise/core/money';
import {
  couriers,
  emptyShipping,
  fillMerchantTemplate,
  merchantTemplate,
  parcelFields,
  parcelText,
  prepareParcel,
  type Column,
  type Courier,
  type Parcel,
  type ShippingInput,
} from '@mise/core/parcels';
import { Modal } from '@mise/ui/Modal.tsx';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import { db } from './data/db';
import { saveBookings } from './data/parcels';
import { errorText } from './khata-data';
import './book-parcels.css';
import { reviewConsignments } from '@mise/core/courier-forms';

type Entry = { order: Order; options: ShippingInput; tracking: string };
type Props = {
  orders: Order[];
  setup: SetupSnapshot;
  close: () => void;
  complete: (n: number) => void;
};
const optionalFields: Record<keyof ShippingInput, string> = {
  advance: ui("Advance already received (BDT)"),
  weight: ui("Weight (kg)"),
  fee: ui("Quoted fee (BDT)"),
  city: ui("City"),
  zone: ui("Zone"),
  area: ui("Area"),
  note: ui("Item note for the courier"),
};
function prepare(
  row: Entry,
  outlet: string,
): { parcel: Parcel; error?: never } | { parcel?: never; error: string } {
  try {
    return { parcel: prepareParcel(row.order, outlet, row.options) };
  } catch (e) {
    return { error: errorText(e) };
  }
}
export async function downloadOrderFile(
  data: string,
  filename: string,
  rows: number,
  setup: SetupSnapshot,
  includePhones: boolean,
) {
  const source = URL.createObjectURL(
    new Blob([data], { type: 'text/csv;charset=utf-8' }),
  );
  try {
    await db.recordPreparedExport({
      outletId: setup.outlet.id,
      actorId: setup.owner.id,
      format: 'csv',
      datasets: ['orders'],
      from: null,
      to: null,
      capturedAt: Date.now(),
      includePhones,
      rows,
      filename,
    });
    const a = document.createElement('a');
    a.download = filename;
    a.href = source;
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(source), 30000);
  }
}
export function BookParcels({ orders, setup, close, complete }: Props) {
  const [carrier, setCarrier] = useState<Courier>('Pathao Courier');
  const [rows, setRows] = useState<Entry[]>(() =>
    orders.map((order) => ({
      order,
      options: { ...emptyShipping },
      tracking: '',
    })),
  );
  const [active, setActive] = useState(0),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const [columns, setColumns] = useState<Column[]>([]),
    [busy, setBusy] = useState(false),
    locked = useRef(false);
  const [manual, setManual] = useState(''),
    revision = useRef(0);
  const ready = rows.map((r) => prepare(r, setup.outlet.id));
  const prepared = ready.flatMap((r) => (r.parcel ? [r.parcel] : []));
  const entry = rows[active],
    current = ready[active],
    recorded = rows.filter((row) => row.tracking.trim());
  const allReady = prepared.length === rows.length;
  const feeTotal = rows.reduce(
    (total, r) => total + (parseMoney(r.options.fee, 'BDT') ?? 0),
    0,
  );
  const priced =
    rows.every(
      (r) => r.options.fee.trim() && parseMoney(r.options.fee, 'BDT') !== null,
    ) && Number.isSafeInteger(feeTotal);
  function clear() {
    setError('');
    setNotice('');
    setManual('');
    revision.current++;
  }
  function change(patch: Partial<Entry>) {
    clear();
    setRows(rows.map((row, i) => (i === active ? { ...row, ...patch } : row)));
  }
  function choose(c: Courier) {
    if (carrier === c) return;
    clear();
    if (recorded.length) {
      setError(ui("Clear the entered consignment IDs before changing carrier."));
      return;
    }
    setColumns([]);
    setCarrier(c);
    setRows(
      rows.map((row) => ({
        ...row,
        options: { ...row.options, fee: '', zone: '', area: '' },
      })),
    );
  }
  async function copyDetails() {
    clear();
    if (!current.parcel) return;
    const token = revision.current,
      text = parcelText(current.parcel);
    try {
      await navigator.clipboard.writeText(text);
      if (token === revision.current)
        setNotice(
          ui("Details copied. Submit on the courier site, then enter the consignment ID."),
        );
    } catch {
      if (token === revision.current) {
        setManual(text);
        setNotice(ui("Select and copy these details by hand."));
      }
    }
  }
  async function importIds(file: File) {
    clear();
    const token = revision.current;
    try {
      if (file.size > 2_000_000)
        throw Error(ui("Use a consignment CSV under 2 MB."));
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (token !== revision.current || locked.current) return;
      const matched = reviewConsignments(
        carrier,
        rows.map((r) => r.order.number),
        text,
      );
      const next = rows.map((row) => {
        const id = matched.get(row.order.number);
        if (id && row.tracking.trim() && row.tracking.trim() !== id)
          throw Error(ui("Clear any conflicting ID before loading the file."));
        return id ? { ...row, tracking: id } : row;
      });
      const ids = next
        .filter((row) => row.tracking.trim())
        .map((r) => r.tracking.trim().toUpperCase());
      if (new Set(ids).size !== ids.length)
        throw Error(ui("Review duplicate IDs before loading the file."));
      setRows(next);
      setNotice(
        matched.size + (bangla ? 'টি কনসাইনমেন্ট আইডি প্রস্তুত। রাখার আগে মিলিয়ে নিন।' : ' consignment IDs ready. Check them before saving.'),
      );
    } catch (e) {
      if (token === revision.current) setError(errorText(e));
    }
  }
  async function template(file: File) {
    clear();
    setColumns([]);
    const token = revision.current;
    try {
      if (file.size > 2000000) throw Error(ui("Use a CSV up to 2 MB."));
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (token === revision.current) setColumns(merchantTemplate(text));
    } catch (e) {
      if (token === revision.current) setError(errorText(e));
    }
  }
  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    clear();
    locked.current = true;
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  function csv() {
    void run(async () => {
      if (!allReady)
        throw Error(ui("Fix the highlighted parcels before exporting."));
      const data = fillMerchantTemplate(columns, prepared);
      await downloadOrderFile(
        data,
        'mise-' + carrier.toLowerCase().replaceAll(' ', '-') + '.csv',
        rows.length,
        setup,
        true,
      );
      setNotice(
        ui("CSV prepared. Review it on the carrier site before submitting. No orders have been booked."),
      );
    });
  }
  function save() {
    void run(async () => {
      await saveBookings(db, carrier, recorded);
      complete(recorded.length);
    });
  }
  return (
    <Modal
      open
      variant="sheet"
      title={bangla ? rows.length + 'টি অর্ডার পাঠান' : 'Ship ' + rows.length + (rows.length === 1 ? ' order' : ' orders')}
      closeLabel={ui("Close booking")}
      className="parcel-sheet"
      onClose={() => {
        if (!locked.current) close();
      }}
    >
      <div className="parcel-body" aria-busy={busy}>
        <p>
          {ui("Copy details or upload a CSV to your courier. Enter the IDs after the courier accepts each parcel.")}
        </p>
        <fieldset disabled={busy}>
          <legend className="parcel-legend">{ui("Courier")}</legend>
          <div className="parcel-tabs">
            {couriers.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={c === carrier}
                onClick={() => choose(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <Card className="parcel-rows">
            {rows.map((r, i) => {
              const data = ready[i].parcel,
                quoted = r.options.weight.trim();
              return (
                <button
                  key={r.order.id}
                  type="button"
                  aria-pressed={active === i}
                  onClick={() => {
                    clear();
                    setActive(i);
                  }}
                >
                  <MiseIcon name="package" size={18} />
                  <span>
                    <strong>{r.order.number}</strong>
                    <small>
                      {carrier}
                      {quoted ? ' · ' + quoted + ' kg' : ''}
                      {data
                        ? data.cod === '0'
                          ? (" "+ui("· No cash due"))
                          : ' · COD ' +
                            formatMoney(parseMoney(data.cod, 'BDT')!, 'BDT')
                        : ''}
                    </small>
                  </span>
                  <span
                    className={
                      data
                        ? r.tracking
                          ? 'parcel-entered'
                          : ''
                        : 'parcel-error'
                    }
                  >
                    {data ? r.tracking || ui("To book") : ui("Fix")}
                  </span>
                </button>
              );
            })}
          </Card>
          <Card className="parcel-editor">
            <h3>
              {entry.order.number} · {entry.order.customer.name}
            </h3>
            <p>
              {entry.order.address} · {entry.order.customer.phone}
            </p>
            {current.error && <p role="alert">{current.error}</p>}
            <details key={entry.order.id} className="parcel-options">
              <summary>{ui("Advance, fee and parcel details")}</summary>
              <div className="parcel-fields">
                {(Object.keys(optionalFields) as (keyof ShippingInput)[])
                  .filter(
                    (key) =>
                      key !== 'advance' ||
                      entry.order.payment.status === 'pending',
                  )
                  .map((key) => (
                    <label key={key}>
                      {optionalFields[key]}
                      <input
                        inputMode={
                          ['advance', 'fee', 'weight'].includes(key)
                            ? 'decimal'
                            : 'text'
                        }
                        value={entry.options[key]}
                        autoComplete="off"
                        onChange={(e) =>
                          change({
                            options: {
                              ...entry.options,
                              [key]: e.target.value,
                            },
                          })
                        }
                      />
                    </label>
                  ))}
              </div>
              <p>
                {ui("Only subtract money you have verified. This changes what the courier collects. Record payments separately in Mise.")}
              </p>
            </details>
            <Button
              type="button"
              kind="secondary"
              disabled={!current.parcel}
              onClick={() => void copyDetails()}
            >
              <MiseIcon name="copy" size={16} />
              {ui("Copy details for")} {entry.order.number}
            </Button>
            {manual && (
              <label>
                {ui("Manual copy")}
                <textarea
                  rows={7}
                  readOnly
                  value={manual}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </label>
            )}
            <label>
              {ui("Consignment ID for")} {entry.order.number}
              <input
                type="text"
                autoComplete="off"
                maxLength={80}
                value={entry.tracking}
                onChange={(e) => change({ tracking: e.target.value })}
              />
            </label>
          </Card>
          <details className="parcel-file" key={carrier}>
            <summary>{ui("Prepare")} {carrier} CSV</summary>
            <p>
              {ui("Download a sample from your merchant panel. Choose its UTF-8 CSV here. Only the headings are used. Review each mapping, especially weight units and the cash to collect.")}
            </p>
            <label>
              {ui("Merchant template")}
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (file) void template(file);
                }}
              />
            </label>
            {columns.length > 0 && (
              <>
                {columns.map((col, i) => {
                  const patch = (value: Partial<Column>) => {
                    setError('');
                    setNotice('');
                    setColumns(
                      columns.map((v, j) =>
                        j === i ? { ...col, ...value } : v,
                      ),
                    );
                  };
                  return (
                    <div key={col.heading} className="parcel-map">
                      <label>
                        {col.heading}
                        <select
                          value={col.field}
                          onChange={(e) =>
                            patch({
                              field: e.target.value as Column['field'],
                              constant: '',
                            })
                          }
                        >
                          <option value="choose">{ui("Choose a value")}</option>
                          {Object.entries(parcelFields).map(([k, name]) => (
                            <option key={k} value={k}>
                              {ui(name)}
                            </option>
                          ))}
                          <option value="constant">
                            {ui("Same for every parcel")}
                          </option>
                          <option value="empty">{ui("Leave blank")}</option>
                        </select>
                      </label>
                      {col.field === 'constant' && (
                        <label>
                          {ui("Value for")} {col.heading}
                          <input
                            value={col.constant}
                            onChange={(e) =>
                              patch({ constant: e.target.value })
                            }
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
                <p>
                  {ui("This file includes customer details for all")} {rows.length}{' '}
                  {ui("parcels. Keep it private.")}
                </p>
                <Button
                  kind="secondary"
                  type="button"
                  disabled={!allReady}
                  onClick={csv}
                >
                  {ui("Download")} {carrier} CSV
                </Button>
              </>
            )}
          </details>
          <details className="parcel-file">
            <summary>{ui("Import IDs from Mise Capture")}</summary>
            <p>
              {ui("Use the courier CSV in the paired Chrome extension. After you submit there, download the matched IDs and review them here.")}
            </p>
            <label>
              {ui("Consignment CSV")}
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (file) void importIds(file);
                }}
              />
            </label>
          </details>
        </fieldset>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        <footer>
          <p>
            {priced
              ? ui("Quoted fees ·") + " " + formatMoney(feeTotal, 'BDT')
              : ui("Enter each quoted fee to see the total.")}{' '}
            {recorded.length > 0 && recorded.length < rows.length
              ? ui("Only orders with an ID will be saved. Other entries will be discarded.")
              : ui("Save the IDs after booking with the courier.")}
          </p>
          <Button disabled={busy || !recorded.length} onClick={save}>
            {busy
              ? ui("Saving…")
              : bangla ? recorded.length + 'টি বুকিং রাখুন' : 'Save ' +
                recorded.length +
                (recorded.length === 1 ? ' booking' : ' bookings')}
          </Button>
        </footer>
      </div>
    </Modal>
  );
}
