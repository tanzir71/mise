import type { Page } from '@playwright/test';
import type { readPortal } from '../../apps/extension/src/read-portal';
declare global {
  interface Window {
    MisePortal: { readPortal: typeof readPortal };
  }
}
export function installPortalReader(page: Page): Promise<void>;
