import { createVisionHandler } from '../../supabase/functions/_shared/vision-handler';
import { visionServices } from '../../supabase/functions/_shared/vision-services';
import {
  deviceId,
  deviceUid,
  type PairingDatabase,
} from '../device-pairing-fixture';

export const visionOrigin = 'https://shop.invalid';
export const visionTestSettings = () => ({
  MISE_VISION_ENABLED: 'true',
  MISE_VISION_ENDPOINT: 'https://reader.invalid/v1/chat/completions',
  MISE_VISION_KEY: 'test-only-token',
  MISE_VISION_PROVIDER: 'Test reader',
  MISE_VISION_MODEL: 'synthetic-reader',
  MISE_VISION_OUTLETS: JSON.stringify({
    [deviceId(11)]: { currency: 'BDT', priceMinor: 25, capMinor: 50 },
  }),
  SUPABASE_URL: 'https://identity.invalid',
  MISE_PUBLISHABLE_API_KEY: 'sb_publishable_fixture',
  MISE_SERVICE_API_KEY: 'sb_secret_fixture',
});
export function visionFixture(
  f: PairingDatabase,
  who: (jwt: string) => number,
  origin = visionOrigin,
) {
  const settings: Record<string, string> = visionTestSettings();
  const calls: { url: string; headers: Headers; body?: string }[] = [];
  const normal = () =>
    Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: { role: 'assistant', content: 'চাল 2 kg\nOil 3 L' },
        },
      ],
    });
  let response: () => Promise<Response> | Response = normal;
  const dispatch: typeof fetch = async (url, options) => {
    const path = String(url),
      headers = new Headers(options?.headers),
      body = options?.body?.toString();
    if (
      options?.redirect !== 'error' ||
      options.credentials !== 'omit' ||
      options.cache !== 'no-store'
    )
      throw Error('Unexpected routing');
    calls.push({ url: path, headers, body });
    if (path === 'https://identity.invalid/auth/v1/user') {
      if (headers.get('apikey') !== settings.MISE_PUBLISHABLE_API_KEY)
        throw Error('Missing installation key');
      const id = who(headers.get('authorization')?.slice(7) ?? '');
      return Response.json({
        id: deviceUid(id),
        phone: '14155550101',
        phone_confirmed_at: '2026-01-01',
        is_anonymous: false,
      });
    }
    if (path === 'https://identity.invalid/rest/v1/rpc/vision_allowance') {
      if (
        headers.get('apikey') !== settings.MISE_SERVICE_API_KEY ||
        headers.has('authorization')
      )
        throw Error('Wrong service credentials');
      const args = JSON.parse(body!);
      const value = await f.asRole(
        null,
        'service_role',
        'select public.vision_allowance($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) data',
        [
          'p_account',
          'p_business',
          'p_outlet',
          'p_actor',
          'p_role',
          'p_currency',
          'p_price',
          'p_cap',
          'p_attempt',
          'p_month',
        ].map((field) => args[field]),
      );
      return Response.json(value);
    }
    if (
      path !== settings.MISE_VISION_ENDPOINT ||
      headers.get('authorization') !== 'Bearer ' + settings.MISE_VISION_KEY ||
      headers.has('apikey')
    )
      throw Error('Wrong provider');
    return response();
  };
  return {
    settings,
    calls,
    providerCalls: () =>
      calls.filter((c) => c.url === settings.MISE_VISION_ENDPOINT),
    reply(fn: typeof response) {
      response = fn;
    },
    reset() {
      calls.length = 0;
      response = normal;
    },
    handle(request: Request) {
      return createVisionHandler(
        new Set([origin]),
        visionServices((key) => settings[key], dispatch),
      )(request);
    },
  };
}
