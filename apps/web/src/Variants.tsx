import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { Modal } from '@mise/ui/Modal.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import { formatMoney } from '@mise/core/money';
import { stockNameKey } from '@mise/core/stock-quantity';
import type { SetupSnapshot } from '@mise/core/models';
import type { Variant } from '@mise/core/variants';
import { db } from './data/db';
import { readVariants, addVariant } from './data/variants';
import { errorText } from './khata-data';
import { StockAdjustment } from './StockAdjustment';
import './variants.css';

const initial = {
  product: '',
  category: '',
  colour: '',
  size: '',
  price: '',
  opening: '',
  low: '1',
};
function VariantForm({
  setup,
  close,
  done,
}: {
  setup: SetupSnapshot;
  close: () => void;
  done: (name: string) => void;
}) {
  const [data, setData] = useState(initial),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const fields: {
    key: keyof typeof initial;
    label: string;
    mode?: 'numeric' | 'decimal';
  }[] = [
    { key: 'product', label: 'Product name' },
    { key: 'category', label: 'Category' },
    { key: 'colour', label: 'Colour' },
    { key: 'size', label: 'Size' },
    {
      key: 'price',
      label: 'Price (' + setup.outlet.currency + ')',
      mode: 'decimal',
    },
    { key: 'opening', label: 'On hand', mode: 'numeric' },
    { key: 'low', label: 'Low at', mode: 'numeric' },
  ];
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (!/^\d+$/.test(data.opening) || !/^\d+$/.test(data.low))
        throw Error('Use whole pieces for stock and the low threshold.');
      const result = await addVariant(db, setup.outlet.id, {
        ...data,
        opening: Number(data.opening),
        low: Number(data.low),
      });
      done(result.item.name);
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      variant="sheet"
      title="Add product option"
      onClose={() => {
        if (!lock.current) close();
      }}
      closeLabel="Close product"
    >
      <form
        className="variant-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p>
          Use the same product name for each colour or size. Each option gets a
          catalogue entry and its own count.
        </p>
        {fields.map(({ key, label, mode }) => (
          <label key={key}>
            {label}
            <input
              type="text"
              autoComplete="off"
              inputMode={mode}
              value={data[key]}
              onChange={(e) => setData({ ...data, [key]: e.target.value })}
            />
          </label>
        ))}
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={busy}>
          Save product option
        </Button>
      </form>
    </Modal>
  );
}
const low = (v: Variant) => v.available > 0 && v.available <= v.stock.lowAt;
const out = (v: Variant) => v.available <= 0;
const variantTitle = (v: Variant) =>
  [
    v.colour === 'Any colour' ? '' : v.colour,
    v.size === 'One size' ? '' : v.size,
  ]
    .filter(Boolean)
    .join(' · ') || 'One size';
function optionSummary(list: Variant[]) {
  if (list.length === 1) return variantTitle(list[0]);
  if (list.every((v) => v.colour === list[0].colour))
    return list.length + ' sizes';
  if (list.every((v) => v.size === list[0].size))
    return list.length + ' colours';
  return list.length + ' options';
}
function VariantDetail({
  list,
  adjust,
  currency,
}: {
  list: Variant[];
  adjust: (v: Variant) => void;
  currency: string;
}) {
  const colours = [...new Set(list.map((v) => v.colour))],
    sizes = [...new Set(list.map((v) => v.size))];
  const options = new Map(
    list.map((v) => [JSON.stringify([v.colour, v.size]), v]),
  );
  return (
    <div className="variant-detail">
      <header>
        <h2>{list[0].product}</h2>
        <p>
          {list[0].stock.category} · {list.length}{' '}
          {list.length === 1 ? 'option' : 'options'}
        </p>
      </header>
      <div
        className="variant-matrix"
        role="region"
        aria-label="Available by colour and size"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Colour</th>
              {sizes.map((size) => (
                <th scope="col" key={size}>
                  {size}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {colours.map((colour) => (
              <tr key={colour}>
                <th scope="row">{colour}</th>
                {sizes.map((size) => {
                  const v = options.get(JSON.stringify([colour, size]));
                  return (
                    <td key={size}>
                      {v ? (
                        <>
                          <button
                            type="button"
                            aria-label={'Update ' + v.stock.name}
                            className={
                              out(v)
                                ? 'variant-out'
                                : low(v)
                                  ? 'variant-low'
                                  : ''
                            }
                            onClick={() => adjust(v)}
                          >
                            {v.available}
                          </button>
                          <small>
                            {v.stock.onHand} on hand · {v.held} held
                          </small>
                          <small>{formatMoney(v.item.price, currency)}</small>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Available is the physical count minus the pieces held by confirmed,
        packed and booked orders. Select a number to update stock.
      </p>
    </div>
  );
}
export default function Variants({ setup }: { setup: SetupSnapshot }) {
  const data = useLiveQuery(
    () => readVariants(db, setup.outlet.id),
    [setup.outlet.id],
  );
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState('all'),
    [selected, setSelected] = useState(''),
    [editor, setEditor] = useState(false),
    [notice, setNotice] = useState(''),
    [detail, setDetail] = useState(false),
    [edit, setEdit] = useState<Variant>();
  if (!data || data.outletId !== setup.outlet.id)
    return <p aria-busy="true">Loading products…</p>;
  const products = new Map<string, Variant[]>();
  for (const v of data.variants) {
    const id = stockNameKey(v.product),
      group = products.get(id) ?? [];
    group.push(v);
    products.set(id, group);
  }
  const groups = [...products],
    categories = [
      ...new Set(data.variants.map((v) => v.stock.category).filter(Boolean)),
    ];
  const filters = [
    ['all', 'All ' + groups.length],
    ['low', 'Low ' + groups.filter(([, list]) => list.some(low)).length],
    ['out', 'Sold out ' + groups.filter(([, list]) => list.some(out)).length],
    ...categories.map((c) => ['category/' + c, c]),
  ];
  const visible = groups.filter(([, list]) =>
    list.some(
      (v) =>
        (filter === 'all' ||
          (filter === 'low' && low(v)) ||
          (filter === 'out' && out(v)) ||
          filter === 'category/' + v.stock.category) &&
        stockNameKey(v.stock.name + ' ' + v.stock.category).includes(
          stockNameKey(query),
        ),
    ),
  );
  const current = visible.find(([id]) => id === selected) ?? visible[0];
  const owner = ['owner', 'manager'].includes(setup.owner.role);
  const panel = current && (
    <VariantDetail
      list={current[1]}
      currency={setup.outlet.currency}
      adjust={(v) => {
        setDetail(false);
        setEdit(v);
      }}
    />
  );
  return (
    <div className="shop-products">
      <header className="app-page-heading">
        <div>
          <h1>Products</h1>
          <p>
            {groups.length} products · {data.variants.length} variants
          </p>
        </div>
        <div>
          <Link
            className="button button-secondary button-small"
            to="/stock?view=counts"
          >
            Stock
          </Link>
          {owner && (
            <Button small onClick={() => setEditor(true)}>
              <MiseIcon name="plus" size={16} />
              Add
            </Button>
          )}
        </div>
      </header>
      {notice && <p role="status">{notice}</p>}
      <div className="variant-layout">
        <div className="variant-list">
          <input
            aria-label="Search products"
            placeholder="Search products"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="variant-filters">
            {filters.map(([key, name]) => (
              <Button
                key={key}
                small
                kind={filter === key ? 'primary' : 'secondary'}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {name}
              </Button>
            ))}
          </div>
          {visible.length ? (
            visible.map(([id, list]) => {
              const first = list[0],
                prices = list.map((v) => v.item.price),
                least = Math.min(...prices);
              return (
                <button
                  type="button"
                  className="variant-group"
                  key={id}
                  aria-pressed={current?.[0] === id}
                  onClick={() => {
                    setSelected(id);
                    if (!window.matchMedia('(min-width: 1100px)').matches)
                      setDetail(true);
                  }}
                >
                  <span className="variant-heading">
                    <span className="variant-box">
                      <MiseIcon name="package" size={18} />
                    </span>
                    <span>
                      <strong>{first.product}</strong>
                      <small>
                        {prices.some((p) => p !== least) ? 'From ' : ''}
                        {formatMoney(least, setup.outlet.currency)} ·{' '}
                        {optionSummary(list)}
                      </small>
                    </span>
                    <MiseIcon name="chevronRight" size={16} />
                  </span>
                  <span className="variant-options">
                    {list.map((v) => (
                      <span
                        className={
                          out(v) ? 'variant-out' : low(v) ? 'variant-low' : ''
                        }
                        key={v.item.id}
                      >
                        {variantTitle(v)} <strong>{v.available}</strong>
                      </span>
                    ))}
                  </span>
                </button>
              );
            })
          ) : (
            <Card>
              <h2>
                {groups.length
                  ? 'No matching products'
                  : 'Add your first product option'}
              </h2>
              <p>
                {groups.length
                  ? 'Try a different colour, size or category.'
                  : 'Set a price and physical count for each colour or size. Existing counts stay in Stock.'}
              </p>
            </Card>
          )}
        </div>
        {panel && <Card className="variant-desktop">{panel}</Card>}
      </div>
      {detail && panel && (
        <Modal
          open
          title="Product options"
          variant="sheet"
          closeLabel="Close details"
          onClose={() => setDetail(false)}
        >
          {panel}
        </Modal>
      )}
      {editor && (
        <VariantForm
          setup={setup}
          close={() => setEditor(false)}
          done={(name) => {
            setEditor(false);
            setQuery('');
            setFilter('all');
            setSelected(stockNameKey(name.split(' · ')[0]));
            setNotice(name + ' added.');
          }}
        />
      )}
      {edit && (
        <Modal
          open
          variant="sheet"
          title={edit.stock.name}
          closeLabel="Close adjustment"
          onClose={() => setEdit(undefined)}
        >
          <div className="stock-page">
            <StockAdjustment
              item={edit.stock}
              onDone={() => {
                setEdit(undefined);
                setNotice('Stock change saved.');
              }}
            />
          </div>
        </Modal>
      )}
    </div>
  );
}
