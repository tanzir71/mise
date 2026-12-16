import { parseCloudConnection } from '../../../packages/core/cloud-connection';
import { pairingCode } from '../../../packages/core/device-access';
import { formatMoney } from '../../../packages/core/money';
import { serviceReportLifetime } from '../../../packages/core/service-health';
import {
  portalTarget,
  type OrderPortal,
} from '../../../packages/core/portal-recipe';
import type { Action, PanelState, PortalStatus } from './protocol';
import './panel.css';
import { setupCouriers } from './courier-panel';
import { setupSites } from './site-panel';
import { setupAddress } from './updates';

const node = (id: string) => document.getElementById(id)!;
const names = { foodpanda: 'Foodpanda', pathao: 'Pathao Food' };
const statuses = {
  stopped: 'Check portal',
  opening: 'Opening…',
  listening: 'Reading',
  'signed-out': 'Sign in on PC',
  'recipe-broken': 'Check layout',
};
function element<K extends keyof HTMLElementTagNameMap>(
  type: K,
  text: string,
  style = '',
) {
  const el = document.createElement(type);
  el.textContent = text;
  el.className = style;
  return el;
}
function button(label: string, click: () => void) {
  const b = element('button', label);
  b.type = 'button';
  b.addEventListener('click', click);
  return b;
}
function feedback(message: string) {
  node('feedback').textContent = message;
}
async function copy(text: string, holder: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text);
    feedback('Copied.');
  } catch {
    const range = document.createRange();
    range.selectNodeContents(holder);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    feedback('Select the text and copy it by hand.');
  }
}
function origin(url: string) {
  return new URL(url).protocol + '//' + new URL(url).hostname + '/*';
}
async function permit(url: string) {
  return chrome.permissions.request({ origins: [origin(url)] });
}
function sourceBox(source: OrderPortal, view: PanelState) {
  const target = view.targets?.[source],
    report = view.reports?.find((r) => r.source === source);
  const box = element('details', '', 'box'),
    header = element('summary', '', 'heading'),
    body = element('div', '', 'body');
  box.dataset.source = source;
  box.open = !target;
  const status = target
    ? view.paused
      ? 'Paused'
      : report
        ? statuses[report.state]
        : 'Waiting'
    : 'Setup needed';
  header.append(
    element('strong', names[source]),
    element(
      'span',
      status,
      report && report.state !== 'listening' ? 'problem' : '',
    ),
  );
  if (target) {
    box.dataset.url = target.url;
    body.append(
      element('p', target.url),
      button(
        'Remove ' + names[source],
        () => void run({ action: 'remove', source }),
      ),
    );
  } else {
    const input = element('input', '');
    input.type = 'url';
    input.autocomplete = 'off';
    input.placeholder = 'https://';
    const label = element('label', names[source] + ' orders URL');
    label.append(input);
    const allow = button('Allow ' + names[source], () => {
      try {
        const selected = portalTarget({ source, url: input.value.trim() });
        void permit(selected.url)
          .then((ok) =>
            ok
              ? run({ action: 'allow', target: selected })
              : feedback('Access was declined. Check orders in the portal.'),
          )
          .catch(() =>
            feedback('Check this portal address and browser access.'),
          );
      } catch {
        feedback('Use the full HTTPS orders page without a query or fragment.');
      }
    });
    body.append(label, allow);
  }
  box.append(header, body);
  return box;
}
function previews(report: PortalStatus) {
  const box = element('div', '', 'box'),
    head = element('div', '', 'heading');
  head.append(
    element('strong', names[report.source] + ' · On the portal'),
    element('span', String(report.orders.length)),
  );
  box.append(head);
  if (report.issue)
    box.append(
      element(
        'p',
        report.issue === 'start'
          ? 'Ask a manager to start service again.'
          : 'Import unconfirmed. Check the queue before copying an order.',
        'body',
      ),
    );
  for (const order of report.orders) {
    const row = element('div', '', 'item'),
      summary = element('div', ''),
      heading = element('h3', '#' + order.orderId);
    heading.append(element('span', formatMoney(order.total, 'BDT')));
    const items = order.items.map(
      (i) =>
        i.name + ' ×' + i.quantity + ' · ' + formatMoney(i.lineTotal, 'BDT'),
    );
    summary.append(
      heading,
      ...items.map((item) => element('p', item)),
      element('p', order.customer + ' · ' + order.status),
    );
    if (order.difference)
      summary.append(
        element(
          'p',
          formatMoney(Math.abs(order.difference), 'BDT') +
            (order.difference > 0 ? ' above' : ' below') +
            ' item total',
        ),
      );
    const delivery = report.delivered?.find(
      (row) => row.orderId === order.orderId,
    );
    if (delivery) {
      const changed = delivery.state === 'changed';
      summary.append(
        element(
          'p',
          changed
            ? 'Changed on portal · Review ' + delivery.number
            : 'In queue · ' + delivery.number,
          changed ? 'review' : 'saved',
        ),
      );
    }
    const text = [
      names[order.source] + ' #' + order.orderId,
      order.customer,
      ...items,
      formatMoney(order.total, 'BDT'),
      order.status,
    ].join('\n');
    const copyOrder = button('Copy', () => void copy(text, summary));
    copyOrder.setAttribute('aria-label', 'Copy order ' + order.orderId);
    row.append(summary, copyOrder);
    box.append(row);
  }
  return box;
}
let busy = false;
let deadline = 0;
function clearPreview() {
  node('orders').replaceChildren();
  node('summary').textContent = '';
}
const setSiteAccess = setupSites();
function stopPreviews() {
  setSiteAccess({ state: 'setup', message: '' });
  setCourierAccess(false);
}
const setCourierAccess = setupCouriers();
function render(view: PanelState, background = false) {
  setSiteAccess(view);
  setCourierAccess(
    view.state === 'paired' && !view.paused && view.courierAllowed !== false,
    view.expiresAt,
  );
  const paired = view.state === 'paired';
  for (const id of ['setup', 'compare', 'paired'])
    node(id).hidden =
      id !== (view.state === 'pending' ? 'compare' : view.state);
  node('device').hidden = view.state === 'setup';
  node('update-settings').hidden = !paired;
  const setup = node('setup-url') as HTMLInputElement;
  const notice = node('new-version') as HTMLAnchorElement;
  if (!paired || !background || !setup.value)
    setup.value = view.updates?.setup ?? '';
  notice.hidden = !view.updates?.available;
  notice.removeAttribute('href');
  notice.textContent = '';
  if (view.updates?.available) {
    notice.href = setupAddress(view.updates.setup);
    notice.textContent =
      'New version available · ' + view.updates.available + ' · Open Setup';
  }
  node('clear-updates').hidden = !view.updates;
  node('update-result').textContent = view.updates
    ? view.updates.failed
      ? 'Couldn’t check this site. Check its Setup page by hand.'
      : view.updates.available
        ? 'Download the new version from Setup.'
        : 'No newer version found. Checking daily.'
    : 'Choose your own Setup page for daily version checks. Updates are installed by hand.';
  node('delivery').hidden = !paired || !Object.keys(view.targets ?? {}).length;
  const imports = node('imports');
  imports.dataset.enabled = String(!!view.imports);
  imports.textContent = view.imports
    ? 'Stop order imports'
    : 'Enable order imports';
  if (!background || view.state === 'setup') node('confirm').hidden = true;
  if (view.state === 'setup')
    (node('device') as HTMLDetailsElement).open = false;
  node('state').textContent = paired
    ? view.paused
      ? 'Paused'
      : 'Paired'
    : view.state === 'pending'
      ? 'Compare'
      : 'Setup';
  node('state').classList.toggle('live', paired && !view.paused);
  node('proof').textContent = view.comparison ?? '';
  const sources = view.sources ?? [];
  node('instructions').hidden = sources.every(
    (source) => view.targets?.[source],
  );
  const group = node('sources');
  for (const child of Array.from(group.children)) {
    if (!sources.some((source) => source === child.getAttribute('data-source')))
      child.remove();
  }
  for (const source of sources) {
    const old = group.querySelector<HTMLDetailsElement>(
      '[data-source="' + source + '"]',
    );
    const next = sourceBox(source, view);
    if (!old) group.append(next);
    else if (old.dataset.url === next.dataset.url) {
      // Leave unfinished portal URLs, keyboard focus and disclosures intact.
      const previous = old.querySelector('summary span')!;
      const status = next.querySelector('summary span')!;
      previous.textContent = status.textContent;
      previous.className = status.className;
    } else old.replaceWith(next);
  }
  node('orders').replaceChildren(
    ...(view.reports ?? [])
      .filter((r) => r.state === 'listening')
      .map(previews),
  );
  node('pause').textContent = view.paused ? 'Resume' : 'Pause';
  node('scan').hidden = !!view.paused;
  node('summary').textContent =
    view.checkedAt && !view.paused
      ? 'Checked ' +
        new Date(view.checkedAt).toLocaleTimeString() +
        (view.imports
          ? ' · Check each order’s queue number.'
          : ' · Preview only. Copy orders into Mise by hand.')
      : '';
  window.clearTimeout(deadline);
  const until = Math.min(
    view.expiresAt ?? Infinity,
    view.checkedAt ? view.checkedAt + serviceReportLifetime : Infinity,
  );
  if (Number.isFinite(until)) {
    deadline = window.setTimeout(
      () => {
        if (Date.now() >= until) clearPreview();
        refreshVisible();
      },
      Math.max(0, Math.min(until - Date.now(), 2_000_000_000)),
    );
  }
  feedback(view.message);
}
async function run(action: Action) {
  if (busy) return;
  busy = true;
  const controls =
    action.action === 'view'
      ? []
      : document.querySelectorAll<HTMLButtonElement>('button');
  controls.forEach((b) => (b.disabled = true));
  try {
    const view: PanelState = await chrome.runtime.sendMessage(action);
    if (!view) throw Error();
    render(view, action.action === 'view');
  } catch {
    clearPreview();
    stopPreviews();
    feedback(
      'Couldn’t check this PC. Reopen the panel and check orders by hand.',
    );
  } finally {
    busy = false;
    controls.forEach((b) => (b.disabled = false));
  }
}
const form = node('connect') as HTMLFormElement;
form.onsubmit = (event) => {
  event.preventDefault();
  const values = new FormData(form);
  try {
    const connection = parseCloudConnection({
      apiUrl: values.get('apiUrl'),
      publishableKey: values.get('publishableKey'),
    });
    const code = pairingCode(values.get('code'));
    void permit(connection.apiUrl)
      .then((ok) => {
        if (!ok) return feedback('Allow your shop backend to finish pairing.');
        form.reset();
        return run({ action: 'pair', connection, code });
      })
      .catch(() => feedback('Check browser access to this backend.'));
  } catch {
    feedback('Check the backend URL, publishable key and six-digit code.');
  }
};
node('origin').textContent = location.origin;
node('enable-updates').onclick = () => {
  try {
    const setup = setupAddress(
      (node('setup-url') as HTMLInputElement).value.trim(),
    );
    void permit(setup)
      .then((ok) =>
        ok
          ? run({ action: 'updates', setup })
          : feedback('Allow the Setup site to check for updates.'),
      )
      .catch(() => feedback('Check browser access to this Setup site.'));
  } catch {
    feedback('Use the HTTPS Setup page, ending in /setup/.');
  }
};
node('clear-updates').onclick = () =>
  void run({ action: 'updates', setup: null });
node('copy-origin').onclick = () => void copy(location.origin, node('origin'));
node('check').onclick = () => void run({ action: 'approval' });
node('scan').onclick = () => void run({ action: 'refresh' });
node('pause').onclick = () => void run({ action: 'toggle' });
node('imports').onclick = () =>
  void run({
    action: 'imports',
    enabled: node('imports').dataset.enabled !== 'true',
  });
node('forget').onclick = () => {
  node('confirm').hidden = false;
  node('clear').focus();
};
node('keep').onclick = () => {
  node('confirm').hidden = true;
  node('forget').focus();
};
node('clear').onclick = () => void run({ action: 'disconnect' });
void run({ action: 'view' });
// A background alarm must also clear stale data while a control has focus.
function refreshVisible() {
  if (busy || !node('setup').hidden) return;
  void run({ action: 'view' });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.account && !changes.account.newValue) {
    render({
      state: 'setup',
      message: 'PC access ended. Pair again to continue.',
    });
  } else if (area === 'local' && changes.account) {
    const { oldValue: prior, newValue: current } = changes.account;
    if (
      !current ||
      typeof current !== 'object' ||
      !('id' in current) ||
      !prior ||
      typeof prior !== 'object' ||
      !('id' in prior) ||
      prior.id !== current.id ||
      ('paused' in current && current.paused)
    )
      stopPreviews();
    refreshVisible();
  } else if (area === 'session' && changes.live) {
    const record = changes.live.newValue;
    if (!record || typeof record !== 'object' || !('checkedAt' in record))
      clearPreview();
    refreshVisible();
  }
});
document.addEventListener('visibilitychange', refreshVisible);
