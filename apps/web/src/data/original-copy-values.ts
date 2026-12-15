import type Dexie from 'dexie';
import type { Table } from 'dexie';

export interface OriginalCopyValue {
  ownerKey: string;
  digest: string;
  json: string;
}

/** Read only the requested physical nodes, preserving their original order.
 * A complete owner range can use one native read after its exact key set is
 * proved in the same short transaction. Partial pools keep the point reads. */
export function readOriginalCopyValues(
  db: Dexie,
  values: Table<OriginalCopyValue, [string, string]>,
  ownerKey: string,
  digests: readonly string[],
): Promise<(OriginalCopyValue | undefined)[]> {
  const keys = digests.map((digest) => [ownerKey, digest] as [string, string]),
    points = () => values.bulkGet(keys);
  // This is a metadata allocation bound, not a limit on supported copies.
  if (keys.length < 4096 || keys.length > 100000) return points();
  return db.transaction('r', values, async () => {
    const count = await values.where('ownerKey').equals(ownerKey).count();
    if (!count) return keys.map(() => undefined);
    if (count !== keys.length) return points();
    const storedKeys = await values
        .where('ownerKey')
        .equals(ownerKey)
        .limit(keys.length + 1)
        .primaryKeys(),
      wanted = new Set(keys.map((key) => key[1]));
    if (
      storedKeys.length !== keys.length ||
      !storedKeys.every(
        (key) =>
          Array.isArray(key) &&
          key.length === 2 &&
          key[0] === ownerKey &&
          typeof key[1] === 'string' &&
          wanted.has(key[1]),
      )
    )
      return points();
    const stored = await values
        .where('ownerKey')
        .equals(ownerKey)
        .limit(keys.length + 1)
        .toArray(),
      byKey = new Map(stored.map((row) => [row.digest, row]));
    if (
      stored.length !== keys.length ||
      byKey.size !== keys.length ||
      !stored.every(
        (row) => row.ownerKey === ownerKey && wanted.has(row.digest),
      )
    )
      throw Error(
        'Keep the complete original copy and its exact stored nodes.',
      );
    return keys.map((key) => byKey.get(key[1]));
  });
}
