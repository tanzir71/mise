import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest';
import {
  createPairingDatabase,
  deviceId,
  type PairingDatabase,
} from './device-pairing-fixture';
import {
  deviceSecretHash,
  newDeviceSecret,
} from '../packages/core/device-access';
import { newInboxId } from '../packages/core/inbox';
import {
  parseServiceSnapshot,
  serviceChecklist,
} from '../packages/core/service-health';
import { portalTarget } from '../packages/core/portal-recipe';
import { fetchPortalRecipe } from '../apps/extension/src/fetch-recipe';
import {
  createDeviceAccessHandler,
  createDeviceAccessStore,
} from '../supabase/functions/_shared/device-access-handler';
import { configuredPortalRecipe } from '../supabase/functions/_shared/portal-recipes';
import foodpanda from './fixtures/portals/foodpanda.json';
import pathao from './fixtures/portals/pathao.json';

const ext = 'chrome-extension://' + 'd'.repeat(32);
const connection = {
  apiUrl: 'https://install.example.test',
  publishableKey: 'sb_publishable_fixture',
};
const target = portalTarget({ source: 'foodpanda', url: foodpanda.url });
const config = JSON.stringify([foodpanda, pathao]);
const outlet = deviceId(11);
let f: PairingDatabase;
beforeAll(async () => {
  f = await createPairingDatabase();
}, 30000);
beforeEach(async () => {
  await f.seed();
});
afterAll(async () => {
  await f?.db.close();
});

async function enroll(phone = false) {
  const id = newInboxId(),
    token = newDeviceSecret(),
    proof = await deviceSecretHash(token);
  const at = Date.now();
  await f.db.query(
    "insert into private.service_companions(id,business_id,outlet_id,name,kind,sources,token_hash,enrolled_at,expires_at) values($1,$2,$3,$4,$5,$6,decode($7,'hex'),$8,$9)",
    [
      id,
      deviceId(1),
      outlet,
      phone ? 'Phone' : 'Shop PC',
      phone ? 'order-phone' : 'extension',
      phone ? ['whatsapp'] : ['foodpanda'],
      proof,
      at - 20000,
      at + 60000,
    ],
  );
  return { id, token, proof };
}
function transport(raw = config, origin = ext) {
  const rpc: typeof fetch = async (input, init) => {
    const args = JSON.parse(String(init?.body));
    expect(new URL(String(input)).pathname).toBe(
      '/rest/v1/rpc/portal_recipe_access',
    );
    expect(Object.keys(args).sort()).toEqual(['p_proof', 'p_source']);
    expect(args.p_proof).toMatch(/^[a-f0-9]{64}$/);
    const id = await f.asRole(
      null,
      'service_role',
      'select public.portal_recipe_access($1,$2) data',
      [args.p_proof, args.p_source],
    );
    return Response.json(id);
  };
  const handler = createDeviceAccessHandler({
    origins: new Set(['https://shop.example.test']),
    extensionOrigins: new Set([ext]),
    portalRecipes: raw,
    store: createDeviceAccessStore(
      connection.apiUrl,
      'sb_secret_test_only',
      rpc,
    ),
  });
  const send: typeof fetch = async (input, init) => {
    expect(String(input)).toBe(
      connection.apiUrl + '/functions/v1/device-access',
    );
    expect(init).toMatchObject({
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    const request = new Request(input, init);
    if (origin) request.headers.set('Origin', origin);
    return handler(request);
  };
  return { send, handler };
}

it('delivers the requested layout to a currently approved PC and immediately stops on revocation', async () => {
  const pc = await enroll();
  const { send } = transport();
  const load = () => fetchPortalRecipe(connection, pc, target, undefined, send);
  expect(await load()).toEqual(foodpanda);
  await expect(
    fetchPortalRecipe(
      connection,
      pc,
      { source: 'pathao', url: pathao.url },
      undefined,
      send,
    ),
  ).rejects.toThrow();
  await f.db.query(
    'update private.service_companions set revoked_at=$1 where id=$2',
    [Date.now(), pc.id],
  );
  await expect(load()).rejects.toThrow();
});
it('requires the configured extension origin, live token, device ID, enrollment kind and selected source', async () => {
  const pc = await enroll(),
    phone = await enroll(true);
  const load = (device: typeof pc, origin = ext) =>
    fetchPortalRecipe(
      connection,
      device,
      target,
      undefined,
      transport(config, origin).send,
    );
  for (const origin of [
    '',
    'https://shop.example.test',
    'chrome-extension://' + 'e'.repeat(32),
  ])
    await expect(load(pc, origin)).rejects.toThrow();
  await expect(load(phone)).rejects.toThrow();
  await expect(load({ ...pc, id: phone.id })).rejects.toThrow();
  await expect(load({ ...pc, token: newDeviceSecret() })).rejects.toThrow();
  await f.db.query(
    'update private.service_companions set expires_at=$1 where id=$2',
    [Date.now() - 1000, pc.id],
  );
  await expect(load(pc)).rejects.toThrow();
});
it('does not expose the device proof RPC to an owner or an anonymous visitor', async () => {
  const pc = await enroll();
  for (const fn of [
    'public.portal_recipe_access',
    'private.portal_recipe_access',
  ]) {
    for (const role of ['authenticated', 'anon'] as const) {
      await expect(
        f.asRole(
          role === 'anon' ? null : 1,
          role,
          'select ' + fn + '($1,$2) data',
          [pc.proof, 'foodpanda'],
        ),
      ).rejects.toThrow();
    }
  }
});
it('leaves optional readers disabled on an empty installation and rejects ambiguous or executable settings', async () => {
  const pc = await enroll();
  expect(
    await fetchPortalRecipe(
      connection,
      pc,
      target,
      undefined,
      transport('').send,
    ),
  ).toBeNull();
  expect(
    configuredPortalRecipe(JSON.stringify([pathao]), 'foodpanda'),
  ).toBeNull();
  for (const value of [
    '{',
    JSON.stringify([foodpanda, foodpanda]),
    JSON.stringify([{ ...foodpanda, script: 'function(){}' }]),
    'x'.repeat(16385),
  ]) {
    expect(() => configuredPortalRecipe(value, 'foodpanda')).toThrow();
    await expect(
      fetchPortalRecipe(
        connection,
        pc,
        target,
        undefined,
        transport(value).send,
      ),
    ).rejects.toThrow('Check the paired PC');
  }
});
it('rejects mismatched addresses, oversized responses, unexpected records and version rollback', async () => {
  const pc = await enroll();
  const recipe = await fetchPortalRecipe(
    connection,
    pc,
    target,
    undefined,
    transport().send,
  );
  expect(recipe).not.toBeNull();
  const load = (response: Response) =>
    fetchPortalRecipe(
      connection,
      pc,
      target,
      { ...recipe!, revision: 3 },
      async () => response,
    );
  const good = { v: 1, deviceId: pc.id, recipe: { ...foodpanda, revision: 4 } };
  expect((await load(Response.json(good)))?.revision).toBe(4);
  for (const data of [
    { ...good, recipe: foodpanda },
    { ...good, extra: 1 },
    { ...good, recipe: { ...good.recipe, url: pathao.url } },
    { ...good, deviceId: newInboxId() },
    { ...good, extra: ' '.repeat(9000) },
  ])
    await expect(load(Response.json(data))).rejects.toThrow();
  await expect(load(new Response('not JSON'))).rejects.toThrow();
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  await expect(
    fetchPortalRecipe(
      connection,
      pc,
      target,
      undefined,
      async () => {
        calls++;
        return Response.json(good);
      },
      controller.signal,
    ),
  ).rejects.toThrow();
  expect(calls).toBe(0);
});
it('turns a broken layout into one outlet task until the PC reports recovery', async () => {
  const pc = await enroll();
  const scope = {
    v: 1 as const,
    businessId: deviceId(1),
    outletId: outlet,
    memberId: deviceId(102),
    role: 'manager' as const,
  };
  async function report(state: string) {
    await f.asRole(
      null,
      'service_role',
      'select public.visit_service_companion($1,$2) data',
      [
        pc.token,
        JSON.stringify({
          state: 'ready',
          requestId: null,
          sources: [{ source: 'foodpanda', state }],
        }),
      ],
    );
    const snapshot = await f.asRole(
      2,
      'authenticated',
      'select public.service_snapshot($1) data',
      [outlet],
    );
    return serviceChecklist(parseServiceSnapshot(snapshot, scope), 0, true);
  }
  expect((await report('recipe-broken')).problems).toMatchObject([
    { source: 'foodpanda', deviceId: pc.id, fix: 'check-recipe' },
  ]);
  expect((await report('listening')).problems).toEqual([]);
});
