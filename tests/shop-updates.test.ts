import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { shopUpdates } from '../apps/web/src/shop-updates';
import labels from '../apps/web/src/i18n/labels.bn.json';

const original = readFileSync('CHANGELOG.md', 'utf8');

test('each changelog section has dated or explicitly unreleased shop highlights in both languages', () => {
  const entries = shopUpdates(original);
  const versions = [...original.matchAll(/^## \[([^\]]+)\]/gm)].map(
    (match) => match[1],
  );
  expect(versions).toContain('0.2.0');
  expect(entries.map((item) => item.version)).toEqual(versions);
  expect(new Set(versions).size).toBe(versions.length);
  for (const entry of entries) {
    if (entry.version === 'Unreleased') expect(entry.date).toBeUndefined();
    else {
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(entry.date!).toISOString().slice(0, 10)).toBe(entry.date);
    }
    expect(new Set(entry.highlights).size).toBe(entry.highlights.length);
    for (const text of entry.highlights) {
      expect(text).not.toMatch(/https?:|[<>]|]\(/);
      expect(Object.hasOwn(labels, text), text).toBe(true);
      expect(labels[text as keyof typeof labels], text).toMatch(
        /[\u0980-\u09ff]/,
      );
    }
  }
});

test('only the designated shop list is shown, never a neighbouring technical section', () => {
  const changelog = [
    '# Changelog',
    '- Intro',
    '## [Unreleased]',
    '### Added',
    '- Internal only',
    '### Shop highlights',
    '',
    '- Review totals.',
    '- Keep the note.',
    '### Fixed',
    '- Hidden fix',
    '## [1.0.0] - 2026-11-15',
    '- Internal only',
    '### Shop highlights',
    '- Save a backup.',
    '## Older notes',
    '- Previous entry',
    '### Shop highlights',
    '- Other section',
  ].join('\r\n');
  expect(shopUpdates(changelog)).toEqual([
    {
      version: 'Unreleased',
      date: undefined,
      highlights: ['Review totals.', 'Keep the note.'],
    },
    { version: '1.0.0', date: '2026-11-15', highlights: ['Save a backup.'] },
  ]);
  expect(
    shopUpdates('## [1.0.0] - 2026-11-15\n### Added\n- Technical note'),
  ).toEqual([]);
});
