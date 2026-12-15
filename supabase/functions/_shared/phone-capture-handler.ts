import { authHttp, AuthBodyError, readAuthBody } from './auth-http.ts';
import { deviceAuthId } from './device-pin-handler.ts';
import {
  deviceSecretHash,
  isDeviceToken,
} from '../../../packages/core/device-access.ts';
import {
  parsePhoneCapture,
  phoneContext,
  phoneSource,
  phoneReceipt,
  proposePhoneAlert,
  type PhoneCapture,
  type PhoneContext,
  type PhoneProposal,
} from '../../../packages/core/phone-alert.ts';

export interface PhoneAdmission {
  scope(proof: string, device: string, source: string): Promise<unknown>;
  accept(
    proof: string,
    input: PhoneCapture,
    context: PhoneContext,
    proposal: PhoneProposal,
    ids: string[],
  ): Promise<unknown>;
}

export function createPhoneHandler(enabled: boolean, store: PhoneAdmission) {
  return async (request: Request): Promise<Response> => {
    const { blocked, reply } = authHttp(request, new Set<string>());
    if (blocked) return blocked;
    if (!enabled || request.headers.has('origin'))
      return reply(403, { error: 'Order phone delivery is off.' });
    const token = request.headers
      .get('authorization')
      ?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    if (!token || !isDeviceToken(token))
      return reply(401, { error: 'Check the paired phone.' });
    if (
      !/^application\/json(?:\s*;|$)/i.test(
        request.headers.get('content-type') || '',
      )
    )
      return reply(415, { error: 'Use JSON.' });
    let input: PhoneCapture;
    try {
      input = await parsePhoneCapture(await readAuthBody(request, 32768));
    } catch (error) {
      return reply(error instanceof AuthBodyError ? error.status : 400, {
        error: 'Check the order phone notification.',
      });
    }
    try {
      const proof = await deviceSecretHash(token);
      const raw = await store.scope(
        proof,
        input.deviceId,
        phoneSource(input.alert.app),
      );
      if (raw === null)
        return reply(403, {
          error: 'Check this phone and its assigned channels.',
        });
      const context = phoneContext(raw);
      const proposal = proposePhoneAlert(input.alert, context);
      const result = await store.accept(
        proof,
        input,
        context,
        proposal,
        Array.from({ length: 4 }, () => deviceAuthId()),
      );
      if (result === null)
        return reply(403, {
          error: 'Check access before retrying this alert.',
        });
      return reply(200, phoneReceipt(result, input));
    } catch {
      return reply(503, { error: 'Keep this alert on the phone and retry.' });
    }
  };
}

// An origin decides which protocol to parse. Each protocol still requires
// its own explicit installation setting and a current, scoped device proof.
export function captureRouter(
  portal: (request: Request) => Promise<Response>,
  phone: (request: Request) => Promise<Response>,
) {
  return (request: Request) =>
    request.headers.has('origin') ? portal(request) : phone(request);
}
