import { expect, it } from 'vitest';
import type { SharedDeviceCredential } from '../packages/core/device-access';
import { matchesPhoneVisit, phoneSetupAddress } from '../packages/core/phone-attendance';

const site = 'https://shop.example.test/mise/app/';
const credential: SharedDeviceCredential = {
  v: 1, token: 'unused',
  connection: {apiUrl: 'https://api.example.test', publishableKey: 'sb_publishable_fixture'},
  device: {id: '1'.repeat(26), outletId: '2'.repeat(26), businessId: '3'.repeat(26),
    name: 'Test screen', mode: 'counter', createdAt: 0, expiresAt: 1, revokedAt: null},
};
const search = '?flags=staffTeam&visit=' + '0'.repeat(26);
const hash = '#mise-check-in=c554e6c05322591bfb2e0f3f1ac9c637e028e334f5f898690d0e78d9f94d387e';

it('matches the Android setup and visit vectors without exposing any enrollment fields', async () => {
  const setup = await phoneSetupAddress(site, credential);
  expect(setup).toBe(site + '#mise-shift=48c169ff7d41ac63abc606a81380543529715c46581b1bb07eef7d186393b046');
  expect(await matchesPhoneVisit(site, search, hash, credential)).toBe(true);
  for (const url of ['https://shop.example.test/app/', 'https://shop.example.test:8080/nested/one/app/'])
    expect(await phoneSetupAddress(url, credential)).toMatch(/^https:.*\/app\/#mise-shift=[a-f\d]{64}$/);
  for (const url of ['http://example.test/app/', site + '?device=x', site + '#x', 'https://user@shop.example.test/app/', site + '../app/'])
    await expect(phoneSetupAddress(url, credential)).rejects.toThrow();
});

it('fails closed on another browser, outlet, backend, app base or edited visit', async () => {
  for (const change of [{id:'4'.repeat(26)}, {outletId:'5'.repeat(26)}])
    expect(await matchesPhoneVisit(site, search, hash, {...credential, device: {...credential.device, ...change}})).toBe(false);
  for (const change of [{apiUrl:'https://other.example.test'}, {publishableKey:'sb_publishable_other'}])
    expect(await matchesPhoneVisit(site, search, hash, {...credential, connection: {...credential.connection, ...change}})).toBe(false);
  expect(await matchesPhoneVisit('https://shop.example.test/app/', search, hash, credential)).toBe(false);
  for (const query of ['', search+'1', search+'&visit=x', search.replaceAll('0','1')])
    expect(await matchesPhoneVisit(site, query, hash, credential)).toBe(false);
  for (const fragment of ['', '#mise-check-in=1', hash+'a',hash.toUpperCase()])
    expect(await matchesPhoneVisit(site, search, fragment, credential)).toBe(false);
});
