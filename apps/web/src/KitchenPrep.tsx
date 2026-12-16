import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { StaffDeviceAccess } from '@mise/core/device-access';
import { readPrepSheet, type PrepSheet } from '@mise/core/plan';
import { dayKey } from '@mise/core/today';
import { Button } from '@mise/ui/primitives.tsx';
import { planning } from './data/planning';
import { errorText } from './khata-data';
import './plan.css';

export default function KitchenPrep({
  access,
  now,
}: {
  access: StaffDeviceAccess;
  now: number;
}) {
  const [preview, setPreview] = useState<PrepSheet>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const sheets = useLiveQuery(
    async () =>
      planning()
        .kitchen.where('outletId')
        .equals(access.outletId)
        .filter((s) => s.businessId === access.businessId)
        .sortBy('day'),
    [access.outletId, access.businessId],
  );
  if (access.expiresAt <= now || !access.permissions.includes('orders.read'))
    return null;
  const current =
    sheets?.filter(
      (s) =>
        s.outletId === access.outletId &&
        s.businessId === access.businessId &&
        s.day >= dayKey(now, s.timezone),
    ) ?? [];
  async function read(file: File) {
    if (busy) return;
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      if (file.size > 200000)
        throw Error('Choose a Mise prep file up to 200 KB.');
      const value = JSON.parse(await file.text());
      setPreview(readPrepSheet(value, access, Date.now()));
    } catch {
      setError(
        'Choose a valid Mise prep file for this kitchen and the coming week.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (busy || !preview) return;
    setBusy(true);
    setError('');
    try {
      await planning().receive(preview, access);
      setPreview(undefined);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="kitchen-prep">
      <summary>
        Daily prep · {current.length} {current.length === 1 ? 'list' : 'lists'}
      </summary>
      {current.map((s) => (
        <section key={s.id}>
          <h2>
            {s.day} · {s.source === 'file' ? 'Imported copy' : 'Published here'}
          </h2>
          {s.lines.map((l, i) => (
            <div key={i} className="plan-person">
              <strong>{l.name}</strong>
              <span>
                {l.quantity} {l.unit}
              </span>
            </div>
          ))}
        </section>
      ))}
      <label>
        Prep file
        <input
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file) void read(file);
            e.currentTarget.value = '';
          }}
        />
      </label>
      {preview && (
        <section>
          <h2>Review {preview.day}</h2>
          <p>
            Check this file with the manager before replacing the current list.
          </p>
          {preview.lines.map((l, i) => (
            <div key={i} className="plan-person">
              <strong>{l.name}</strong>
              <span>
                {l.quantity} {l.unit}
              </span>
            </div>
          ))}
          <Button disabled={busy} onClick={() => void save()}>
            Use this prep list
          </Button>
          <Button
            kind="ghost"
            disabled={busy}
            onClick={() => setPreview(undefined)}
          >
            Discard
          </Button>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
