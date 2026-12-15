import {
  parseCloudConnection,
  type CloudConnection,
} from '../../../packages/core/cloud-connection';
import {
  isDeviceId,
  isDeviceToken,
} from '../../../packages/core/device-access';
import {
  parsePortalRecipe,
  portalTarget,
  type PortalRecipe,
  type PortalTarget,
} from '../../../packages/core/portal-recipe';

const unavailable = () => Error('Check the paired PC and the portal settings.');
async function readResponse(response: Response): Promise<unknown> {
  const max = 8192;
  if (
    !response.ok ||
    response.redirected ||
    !response.body ||
    Number(response.headers.get('content-length')) > max
  ) {
    await response.body?.cancel();
    throw unavailable();
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(max);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > max - offset) throw unavailable();
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        bytes.subarray(0, offset),
      ),
    );
  } catch {
    await reader.cancel().catch(() => {});
    throw unavailable();
  } finally {
    reader.releaseLock();
  }
}

export async function fetchPortalRecipe(
  connection: CloudConnection,
  device: { id: string; token: string },
  approved: PortalTarget,
  previous?: PortalRecipe,
  send: typeof fetch = fetch,
  signal?: AbortSignal,
) {
  const config = parseCloudConnection(connection);
  const target = portalTarget(approved);
  if (!isDeviceId(device.id) || !isDeviceToken(device.token))
    throw unavailable();
  const timeout = AbortSignal.timeout(10000);
  const lifetime = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    lifetime.throwIfAborted();
    const res = await send(config.apiUrl + '/functions/v1/device-access', {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: lifetime,
      headers: {
        'Content-Type': 'application/json',
        apikey: config.publishableKey,
        Authorization: 'Bearer ' + device.token,
      },
      body: JSON.stringify({ action: 'portal-recipe', source: target.source }),
    });
    const data = await readResponse(res);
    lifetime.throwIfAborted();
    if (
      !data ||
      typeof data !== 'object' ||
      Object.keys(data).sort().join(',') !== 'deviceId,recipe,v' ||
      !('v' in data) ||
      data.v !== 1 ||
      !('deviceId' in data) ||
      data.deviceId !== device.id ||
      !('recipe' in data)
    )
      throw unavailable();
    if (data.recipe === null) return null;
    return parsePortalRecipe(data.recipe, target, previous);
  } catch {
    throw unavailable();
  }
}
