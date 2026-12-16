import { formatMoney } from '../../../packages/core/money';
import {
  reviewSample,
  siteBoard,
  siteLayout,
  siteRecipe,
  siteOrders,
  type SiteCurrency,
  type SiteTrial,
  type SiteRecipe,
  type SiteOrder,
} from '../../../packages/core/site-recipe';
import { readSiteBoard } from './site-page';
import type { Action, PanelState } from './protocol';

export function setupSites() {
  const area = document.getElementById('teach') as HTMLDetailsElement;
  const el = (id: string) => document.getElementById('site-' + id)!;
  const input = (id: string) => el(id) as HTMLInputElement;
  const fieldset = el('inputs') as HTMLFieldSetElement;
  const say = (s: string) => {
    el('status').textContent = s;
  };
  let active = false,
    busy = false,
    generation = 0,
    expires = 0;
  let saved: SiteRecipe | undefined, draft: SiteRecipe | undefined;
  let trial: SiteTrial = { documents: [], numbers: [] },
    pending: SiteTrial | undefined;
  let timer: number | undefined, expiry: number | undefined;
  const worker = (action: Action): Promise<PanelState> =>
    chrome.runtime.sendMessage(action);
  function clearOrders() {
    pending = undefined;
    el('data').hidden = true;
    el('cards').replaceChildren();
    el('count').textContent = '';
  }
  function discard() {
    generation++;
    draft = undefined;
    trial = { documents: [], numbers: [] };
    input('page').value = '';
    input('label').value = '';
    input('auto').checked = false;
    clearOrders();
    say('');
  }
  function render() {
    if (!active || !area.open || !saved?.automatic || busy) {
      window.clearInterval(timer);
      timer = undefined;
    }
    el('first').hidden = !!saved;
    fieldset.hidden = !!saved || !!draft;
    el('first').querySelector('h2')!.textContent = draft
      ? 'Review the order fields'
      : 'First time on this website';
    el('first').querySelector('p')!.textContent = draft
      ? draft.board + ' · ' + draft.currency
      : 'Open one orders tab. Point to three fields on one card, then check three different pages. Only use a website you’re allowed to read.';
    fieldset.disabled = busy || !!draft;
    el('saved').hidden = !saved;
    el('draft').hidden = !draft;
    el('point').hidden = !!draft;
    el('steps').hidden = !!draft;
    el('accept').hidden = !pending;
    el('test').hidden = trial.documents.length >= 3 || !!pending;
    el('settings').hidden = trial.documents.length !== 3;
    el('progress').textContent =
      trial.documents.length + ' of 3 sample pages confirmed';
    for (const id of ['test', 'reset', 'read', 'remove', 'accept', 'save'])
      input(id).disabled = busy;
    el('title').textContent = saved?.label ?? '';
    el('scope').textContent = saved
      ? saved.board +
        ' · ' +
        saved.currency +
        (saved.automatic ? ' · Every 60 seconds' : ' · By hand')
      : '';
    if (active && area.open && saved?.automatic && !busy && timer === undefined)
      timer = window.setInterval(() => void run('auto'), 60000);
  }
  function show(orders: SiteOrder[], currency: SiteCurrency, canCopy: boolean) {
    el('cards').replaceChildren();
    el('data').hidden = false;
    el('count').textContent =
      orders.length + (orders.length === 1 ? ' order' : ' orders') + ' found';
    for (const order of orders) {
      const card = document.createElement('article');
      const values = [
        ['1 · Order ID', order.id],
        ['2 · Name', order.name],
        ['3 · Total', formatMoney(order.total, currency)],
      ];
      for (const [title, value] of values) {
        const row = document.createElement('div'),
          label = document.createElement('span'),
          text = document.createElement('strong');
        const badge = document.createElement('i');
        badge.textContent = title[0];
        badge.setAttribute('aria-hidden', 'true');
        label.append(badge, title.slice(4));
        text.textContent = value;
        row.append(label, text);
        card.append(row);
      }
      if (canCopy) {
        const button = document.createElement('button');
        button.textContent = 'Copy order';
        button.onclick = async () => {
          const copy = values.map(([, value]) => value).join('\n');
          try {
            await navigator.clipboard.writeText(copy);
            say('Order copied. Review it in Mise before saving.');
          } catch {
            const manual = document.createElement('textarea');
            manual.readOnly = true;
            manual.value = copy;
            manual.setAttribute('aria-label', 'Copy by hand');
            button.replaceWith(manual);
            manual.focus();
            manual.select();
          }
        };
        card.append(button);
      }
      el('cards').append(card);
    }
  }
  async function run(
    mode: 'point' | 'test' | 'save' | 'read' | 'auto' | 'remove',
  ) {
    if (busy || !active || !area.open || Date.now() >= expires) return;
    const token = generation,
      valid = () =>
        active && area.open && token === generation && Date.now() < expires;
    busy = true;
    render();
    let revoke: string | undefined;
    try {
      if (mode === 'remove') {
        const view = await worker({ action: 'site-clear' });
        if (!view || view.site) throw Error();
        saved = undefined;
        discard();
        say('Website removed.');
        return;
      }
      if (
        mode === 'save' &&
        (!draft ||
          trial.documents.length !== 3 ||
          pending ||
          !input('label').value.trim())
      ) {
        say('Confirm three sample pages and name the source first.');
        return;
      }
      const config = saved ?? draft;
      const board = config?.board ?? siteBoard(input('page').value.trim());
      const currency =
        config?.currency ?? (input('currency').value as SiteCurrency);
      const pattern = new URL(board).origin + '/*',
        scope = { origins: [pattern] };
      if (mode !== 'save') clearOrders();
      if (mode === 'auto') {
        if (!(await chrome.permissions.contains(scope))) throw Error();
      } else {
        const [prior, approved] = await Promise.all([
          chrome.permissions.contains(scope),
          chrome.permissions.request(scope),
        ]);
        if (!approved) throw Error();
        if (!prior) revoke = pattern;
      }
      if (!valid()) return;
      if (mode === 'save' && draft) {
        const recipe = siteRecipe({
          ...draft,
          label: input('label').value.trim(),
          automatic: input('auto').checked,
        });
        const result = await worker({ action: 'site-save', board, recipe });
        if (!result?.siteAllowed || !result.site) throw Error();
        revoke = undefined;
        saved = siteRecipe(result.site);
        discard();
        say('Source saved on this PC. Open the orders tab to read it.');
        return;
      }
      const permission = await worker({ action: 'site-access', board });
      if (
        !permission?.siteAllowed ||
        JSON.stringify(
          permission.site ? siteRecipe(permission.site) : undefined,
        ) !== JSON.stringify(saved)
      )
        throw Error();
      if (saved) revoke = undefined;
      if (!valid()) return;
      const tabs = (
        await chrome.tabs.query({ url: pattern, currentWindow: true })
      ).filter((tab) => {
        try {
          return tab.url && siteBoard(tab.url) === board;
        } catch {
          return false;
        }
      });
      const [tab] = tabs;
      if (
        tabs.length !== 1 ||
        tab.id === undefined ||
        !tab.url ||
        tab.pendingUrl ||
        tab.incognito ||
        tab.discarded ||
        tab.status !== 'complete'
      )
        throw Error();
      if (!valid()) return;
      say(
        config
          ? 'Reading the order cards…'
          : 'On one order, click the number, the customer name and the total. Esc stops pointing.',
      );
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        world: 'ISOLATED',
        func: readSiteBoard,
        args: [tab.url, config?.layout ?? null],
      });
      if (!valid()) return;
      const current = await chrome.tabs.get(tab.id);
      if (
        current.url !== tab.url ||
        current.pendingUrl ||
        !frame?.result ||
        !frame.documentId ||
        frame.frameId !== 0
      )
        throw Error();
      const layout = siteLayout(frame.result.layout),
        orders = siteOrders(frame.result.rows, currency);
      if (!saved) {
        const approval = await worker({ action: 'site-access', board });
        if (!valid()) return;
        if (!approval?.siteAllowed || approval.site) throw Error();
        if (!draft) {
          const label = new URL(board).hostname.slice(0, 40) + ' orders';
          draft = siteRecipe({
            board,
            layout,
            label,
            currency,
            automatic: false,
            version: 1,
          });
          input('label').value = label;
        }
        try {
          pending = reviewSample(trial, frame.documentId, orders);
        } catch {
          say('Open another sample page with at least one different order.');
          return;
        }
      }
      show(orders, currency, !!saved);
      say(
        saved
          ? 'Read every visible order. Check the values against the site.'
          : 'Check every card against the site before confirming this sample.',
      );
    } catch {
      if (valid()) {
        clearOrders();
        say(
          'Couldn’t read this layout. Check the exact HTTPS orders address, access, and one visible tab. Start over or enter the orders by hand.',
        );
      }
    } finally {
      if (revoke)
        await chrome.permissions
          .remove({ origins: [revoke] })
          .catch(() => false);
      busy = false;
      render();
    }
  }
  el('accept').onclick = () => {
    if (!active || !pending || !draft || busy || Date.now() >= expires) return;
    trial = pending;
    clearOrders();
    say(
      trial.documents.length === 3
        ? 'All three pages matched. Save this layout to read future orders.'
        : 'In the same tab, open a different sample page on this board.',
    );
    render();
  };
  for (const action of ['point', 'test', 'save', 'read', 'remove'] as const)
    el(action).onclick = () => void run(action);
  el('reset').onclick = () => {
    discard();
    render();
  };
  area.ontoggle = () => {
    if (!area.open) discard();
    render();
    if (area.open && saved?.automatic) void run('auto');
  };
  function access(view: PanelState) {
    window.clearTimeout(expiry);
    expires = view.expiresAt ?? 0;
    active = view.state === 'paired' && !view.paused && Date.now() < expires;
    area.hidden = !active;
    if (!active) {
      area.open = false;
      discard();
      saved = undefined;
    } else {
      const current = view.site ? siteRecipe(view.site) : undefined;
      if (JSON.stringify(saved) !== JSON.stringify(current)) discard();
      saved = current;
      expiry = window.setTimeout(
        () => access(view),
        Math.min(expires - Date.now(), 2000000000),
      );
    }
    render();
  }
  return access;
}
