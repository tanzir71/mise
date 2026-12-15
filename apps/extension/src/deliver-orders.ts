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
  if (
    !isDeviceId(pc.id) ||
    !isDeviceToken(pc.token) ||
    pc.imports !== true ||
    pc.paused ||
    !pc.sources.includes(input.source) ||
    !pc.targets[input.source] ||
    pc.recipes[input.source]?.revision !== input.revision ||
    pc.recipes[input.source]?.url !== pc.targets[input.source]?.url ||
    pc.expiresAt <= Date.now()
  )
    throw unavailable();
  const signal = AbortSignal.timeout(12000);
  const result: PortalDelivery[] = [];
  for (const batch of portalBatches(input, scanId)) {
    if (pc.expiresAt <= Date.now()) throw unavailable();
    signal.throwIfAborted();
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
        Authorization: 'Bearer ' + pc.token,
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
      result.push(...parsePortalReceipt(decoded, batch, pc.id).results);
    } catch {
      throw unavailable();
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  signal.throwIfAborted();
  if (pc.expiresAt <= Date.now()) throw unavailable();
  return result;
}
