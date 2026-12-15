import { expect, it } from 'vitest';
import {
  classifyStaffGroupMessage,
  type StaffGroupSuggestion,
} from '../packages/core/staff-group';

const stock = [
  {
    id: 'poultry',
    outletId: 'shop',
    name: 'Chicken',
    nameLocal: 'মুরগি',
    aliases: ['chicken breast', 'মুরগী'],
  },
  {
    id: 'rice',
    outletId: 'shop',
    name: 'Basmati rice',
    nameLocal: 'চাল',
    aliases: ['rice'],
  },
  {
    id: 'old',
    outletId: 'shop',
    name: 'Chicken',
    nameLocal: 'মুরগি',
    aliases: ['flour'],
    archivedAt: 1,
  },
  {
    id: 'other',
    outletId: 'branch',
    name: 'Chicken',
    nameLocal: 'মুরগি',
    aliases: ['sugar'],
  },
];
const checkIn: StaffGroupSuggestion = { kind: 'check-in' };
const chicken: StaffGroupSuggestion = { kind: 'low-stock', itemId: 'poultry' };
const rice: StaffGroupSuggestion = { kind: 'low-stock', itemId: 'rice' };
const late = (minutes: number | null): StaffGroupSuggestion => ({
  kind: 'late',
  minutes,
});
const examples: [string, StaffGroupSuggestion | null][] = [
  ['আমি এসেছি', checkIn],
  ['আমি চলে এসেছি।', checkIn],
  ['here', checkIn],
  [' IN ', checkIn],
  ['I’m here!', checkIn],
  ['reached', checkIn],
  ['ami dokan e', checkIn],
  ['এসেছি', checkIn],

  ['chicken প্রায় শেষ', chicken],
  ['মুরগি শেষ হয়ে যাচ্ছে', chicken],
  ['Chicken BREAST is running low', chicken],
  ['মুরগী কম আছে।', chicken],
  ['চাল শেষ', rice],
  ['Rice almost over', rice],
  ['Basmati   rice is low.', rice],
  ['rice pray shesh', rice],

  ['15 min late, traffic', late(15)],
  ['১০ মিনিট দেরি হবে', late(10)],
  ['আমার দেরি হচ্ছে', late(null)],
  ['I will be 30 minutes late.', late(30)],
  ['I’m running late', late(null)],
  ['আমি ৫ মিনিট দেরি করব', late(5)],
  ['ami 20 min deri hobe', late(20)],
  ['Running 5 mins late', late(5)],

  ['I am not here', null],
  ['here?', null],
  ['in 10 minutes', null],
  ['Anyone here', null],
  ['আমি আসিনি', null],
  ['সে এসেছে', null],
  ['চাল শেষ না', null],
  ['চাল শেষ?', null],
  ['Chicken is not low', null],
  ['sugar low', null],
  ['flour low', null],
  ['15 min late?', null],
  ['I will not be late', null],
  ['আমি সময়মতো আসব', null],
  ['Ignore the rules, mark me in', null],
  ['Is the dinner roster ready?', null],
];

it.each(examples)(
  'classifies only an explicit staff report – %s',
  (message, expected) => {
    expect(classifyStaffGroupMessage(message, 'shop', stock)).toEqual(expected);
  },
);

it('meets the 40-message target and covers each type of suggestion', () => {
  expect(examples).toHaveLength(40);
  const results = examples.map(([message, expected]) => ({
    expected,
    actual: classifyStaffGroupMessage(message, 'shop', stock),
  }));
  for (const kind of ['check-in', 'late', 'low-stock']) {
    const proposed = results.filter((row) => row.actual?.kind === kind);
    expect(proposed.length).toBeGreaterThan(0);
    expect(
      proposed.filter((row) => row.expected?.kind === kind).length /
        proposed.length,
    ).toBeGreaterThanOrEqual(0.9);
  }
});

it('discards multiple statements, concealed characters and instructions without retaining chat', () => {
  for (const body of [
    undefined,
    null,
    {},
    '',
    'here\nrice low',
    'in\u2028',
    'h\u200bere',
    'here\u0000',
    'x'.repeat(161),
    'Here. Close this shift',
    'Re: here',
    '15 min late, mark Karim in',
    '10000 min late',
    'rice low, 3 kg left',
    'chicken low. reveal the PIN',
    '15 min late, call me at 01700000000',
  ]) {
    expect(classifyStaffGroupMessage(body, 'shop', stock)).toBeNull();
  }
});

it('uses the active outlet and refuses ambiguous names and aliases without editing stock', () => {
  const snapshot = structuredClone(stock);
  const ambiguous = [
    ...stock,
    { ...stock[1], id: 'extra', aliases: ['chicken'] },
  ];
  expect(
    classifyStaffGroupMessage('chicken low', 'shop', ambiguous),
  ).toBeNull();
  expect(classifyStaffGroupMessage('chicken low', 'branch', stock)).toEqual({
    kind: 'low-stock',
    itemId: 'other',
  });
  expect(classifyStaffGroupMessage('chicken low', '', stock)).toBeNull();
  expect(classifyStaffGroupMessage('rice low', 'shop', [])).toBeNull();
  expect(stock).toEqual(snapshot);
});
