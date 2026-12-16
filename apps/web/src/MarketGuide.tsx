import { ui, productLabel } from './interface-language';
import { marketGuide } from '@mise/core/market-guide';
import type { MarketCode } from '@mise/core/packs';
import './market-guide.css';

export function MarketChoice({ code }: { code: MarketCode }) {
  const guide = marketGuide(code);
  return (
    <span className="market-identity">
      <span className="market-example">
        <strong>{productLabel(guide.country)}</strong>
        <span>
          {guide.currency} · {guide.example}
        </span>
      </span>
      <small>
        {guide.preview.map(productLabel).join(' · ')}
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
    [ui('Phone format'), [guide.phone]],
    [ui('Payment methods'), guide.payments],
    [ui('Payment QR'), [guide.paymentQr]],
    [ui('Delivery apps'), guide.deliveries],
    [ui('Couriers'), guide.couriers],
    [ui('Marketplaces'), guide.markets],
    [ui('Contact channels'), guide.channels],
    [ui('Address format'), [guide.address]],
    [ui('Tax label'), [guide.tax]],
    [ui('Weekend'), guide.weekends],
    [ui('Planning reminders'), guide.events],
  ] as const;
  return (
    <details className="market-guide">
      <summary>
        {productLabel(guide.country)} {ui('· Market details')}
      </summary>
      <p>
        {ui(
          'These examples help you set up your shop. Choose the services you use and connect them separately.',
        )}
      </p>
      <dl>
        {fields.map(([label, items]) =>
          items.length ? (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{items.map(productLabel).join(' · ')}</dd>
            </div>
          ) : null,
        )}
        <div>
          <dt>{ui('Sample item')}</dt>
          <dd lang={guide.language}>{guide.sample}</dd>
        </div>
        <div>
          <dt>{ui('Scan prompt')}</dt>
          <dd lang={guide.language}>{guide.scan}</dd>
        </div>
      </dl>
    </details>
  );
}
