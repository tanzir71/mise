import {
  parsePortalRecipe,
  type OrderPortal,
} from '../../../packages/core/portal-recipe.ts';

/** A single installation manages versioned layout descriptions privately.
 * An absent recipe disables that reader. Other endpoints remain available
 * even if the installation supplied an invalid recipe. */
export function configuredPortalRecipe(
  raw: string | undefined,
  source: OrderPortal,
) {
  if (!raw?.trim()) return null;
  if (raw.length > 16384) throw Error('Check portal settings.');
  const config: unknown = JSON.parse(raw);
  if (!Array.isArray(config) || config.length > 2)
    throw Error('Check portal settings.');
  const seen = new Set<OrderPortal>();
  const recipes = config.map((record: unknown) => {
    if (
      !record ||
      typeof record !== 'object' ||
      !('source' in record) ||
      !('url' in record) ||
      (record.source !== 'pathao' && record.source !== 'foodpanda') ||
      typeof record.url !== 'string' ||
      seen.has(record.source)
    )
      throw Error('Check portal settings.');
    seen.add(record.source);
    return parsePortalRecipe(record, {
      source: record.source,
      url: record.url,
    });
  });
  return recipes.find((r) => r.source === source) ?? null;
}
