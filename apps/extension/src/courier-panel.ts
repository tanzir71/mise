import {
  courierJob,
  merchantPage,
  resultsFile,
} from '../../../packages/core/courier-forms';
import { parseCarrierCsv } from '../../../packages/core/carrier-csv';
import type { Courier } from '../../../packages/core/parcels';
import { useCourierGrid } from './courier-grid';
import type { PanelState } from './protocol';

export function setupCouriers() {
  const el = (id: string) => document.getElementById('parcel-' + id)!;
  const area = document.getElementById('courier') as HTMLDetailsElement;
  const field = (id: string) => el(id) as HTMLInputElement;
  const selection = el('carrier') as HTMLSelectElement,
    inputs = el('inputs') as HTMLFieldSetElement;
  const status = (s: string) => {
    el('notice').textContent = s;
  };
  let version = 0,
    active = false,
    working = false,
    source = '',
    result = '';
  function clearFile() {
    el('title').textContent = 'Book parcels';
    el('preview').textContent = '';
    el('fields').textContent = '';
    el('mapping').hidden = true;
    el('save').hidden = true;
    result = '';
    source = '';
  }
  function reset() {
    clearFile();
    version++;
    status('');
    field('csv').value = '';
    field('page').value = '';
    field('results').value = '';
  }
  let expiry: number | undefined;
  function access(value: boolean, until?: number) {
    window.clearTimeout(expiry);
    if (value && until !== undefined) {
      if (Date.now() >= until) value = false;
      else
        expiry = window.setTimeout(
          () => access(true, until),
          Math.min(until - Date.now(), 2_000_000_000),
        );
    }
    if (!value) {
      reset();
      area.open = false;
    }
    active = value;
    area.hidden = !value;
  }
  selection.onchange = reset;
  for (const address of ['page', 'results'])
    field(address).oninput = () => {
      version++;
      result = '';
      el('save').hidden = true;
      status('');
    };
  el('clear').onclick = reset;
  area.ontoggle = () => {
    if (!area.open) reset();
  };
  field('csv').onchange = async () => {
    clearFile();
    const file = field('csv').files?.[0],
      token = ++version;
    status('');
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw Error();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      const [header, ...rows] = parseCarrierCsv(text);
      if (token !== version || !active) return;
      if (!rows.length || rows.length > 500) throw Error();
      source = text;
      el('preview').textContent =
        rows.length +
        (rows.length === 1 ? ' parcel' : ' parcels') +
        ' · ' +
        header.length +
        ' columns';
      el('title').textContent =
        'Book ' +
        rows.length +
        (rows.length === 1 ? ' parcel' : ' parcels') +
        ' with ' +
        selection.value;
      el('fields').textContent = header.join(' · ');
      el('mapping').hidden = false;
    } catch {
      if (token === version)
        status('Choose a complete CSV from Mise with up to 500 parcels.');
    }
  };
  async function execute(mode: 'fill' | 'read') {
    if (working || !active) return;
    result = '';
    el('save').hidden = true;
    if (!source) {
      status('Choose the merchant CSV prepared in Mise first.');
      return;
    }
    const value = field(mode === 'fill' ? 'page' : 'results').value,
      carrier = selection.value as Courier;
    let job;
    try {
      job = courierJob(carrier, merchantPage(carrier, value), mode, source);
    } catch {
      status(
        'Check the courier, exact HTTPS address and CSV headings. For an unsupported layout, use Copy details or upload the CSV manually.',
      );
      return;
    }
    const token = ++version,
      valid = () => token === version && active && area.open;
    const scope = { origins: [new URL(job.url).origin + '/*'] };
    let temporary = false;
    working = true;
    inputs.disabled = true;
    status('Checking access and the merchant page…');
    try {
      const existing = chrome.permissions.contains(scope),
        request = chrome.permissions.request(scope);
      const [prior, allowed] = await Promise.all([existing, request]);
      temporary = allowed && !prior;
      if (!valid()) return;
      if (!allowed) {
        status('Site access was declined. Copy the details in Mise instead.');
        return;
      }
      const view: PanelState = await chrome.runtime.sendMessage({
        action: 'courier-access',
      });
      if (!valid()) return;
      if (!view?.courierAllowed) {
        reset();
        status(
          'Check the approved shop PC connection and resume it before using the courier form.',
        );
        return;
      }
      const tabs = (
        await chrome.tabs.query({ currentWindow: true, url: scope.origins })
      ).filter((tab) => tab.url === job.url && !tab.incognito);
      if (!valid()) return;
      if (tabs.length !== 1 || !tabs[0].id) {
        status('Keep exactly one matching merchant page open in this window.');
        return;
      }
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func: useCourierGrid,
        args: [job],
      });
      if (!valid()) return;
      if (!frame?.result?.ok) {
        status(
          frame?.result && 'partial' in frame.result && frame.result.partial
            ? 'The form changed while filling. Review every field by hand before submitting.'
            : 'Could not match one complete, unchanged table. Check its rows or use manual entry.',
        );
        return;
      }
      if (mode === 'fill') {
        status(
          job.invoices.length +
            ' parcels filled. Check amounts and addresses, then submit on the courier site.',
        );
        return;
      }
      result = resultsFile(carrier, frame.result.rows);
      el('save').hidden = false;
      status(
        frame.result.rows.length +
          ' IDs matched by invoice. Import the file in Mise and review before saving.',
      );
    } catch {
      if (valid())
        status(
          'Check the merchant tab and access. Review the form by hand. No submission was requested.',
        );
    } finally {
      if (temporary) await chrome.permissions.remove(scope).catch(() => false);
      working = false;
      inputs.disabled = false;
    }
  }
  el('fill').onclick = () => void execute('fill');
  el('read').onclick = () => void execute('read');
  el('save').onclick = () => {
    if (!active || !result) return;
    const url = URL.createObjectURL(
      new Blob([result], { type: 'text/csv;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.download = 'mise-consignments.csv';
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  return access;
}
