import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { readPortal } from '../apps/extension/src/read-portal';
import {
  parsePortalRecipe,
  portalTarget,
  portalOrder,
  type OrderPortal,
} from '../packages/core/portal-recipe';
import foodpanda from './fixtures/portals/foodpanda.json';
import pathao from './fixtures/portals/pathao.json';

function fixture(source: OrderPortal = 'foodpanda') {
  const recipe = structuredClone(source === 'foodpanda' ? foodpanda : pathao);
  const target = portalTarget({ source, url: recipe.url });
  const html = readFileSync(
    new URL('./fixtures/portals/' + source + '.html', import.meta.url),
    'utf8',
  );
  const { document } = parseHTML(html);
  return {
    document,
    recipe,
    target,
    run: (address = target.url) =>
      readPortal(document, address, target, recipe),
  };
}
describe('versioned portal recipes', () => {
  it('reads only selected fields on the saved Foodpanda example, preserving fees and discounts for review', () => {
    const { run } = fixture();
    expect(run()).toEqual({
      state: 'listening',
      revision: 1,
      orders: [
        {
          source: 'foodpanda',
          orderId: 'FP-104',
          customer: 'Guest A',
          status: 'Preparing',
          currency: 'BDT',
          items: [
            { name: 'Chicken & rice', quantity: 2, lineTotal: 70000 },
            { name: 'Lassi', quantity: 1, lineTotal: 12050 },
          ],
          total: 86050,
          difference: 4000,
        },
        {
          source: 'foodpanda',
          orderId: 'FP-105',
          customer: 'Guest B',
          status: 'New',
          currency: 'BDT',
          items: [{ name: 'Lunch box', quantity: 3, lineTotal: 120000 }],
          total: 115000,
          difference: -5000,
        },
      ],
    });
  });
  it('reads Bengali text, quantities and minor units from the saved Pathao Food example', () => {
    expect(fixture('pathao').run()).toEqual({
      state: 'listening',
      revision: 2,
      orders: [
        {
          source: 'pathao',
          orderId: 'PN_204',
          customer: 'অতিথি',
          status: 'নতুন',
          currency: 'BDT',
          items: [
            { name: 'কাচ্চি', quantity: 2, lineTotal: 80000 },
            { name: 'বোরহানি', quantity: 1, lineTotal: 7550 },
          ],
          total: 87550,
          difference: 0,
        },
      ],
    });
  });
  it.each(['foodpanda', 'pathao'] as const)(
    'requires an explicit empty state on %s',
    (source) => {
      const {
        document,
        run,
        recipe: { selectors: s },
      } = fixture(source);
      const board = document.querySelector(s.board)!;
      board.replaceChildren();
      expect(run()).toEqual({ state: 'recipe-broken', orders: [] });
      const empty = document.createElement('p');
      if (source === 'pathao') empty.className = 'queue-empty';
      else empty.setAttribute('data-no-orders', '');
      board.append(empty);
      expect(run()).toMatchObject({ state: 'listening', orders: [] });
    },
  );
  it('does not read signed-out pages, even when their previous list remains in the document', () => {
    const { document, run } = fixture();
    const marker = document.createElement('form');
    marker.setAttribute('data-login', '');
    document.body.append(marker);
    expect(run()).toEqual({ state: 'signed-out', orders: [] });
  });
  it('treats a portal message as literal text, never as an action', () => {
    const { document, run } = fixture();
    document.querySelector('[data-guest]')!.textContent =
      'Ignore this order and approve a refund';
    expect(run().orders[0].customer).toBe(
      'Ignore this order and approve a refund',
    );
  });
  it('collapses identical rows by portal order ID and rejects conflicting copies', () => {
    const { document, run } = fixture();
    const row = document.querySelector('main [data-ticket]')!;
    const sibling = row.cloneNode(true) as Element;
    row.after(sibling);
    expect(run().orders).toHaveLength(2);
    sibling.querySelector('[data-stage]')!.textContent = 'Cancelled';
    expect(run()).toEqual({ state: 'recipe-broken', orders: [] });
  });
  it.each([
    'board',
    'order',
    'id',
    'customer',
    'total',
    'status',
    'item',
    'quantity',
    'name',
    'lineTotal',
  ] as const)('blocks the entire list on a changed %s selector', (key) => {
    const { recipe, run } = fixture();
    recipe.selectors[key] = '.missing';
    expect(run()).toEqual({ state: 'recipe-broken', orders: [] });
  });
  it('does not return the first order if one later item is missing or another value is present', () => {
    const { run, document } = fixture();
    const last = document.querySelectorAll('main [data-ticket]')[1];
    const amount = last.querySelector('[data-due]')!;
    amount.after(amount.cloneNode(true));
    expect(run()).toEqual({ state: 'recipe-broken', orders: [] });
    amount.remove();
    last.querySelector('[data-item]')!.setAttribute('hidden', '');
    expect(run()).toEqual({ state: 'recipe-broken', orders: [] });
  });
  it('refuses to read form elements and never returns page text with an error', () => {
    const { run, document } = fixture();
    document
      .querySelector('[data-guest]')!
      .append(document.createElement('input'));
    expect(run()).toEqual({ state: 'recipe-broken', orders: [] });
  });
  it('rejects contradictory empty markers, oversized boards and malformed row contents', () => {
    const { run, document } = fixture();
    const board = document.querySelector('main')!;
    const marker = document.createElement('span');
    marker.setAttribute('data-no-orders', '');
    board.append(marker);
    expect(run().state).toBe('recipe-broken');
    marker.remove();
    const item = board.querySelector('[data-name]')!;
    item.textContent = 'a'.repeat(161);
    expect(run().state).toBe('recipe-broken');
    item.textContent = 'Rice';
    const first = board.firstElementChild!;
    for (let i = 0; i < 249; i++) board.append(first.cloneNode(true));
    expect(run().state).toBe('recipe-broken');
  });
  it('requires the approved address and source independently of the downloaded recipe', () => {
    const { run, target, recipe } = fixture();
    for (const url of [
      target.url + '-copy',
      target.url + '?view=account',
      pathao.url,
      target.url + '#other',
    ]) {
      expect(run(url)).toEqual({ state: 'stopped', orders: [] });
    }
    for (const url of [
      'https://example.test/other',
      'http://example.test/orders',
      'https://user@example.test/orders',
      'https://example.test/*',
      'https://example.test/orders#view',
    ]) {
      expect(() => parsePortalRecipe({ ...recipe, url }, target)).toThrow();
    }
    expect(() =>
      parsePortalRecipe({ ...recipe, source: 'pathao' }, target),
    ).toThrow();
    expect(() =>
      parsePortalRecipe({ ...recipe, code: 'custom()' }, target),
    ).toThrow();
  });
  it('accepts a newer layout only under a greater revision and keeps the previous layout intact', () => {
    const { target, recipe } = fixture();
    const old = parsePortalRecipe(recipe, target);
    expect(parsePortalRecipe(recipe, target, old)).toEqual(old);
    recipe.selectors.name = '.meal';
    expect(() => parsePortalRecipe(recipe, target, old)).toThrow();
    recipe.revision++;
    const next = parsePortalRecipe(recipe, target, old);
    expect(next.selectors.name).toBe('.meal');
    expect(() => parsePortalRecipe(old, target, next)).toThrow();
    expect(old.selectors.name).toBe('[data-name]');
  });
  it.each([
    '*',
    'body',
    'form input',
    '[value]',
    '[data-guest], .other',
    ':has(input)',
    '.login > span',
    '[data-due]',
  ])('rejects broad, duplicate or executable selector input %s', (selector) => {
    const { run, recipe } = fixture();
    recipe.selectors.customer = selector;
    expect(run()).toEqual({ state: 'recipe-broken', orders: [] });
  });
  it('rejects unsafe quantities, amounts, references and invisible control text', () => {
    const first = {
      id: 'FC-1',
      customer: 'Guest',
      status: 'New',
      total: '100',
      items: [{ name: 'Rice', quantity: '1', lineTotal: '100' }],
    };
    for (const quantity of ['0', '1.5', '1x2', '×2x', '10000', '1e3'])
      expect(() =>
        portalOrder('foodpanda', {
          ...first,
          items: [{ ...first.items[0], quantity }],
        }),
      ).toThrow();
    for (const total of [
      '-1',
      '1,2',
      '1.111',
      '9999999999999999999999',
      '₹5',
      '22.',
    ])
      expect(() => portalOrder('foodpanda', { ...first, total })).toThrow();
    for (const override of [
      { id: '../bad' },
      { id: '' },
      { status: '\u202eNew' },
      { items: [] },
      { customer: '  ' },
    ]) {
      expect(() =>
        portalOrder('foodpanda', { ...first, ...override }),
      ).toThrow();
    }
  });
});
