import { Link } from 'react-router-dom';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import changelog from '../../../CHANGELOG.md?raw';
import copy, { bangla, productLabel, ui } from './interface-language';
import { shopUpdates } from './shop-updates';
import './whats-new.css';

const updates = shopUpdates(changelog);
const displayDate = new Intl.DateTimeFormat(bangla ? 'bn-BD' : 'en-GB', {
  dateStyle: 'long',
  timeZone: 'UTC',
});

export default function WhatsNew() {
  return (
    <main className="release-history">
      <Link className="release-back" to="/">
        <MiseIcon name="arrowLeft" size={16} />
        {ui('Back to Mise')}
      </Link>
      <h1>{copy.whatsNew}</h1>
      {updates.map(({ version, date, highlights }) => {
        const preview = version === 'Unreleased';
        return (
          <section key={version}>
            <header>
              <h2>{preview ? ui('In preview') : version}</h2>
              {date && (
                <time dateTime={date}>
                  {displayDate.format(new Date(date))}
                </time>
              )}
            </header>
            {preview && (
              <p>{ui('Availability depends on your shop’s settings.')}</p>
            )}
            <ul>
              {highlights.map((text) => (
                <li key={text}>{productLabel(text)}</li>
              ))}
            </ul>
          </section>
        );
      })}
      <details>
        <summary>{ui('Full change history (English)')}</summary>
        <pre className="changelog" lang="en">
          {changelog.replace(/^# Changelog\s*/, '')}
        </pre>
      </details>
    </main>
  );
}
