import { createDeviceAccessStore } from '../_shared/device-access-handler.ts';
import { createPortalHandler } from '../_shared/portal-capture-handler.ts';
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
  handler = createPortalHandler({
    enabled: Deno.env.get('MISE_PORTAL_ORDERS_ENABLED') === 'true',
    extensionOrigins,
    recipes: Deno.env.get('MISE_PORTAL_RECIPES'),
    admit: store.admitPortal!,
  });
} catch {
  handler = async () =>
    new Response(
      JSON.stringify({
        error: 'Order import is unavailable. Check the portal by hand.',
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
