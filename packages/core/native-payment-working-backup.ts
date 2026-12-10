import { backupToken, createBackup } from './backup';
import { MAX_BACKUP_BYTES } from './backup-tables';
import {
  parseNativePaymentBackup,
  type NativePaymentBackup,
} from './native-payment-backup';
import {
  paymentOriginalReader,
  type PaymentOriginalBasis,
} from './payment-originals';
import { paymentArchiveMaxExpandedBytes } from './payment-archive';
import {
  parseOriginalCopyManifest,
  parseOriginalCopyReceipt,
  originalCopyNodeRefs,
  readOriginalCopy,
  type OriginalCopyPlan,
} from './original-copy';
import {
  sharedJsonHash,
  sharedJsonReader,
  sharedJsonWriter,
  sharedJsonMaxNodes,
  type SharedJsonNode,
} from './shared-json';
import {
  assertNativePaymentWorkingFactSource,
  nativePaymentWorkingFactRow,
  parseNativePaymentWorkingFact,
  type NativePaymentWorkingFact,
} from './native-payment-working-facts';
import { projectNativePaymentWorking } from './native-payment-working';
import { isNativePaymentMetadataEvent } from './native-payment-mutation';
import { literalToken } from './literal-token';

export interface NativePaymentWorkingFactsGraph {
  id: 'active';
  version: 1;
  root: string;
  values: SharedJsonNode[];
}
export const localNativePaymentWorkingFactTableNames = [
  'nativePaymentWorkingFacts',
] as const;
export interface NativePaymentWorkingBackup {
  format: 'mise-backup';
  formatVersion: 4;
  schemaVersion: 13;
  encoding: 'mise-native-working-shared-json-v1';
  exportedAt: number;
  root: string;
  values: SharedJsonNode[];
}
type Native = Awaited<ReturnType<typeof parseNativePaymentBackup>>;
const object = (v: unknown): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;
const exact = (v: Record<string, unknown>, fields: string) =>
  Object.keys(v).sort().join(',') === fields.split(',').sort().join(',');
const hash = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const same = (a: unknown, b: unknown) => literalToken(a) === literalToken(b);
function ensure(v: unknown): asserts v {
  if (!v)
    throw Error(
      'Keep the complete accepted and working payment backup with every original source.',
    );
}
function poolOf(input: readonly SharedJsonNode[]) {
  ensure(Array.isArray(input) && input.length <= sharedJsonMaxNodes);
  const pool = new Map<string, string>();
  let bytes = 0;
  for (const n of input) {
    ensure(
      object(n) &&
        exact(n, 'digest,json') &&
        hash(n.digest) &&
        typeof n.json === 'string' &&
        !pool.has(n.digest) &&
        sharedJsonHash(n.json) === n.digest,
    );
    originalCopyNodeRefs(n.json);
    bytes += new TextEncoder().encode(n.json).length;
    ensure(bytes <= paymentArchiveMaxExpandedBytes);
    pool.set(n.digest, n.json);
  }
  return pool;
}
function closure(root: string, pool: ReadonlyMap<string, string>) {
  ensure(hash(root));
  const result = new Map<string, string>(),
    pending = [root];
  while (pending.length) {
    const key = pending.pop()!;
    if (result.has(key)) continue;
    const json = pool.get(key);
    ensure(json !== undefined);
    result.set(key, json);
    pending.push(...originalCopyNodeRefs(json));
  }
  return [...result]
    .map(([digest, json]) => ({ digest, json }))
    .sort((a, b) => a.digest.localeCompare(b.digest));
}
function arrayRefs(root: string, pool: ReadonlyMap<string, string>) {
  const json = pool.get(root);
  ensure(json !== undefined);
  const value: unknown = JSON.parse(json);
  ensure(
    Array.isArray(value) &&
      value.length === 2 &&
      value[0] === 'a' &&
      Array.isArray(value[1]) &&
      value[1].every(hash),
  );
  return value[1] as string[];
}
function archive(native: Native) {
  const bases = new Map<string, PaymentOriginalBasis>(),
    nodes = new Map<string, string>();
  for (const value of [native, native.projection.originals]) {
    for (const b of value.bases) {
      const old = bases.get(b.root);
      ensure(!old || same(old, b));
      bases.set(b.root, b);
    }
    for (const n of value.nodes) {
      const old = nodes.get(n.digest);
      ensure(old === undefined || old === n.json);
      nodes.set(n.digest, n.json);
    }
  }
  return { bases, nodes };
}

/** Validate historical facts against complete source graphs. Current money is
 * independently checked against the ordinary plane of this same backup. */
export function parseNativePaymentWorkingFactsGraph(
  input: unknown,
  native: Native,
) {
  ensure(
    object(input) &&
      exact(input, 'id,version,root,values') &&
      input.id === 'active' &&
      input.version === 1 &&
      hash(input.root) &&
      Array.isArray(input.values),
  );
  const wire = structuredClone(
      input,
    ) as unknown as NativePaymentWorkingFactsGraph,
    pool = poolOf(wire.values),
    refs = arrayRefs(wire.root, pool),
    data = sharedJsonReader(pool);
  ensure(refs.length >= 1 && closure(wire.root, pool).length === pool.size);
  const header = data.read(refs[0], paymentArchiveMaxExpandedBytes);
  ensure(
    object(header) &&
      exact(header, 'format,version,workingRoot,facts,copies') &&
      header.format === 'mise-native-working-facts' &&
      header.version === 1 &&
      hash(header.workingRoot) &&
      Array.isArray(header.facts) &&
      header.facts.length >= 1 &&
      header.facts.length <= 512 &&
      Array.isArray(header.copies) &&
      header.copies.length <= 512,
  );
  const facts = header.facts.map(parseNativePaymentWorkingFact),
    ids = new Set(facts.map((f) => f.id)),
    manifests = header.copies.map(parseOriginalCopyManifest),
    copies = new Map<string, OriginalCopyPlan>();
  ensure(ids.size === facts.length && refs.length === manifests.length + 1);
  for (const [i, manifest] of manifests.entries()) {
    ensure(
      !copies.has(manifest.id) &&
        refs[i + 1] === manifest.root &&
        facts.some((f) => f.observed.copyId === manifest.id),
    );
    const plan = { manifest, nodes: closure(manifest.root, pool) };
    readOriginalCopy(manifest, (key) => pool.get(key));
    copies.set(manifest.id, plan);
  }
  const graphs = archive(native),
    readers = new Map<string, ReturnType<typeof paymentOriginalReader>>();
  const read = (root: string) => {
    let value = readers.get(root);
    if (!value) {
      const b = graphs.bases.get(root);
      ensure(b);
      value = paymentOriginalReader(b, (key) => graphs.nodes.get(key));
      readers.set(root, value);
    }
    return value;
  };
  const source = read(header.workingRoot).snapshot;
  for (const fact of facts) {
    assertNativePaymentWorkingFactSource(fact, read(fact.source.root));
    if (fact.observed.copyId !== null) {
      const plan = copies.get(fact.observed.copyId);
      ensure(plan);
      const c = fact.invocation.command;
      ensure(
        plan.manifest.businessId === c.businessId &&
          plan.manifest.outletId === c.outletId &&
          plan.manifest.actorId === c.actorId,
      );
      const copy = readOriginalCopy(plan.manifest, (key) => pool.get(key));
      ensure(copy.bases.some((b) => b.root === fact.source.root));
      if (fact.observed.copyReceipt)
        parseOriginalCopyReceipt(fact.observed.copyReceipt, plan.manifest);
    }
  }
  const working = projectNativePaymentWorking(
      native.projection,
      facts.map(nativePaymentWorkingFactRow),
      [],
      source.tables.inboxItems,
    ),
    byId = <T extends { id: string }>(rows: readonly T[]) =>
      rows.slice().sort((a, b) => a.id.localeCompare(b.id));
  ensure(
    same(byId(working.payments), byId(source.tables.payments)) &&
      same(
        byId(working.events),
        byId(source.tables.events.filter(isNativePaymentMetadataEvent)),
      ),
  );
  const ordinary = createBackup(
    {
      ...source.tables,
      payments: [],
      events: source.tables.events.filter(
        (e) => !isNativePaymentMetadataEvent(e),
      ),
    },
    source.exportedAt,
  );
  ensure(backupToken(ordinary) === backupToken(native.current));
  return { wire, facts, copies: [...copies.values()], source, working };
}

export function createNativePaymentWorkingFactsGraph(
  native: Native,
  workingRoot: string,
  facts: readonly NativePaymentWorkingFact[],
  copies: readonly OriginalCopyPlan[],
) {
  const pool = new Map<string, string>();
  for (const copy of copies)
    for (const n of poolOf(copy.nodes)) {
      const old = pool.get(n[0]);
      ensure(old === undefined || old === n[1]);
      pool.set(...n);
    }
  const writer = sharedJsonWriter(pool),
    sorted = copies
      .slice()
      .sort((a, b) => a.manifest.id.localeCompare(b.manifest.id)),
    header = writer.write({
      format: 'mise-native-working-facts',
      version: 1,
      workingRoot,
      facts,
      copies: sorted.map((c) => c.manifest),
    }),
    json = literalToken(['a', [header, ...sorted.map((c) => c.manifest.root)]]),
    root = sharedJsonHash(json);
  writer.nodes.set(root, json);
  const wire: NativePaymentWorkingFactsGraph = {
    id: 'active',
    version: 1,
    root,
    values: closure(root, writer.nodes),
  };
  parseNativePaymentWorkingFactsGraph(wire, native);
  return wire;
}

function bounded(input: unknown): NativePaymentWorkingBackup {
  const text =
    typeof input === 'string'
      ? input.replace(/^\uFEFF/, '')
      : JSON.stringify(input);
  ensure(
    typeof text === 'string' &&
      text.length <= MAX_BACKUP_BYTES &&
      new TextEncoder().encode(text).length <= MAX_BACKUP_BYTES,
  );
  const v: unknown = JSON.parse(text);
  ensure(
    object(v) &&
      exact(
        v,
        'format,formatVersion,schemaVersion,encoding,exportedAt,root,values',
      ) &&
      v.format === 'mise-backup' &&
      v.formatVersion === 4 &&
      v.schemaVersion === 13 &&
      v.encoding === 'mise-native-working-shared-json-v1' &&
      typeof v.exportedAt === 'number' &&
      Number.isSafeInteger(v.exportedAt) &&
      v.exportedAt >= 0 &&
      hash(v.root) &&
      Array.isArray(v.values),
  );
  return v as unknown as NativePaymentWorkingBackup;
}

export async function createNativePaymentWorkingBackup(
  base: NativePaymentBackup,
  facts: NativePaymentWorkingFactsGraph,
) {
  const native = await parseNativePaymentBackup(base);
  parseNativePaymentWorkingFactsGraph(facts, native);
  const pool = poolOf(base.values);
  for (const [digest, json] of poolOf(facts.values)) {
    const old = pool.get(digest);
    ensure(old === undefined || old === json);
    pool.set(digest, json);
  }
  const json = literalToken(['a', [facts.root, base.root]]),
    root = sharedJsonHash(json);
  pool.set(root, json);
  return bounded({
    format: 'mise-backup',
    formatVersion: 4,
    schemaVersion: 13,
    encoding: 'mise-native-working-shared-json-v1',
    exportedAt: base.exportedAt,
    root,
    values: closure(root, pool),
  });
}

export async function parseNativePaymentWorkingBackup(
  input: unknown,
  { fresh = false }: { fresh?: boolean } = {},
) {
  const wire = bounded(input),
    pool = poolOf(wire.values),
    refs = arrayRefs(wire.root, pool);
  ensure(refs.length === 2 && closure(wire.root, pool).length === pool.size);
  const native = await parseNativePaymentBackup(
      {
        format: 'mise-backup',
        formatVersion: 3,
        schemaVersion: 13,
        encoding: 'mise-native-shared-json-v1',
        exportedAt: wire.exportedAt,
        root: refs[1],
        values: closure(refs[1], pool),
      },
      { fresh },
    ),
    facts = parseNativePaymentWorkingFactsGraph(
      {
        id: 'active',
        version: 1,
        root: refs[0],
        values: closure(refs[0], pool),
      },
      native,
    );
  return { wire, native, facts };
}
