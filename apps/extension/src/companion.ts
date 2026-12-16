import {
  type CloudConnection,
  parseCloudConnection,
} from '../../../packages/core/cloud-connection';
import {
  deviceSecretHash,
  deviceVerification,
  isDeviceId,
  isDeviceToken,
  newDeviceSecret,
  pairingCode,
} from '../../../packages/core/device-access';
import { newInboxId } from '../../../packages/core/inbox';
import { parseServiceClaimReceipt } from '../../../packages/core/service-pairing';
import {
  parseCompanionReceipt,
  parseCompanionHealth,
  type CompanionHealth,
} from '../../../packages/core/service-health';
import {
  type OrderPortal,
  type PortalTarget,
  type PortalRecipe,
} from '../../../packages/core/portal-recipe';

export interface Identity {
  connection: CloudConnection;
  id: string;
  token: string;
}
export interface Invitation extends Identity {
  state: 'pending';
  expiresAt?: number;
  code: string;
  comparison: string;
}
export interface Assigned extends Identity {
  state: 'paired';
  updates?: import('./updates').UpdateCheck;
  imports?: boolean;
  expiresAt: number;
  sources: OrderPortal[];
  site?: import('../../../packages/core/site-recipe').SiteRecipe;
  paused: boolean;
  targets: Partial<Record<OrderPortal, PortalTarget>>;
  recipes: Partial<Record<OrderPortal, PortalRecipe>>;
}
export type Enrollment = Invitation | Assigned;
export class AccessEnded extends Error {}
export async function beginPairing(
  settings: CloudConnection,
  input: string,
): Promise<Invitation> {
  const connection = parseCloudConnection(settings),
    code = pairingCode(input);
  const token = newDeviceSecret();
  return {
    state: 'pending',
    connection,
    code,
    id: newInboxId(),
    token,
    comparison: deviceVerification(await deviceSecretHash(token)),
  };
}
async function visit(identity: Identity, data: object, send: typeof fetch) {
  const connection = parseCloudConnection(identity.connection);
  if (!isDeviceId(identity.id) || !isDeviceToken(identity.token))
    throw new AccessEnded();
  const response = await send(
    connection.apiUrl + '/functions/v1/device-access',
    {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: {
        'Content-Type': 'application/json',
        apikey: connection.publishableKey,
        Authorization: 'Bearer ' + identity.token,
      },
      body: JSON.stringify(data),
    },
  );
  if (response.status === 401) {
    await response.body?.cancel();
    throw new AccessEnded();
  }
  if (
    !response.ok ||
    response.redirected ||
    !response.body ||
    Number(response.headers.get('content-length')) > 4096
  ) {
    await response.body?.cancel();
    throw Error('Check this connection.');
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(4096);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > bytes.length)
        throw Error('Check this reply.');
      bytes.set(value, length);
      length += value.length;
    }
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        bytes.subarray(0, length),
      ),
    ) as unknown;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function checkPairing(
  pending: Invitation,
  send: typeof fetch = fetch,
): Promise<Enrollment> {
  const { connection, code, id, token } = pending;
  const tokenHash = await deviceSecretHash(token);
  if (pending.comparison !== deviceVerification(tokenHash))
    throw new AccessEnded();
  const result = await visit(
    pending,
    {
      action: 'pair-companion',
      id,
      code: pairingCode(code),
      kind: 'extension',
    },
    send,
  );
  const receipt = parseServiceClaimReceipt(result, {
    id,
    kind: 'extension',
    tokenHash,
  });
  if (receipt.expiresAt <= Date.now()) throw new AccessEnded();
  if (receipt.state === 'waiting')
    return { ...pending, expiresAt: receipt.expiresAt };
  const sources = receipt.sources.map((source) => {
    if (source !== 'foodpanda' && source !== 'pathao') throw new AccessEnded();
    return source;
  });
  return {
    state: 'paired',
    expiresAt: receipt.expiresAt,
    connection,
    token,
    id,
    sources,
    targets: {},
    recipes: {},
    paused: false,
  };
}

export async function visitDesk(
  pc: Assigned,
  health: CompanionHealth | null,
  send: typeof fetch = fetch,
) {
  if (pc.expiresAt <= Date.now()) throw new AccessEnded();
  const report = parseCompanionHealth(health);
  if (
    report &&
    report.sources.some(({ source }) => !pc.sources.some((s) => s === source))
  )
    throw Error('Check the assigned portals.');
  const result = await visit(pc, { action: 'companion', health: report }, send);
  if (pc.expiresAt <= Date.now()) throw new AccessEnded();
  return parseCompanionReceipt(result, report, {
    id: pc.id,
    kind: 'extension',
    sources: pc.sources,
  });
}
