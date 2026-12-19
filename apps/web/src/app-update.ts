import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { requestWorkerControl, activateUpdate } from './pwa-control';
let waiting = false;
const listeners = new Set<() => void>();
registerSW({
  immediate: true,
  onRegisteredSW(_url,registration) { if(registration)requestWorkerControl(registration); },
  onNeedRefresh() { waiting = true; for (const listener of listeners) listener(); },
  // Only the tab whose owner presses Reload may replace its open form.
  onNeedReload() {},
});
let applying = false;
async function applyUpdate() {
  if (applying) return;
  applying = true;
  try {
    if (await activateUpdate(navigator.serviceWorker)) location.reload();
  } finally {
    applying = false;
  }
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useAppUpdate() { return [useSyncExternalStore(subscribe, () => waiting), () => void applyUpdate()] as const; }
