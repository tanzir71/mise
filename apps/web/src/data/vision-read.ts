import {
  readCloudConnection,
  cloudConnectionTarget,
} from '@mise/core/cloud-connection';
import { operatorAccountHash } from '@mise/core/operators';
import { newInboxId } from '@mise/core/inbox';
import { ocrImageSize, type OcrRead } from '@mise/core/ocr';
import {
  parseVisionQuote,
  parseVisionResult,
  type VisionQuote,
} from '@mise/core/vision';
import { createVisionRequest, type CommandAccount } from './command-request';
import { assertVisionSource, type SavedImageReview } from './image-capture';
import { resolveCloudAuthScope } from './cloud-auth-scope';
import { getPhoneAuth } from './phone-auth';
import { db } from './db';

export interface VisionOffer {
  quote: VisionQuote;
  read(signal: AbortSignal): Promise<OcrRead>;
}
const changed = () => Error('Reopen this image with the original account.');
export async function prepareVisionRead(
  review: SavedImageReview,
  signal: AbortSignal,
): Promise<VisionOffer> {
  const { setup, selection } = await assertVisionSource(db, review);
  const connection = readCloudConnection(localStorage);
  if (!connection || !['owner', 'manager'].includes(setup.owner.role))
    throw changed();
  const picked = selection?.connection;
  const scope = await resolveCloudAuthScope(
    connection,
    import.meta.env.BASE_URL,
    setup.business.id,
    picked?.authKey,
  );
  const manager = await getPhoneAuth(connection, scope);
  const original = await manager.commandAuthorization();
  const [targetHash, accountHash] = await Promise.all([
    cloudConnectionTarget(connection, scope, original.userId),
    operatorAccountHash(original.userId),
  ]);
  if (
    picked &&
    (picked.accountHash !== accountHash ||
      picked.targetHash !== targetHash ||
      picked.authKey !== manager.key)
  )
    throw changed();
  const assertCurrent: CommandAccount['assertCurrent'] = (auth) => {
    if (
      auth.userId !== original.userId ||
      auth.generation !== original.generation ||
      JSON.stringify(readCloudConnection(localStorage)) !==
        JSON.stringify(connection)
    )
      throw changed();
    manager.assertCommandAuthorization(auth);
  };
  const send = createVisionRequest(
    connection,
    {
      scope,
      targetHash,
      accountHash,
      assertCurrent,
      async getAuth() {
        const auth = await manager.commandAuthorization();
        await assertVisionSource(db, review);
        assertCurrent(auth);
        return auth;
      },
    },
    fetch,
  );
  const source = {
    v: 1,
    businessId: setup.business.id,
    outletId: setup.outlet.id,
    memberId: setup.owner.id,
    role: setup.owner.role,
  };
  const headers = (meta: Record<string, unknown>) => ({
    'X-Mise-Vision': JSON.stringify({ ...source, ...meta }),
  });
  const reply = await send(null, headers({ action: 'quote' }), 12000, signal);
  await assertVisionSource(db, review);
  signal.throwIfAborted();
  reply.guard();
  const quote = parseVisionQuote(
    reply.value,
    setup.outlet.id,
    setup.outlet.currency,
  );
  const requestId = newInboxId();
  let used = false;
  return {
    quote,
    async read(stop) {
      stop.throwIfAborted();
      if (used || quote.capMinor - quote.spentMinor < quote.priceMinor)
        throw changed();
      used = true;
      const image = review.image.blob;
      ocrImageSize(
        new Uint8Array(await image.arrayBuffer()),
        review.image.type,
      );
      const result = await send(
        image,
        {
          ...headers({
            action: 'read',
            requestId,
            policy: quote.policy,
            month: quote.month,
            consent: true,
            size: image.size,
          }),
          'Content-Type': review.image.type,
        },
        40000,
        stop,
      );
      // The operator can switch outlets or record the image during the read.
      await assertVisionSource(db, review);
      stop.throwIfAborted();
      result.guard();
      return parseVisionResult(result.value, quote, requestId);
    },
  };
}
