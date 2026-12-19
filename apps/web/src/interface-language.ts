import en from '../../../handover/copy/app.en.json';
import bn from './i18n/app.bn.json';
import type Labels from './i18n/labels.bn.json';
import labelsUrl from './i18n/labels.bn.json?url';
import { flagEnabled } from '@mise/core/flags';

export type InterfaceLanguage = 'en' | 'bn';
const preference = 'mise.ui-language:' + import.meta.env.BASE_URL;
function read() {
  if (
    typeof window === 'undefined' ||
    /^(?:t|k|me)(?:\/|$)/i.test(
      location.pathname.slice(import.meta.env.BASE_URL.length),
    )
  )
    return { enabled: false, bangla: false };
  let stored = '',
    language = 'en';
  try {
    stored = localStorage.getItem('mise.flags') ?? '';
    language = localStorage.getItem(preference) ?? 'en';
  } catch {
    /* Use the default on a device without persistent storage. */
  }
  const enabled =
    typeof window !== 'undefined' &&
    flagEnabled('banglaUi', location.search, stored);
  if (enabled)
    try {
      const flags = JSON.parse(stored || '{}');
      if (flags.banglaUi !== true)
        localStorage.setItem(
          'mise.flags',
          JSON.stringify({ ...flags, banglaUi: true }),
        );
    } catch {
      /* Keep this visit. */
    }
  return { enabled, bangla: enabled && language === 'bn' };
}
const preferenceState = read();
export const languagePreview = preferenceState.enabled;
export let bangla = false;
export let interfaceLanguage: InterfaceLanguage = 'en';
let copy: typeof en = en;
export { copy as default };
let labels: typeof Labels | undefined;

// The worker caches the hashed dictionary even on an English device. Only
// a Bangla launch needs to parse it, before any lazy shop screens are mounted.
export async function prepareInterface() {
  if (!preferenceState.bangla) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(labelsUrl, { signal: controller.signal, mode: 'same-origin' });
    if (!response.ok) return;
    const dictionary: typeof Labels = await response.json();
    if (!dictionary || Array.isArray(dictionary) || typeof dictionary !== 'object' ||
        !Object.keys(dictionary).length || !Object.values(dictionary).every(value => typeof value === 'string')) return;
    labels = dictionary;
    copy = bn;
    bangla = true;
    interfaceLanguage = 'bn';
  } catch {
    // Keep English usable for this visit. A reload retries the saved choice.
  } finally {
    clearTimeout(timer);
  }
}
export function changeLanguage(choice: InterfaceLanguage) {
  if (!languagePreview) return false;
  try {
    localStorage.setItem(preference, choice);
    if (localStorage.getItem(preference) !== choice) return false;
    location.reload();
    return true;
  } catch {
    return false;
  }
}
export const ui = (key: keyof typeof Labels): string =>
  labels?.[key] ?? key;
// Use only for predefined product labels, never for a shop’s own text.
export const productLabel = (key: string) =>
  labels && Object.hasOwn(labels, key)
    ? labels[key as keyof typeof Labels]
    : key;
// Translate only known messages. Preserve the exact consignment ID and item
// name even when the value includes punctuation or replacement characters.
export function operationIssueText(message: string) {
  if (!bangla) return message;
  const duplicate = /^Repeated consignment ID on row ([0-9]+)\. Check the statement\.$/.exec(message);
  if (duplicate)
    return ui('Repeated consignment ID on row {row}. Check the statement.').replace(
      '{row}', () => new Intl.NumberFormat('bn-BD').format(Number(duplicate[1])),
    );
  const parcel = /^Each consignment must appear once\. Check (.+)\.$/.exec(message);
  if (parcel)
    return ui('Each consignment must appear once. Check {id}.').replace('{id}', () => parcel[1]);
  const stock = /^Not enough (.+) available\. Review held orders or count stock\.$/.exec(message);
  if (stock)
    return ui('Not enough {name} available. Review held orders or count stock.').replace('{name}', () => stock[1]);
  return productLabel(message);
}
export const stepText = (step: number) =>
  bangla
    ? '৩ ধাপের মধ্যে ' +
      new Intl.NumberFormat('bn-BD').format(step) +
      ' নম্বর ধাপ'
    : en.step + ' ' + step + ' ' + en.of + ' 3';
export const banglaDuration = (ms: number | null) =>
  ms === null
    ? '—'
    : ms < 60000
      ? 'এক মিনিটের কম'
      : Math.round(ms / 60000) + ' মিনিট';

// Only process quick-update diagnostics. Shop-entered names can include
// quotes and replacement-pattern characters, so insert the match literally.
const itemMessages = [
  "No active stock item matches “{item}”. Choose an item or edit its name.",
  "More than one stock item matches “{item}”. Use its full name.",
  "There is not enough {item}. Edit the amount or record a physical count.",
  "“{item}” appears twice. Combine it into one reviewed change."
] as const;
export function stockIssueText(message: string) {
  if (!bangla) return message;
  for (const template of itemMessages) {
    const [start, end] = template.split('{item}');
    if (message.startsWith(start) && message.endsWith(end)) {
      const item = message.slice(start.length, -end.length);
      return ui(template).replace('{item}', () => item);
    }
  }
  return productLabel(message);
}
