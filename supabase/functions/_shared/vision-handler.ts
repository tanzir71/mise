import { authHttp } from './auth-http.ts';
import { readImageBody } from './inbox-image-handler.ts';
import {
  inboxImageTypes,
  type InboxImageType,
} from '../../../packages/core/inbox-image.ts';
import { ocrImageSize, ocrLimits } from '../../../packages/core/ocr.ts';
import {
  visionFields,
  visionId,
  visionInteger,
  visionMonth,
  visionTranscript,
  type VisionScope,
  type VisionPrice,
  type VisionQuote,
} from '../../../packages/core/vision.ts';

export interface VisionServices {
  provider: string;
  prices: ReadonlyMap<string, VisionPrice>;
  policy(scope: VisionScope, price: VisionPrice): Promise<string>;
  account(jwt: string): Promise<string>;
  allowance(
    user: string,
    scope: VisionScope,
    price: VisionPrice,
    requestId: string | null,
    month: string | null,
  ): Promise<unknown>;
  transcribe(
    bytes: Uint8Array,
    type: InboxImageType,
    signal: AbortSignal,
  ): Promise<string>;
}
const unavailable = {
  error: 'Use the reader on this device or enter the details by hand.',
};
const fields = ['v', 'businessId', 'outletId', 'memberId', 'role', 'action'];

export function createVisionHandler(
  origins: ReadonlySet<string>,
  services: VisionServices | null,
) {
  return async (req: Request): Promise<Response> => {
    const { reply, blocked } = authHttp(req, origins, ['x-mise-vision']);
    if (blocked) return blocked;
    if (!services) return reply(503, unavailable);
    const token = req.headers
      .get('authorization')
      ?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/)?.[1];
    if (!token || token.length > 8192) return reply(401, unavailable);
    const header = req.headers.get('x-mise-vision');
    if (!header || header.length > 1024 || new URL(req.url).search)
      return reply(400, unavailable);
    let input: unknown;
    try {
      input = JSON.parse(header);
    } catch {
      return reply(400, unavailable);
    }
    const quote = visionFields(input, fields) && input.action === 'quote';
    if (
      !visionFields(
        input,
        quote
          ? fields
          : [...fields, 'consent', 'requestId', 'month', 'policy', 'size'],
      ) ||
      input.v !== 1 ||
      !visionId(input.businessId) ||
      !visionId(input.outletId) ||
      !visionId(input.memberId) ||
      (input.role !== 'owner' && input.role !== 'manager')
    )
      return reply(400, unavailable);
    const scope: VisionScope = {
      businessId: input.businessId,
      outletId: input.outletId,
      memberId: input.memberId,
      role: input.role,
    };
    const type = req.headers.get('content-type') as InboxImageType;
    let requestId: string | null = null,
      month: string | null = null;
    if (quote) {
      if (
        req.body &&
        (req.headers.get('content-length') !== '0' ||
          req.headers.has('transfer-encoding'))
      )
        return reply(400, unavailable);
    } else {
      if (
        input.action !== 'read' ||
        input.consent !== true ||
        !visionId(input.requestId) ||
        !visionMonth(input.month) ||
        !visionInteger(input.size) ||
        !input.size ||
        input.size > ocrLimits.imageBytes ||
        !inboxImageTypes.includes(type)
      )
        return reply(400, unavailable);
      requestId = input.requestId;
      month = input.month;
    }
    const price = services.prices.get(scope.outletId);
    if (!price) return reply(403, unavailable);
    let user: string, policy: string;
    try {
      user = await services.account(token);
      policy = await services.policy(scope, price);
    } catch {
      return reply(403, unavailable);
    }
    let bytes: Uint8Array | undefined;
    if (!quote) {
      if (policy !== input.policy) return reply(409, unavailable);
      try {
        bytes = await readImageBody(
          req.body,
          input.size as number,
          req.headers.get('content-length'),
          12000,
        );
        ocrImageSize(bytes, type);
      } catch {
        return reply(400, unavailable);
      }
    }
    try {
      req.signal.throwIfAborted();
      const result = await services.allowance(
        user,
        scope,
        price,
        requestId,
        month,
      );
      if (
        !visionFields(result, [
          'state',
          'outletId',
          'requestId',
          'spent',
          'month',
        ]) ||
        result.outletId !== scope.outletId ||
        result.requestId !== requestId ||
        !visionMonth(result.month) ||
        !visionInteger(result.spent)
      )
        return reply(503, unavailable);
      if (quote && result.state === 'quote') {
        const offer: VisionQuote = {
          v: 1,
          outletId: scope.outletId,
          provider: services.provider,
          policy,
          ...price,
          month: result.month,
          spentMinor: result.spent,
        };
        return reply(200, offer);
      }
      // Only a fresh committed debit permits a provider call. Never retry a
      // timeout automatically: it might already have reached the provider.
      if (
        !bytes ||
        !requestId ||
        result.state !== 'reserved' ||
        result.month !== month ||
        result.spent < price.priceMinor ||
        result.spent > price.capMinor
      )
        return reply(409, unavailable);
      req.signal.throwIfAborted();
      const read = visionTranscript(
        await services.transcribe(bytes, type, req.signal),
      );
      return reply(200, {
        v: 1,
        outletId: scope.outletId,
        requestId,
        month,
        policy,
        spentMinor: result.spent,
        read,
      });
    } catch {
      return reply(503, unavailable);
    }
  };
}
