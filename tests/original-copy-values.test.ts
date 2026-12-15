import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import {
  readOriginalCopyValues,
  type OriginalCopyValue,
} from '../apps/web/src/data/original-copy-values';

const databases: Dexie[] = [],
  ownerKey = 'a'.repeat(64),
  foreignDigest = 'f'.repeat(64);
afterEach(async () => {
  const names = [...new Set(databases.map((db) => db.name))];
  for (const db of databases.splice(0)) db.close();
  for (const name of names) await Dexie.delete(name);
});
async function fixture(seed = true) {
  const db = new Dexie('original-copy-values-' + randomUUID());
  databases.push(db);
  db.version(1).stores({ values: '[ownerKey+digest],ownerKey' });
  const values = db.table<OriginalCopyValue, [string, string]>('values'),
    rows = Array.from({ length: 5000 }, (_, i) => ({
      ownerKey,
      digest: i.toString(16).padStart(64, '0'),
      json: JSON.stringify(['s', 'Original ' + i + '\0\ud800 বাংলা']),
    })),
    digests = rows.map((row) => row.digest);
  if (seed) await values.bulkAdd(rows);
  return { db, values, rows, digests };
}

it('an empty owner produces every explicit missing position without reading another owner', async () => {
  const f = await fixture(false);
  await f.values.add({
    ownerKey: 'b'.repeat(64),
    digest: foreignDigest,
    json: 'Other owner',
  });
  f.values.hook('reading', () => {
    throw Error('An unrelated value must not be read.');
  });
  const result = await readOriginalCopyValues(
    f.db,
    f.values,
    ownerKey,
    f.digests,
  );
  let visited = 0;
  expect(result).toHaveLength(5000);
  result.forEach((value) => {
    visited++;
    expect(value).toBeUndefined();
  });
  expect(visited).toBe(5000);
}, 15000);

it('a complete range preserves every literal byte and the requested order', async () => {
  const f = await fixture(),
    requested = [...f.digests].reverse(),
    result = await readOriginalCopyValues(f.db, f.values, ownerKey, requested);
  expect(result).toEqual([...f.rows].reverse());
}, 15000);

it('a shared pool does not materialize another copy while returning every requested node', async () => {
  const f = await fixture();
  await f.values.add({ ownerKey, digest: foreignDigest, json: 'Other copy' });
  f.values.hook('reading', (row) => {
    if (row?.digest === foreignDigest)
      throw Error('An unrequested value must not be read.');
    return row;
  });
  expect(
    await readOriginalCopyValues(f.db, f.values, ownerKey, f.digests),
  ).toEqual(f.rows);
}, 15000);

it('identical row counts cannot hide a missing node or admit an unrequested value', async () => {
  const f = await fixture();
  await f.values.delete([ownerKey, f.digests[0]]);
  await f.values.add({
    ownerKey,
    digest: foreignDigest,
    json: 'Unrequested replacement',
  });
  f.values.hook('reading', (row) => {
    if (row?.digest === foreignDigest)
      throw Error('An unrequested replacement must not be read.');
    return row;
  });
  const result = await readOriginalCopyValues(
    f.db,
    f.values,
    ownerKey,
    f.digests,
  );
  expect(result[0]).toBeUndefined();
  expect(result.slice(1)).toEqual(f.rows.slice(1));
}, 15000);

it('one read is consistent while a second connection changes a node, and the next read returns the actual changed bytes', async () => {
  const f = await fixture(),
    other = new Dexie(f.db.name);
  databases.push(other);
  other.version(1).stores({ values: '[ownerKey+digest],ownerKey' });
  await other.open();
  const changed = { ...f.rows[0], json: 'Actual changed stored bytes' };
  let writing: Promise<unknown> | undefined;
  const startWrite = (row: OriginalCopyValue) => {
    writing ??= other.table('values').put(changed);
    return row;
  };
  f.values.hook('reading', startWrite);
  const first = await readOriginalCopyValues(
    f.db,
    f.values,
    ownerKey,
    f.digests,
  );
  expect(first).toEqual(f.rows);
  expect(writing).toBeDefined();
  await writing;
  f.values.hook('reading').unsubscribe(startWrite);
  const second = await readOriginalCopyValues(
    f.db,
    f.values,
    ownerKey,
    f.digests,
  );
  expect(second).toEqual([changed, ...f.rows.slice(1)]);
}, 15000);

it('the requested key set is owned before asynchronous storage reads begin', async () => {
  const f = await fixture(),
    requested = [...f.digests],
    reading = readOriginalCopyValues(f.db, f.values, ownerKey, requested);
  requested.fill(foreignDigest);
  expect(await reading).toEqual(f.rows);
}, 15000);
