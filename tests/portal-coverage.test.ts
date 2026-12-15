import { beforeAll, beforeEach, afterAll, describe, it, expect } from 'vitest';
import {
  createPairingDatabase,
  deviceId as id,
  type PairingDatabase,
} from './device-pairing-fixture';
import { newInboxId } from '../packages/core/inbox';
import {
  deviceSecretHash,
  newDeviceSecret,
} from '../packages/core/device-access';
import { portalOrder } from '../packages/core/portal-recipe';
import {
  parsePortalBatch,
  parsePortalReceipt,
  portalBatchBytes,
  portalBatches,
  type PortalBatch,
} from '../packages/core/portal-delivery';
import {
  parsePortalCoverage,
  portalCoverageStatus,
  portalCheckDue,
  portalCheckInterval,
} from '../packages/core/portal-coverage';
import { createPortalHandler } from '../supabase/functions/_shared/portal-capture-handler';
import { createDeviceAccessStore } from '../supabase/functions/_shared/device-access-handler';
import { deliverOrders } from '../apps/extension/src/deliver-orders';
import {
  parsePortalRecipe,
  portalTarget,
} from '../packages/core/portal-recipe';
import recipe from './fixtures/portals/foodpanda.json';

const scope = {
  v: 1 as const,
  businessId: id(1),
  outletId: id(11),
  memberId: id(101),
  role: 'owner' as const,
};
const sample = portalOrder('foodpanda', {
  id: 'FP-204',
  customer: 'Guest A',
  status: 'New',
  total: '৳850',
  items: [{ name: 'কাচ্চি', quantity: '2', lineTotal: '৳800' }],
});
const rpc =
  'select public.check_portal_orders($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) data';
let f: PairingDatabase;
async function enroll() {
  const token = newDeviceSecret(),
    proof = await deviceSecretHash(token),
    pc = newInboxId(),
    request = newInboxId();
  await f.db.query(
    "insert into private.service_companions(id,business_id,outlet_id,name,kind,sources,token_hash,enrolled_at,expires_at) values($1,$2,$3,'Shop PC','extension',array['foodpanda'],decode($4,'hex'),$5,$6)",
    [pc, id(1), id(11), proof, Date.now() - 1000, Date.now() + 3600000],
  );
  await f.asRole(
    1,
    'authenticated',
    'select public.start_service($1,$2,$3,$4) data',
    [id(11), scope, request, newInboxId()],
  );
  const scan = newInboxId();
  const send = (
    part: number,
    ref: string,
    parts = 2,
    check = scan,
    customer = sample.customer,
  ) =>
    f.asRole<{ results: { state: string; queueId: string }[] } | null>(
      null,
      'service_role',
      rpc,
      [
        proof,
        request,
        'foodpanda',
        1,
        JSON.stringify([{ ...sample, orderId: ref, customer }]),
        JSON.stringify([Array.from({ length: 4 }, () => newInboxId())]),
        check,
        part,
        parts,
        JSON.stringify([newInboxId()]),
      ],
    );
  async function report(state = 'listening') {
    return f.asRole(
      null,
      'service_role',
      'select public.visit_service_companion($1,$2) data',
      [
        token,
        JSON.stringify({
          requestId: request,
          state: 'ready',
          sources: [{ source: 'foodpanda', state }],
        }),
      ],
    );
  }
  return { pc, proof, token, request, send, report };
}
const read = async () =>
  parsePortalCoverage(
    await f.asRole(
      1,
      'authenticated',
      'select public.portal_coverage($1) data',
      [id(11)],
    ),
    scope,
  );
describe('Periodic portal comparison', () => {
  beforeAll(async () => {
    f = await createPairingDatabase();
  }, 30000);
  beforeEach(async () => {
    await f.seed();
  });
  afterAll(async () => {
    await f?.db.close();
  });
  it('waits for 20 minutes of server time and starts a new baseline after a start or layout change', () => {
    const point = { requestId: id(2), revision: 2, at: 10 };
    expect(portalCheckDue(undefined, point)).toBe('initial');
    expect(portalCheckDue(point, { ...point, at: point.at + 1199999 })).toBe(
      'wait',
    );
    expect(portalCheckDue(point, { ...point, at: point.at + 1200000 })).toBe(
      'due',
    );
    expect(portalCheckDue(point, { ...point, at: 0 })).toBe('due');
    expect(portalCheckDue(point, { ...point, requestId: id(3) })).toBe(
      'initial',
    );
    expect(portalCheckDue(point, { ...point, revision: 3 })).toBe('initial');
  });
  it('saves one task per missing order, rolls back overlapping pages and closes only through the draft', async () => {
    const { send, report } = await enroll();
    expect((await read()).checks).toEqual([]);
    const a = await send(0, 'FP-204');
    expect(a!.results[0].state).toBe('created');
    expect((await read()).checks[0].complete).toBe(false);
    await expect(send(1, 'FP-204')).rejects.toThrow();
    await expect(send(1, 'FP-bad', 2, newInboxId())).rejects.toThrow();
    expect((await read()).pending).toBe(1);
    const b = await send(1, 'FP-205');
    await report();
    let status = await read();
    expect(status.checks[0].complete).toBe(true);
    expect(portalCoverageStatus(status, 0)).toMatchObject({
      state: 'review',
      count: 2,
    });
    expect((await send(0, 'FP-204', 1, newInboxId()))!.results[0].state).toBe(
      'existing',
    );
    expect((await read()).pending).toBe(2);
    const result = await f.db.query<{
      record: { source: string; target: { kind: string }; mode: string };
    }>('select private.owner_task_projection(t) as record from public.tasks t');
    expect(result.rows).toHaveLength(2);
    for (const { record } of result.rows)
      expect(record).toMatchObject({
        source: 'portal',
        target: { kind: 'order' },
        mode: 'source',
      });
    await f.db.query(
      "update public.orders set status='cancelled',revision=revision+1 where id=$1",
      [a!.results[0].queueId],
    );
    status = await read();
    expect(status.first).toBe(b!.results[0].queueId);
    expect(status.pending).toBe(1);
    const counts = await f.db.query(
      'select (select count(*)::int from public.orders) orders,(select count(*)::int from public.captures) captures,(select count(*)::int from public.payments) payments,(select count(*)::int from public.sales) sales',
    );
    expect(counts.rows[0]).toEqual({
      orders: 2,
      captures: 2,
      payments: 0,
      sales: 0,
    });
  });
  it('requires a current listening report plus a recent complete comparison for every board', async () => {
    const { report, proof, request, send } = await enroll();
    await f.asRole(
      null,
      'service_role',
      'select public.admit_portal_orders($1,$2,$3,$4,$5,$6) data',
      [
        proof,
        request,
        'foodpanda',
        1,
        JSON.stringify([sample]),
        JSON.stringify([Array.from({ length: 4 }, () => newInboxId())]),
      ],
    );
    await report();
    expect(portalCoverageStatus(await read(), 0).state).toBe('waiting');
    await send(0, 'FP-204', 1);
    await report();
    const data = await read();
    expect(portalCoverageStatus(data, 0)).toEqual({
      state: 'complete',
      at: data.checks[0].at,
    });
    expect(portalCoverageStatus(data, 90000).state).toBe('waiting');
    const stale = structuredClone(data);
    stale.checks[0].at = stale.snapshot.at - portalCheckInterval;
    expect(portalCoverageStatus(stale, 0).state).toBe('waiting');
    const second = structuredClone(data);
    second.snapshot.devices[0].sources.push('pathao');
    expect(portalCoverageStatus(second, 0).state).toBe('waiting');
    await report('signed-out');
    expect(portalCoverageStatus(await read(), 0).state).toBe('waiting');
    await send(0, 'FP-204', 1, newInboxId(), 'Changed customer');
    await report();
    expect(portalCoverageStatus(await read(), 0).state).toBe('waiting');
    for (const change of [
      { checks: [...data.checks, ...data.checks] },
      { pending: 1 },
      { checks: [{ ...data.checks[0], at: data.snapshot.at + 1 }] },
      { checks: [{ ...data.checks[0], deviceId: id(99) }] },
    ])
      expect(() =>
        parsePortalCoverage({ v: 1, ...data, ...change }, scope),
      ).toThrow();
  });
  it('blocks unassigned reads, direct writes, revoked devices and cross-outlet changes', async () => {
    const { pc, send } = await enroll();
    await expect(
      f.asRole(2, 'authenticated', 'select public.portal_coverage($1) data', [
        id(12),
      ]),
    ).rejects.toThrow();
    await expect(
      f.asRole(
        1,
        'authenticated',
        'select count(*) data from private.portal_checks',
      ),
    ).rejects.toThrow();
    await expect(
      f.asRole(1, 'authenticated', rpc, Array(10).fill(null)),
    ).rejects.toThrow();
    await f.db.query(
      'update private.service_companions set revoked_at=$1 where id=$2',
      [Date.now(), pc],
    );
    expect(await send(0, 'FP-204', 1)).toBeNull();
    expect(portalCoverageStatus(await read(), 0).state).toBe('unavailable');
  });
  it('splits complete checks into bounded, numbered pages and rejects a receipt for a different list', () => {
    const batch: PortalBatch = {
      v: 1,
      requestId: id(4),
      source: 'foodpanda',
      revision: 1,
      orders: Array.from({ length: 250 }, (_, i) => ({
        ...sample,
        orderId: 'F-' + i,
      })),
    };
    const pages = portalBatches(batch, id(8));
    expect(pages).toHaveLength(16);
    pages.forEach((page, i) => {
      expect(parsePortalBatch(page).check).toEqual({
        id: id(8),
        part: i,
        parts: 16,
      });
      expect(
        new TextEncoder().encode(JSON.stringify(page)).length,
      ).toBeLessThanOrEqual(portalBatchBytes);
    });
    const empty = portalBatches({ ...batch, orders: [] }, id(9))[0];
    const ack = {
      v: 1,
      deviceId: id(3),
      requestId: id(4),
      source: 'foodpanda',
      revision: 1,
      check: empty.check,
      results: [],
    };
    expect(parsePortalReceipt(ack, empty)).toEqual(ack);
    expect(() =>
      parsePortalReceipt(
        { ...ack, check: { ...empty.check, id: id(10) } },
        empty,
      ),
    ).toThrow();
    expect(() =>
      parsePortalBatch({ ...empty, check: { ...empty.check, parts: 2 } }),
    ).toThrow();
    expect(() =>
      parsePortalBatch({ ...empty, check: { ...empty.check, part: 2 } }),
    ).toThrow();
    expect(() =>
      portalBatches({ ...batch, orders: [...batch.orders, sample] }, id(9)),
    ).toThrow();
  });
  it('routes a live checked upload through the capture handler using only server-issued task IDs', async () => {
    const { pc, token, request } = await enroll();
    const source = 'foodpanda',
      target = portalTarget({ source, url: recipe.url });
    const origin = 'chrome-extension://' + 'f'.repeat(32),
      connection = {
        apiUrl: 'https://install.example.test',
        publishableKey: 'sb_publishable_fixture',
      };
    const store = createDeviceAccessStore(
      connection.apiUrl,
      'sb_secret_test_only',
      async (input, init) => {
        expect(new URL(String(input)).pathname).toBe(
          '/rest/v1/rpc/check_portal_orders',
        );
        const a = JSON.parse(String(init?.body));
        expect(a.p_task_ids).toHaveLength(1);
        const result = await f.asRole(null, 'service_role', rpc, [
          a.p_proof,
          a.p_request_id,
          a.p_source,
          a.p_revision,
          JSON.stringify(a.p_orders),
          JSON.stringify(a.p_ids),
          a.p_scan_id,
          a.p_part,
          a.p_parts,
          JSON.stringify(a.p_task_ids),
        ]);
        return Response.json(result);
      },
    );
    const handler = createPortalHandler({
      extensionOrigins: new Set([origin]),
      enabled: true,
      admit: store.admitPortal!,
      recipes: JSON.stringify([recipe]),
    });
    const result = await deliverOrders(
      {
        state: 'paired',
        connection,
        id: pc,
        token,
        sources: [source],
        expiresAt: Date.now() + 100000,
        paused: false,
        imports: true,
        targets: { foodpanda: target },
        recipes: { foodpanda: parsePortalRecipe(recipe, target) },
      },
      {
        v: 1,
        requestId: request,
        source,
        revision: recipe.revision,
        orders: [sample],
      },
      async (url, init) => {
        const headers = new Headers(init?.headers);
        headers.set('Origin', origin);
        return handler(new Request(url, { ...init, headers }));
      },
      newInboxId(),
    );
    expect(result[0].state).toBe('created');
    expect((await read()).pending).toBe(1);
  });
});
