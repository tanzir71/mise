import type { StockItem } from './models.ts';
import { stockNameKey } from './stock-quantity.ts';

export type StaffGroupSuggestion =
  | { kind: 'check-in' }
  | { kind: 'late'; minutes: number | null }
  | { kind: 'low-stock'; itemId: string };

type GroupStockItem = Pick<
  StockItem,
  'id' | 'outletId' | 'name' | 'nameLocal' | 'aliases' | 'archivedAt'
>;

export type StaffGroupCandidate =
  | Exclude<StaffGroupSuggestion, { kind: 'low-stock' }>
  | { kind: 'low-stock'; name: string };

// Match a complete statement. Quotes, questions, negation and embedded
// commands must never be detected by searching for a word such as “in”.
const arrival =
  /^(?:here|in|i am here|i'm here|arrived|reached|at the shop|(?:আমি )?(?:চলে )?এসেছি|আমি দোকানে|(?:ami )?(?:chole )?(?:eshechi|aisi)|ami dokan e)$/u;
const delays = [
  /^(?:(?:i am |i'm )?running |i am |i'm |i'll be |i will be )?(?:([1-9]\d{0,2}) min(?:ute)?s? )?late$/u,
  /^(?:আমার |আমি )?(?:([1-9]\d{0,2}) মিনিট )?(?:দেরি|দেরী) (?:হবে|হচ্ছে|করব)$/u,
  /^(?:ami )?(?:([1-9]\d{0,2}) min )?deri hobe$/u,
];
const low =
  /^(.+?) (?:প্রায় শেষ|শেষ হয়ে যাচ্ছে|শেষ|কম আছে|প্রায় ফুরিয়ে গেছে|(?:is )?(?:almost (?:over|out|finished)|running low|low)|shesh|pray shesh)$/u;

// Only for a selected staff group. The receiver resolves a candidate against
// the outlet's current stock inside the same transaction that admits it.
export function staffGroupCandidate(body: unknown): StaffGroupCandidate | null {
  if (
    typeof body !== 'string' ||
    !body ||
    body.length > 160 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(body)
  )
    return null;
  const line = stockNameKey(body)
    .replace(/[.!।]$/u, '')
    .trimEnd();
  const status = line.replaceAll('’', "'");
  if (arrival.test(status)) return { kind: 'check-in' };
  // Strip only a recognized reason. Never accept arbitrary text after a report.
  const delay = status.replace(
    /(?:, ?| )(?:traffic|জ্যাম|জ্যামে আটকে আছি)$/u,
    '',
  );
  for (const pattern of delays) {
    const match = pattern.exec(delay);
    if (match)
      return { kind: 'late', minutes: match[1] ? Number(match[1]) : null };
  }
  const name = low.exec(line)?.[1];
  return name ? { kind: 'low-stock', name } : null;
}

export function classifyStaffGroupMessage(
  body: unknown,
  outletId: string,
  items: readonly GroupStockItem[],
): StaffGroupSuggestion | null {
  if (!outletId?.trim()) return null;
  const suggestion = staffGroupCandidate(body);
  if (suggestion?.kind !== 'low-stock') return suggestion;
  const { name } = suggestion;
  let itemId: string | undefined;
  for (const item of items) {
    if (item.outletId !== outletId || item.archivedAt !== undefined) continue;
    if (
      ![item.name, item.nameLocal, ...item.aliases].some(
        (alias) => alias && stockNameKey(alias) === name,
      )
    )
      continue;
    if (itemId !== undefined) return null;
    itemId = item.id;
  }
  return itemId ? { kind: 'low-stock', itemId } : null;
}
