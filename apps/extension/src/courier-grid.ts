import type { FormJob, ReturnRow } from '../../../packages/core/courier-forms';

// Chrome serializes this function for the isolated world. No extension
// storage, credentials, network requests or callbacks enter the page.
export function useCourierGrid(
  job: FormJob,
): { ok: true; rows: ReturnRow[] } | { ok: false; partial: boolean } {
  let partial = false;
  const stop = () => ({ ok: false as const, partial });
  if (job.v !== 1 || window.top !== window || location.href !== job.url)
    return stop();
  const label = (v: string) =>
    v.toLowerCase().replace(/[\s#_.()/\[\]*-]+/g, '');
  const shown = (el: HTMLElement) =>
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility === 'visible' &&
    !el.closest('[hidden],[inert],[aria-hidden="true"]');
  const fits = (labels: string[], options: string[]) =>
    labels.flatMap((v, i) => (options.includes(v) ? [i] : []));
  const candidates = Array.from(
    document.querySelectorAll<HTMLTableElement>('table'),
  )
    .filter(shown)
    .flatMap((table) => {
      const heads = table.tHead?.rows;
      if (heads?.length !== 1) return [];
      const labels = Array.from(heads[0].cells, (c) => label(c.innerText));
      const invoice = fits(labels, job.invoiceLabels),
        tracking = fits(labels, job.trackingLabels);
      if (invoice.length !== 1) return [];
      if (
        job.mode === 'fill'
          ? !job.columns.every(
              (col) => labels.filter((v) => v === col).length === 1,
            )
          : tracking.length !== 1
      )
        return [];
      const rows = Array.from(table.tBodies).flatMap((tbody) =>
        Array.from(tbody.rows).filter(shown),
      );
      if (
        !rows.length ||
        rows.length > 5000 ||
        rows.some(
          (row) =>
            row.cells.length !== labels.length ||
            Array.from(row.cells).some(
              (c) => c.colSpan !== 1 || c.rowSpan !== 1,
            ),
        )
      )
        return [];
      return [{ labels, invoice: invoice[0], tracking: tracking[0], rows }];
    });
  if (candidates.length !== 1) return stop();
  const grid = candidates[0];
  if (job.mode === 'read') {
    const rows: ReturnRow[] = [],
      expected = new Set(job.invoices),
      seen = new Set<string>(),
      ids = new Set<string>();
    for (const row of grid.rows) {
      const invoice = row.cells[grid.invoice].innerText.trim();
      if (!expected.has(invoice)) continue;
      const tracking = row.cells[grid.tracking].innerText.trim();
      if (
        !/^[A-Za-z0-9][A-Za-z0-9_.\/-]{1,79}$/.test(tracking) ||
        ids.has(tracking.toUpperCase()) ||
        seen.has(invoice)
      )
        return stop();
      ids.add(tracking.toUpperCase());
      seen.add(invoice);
      rows.push({ invoice, tracking });
    }
    return rows.length === expected.size ? { ok: true, rows } : stop();
  }
  if (job.mode !== 'fill' || grid.rows.length !== job.values.length)
    return stop();
  const plan: {
    field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    next: string;
    before: string;
  }[] = [];
  for (const [i, row] of grid.rows.entries()) {
    for (const [j, col] of job.columns.entries()) {
      const cell = row.cells[grid.labels.indexOf(col)],
        raw = job.values[i][j];
      const inputs = cell.querySelectorAll('input,textarea,select');
      if (!raw) {
        if (Array.from(inputs).some((f) => (f as HTMLInputElement).value))
          return stop();
        continue;
      }
      const field = inputs[0];
      if (
        inputs.length !== 1 ||
        !(
          field instanceof HTMLInputElement ||
          field instanceof HTMLTextAreaElement ||
          field instanceof HTMLSelectElement
        ) ||
        !shown(field) ||
        field.matches(':disabled,[readonly],[aria-disabled="true"]') ||
        field.closest('form')?.querySelector('input[type=password]')
      )
        return stop();
      if (
        field instanceof HTMLInputElement &&
        !['text', 'tel', 'number'].includes(field.type)
      )
        return stop();
      if (
        /password|auth|token|secret|credential|passcode|otp|login|captcha|one-time-code|cc-number|cc-csc/i.test(
          [field.name, field.id, field.autocomplete].join(' '),
        )
      )
        return stop();
      let next = raw;
      if (field instanceof HTMLSelectElement) {
        const options = Array.from(field.options).filter(
          (o) => !o.disabled && (o.value === raw || o.text.trim() === raw),
        );
        if (field.multiple || options.length !== 1) return stop();
        next = options[0].value;
      } else if (field.maxLength >= 0 && raw.length > field.maxLength)
        return stop();
      if (field.value && field.value !== next) return stop();
      plan.push({ field, next, before: field.value });
    }
  }
  // The merchant must review and submit. Never click buttons, dispatch submit,
  // synthesize keys or overwrite existing entries.
  for (const { field, next, before } of plan) {
    if (
      !field.isConnected ||
      location.href !== job.url ||
      field.value !== before ||
      !shown(field)
    )
      return stop();
    if (next === before) continue;
    const proto =
      field instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : field instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLSelectElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (!set) return stop();
    partial = true;
    set.call(field, next);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (
    location.href !== job.url ||
    plan.some(
      ({ field, next }) =>
        !field.isConnected || field.value !== next || !field.validity.valid,
    )
  )
    return stop();
  return { ok: true, rows: [] };
}
