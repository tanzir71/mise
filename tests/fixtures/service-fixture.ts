import { newInboxId } from '../../packages/core/inbox';
import { portalOrder } from '../../packages/core/portal-recipe';
import {
  deviceSecretHash,
  newDeviceSecret,
} from '../../packages/core/device-access';
import type { SetupSnapshot, Order } from '../../packages/core/models';
import { decodeCommandRecord } from '../../packages/core/cloud-records';
import type { PairingDatabase } from '../device-pairing-fixture';
import {
  parseCompanionReceipt,
  type CompanionHealth,
  type CompanionKind,
  type ServiceSource,
} from '../../packages/core/service-health';
import {
  createDeviceAccessHandler,
  createDeviceAccessStore,
} from '../../supabase/functions/_shared/device-access-handler';

/** Real SQL and the same bearer-only handler used by enrolled companions.
 * Synthetic device credentials are held only on the fixture side. */
export function createServiceFixture(f: PairingDatabase, setup: SetupSnapshot) {
  const origin = 'https://service.test';
  const send: typeof fetch = async (input, init) => {
    if (
      new URL(String(input)).pathname !== '/rest/v1/rpc/visit_service_companion'
    )
      throw Error('Unexpected RPC');
    const { p_device_token, p_health } = JSON.parse(String(init?.body));
    const data = await f.asRole(
      null,
      'service_role',
      'select public.visit_service_companion($1,$2) data',
      [p_device_token, p_health === null ? null : JSON.stringify(p_health)],
    );
    return Response.json(data);
  };
  const handle = createDeviceAccessHandler({
    origins: new Set([origin]),
    store: createDeviceAccessStore(origin, 'sb_secret_test_only', send),
  });
  async function pair(kind: CompanionKind, sources: ServiceSource[]) {
    const secret = newDeviceSecret(),
      id = newInboxId(),
      name = kind === 'extension' ? 'Shop PC' : 'Order phone';
    await f.db.query(
      "insert into private.service_companions(id,business_id,outlet_id,name,kind,sources,token_hash,enrolled_at,expires_at) values($1,$2,$3,$4,$5,$6,decode($7,'hex'),$8,$9)",
      [
        id,
        setup.business.id,
        setup.outlet.id,
        name,
        kind,
        sources,
        await deviceSecretHash(secret),
        Date.now() - 1000,
        Date.now() + 86400000,
      ],
    );
    async function visit(health: CompanionHealth | null) {
      const response = await handle(
        new Request(origin + '/functions/v1/device-access', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + secret,
          },
          body: JSON.stringify({ action: 'companion', health }),
        }),
      );
      if (!response.ok)
        throw Error('Unexpected device status ' + response.status);
      return parseCompanionReceipt(await response.json(), health, {
        id,
        kind,
        sources,
      });
    }
    return {
      poll: () => visit(null),
      async check(source: 'foodpanda' | 'pathao', missing = false) {
        const { requestId } = await visit(null);
        const orders = missing
          ? [
              portalOrder(source, {
                id: 'FP-204',
                customer: 'Guest A',
                status: 'New',
                total: '৳850',
                items: [{ name: 'কাচ্চি', quantity: '2', lineTotal: '৳800' }],
              }),
            ]
          : [];
        const result = await f.asRole<{ results: { queueId: string }[] }>(
          null,
          'service_role',
          'select public.check_portal_orders($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) data',
          [
            await deviceSecretHash(secret),
            requestId,
            source,
            1,
            JSON.stringify(orders),
            JSON.stringify(
              orders.map(() => Array.from({ length: 4 }, () => newInboxId())),
            ),
            newInboxId(),
            0,
            1,
            JSON.stringify(orders.map(() => newInboxId())),
          ],
        );
        if (!result) throw Error('Portal check was not accepted');
        if (!result.results.length) return null;
        const row = await f.db.query<{ data: Record<string, unknown> }>(
          'select row_to_json(o) data from public.orders o where id=$1',
          [result.results[0].queueId],
        );
        return decodeCommandRecord(
          'orders',
          row.rows[0].data,
        ) as unknown as Order;
      },
      async report(needsSignIn = false) {
        const { requestId } = await visit(null);
        return visit({
          requestId,
          state: 'ready',
          sources: sources.map((source) => ({
            source,
            state:
              source === 'pathao' && needsSignIn ? 'signed-out' : 'listening',
          })),
        });
      },
      async revoke() {
        await f.db.query(
          'update private.service_companions set revoked_at=$1 where id=$2',
          [Date.now(), id],
        );
      },
    };
  }
  return {
    async enroll() {
      const pc = await pair('extension', ['foodpanda', 'pathao']);
      const phone = await pair('order-phone', [
        'whatsapp',
        'bkash',
        'calls',
        'staff-group',
      ]);
      return { pc, phone };
    },
    async starts() {
      return (
        await f.db.query<{ id: string }>(
          "select id from public.events where command='service.start'",
        )
      ).rows;
    },
  };
}
