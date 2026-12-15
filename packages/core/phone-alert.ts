import { isDeviceId } from './device-access.ts';
import { marketPacks, type MarketCode } from './packs.ts';
import { parsePastedOrder } from './paste-order.ts';
import { parsePaymentText } from './payments.ts';

const applications = [
  'whatsapp',
  'whatsapp-business',
  'bkash',
  'nagad',
  'dialer',
] as const;
type App = (typeof applications)[number];
export interface PhoneAlert {
  app: App;
  at: number;
  title: string;
  text: string;
}
export interface PhoneCapture {
  v: 1;
  action: 'phone-notification';
  deviceId: string;
  key: string;
  alert: PhoneAlert;
}
export interface PhoneContext {
  market: string;
  currency: string;
  timeZone: string;
}
export type PhoneProposal =
  | { kind: 'call' | 'chat' | 'review' }
  | { kind: 'order'; format: 'mise-v1' | 'free-text'; lines: number }
  | {
      kind: 'payment';
      amount: number;
      reference: string | null;
      fromPhone: string | null;
      receivedAt: number;
    };
const invalid = () => Error('Check the order phone notification.');
function fields(
  input: unknown,
  names: string,
): asserts input is Record<string, unknown> {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).sort().join(',') !== names.split(',').sort().join(',')
  )
    throw invalid();
}
export const phoneSource = (app: App) =>
  app === 'dialer' ? 'calls' : app === 'whatsapp-business' ? 'whatsapp' : app;
const sensitive =
  /\b(?:o[\s.-]*t[\s.-]*p|pin|pass[ -]?(?:word|code)|cvv|cvc|2fa|mfa|verification|verify|authentication|login|sign[ -]?in|security[ -]?code|one[ -]?time|code\s+is|do not share|don.t share)\b|\bcode\s+[0-9০-৯]+|ওটিপি|ও টি পি|ভেরিফিকেশন|যাচাই কোড|গোপন কোড|পাসওয়ার্ড|পাসওয়ার্ড|পিন|শেয়ার করবেন না|শেয়ার করবেন না/iu;
export function sensitivePhoneText(input: string): boolean {
  return sensitive.test(input.normalize('NFKC').replace(/\p{Cf}/gu, ''));
}
function plain(input: unknown, max: number): input is string {
  return (
    typeof input === 'string' &&
    input.length <= max &&
    input.trim() === input &&
    !/[\ud800-\udfff\u202a-\u202e\u2066-\u2069\ufeff]/u.test(input) &&
    !/\p{Cc}/u.test(input.replaceAll('\n', ''))
  );
}
// Same four, NUL-separated UTF-8 fields as Android. Reject even a valid
// fingerprint if any of its fields could contain the separator.
export async function phoneAlertKey(alert: PhoneAlert) {
  const bytes = new TextEncoder().encode(
    [alert.app, String(alert.at), alert.title, alert.text].join('\0'),
  );
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
}
export async function parsePhoneCapture(input: unknown): Promise<PhoneCapture> {
  fields(input, 'v,action,deviceId,key,alert');
  const { deviceId, key, alert } = input;
  if (
    input.v !== 1 ||
    input.action !== 'phone-notification' ||
    !isDeviceId(deviceId) ||
    typeof key !== 'string' ||
    !/^[a-f0-9]{64}$/.test(key)
  )
    throw invalid();
  fields(alert, 'app,at,title,text');
  const { app, at, title, text } = alert;
  if (
    !applications.includes(app as App) ||
    typeof at !== 'number' ||
    !Number.isSafeInteger(at) ||
    at <= 0 ||
    at > 253402300799999 ||
    !plain(title, 200) ||
    !title ||
    title.includes('\n') ||
    !plain(text, 4096) ||
    (app === 'dialer') !== (text === '')
  )
    throw invalid();
  const check = (title + '\n' + text).normalize('NFKC').replace(/\p{Cf}/gu, '');
  if (sensitive.test(check)) throw invalid();
  if (app === 'bkash' || app === 'nagad') {
    if (
      title !== (app === 'bkash' ? 'bKash' : 'Nagad') ||
      /\b(?:bal|balance)\b|ব্যালেন্স|ব্যালান্স|স্থিতি/iu.test(check)
    )
      throw invalid();
  }
  const clean = { app: app as App, at, title, text };
  if ((await phoneAlertKey(clean)) !== key) throw invalid();
  return { v: 1, action: 'phone-notification', deviceId, key, alert: clean };
}
export function phoneContext(input: unknown): PhoneContext {
  fields(input, 'market,currency,timeZone');
  const { market, currency, timeZone } = input;
  if (
    typeof market !== 'string' ||
    !/^[A-Z]{2}$/.test(market) ||
    typeof currency !== 'string' ||
    !/^[A-Z]{3}$/.test(currency) ||
    typeof timeZone !== 'string' ||
    !timeZone ||
    timeZone.length > 128
  )
    throw invalid();
  return { market, currency, timeZone };
}
// Only server-side parsers can make proposals. No prices, actor, scope,
// settlement, link, executable instructions or customer-supplied URL are used.
export function proposePhoneAlert(
  alert: PhoneAlert,
  context: PhoneContext,
): PhoneProposal {
  const { app, text, at, title } = alert;
  const market: MarketCode = Object.hasOwn(marketPacks, context.market)
    ? (context.market as MarketCode)
    : 'OTHER';
  if (app === 'dialer') return { kind: 'call' };
  if (app === 'whatsapp' || app === 'whatsapp-business') {
    try {
      const draft = parsePastedOrder(text, market);
      if (
        draft.format === 'mise-v1' ||
        (!draft.warnings.length && draft.lines.some((l) => l.quantity !== null))
      )
        return {
          kind: 'order',
          format: draft.format,
          lines: draft.lines.length,
        };
    } catch {
      /* Keep an uncertain message for a person. */
    }
    return { kind: 'chat' };
  }
  if (market !== 'BD' || context.currency !== 'BDT') return { kind: 'review' };
  const payment = parsePaymentText(text, {
    market,
    currency: context.currency,
    timeZone: context.timeZone,
    receivedAt: at,
    sender: title,
  });
  if (
    payment.channel !== app ||
    payment.status !== 'recognized' ||
    payment.direction !== 'incoming' ||
    payment.currency !== context.currency ||
    !payment.amount
  )
    return { kind: 'review' };
  return {
    kind: 'payment',
    amount: payment.amount,
    reference: payment.reference,
    fromPhone: payment.fromPhone,
    receivedAt: payment.receivedAt,
  };
}
export function phoneReceipt(input: unknown, request: PhoneCapture) {
  fields(input, 'v,deviceId,key,captureId,state');
  if (
    input.v !== 1 ||
    input.deviceId !== request.deviceId ||
    input.key !== request.key ||
    !isDeviceId(input.captureId) ||
    (input.state !== 'accepted' && input.state !== 'existing')
  )
    throw invalid();
  return {
    v: 1,
    deviceId: request.deviceId,
    key: request.key,
    captureId: input.captureId,
    state: input.state,
  };
}
