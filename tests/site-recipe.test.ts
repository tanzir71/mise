import { expect, test } from 'vitest';
import {
  siteBoard,
  siteRecipe,
  siteOrders,
  reviewSample,
  type SiteRecipe,
} from '../packages/core/site-recipe';
const board = 'https://partner.example.test/live-orders';
const recipe: SiteRecipe = {
  version: 1,
  board,
  label: 'Example orders',
  currency: 'BDT',
  automatic: false,
  layout: {
    board: [['main', 0]],
    card: 'article',
    fields: [[['strong', 0]], [['span', 1]], [['b', 2]]],
  },
};
test('restricts teaching to exact order boards with optional page numbers', () => {
  expect(siteBoard(board + '?page=17')).toBe(board);
  for (const url of [
    board + '?page=0',
    board + '?access=seen',
    board + '#hash',
    board + '/checkout',
    board + '/sign-in',
    board + '/../orders',
    board.replace('https:', 'http:'),
    board.replace('live-orders', 'ordersummary'),
    board.replace('partner', 'user@partner'),
  ])
    expect(() => siteBoard(url)).toThrow();
});
test('stores structural steps without merchant HTML, text or executable selectors', () => {
  expect(siteRecipe(recipe)).toEqual(recipe);
  for (const layout of [
    { ...recipe.layout, html: 'private' },
    { ...recipe.layout, card: 'input' },
    { ...recipe.layout, board: [['form', 1]] },
    { ...recipe.layout, fields: [[['span', 1]], [['span', 1]], [['b', 2]]] },
    { ...recipe.layout, board: [['section', -1]] },
  ])
    expect(() => siteRecipe({ ...recipe, layout } as SiteRecipe)).toThrow();
  expect(() =>
    siteRecipe({ ...recipe, script: 'ignored' } as SiteRecipe),
  ).toThrow();
});
test('parses every card in minor units and rejects partial or duplicate boards', () => {
  const rows = [
    ['#KH-12', 'নাদিয়া', '৳৭২০'],
    ['Order ID: 43', 'Rima', 'Total: 1,02,550.25'],
  ];
  expect(siteOrders(rows, 'BDT')).toEqual([
    { id: 'KH-12', name: 'নাদিয়া', total: 72000 },
    { id: '43', name: 'Rima', total: 10255025 },
  ]);
  for (const row of [
    ['kh-12', 'Rima', '750'],
    ['#22', '', '320'],
    ['#22', 'A', '₹500'],
    ['none', 'Sam', '300'],
    ['#22', 'A', '99.999'],
  ])
    expect(() => siteOrders([...rows, row], 'BDT')).toThrow();
  expect(siteOrders([['ID-7', 'Ayu', 'Rp24.000,50']], 'IDR')[0].total).toBe(
    2400050,
  );
});
test('requires three different reviewed documents with new order numbers', () => {
  const sample = (n: number) =>
    siteOrders([['#KH-' + n, 'Rima', '৳50']], 'BDT');
  const first = reviewSample({ documents: [], numbers: [] }, 'a', sample(1));
  expect(() => reviewSample(first, 'a', sample(2))).toThrow();
  expect(() => reviewSample(first, 'b', sample(1))).toThrow();
  const third = reviewSample(
    reviewSample(first, 'b', sample(2)),
    'c',
    sample(3),
  );
  expect(third.documents).toHaveLength(3);
  expect(() => reviewSample(third, 'd', sample(4))).toThrow();
});
