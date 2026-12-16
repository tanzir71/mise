import { expect, test } from 'vitest';
import { flagEnabled } from '../packages/core/flags';
import en from '../handover/copy/app.en.json';
import bn from '../apps/web/src/i18n/app.bn.json';
import labels from '../apps/web/src/i18n/labels.bn.json';

function compare(source: unknown, translation: unknown, path: string) {
  if (typeof source === 'string') {
    expect(typeof translation, path).toBe('string');
    const text = String(translation);
    expect(text.trim().length, path).toBeGreaterThan(0);
    expect(text.match(/\{[^}]+\}/g) ?? [], path).toEqual(
      source.match(/\{[^}]+\}/g) ?? [],
    );
    if (path.endsWith('.value')) expect(text).toBe(source);
    else expect(text, path).toMatch(/[\u0980-\u09ff]/);
    return;
  }
  expect(Array.isArray(translation)).toBe(Array.isArray(source));
  expect(Object.keys(translation as object).sort(), path).toEqual(
    Object.keys(source as object).sort(),
  );
  for (const [key, value] of Object.entries(source as object))
    compare(
      value,
      (translation as Record<string, unknown>)[key],
      path + '.' + key,
    );
}
test('keeps the Bangla interface opt-in and distinct from customer message preferences', () => {
  expect(flagEnabled('banglaUi')).toBe(false);
  expect(flagEnabled('banglaUi', '?flags=banglaUi')).toBe(true);
  expect(bn.languages.map((l) => l.value)).toEqual(['en', 'bn', 'both']);
});
test('matches every shared English key and substitution with Bangla', () =>
  compare(en, bn, 'app'));
test('keeps predefined UI translations non-empty and script-specific', () => {
  expect(Object.keys(labels).length).toBeGreaterThan(100);
  for (const [key, value] of Object.entries(labels)) {
    expect(value, key).toMatch(/[\u0980-\u09ff]/);
    expect(value.trim()).toBe(value);
    expect(value.match(/\{[^}]+\}/g) ?? [], key).toEqual(
      key.match(/\{[^}]+\}/g) ?? [],
    );
  }
});
