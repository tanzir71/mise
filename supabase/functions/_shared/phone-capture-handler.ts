import { authHttp, AuthBodyError, readAuthBody } from './auth-http.ts';
import { deviceAuthId } from './device-pin-handler.ts';
import {
  parseStaffGroupCapture,
  type StaffGroupObservation,
} from '../../../packages/core/staff-group-capture.ts';
import {
  deviceSecretHash,
  isDeviceId,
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
  group?(
    proof: string,
    device: string,
    groupKey: string,
    observation: StaffGroupObservation | null,
    id: string | null,
  ): Promise<unknown>;
  scope(proof: string, device: string, source: string): Promise<unknown>;
  accept(
    proof: string,
    input: PhoneCapture,
    context: PhoneContext,
    proposal: PhoneProposal,
    ids: string[],
  ): Promise<unknown>;
}

export function createPhoneHandler(
  enabled: boolean,
  store: PhoneAdmission,
  groupEnabled = false,
) {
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
    let body: unknown;
    try {
      body = await readAuthBody(request, 32768);
    } catch (error) {
      return reply(error instanceof AuthBodyError ? error.status : 400, {
        error: 'Check the order phone notification.',
      });
    }
    if (
      body &&
      typeof body === 'object' &&
      'action' in body &&
      (body.action === 'staff-group-status' ||
        body.action === 'staff-group-message')
    ) {
      if (!groupEnabled || !store.group)
        return reply(403, { error: 'Staff group capture is off.' });
      let report: Awaited<ReturnType<typeof parseStaffGroupCapture>>;
      try {
        report = await parseStaffGroupCapture(body);
      } catch {
        return reply(400, { error: 'Check the group report.' });
      }
      const { deviceId, groupKey, observation } = report;
      try {
        const allowed = await store.group(
          await deviceSecretHash(token),
          deviceId,
          groupKey,
          observation,
          observation ? deviceAuthId() : null,
        );
        if (allowed === false)
          return reply(403, { error: 'Check the group and paired phone.' });
        if (allowed !== true) throw Error('Check group receipt.');
        return reply(
          200,
          observation
            ? { v: 1, deviceId, key: observation.key, state: 'received' }
            : { v: 1, deviceId, groupKey, state: 'available' },
        );
      } catch {
        return reply(503, { error: 'Keep this report and retry.' });
      }
    }
    // An explicit start checks the receiver with no customer data. No browser
    // session, new enrollment, or remotely issued command can start listening.
    if (
      body &&
      typeof body === 'object' &&
      'action' in body &&
      body.action === 'phone-status'
    ) {
      const check = body as Record<string, unknown>;
      const { deviceId, sources } = check;
      if (
        Object.keys(check).sort().join(',') !== 'action,deviceId,sources,v' ||
        check.v !== 1 ||
        !isDeviceId(deviceId) ||
        !Array.isArray(sources) ||
        sources.length < 1 ||
        sources.length > 4 ||
        new Set(sources).size !== sources.length ||
        !sources.every((s) =>
          ['whatsapp', 'calls', 'bkash', 'nagad'].includes(s),
        )
      )
        return reply(400, { error: 'Check the selected channels.' });
      try {
        const proof = await deviceSecretHash(token);
        const scopes = await Promise.all(
          sources.map((s) => store.scope(proof, deviceId, s)),
        );
        if (scopes.includes(null))
          return reply(403, {
            error: 'Check this phone and its assigned channels.',
          });
        scopes.forEach(phoneContext);
        return reply(200, { v: 1, deviceId, sources, state: 'available' });
      } catch {
        return reply(503, { error: 'Check the shop receiver again.' });
      }
    }
    let input: PhoneCapture;
    try {
      input = await parsePhoneCapture(body);
    } catch {
      return reply(400, { error: 'Check the order phone notification.' });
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
