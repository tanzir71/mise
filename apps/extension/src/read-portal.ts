import {
  parsePortalRecipe,
  portalOrder,
  type PortalOrder,
  type PortalTarget,
} from '../../../packages/core/portal-recipe';

export type PortalRead =
  | { state: 'signed-out' | 'recipe-broken' | 'stopped'; orders: [] }
  | { state: 'listening'; revision: number; orders: PortalOrder[] };

const excluded =
  'input,textarea,select,button,form,script,style,noscript,template,iframe,[contenteditable],[hidden],[aria-hidden="true"]';
const broken = () => Error('Check the portal manually.');
function matches(
  scope: Document | Element,
  selector: string,
  limit: number,
): Element[] {
  const found = scope.querySelectorAll(selector);
  if (found.length > limit) throw broken();
  const elements = Array.from(found);
  if (
    elements.some(
      (el) =>
        el.closest(excluded) ||
        (typeof el.checkVisibility === 'function' &&
          !el.checkVisibility({
            visibilityProperty: true,
            opacityProperty: true,
          })),
    )
  )
    throw broken();
  return elements;
}
function required(scope: Document | Element, selector: string) {
  const [el] = matches(scope, selector, 1);
  if (!el) throw broken();
  return el;
}
function field(parent: Element, selector: string) {
  const el = required(parent, selector);
  if (el.querySelector(excluded)) throw broken();
  const text = (el as HTMLElement).innerText ?? el.textContent;
  if (typeof text !== 'string') throw broken();
  return text;
}

/** An incomplete list cannot be treated as an empty shop or a successful read.
 * The caller supplies the top-level tab address independently of the recipe.
 * Sensitive login pages are recognized solely by a marker. */
export function readPortal(
  doc: Document,
  address: string,
  target: PortalTarget,
  value: unknown,
): PortalRead {
  if (address !== target.url) return { state: 'stopped', orders: [] };
  try {
    const { source, revision, selectors: s } = parsePortalRecipe(value, target);
    if (doc.querySelector(s.signedOut))
      return { state: 'signed-out', orders: [] };
    const board = required(doc, s.board);
    const rows = matches(board, s.order, 250);
    const empty = matches(board, s.empty, 1).length === 1;
    if (empty !== (rows.length === 0)) throw broken();
    const orders = new Map<string, PortalOrder>();
    for (const row of rows) {
      if (row.querySelector(s.order)) throw broken();
      const next = portalOrder(source, {
        id: field(row, s.id),
        customer: field(row, s.customer),
        status: field(row, s.status),
        total: field(row, s.total),
        items: matches(row, s.item, 100).map((line) => ({
          name: field(line, s.name),
          quantity: field(line, s.quantity),
          lineTotal: field(line, s.lineTotal),
        })),
      });
      const prior = orders.get(next.orderId);
      if (prior && JSON.stringify(prior) !== JSON.stringify(next))
        throw broken();
      orders.set(next.orderId, next);
    }
    return { state: 'listening', revision, orders: [...orders.values()] };
  } catch {
    return { state: 'recipe-broken', orders: [] };
  }
}
