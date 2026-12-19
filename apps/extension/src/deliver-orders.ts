import { parseCloudConnection } from '../../../packages/core/cloud-connection';
import {
  isDeviceId,
  isDeviceToken,
} from '../../../packages/core/device-access';
import {
  parsePortalReceipt,
  portalBatches,
  type PortalBatch,
  type PortalDelivery,
} from '../../../packages/core/portal-delivery';
import type { Assigned } from './companion';

const unavailable = () =>
  Error('Check the queue before entering these orders by hand.');
export async function deliverOrders(
  pc: Assigned,
  input: PortalBatch,
  send: typeof fetch = fetch,
  scanId?: string,
): Promise<PortalDelivery[]> {
  const connection = parseCloudConnection(pc.connection);
  const {id, token} = pc;
  const {source, revision} = input;
  const url = pc.targets[source]?.url;
  const signal = AbortSignal.timeout(12000);
  const check = () => {
    signal.throwIfAborted();
    if (
      !isDeviceId(id) || pc.id !== id ||
      !isDeviceToken(token) || pc.token !== token ||
      pc.connection.apiUrl !== connection.apiUrl ||
      pc.connection.publishableKey !== connection.publishableKey ||
      pc.imports !== true || pc.paused ||
      !pc.sources.includes(source) || !url || pc.targets[source]?.url !== url ||
      pc.recipes[source]?.revision !== revision ||
      pc.recipes[source]?.url !== url ||
      !Number.isSafeInteger(pc.expiresAt) || pc.expiresAt <= Date.now()
    ) throw unavailable();
  };
  check();
  const result: PortalDelivery[] = [];
  const identities = new Set<string>(), numbers = new Set<string>();
  for (const batch of portalBatches(input, scanId)) {
    check();
    const response = await send(connection.apiUrl + '/functions/v1/captures', {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal,
      headers: {
        'Content-Type': 'application/json',
        apikey: connection.publishableKey,
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(batch),
    });
    if (
      !response.ok ||
      response.redirected ||
      !response.body ||
      Number(response.headers.get('content-length')) > 8192
    ) {
      await response.body?.cancel();
      throw unavailable();
    }
    const reader = response.body.getReader(),
      bytes = new Uint8Array(8192);
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (size + value.length > bytes.length) throw unavailable();
        bytes.set(value, size);
        size += value.length;
      }
      const decoded = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(
          bytes.subarray(0, size),
        ),
      );
      check();
      // A board may span several responses. Never mark two different orders
      // as delivered using a single capture, queue record or shop number.
      for (const row of parsePortalReceipt(decoded, batch, id).results) {
        if (identities.has(row.captureId) || identities.has(row.queueId) ||
            numbers.has(row.number)) throw unavailable();
        identities.add(row.captureId);
        identities.add(row.queueId);
        numbers.add(row.number);
        result.push(row);
      }
    } catch {
      throw unavailable();
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  check();
  return result;
}
