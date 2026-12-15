import { createDeviceAccessStore } from '../_shared/device-access-handler.ts';
import { createPortalHandler } from '../_shared/portal-capture-handler.ts';
import {
  captureRouter,
  createPhoneHandler,
} from '../_shared/phone-capture-handler.ts';
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};
let handler: (request: Request) => Promise<Response>;
try {
  const store = createDeviceAccessStore(
    Deno.env.get('SUPABASE_URL') || '',
    Deno.env.get('MISE_SERVICE_API_KEY') || '',
  );
  const extensionOrigins = new Set(
    (Deno.env.get('MISE_EXTENSION_ORIGINS') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const portal = createPortalHandler({
    enabled: Deno.env.get('MISE_PORTAL_ORDERS_ENABLED') === 'true',
    extensionOrigins,
    recipes: Deno.env.get('MISE_PORTAL_RECIPES'),
    admit: store.admitPortal!,
  });
  handler = captureRouter(
    portal,
    createPhoneHandler(
      Deno.env.get('MISE_PHONE_ALERTS_ENABLED') === 'true',
      store.phoneAlerts!,
      Deno.env.get('MISE_STAFF_GROUP_ENABLED') === 'true',
    ),
  );
} catch {
  handler = async () =>
    new Response(
      JSON.stringify({
        error: 'Import is unavailable. Check the original source by hand.',
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
      },
    );
}
Deno.serve(handler);
