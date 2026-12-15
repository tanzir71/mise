import { newInboxId } from '../../packages/core/inbox';
import {
  deviceSecretHash,
  newDeviceSecret,
} from '../../packages/core/device-access';
import type { SetupSnapshot } from '../../packages/core/models';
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
