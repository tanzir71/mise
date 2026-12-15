import { isDeviceId, type SharedDeviceCredential } from './device-access';

async function digest(...parts: string[]) {
  const bytes = new TextEncoder().encode(parts.join('\0'));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}

// Navigation checks only. Neither digest can grant access, authenticate staff
// or submit attendance. A new enrollment intentionally changes the address.
function screenDigest(site: string, credential: SharedDeviceCredential) {
  return digest('mise-screen-v1', site, credential.device.id, credential.device.outletId);
}

export async function phoneSetupAddress(site: string, credential: SharedDeviceCredential) {
  const url = new URL(site);
  if (url.protocol !== 'https:' || !/^\/([A-Za-z0-9_-]+\/)*app\/$/.test(url.pathname) ||
      site !== url.origin + url.pathname || site.length > 948)
    throw Error('Use this shop’s HTTPS app address to set up the order phone.');
  return site + '#mise-shift=' + await screenDigest(site, credential);
}

export async function matchesPhoneVisit(
  site: string, search: string, hash: string, credential: SharedDeviceCredential,
) {
  const visit = new URLSearchParams(search).get('visit');
  if (!isDeviceId(visit) || search !== '?flags=staffTeam&visit=' + visit ||
      !/^#mise-check-in=[a-f0-9]{64}$/.test(hash)) return false;
  const {apiUrl, publishableKey} = credential.connection;
  const screen = await screenDigest(site, credential);
  return hash === '#mise-check-in=' + await digest('mise-check-in-v1', visit, screen, apiUrl, publishableKey);
}
