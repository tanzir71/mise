import { ocrRead, type OcrRead } from './ocr.ts';

export interface VisionScope {
  businessId: string;
  outletId: string;
  memberId: string;
  role: 'owner' | 'manager';
}
export interface VisionPrice {
  currency: string;
  priceMinor: number;
  capMinor: number;
}
export interface VisionQuote extends VisionPrice {
  v: 1;
  outletId: string;
  provider: string;
  month: string;
  spentMinor: number;
  policy: string;
}
export const visionId = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(v);
export const visionInteger = (v: unknown): v is number =>
  typeof v === 'number' &&
  Number.isSafeInteger(v) &&
  v >= 0 &&
  v <= 1_000_000_000_000;
export const visionMonth = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(v);
export const visionLabel = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9 ._()-]{0,63}$/.test(v) &&
  v === v.trim();
export function visionFields(
  value: unknown,
  fields: string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(value, key))
  );
}
const invalid = () => Error('Check the online reader settings.');
export function visionPrice(value: unknown): VisionPrice {
  if (
    !visionFields(value, ['currency', 'priceMinor', 'capMinor']) ||
    typeof value.currency !== 'string' ||
    !/^[A-Z]{3}$/.test(value.currency) ||
    !visionInteger(value.priceMinor) ||
    !visionInteger(value.capMinor) ||
    value.priceMinor < 1 ||
    value.capMinor < value.priceMinor
  )
    throw invalid();
  return {
    currency: value.currency,
    priceMinor: value.priceMinor,
    capMinor: value.capMinor,
  };
}
export function parseVisionQuote(
  value: unknown,
  outletId: string,
  currency: string,
): VisionQuote {
  if (
    !visionFields(value, [
      'v',
      'outletId',
      'currency',
      'provider',
      'month',
      'priceMinor',
      'spentMinor',
      'capMinor',
      'policy',
    ]) ||
    value.v !== 1 ||
    !visionId(value.outletId) ||
    value.outletId !== outletId ||
    value.currency !== currency ||
    !visionLabel(value.provider) ||
    !visionMonth(value.month) ||
    !visionInteger(value.spentMinor) ||
    typeof value.policy !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.policy)
  )
    throw invalid();
  const price = visionPrice({
    currency: value.currency,
    priceMinor: value.priceMinor,
    capMinor: value.capMinor,
  });
  return {
    v: 1,
    outletId,
    provider: value.provider,
    month: value.month,
    spentMinor: value.spentMinor,
    policy: value.policy,
    ...price,
  };
}
// A language model has no calibrated line confidence or trustworthy boxes.
// Preserve literal text for the existing editable OCR review, never instructions.
export function visionTranscript(text: unknown): OcrRead {
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 32768 ||
    text.split(/\r?\n/).length > 500 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(
      text,
    )
  )
    throw invalid();
  return ocrRead({ text });
}
export function parseVisionResult(
  input: unknown,
  quote: VisionQuote,
  id: string,
): OcrRead {
  if (
    !visionFields(input, [
      'v',
      'requestId',
      'outletId',
      'policy',
      'month',
      'spentMinor',
      'read',
    ]) ||
    input.v !== 1 ||
    input.requestId !== id ||
    input.outletId !== quote.outletId ||
    input.month !== quote.month ||
    input.policy !== quote.policy ||
    !visionInteger(input.spentMinor) ||
    input.spentMinor < quote.spentMinor + quote.priceMinor ||
    input.spentMinor > quote.capMinor ||
    !visionFields(input.read, ['text', 'lines', 'confidence'])
  )
    throw invalid();
  const read = visionTranscript(input.read.text);
  if (
    input.read.confidence !== null ||
    !Array.isArray(input.read.lines) ||
    input.read.lines.length !== read.lines.length ||
    input.read.lines.some(
      (line, index) =>
        !visionFields(line, ['text', 'box', 'confidence']) ||
        line.text !== read.lines[index].text ||
        line.box !== null ||
        line.confidence !== null,
    )
  )
    throw invalid();
  return read;
}
