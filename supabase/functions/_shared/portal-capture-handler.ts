import { authHttp, AuthBodyError, readAuthBody } from './auth-http.ts';
import { configuredPortalRecipe } from './portal-recipes.ts';
import { deviceAuthId } from './device-pin-handler.ts';
import {
  deviceSecretHash,
  isDeviceToken,
} from '../../../packages/core/device-access.ts';
import {
  parsePortalBatch,
  parsePortalReceipt,
  portalBatchBytes,
  type PortalBatch,
} from '../../../packages/core/portal-delivery.ts';

export type PortalAdmission = (
  proof: string,
  batch: PortalBatch,
  ids: string[][],
  taskIds?: string[],
) => Promise<unknown>;

// Device tokens confer no direct SQL privileges. Only the fixed capture call
// receives the token digest. The body never selects an outlet, actor or price adjustment.
export function createPortalHandler(config: {
  enabled: boolean;
  extensionOrigins: ReadonlySet<string>;
  recipes?: string;
  admit: PortalAdmission;
}) {
  const origins = new Set(config.extensionOrigins);
  if (
    [...origins].some(
      (origin) => !/^chrome-extension:\/\/[a-p]{32}$/.test(origin),
    )
  )
    throw Error('Check the shop PC origins.');
  return async (request: Request) => {
    const { reply, blocked } = authHttp(request, origins);
    if (blocked) return blocked;
    if (!config.enabled || !origins.has(request.headers.get('origin') ?? ''))
      return reply(403, { error: 'Use an enabled shop PC.' });
    const token = request.headers
      .get('authorization')
      ?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    if (!token || !isDeviceToken(token))
      return reply(401, { error: 'Check this PC in Manage devices.' });
    if (
      !/^application\/json(?:\s*;|$)/i.test(
        request.headers.get('content-type') ?? '',
      )
    )
      return reply(415, { error: 'Use JSON.' });
    let batch: PortalBatch;
    try {
      batch = parsePortalBatch(await readAuthBody(request, portalBatchBytes));
    } catch (error) {
      return reply(error instanceof AuthBodyError ? error.status : 400, {
        error: 'Check these portal orders.',
      });
    }
    try {
      const recipe = configuredPortalRecipe(config.recipes, batch.source);
      if (!recipe || recipe.revision !== batch.revision)
        return reply(409, { error: 'Refresh this portal layout.' });
      const proof = await deviceSecretHash(token);
      const ids = batch.orders.map((row) =>
        Array.from({ length: row.items.length + 3 }, () => deviceAuthId()),
      );
      const result = await config.admit(
        proof,
        batch,
        ids,
        batch.check ? batch.orders.map(() => deviceAuthId()) : undefined,
      );
      if (result === null)
        return reply(403, {
          error: 'Check the current shop PC and start service.',
        });
      return reply(200, parsePortalReceipt(result, batch));
    } catch {
      return reply(503, {
        error: 'Check the queue and retry the original portal orders.',
      });
    }
  };
}
