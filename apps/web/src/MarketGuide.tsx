import { marketGuide } from '@mise/core/market-guide';
import type { MarketCode } from '@mise/core/packs';
import './market-guide.css';

export function MarketChoice({ code }: { code: MarketCode }) {
  const guide = marketGuide(code);
  return (
    <span className="market-identity">
      <span className="market-example">
        <strong>{guide.country}</strong>
        <span>
          {guide.currency} · {guide.example}
        </span>
      </span>
      <small>
        {guide.preview.join(' · ')}
        {guide.deliveries.length
          ? ' · ' + guide.deliveries.slice(0, 2).join(' · ')
          : ''}
      </small>
    </span>
  );
}

export function MarketGuide({ code }: { code: MarketCode }) {
  const guide = marketGuide(code);
  const fields = [
    ['Phone format', [guide.phone]],
    ['Payment methods', guide.payments],
    ['Payment QR', [guide.paymentQr]],
    ['Delivery apps', guide.deliveries],
    ['Couriers', guide.couriers],
    ['Marketplaces', guide.markets],
    ['Contact channels', guide.channels],
    ['Address format', [guide.address]],
    ['Tax label', [guide.tax]],
    ['Weekend', guide.weekends],
    ['Planning reminders', guide.events],
  ] as const;
  return (
    <details className="market-guide">
      <summary>{guide.country} · Market details</summary>
      <p>
        These examples help you set up your shop. Choose the services you use
        and connect them separately.
      </p>
      <dl>
        {fields.map(([label, items]) =>
          items.length ? (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{items.join(' · ')}</dd>
            </div>
          ) : null,
        )}
        <div>
          <dt>Sample item</dt>
          <dd lang={guide.language}>{guide.sample}</dd>
        </div>
        <div>
          <dt>Scan prompt</dt>
          <dd lang={guide.language}>{guide.scan}</dd>
        </div>
      </dl>
    </details>
  );
}
