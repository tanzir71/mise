import { literalToken } from '../../../packages/core/literal-token.ts';
import {
  nativePaymentHeader,
  nativePaymentBodyLimit,
  NativePaymentBackendConflict,
} from '../../../packages/core/payment-backend.ts';
import {
  parseNativePaymentConflictRequest,
  parseNativePaymentWithdrawalDecision,
  parseNativePaymentConflictResult,
  nativePaymentConflictView,
  type NativePaymentConflictRequest,
  type NativePaymentWithdrawalDecision,
  type NativePaymentConflictResult,
} from '../../../packages/core/native-payment-conflict.ts';
import { NativePaymentDenied } from './native-payment-handler.ts';
import { authHttp, AuthBodyError, readAuthBody } from './auth-http.ts';

export interface NativePaymentConflictStore {
  admit(jwt: string, outletId: string): Promise<void>;
  prepare(
    jwt: string,
    request: NativePaymentConflictRequest,
  ): Promise<NativePaymentConflictResult>;
  withdraw(
    jwt: string,
    request: NativePaymentConflictRequest,
    decision: NativePaymentWithdrawalDecision,
  ): Promise<NativePaymentConflictResult>;
}
function decisionFor(request: NativePaymentConflictRequest, input: unknown) {
  const decision = parseNativePaymentWithdrawalDecision(input);
  if (
    decision.id !== request.id ||
    decision.commandId !== request.invocation.command.id ||
    decision.requestHash !== request.source.requestHash
  )
    throw Error('Keep the original conflict review.');
  return decision;
}
export function createNativePaymentConflictHandler(deps: {
  origins: ReadonlySet<string>;
  store: NativePaymentConflictStore;
}) {
  return async (request: Request) => {
    const { reply, blocked } = authHttp(request, deps.origins, [
      nativePaymentHeader,
    ]);
    if (blocked) return blocked;
    const authorization = request.headers.get('authorization') || '',
      jwt =
        authorization.length <= 8192
          ? authorization.match(
              /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/,
            )?.[1]
          : undefined;
    if (!jwt)
      return reply(401, { error: 'Sign in again before reviewing a payment.' });
    if (
      !/^application\/json(?:\s*;|$)/i.test(
        request.headers.get('content-type') || '',
      )
    )
      return reply(415, { error: 'Use JSON.' });
    const outlet = request.headers.get(nativePaymentHeader);
    if (!outlet || !/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(outlet))
      return reply(400, { error: 'Keep the selected payment outlet.' });
    // Admission precedes body reads, including cached original-outcome recovery.
    try {
      await deps.store.admit(jwt, outlet);
    } catch (error) {
      return reply(error instanceof NativePaymentDenied ? error.status : 503, {
        error: 'Payment review is unavailable for this account.',
      });
    }
    let original: NativePaymentConflictRequest,
      decision: NativePaymentWithdrawalDecision | undefined;
    try {
      const value = await readAuthBody(
        request,
        nativePaymentBodyLimit + 8192,
        20000,
      );
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw Error();
      const body = value as Record<string, unknown>;
      const keys = Object.keys(body).sort().join(',');
      if (
        body.op === 'prepare'
          ? keys !== 'op,request'
          : body.op !== 'withdraw' || keys !== 'decision,op,request'
      )
        throw Error();
      original = parseNativePaymentConflictRequest(body.request);
      if (original.invocation.command.outletId !== outlet) throw Error();
      if (body.op === 'withdraw')
        decision = decisionFor(original, body.decision);
    } catch (error) {
      return reply(error instanceof AuthBodyError ? error.status : 400, {
        error: 'Keep the exact original approval and current review.',
      });
    }
    try {
      const result = parseNativePaymentConflictResult(
        decision
          ? await deps.store.withdraw(jwt, original, decision)
          : await deps.store.prepare(jwt, original),
        original,
      );
      if (decision && result.state === 'review') throw Error();
      return reply(200, result);
    } catch (error) {
      return error instanceof NativePaymentDenied
        ? reply(error.status, {
            error: 'Payment review is unavailable for this account.',
          })
        : error instanceof NativePaymentBackendConflict
          ? reply(409, {
              error:
                'Open the current payment review again. Keep the original source and approval.',
            })
          : reply(503, {
              error:
                'Payment review is unavailable. Keep the original approval and retry its review.',
            });
    }
  };
}

export function createNativePaymentConflictStore(
  apiUrl: string,
  publishableKey: string,
  send: typeof fetch = fetch,
): NativePaymentConflictStore {
  const root = new URL(apiUrl);
  if (
    root.username ||
    root.password ||
    root.search ||
    root.hash ||
    root.pathname !== '/' ||
    (root.protocol !== 'https:' &&
      !(
        root.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(root.hostname)
      )) ||
    !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)
  )
    throw Error(
      'Configure native payment review in the private installation environment.',
    );
  async function rpc(name: string, args: Record<string, unknown>, jwt: string) {
    const response = await send(new URL('rest/v1/rpc/' + name, root), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        apikey: publishableKey,
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + jwt,
      },
      body: JSON.stringify(args),
    });
    if (response.status === 401 || response.status === 403)
      throw new NativePaymentDenied(response.status);
    if (response.status === 409) throw new NativePaymentBackendConflict();
    if (!response.ok) throw Error('Native payment review unavailable.');
    return response.json();
  }
  return {
    admit: async (jwt, outletId) => {
      if (
        (await rpc(
          'admit_native_payment_write',
          { p_outlet_id: outletId },
          jwt,
        )) !== true
      )
        throw new NativePaymentDenied();
    },
    prepare: async (jwt, input) => {
      const request = parseNativePaymentConflictRequest(input);
      return nativePaymentConflictView(
        await rpc(
          'prepare_native_payment_conflict',
          {
            p_id: request.id,
            p_outlet_id: request.invocation.command.outletId,
            p_invocation_json: literalToken(request.invocation),
            p_source: request.source,
          },
          jwt,
        ),
        request,
      );
    },
    withdraw: async (jwt, input, value) => {
      const request = parseNativePaymentConflictRequest(input),
        decision = decisionFor(request, value);
      const result = parseNativePaymentConflictResult(
        await rpc(
          'withdraw_native_payment_conflict',
          {
            p_id: decision.id,
            p_outlet_id: request.invocation.command.outletId,
            p_command_id: decision.commandId,
            p_request_hash: decision.requestHash,
            p_snapshot_hash: decision.snapshotHash,
            p_token: decision.token,
            p_confirmed: decision.confirmed,
            p_invocation_json: literalToken(request.invocation),
            p_source: request.source,
          },
          jwt,
        ),
        request,
      );
      if (result.state === 'review')
        throw Error('Keep the original withdrawal outcome.');
      return result;
    },
  };
}
