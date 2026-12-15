import { createVisionHandler } from '../_shared/vision-handler.ts';
import { visionServices } from '../_shared/vision-services.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};
const env = (name: string) => Deno.env.get(name);
function configured() {
  try {
    const origins = new Set(
      (env('MISE_ALLOWED_ORIGINS') || '').split(',').filter(Boolean),
    );
    if (
      origins.size &&
      [...origins].every((value) => new URL(value).origin === value)
    ) {
      return createVisionHandler(origins, visionServices(env));
    }
  } catch {
    /* A missing policy disables only this reader. */
  }
  return createVisionHandler(new Set(), null);
}
Deno.serve(configured());
