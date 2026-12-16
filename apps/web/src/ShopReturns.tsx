import { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { Modal } from '@mise/ui/Modal.tsx';
import type { Order, StockItem } from '@mise/core/models';
import { returnTargets, type ReturnLine } from '@mise/core/shop-returns';
import { db } from './data/db';
import {
  reviewReturns,
  decideReturn,
  type Disposition,
} from './data/shop-returns';
import { errorText } from './khata-data';

type Check = { row: ReturnLine; mode: Disposition['kind']; items: StockItem[] };
function ReviewReturn({
  check,
  close,
  done,
}: {
  check: Check;
  close: () => void;
  done: (text: string) => void;
}) {
  const { mode, row, items } = check,
    { order, line, decision } = row;
  const [stockId, setStockId] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const locked = useRef(false);
  const stock = items.find((i) => i.id === stockId);
  async function save() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      if (mode === 'restock' && !stock)
        throw Error('Choose the item to put back into stock.');
      const action: Disposition =
        mode === 'restock'
          ? { kind: mode, stock: stock!, confirmed }
          : mode === 'write-off'
            ? { kind: mode, reason }
            : { kind: mode };
      await decideReturn(db, row, action);
      done(
        order.number +
          ' · ' +
          line.name +
          (mode === 'restock'
            ? ' restocked.'
            : mode === 'write-off'
              ? ' written off.'
              : ' reopened for inspection.'),
      );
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
      title={
        mode === 'restock'
          ? 'Restock return'
          : mode === 'write-off'
            ? 'Write off return'
            : 'Reopen return'
      }
      onClose={() => {
        if (!locked.current) close();
      }}
      closeLabel="Close return"
    >
      <div className="payout-import">
        <h3>
          {order.number} · {line.name}
        </h3>
        <p>
          Returned · {line.qty} {line.unit}
        </p>
        {mode === 'restock' ? (
          <>
            {items.length ? (
              <label>
                Stock item
                <select
                  value={stockId}
                  onChange={(e) => {
                    setStockId(e.target.value);
                    setConfirmed(false);
                  }}
                >
                  <option value="">Choose matching stock</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} · {i.onHand} {i.unit} on hand
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>
                Add or restore a matching stock item in{' '}
                <Link to="/stock?view=counts">Products</Link> using the same unit, then
                reopen this return.
              </p>
            )}
            {stock && (
              <label className="return-confirm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                These units are back at the shop, safe to sell and excluded from
                the current count.
              </label>
            )}
            <p>
              Restocking increases the physical count once. Review the original
              order if you need to issue a refund.
            </p>
          </>
        ) : mode === 'write-off' ? (
          <>
            <p>
              Record damage or loss. The returned units will stay out of
              saleable stock. The shop’s count and payments stay unchanged.
            </p>
            <label>
              Reason for write-off
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={240}
                rows={3}
              />
            </label>
          </>
        ) : (
          <p>
            {decision?.kind === 'restock'
              ? 'Reverse the stock receipt for ' +
                decision.move.name +
                ' and review the item again. Stock undo is available within 24 hours, before a later physical count.'
              : 'Reopen this write-off and review the item again. The reason stays in the order history.'}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <Button
          disabled={
            busy ||
            (mode === 'restock' && (!confirmed || !stock)) ||
            (mode === 'write-off' && !reason.trim())
          }
          onClick={() => void save()}
        >
          {mode === 'restock'
            ? 'Confirm restock'
            : mode === 'write-off'
              ? 'Confirm write-off'
              : 'Confirm reopen'}
        </Button>
      </div>
    </Modal>
  );
}
export function ShopReturns({
  outletId,
  transit,
}: {
  outletId: string;
  transit: Order[];
}) {
  const data = useLiveQuery(() => reviewReturns(db, outletId), [outletId]);
  const [check, setCheck] = useState<Check>(),
    [notice, setNotice] = useState('');
  const rows = data?.outletId === outletId ? data.rows : [];
  const needs = rows.filter((r) => !r.decision),
    completed = rows.filter((r) => r.decision);
  function inspect(row: ReturnLine, mode: Disposition['kind']) {
    setNotice('');
    setCheck({ row, mode, items: returnTargets(row, data!.items) });
  }
  function showRow(row: ReturnLine) {
    const { order, line, decision } = row;
    return (
      <div className="money-line return-row" key={order.id + '-' + line.id}>
        <Link to={'/orders/' + order.id}>
          <strong>
            {order.number} · {line.name}
          </strong>
          <small>
            {line.qty} {line.unit} ·{' '}
            {decision?.kind === 'restock'
              ? 'Restocked · ' + decision.move.name
              : decision?.kind === 'write-off'
                ? 'Written off · ' + decision.reason
                : 'Back at the shop'}
          </small>
        </Link>
        <div>
          {decision ? (
            <Button small kind="ghost" onClick={() => inspect(row, 'reopen')}>
              Reopen
            </Button>
          ) : (
            <>
              <Button
                small
                kind="secondary"
                onClick={() => inspect(row, 'restock')}
              >
                Restock
              </Button>
              <Button
                small
                kind="ghost"
                onClick={() => inspect(row, 'write-off')}
              >
                Write off
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }
  return (
    <Card className="money-card">
      <header>
        <h2>Returns</h2>
        <p>Inspect each item when it arrives at the shop.</p>
      </header>
      {notice && <p role="status">{notice}</p>}
      {needs.map(showRow)}
      {transit.map((o) => (
        <Link className="money-line" key={o.id} to={'/orders/' + o.id}>
          <span>
            {o.number} · {o.customer.name}
          </span>
          <span>On the way</span>
        </Link>
      ))}
      {data && !needs.length && !transit.length && <p>No returns to check.</p>}
      {!!completed.length && (
        <details className="return-history">
          <summary>Reviewed items · {completed.length}</summary>
          {completed.map(showRow)}
        </details>
      )}
      {check && (
        <ReviewReturn
          check={check}
          close={() => setCheck(undefined)}
          done={(text) => {
            setCheck(undefined);
            setNotice(text);
          }}
        />
      )}
    </Card>
  );
}
