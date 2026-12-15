import { parseBackup } from './backup';
import { MAX_BACKUP_BYTES } from './backup-tables';
import {
  parsePortableBackup,
  paymentArchiveMaxExpandedBytes,
  type PortableBackup,
  type DecodedPortableBackup,
} from './payment-archive';
import {
  parseNativePaymentBackup,
  type NativePaymentBackup,
} from './native-payment-backup';
import {
  parseNativePaymentWorkingBackup,
  type NativePaymentWorkingBackup,
} from './native-payment-working-backup';
import {
  parseNativePaymentWorkingFact,
  assertNativePaymentWorkingFactSource,
  type NativePaymentWorkingFact,
} from './native-payment-working-facts';
import {
  paymentOriginalReader,
  type PaymentOriginalBasis,
  type PaymentOriginalNode,
} from './payment-originals';
import {
  parseOriginalCopyManifest,
  parseOriginalCopyReceipt,
  readOriginalCopy,
  originalCopyNodeRefs,
  type OriginalCopyPlan,
} from './original-copy';
import {
  sharedJsonHash,
  sharedJsonReader,
  sharedJsonWriter,
  sharedJsonMaxNodes,
  type SharedJsonNode,
} from './shared-json';
import { literalToken } from './literal-token';

export const localPaymentObservationTableNames = [
  'paymentObservations',
] as const;
export interface PaymentObservationGraph {
  id: 'active';
  version: 1;
  root: string;
  values: SharedJsonNode[];
}
export interface PaymentObservationBackup {
  format: 'mise-backup';
  formatVersion: 5;
  schemaVersion: 13;
  encoding: 'mise-payment-observations-shared-json-v1';
  exportedAt: number;
  root: string;
  values: SharedJsonNode[];
}
export type PaymentObservationBase =
  PortableBackup | NativePaymentBackup | NativePaymentWorkingBackup;
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const exact = (v: Record<string, unknown>, keys: string) =>
  Object.keys(v).sort().join(',') === keys.split(',').sort().join(',');
const hash = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const same = (a: unknown, b: unknown) => literalToken(a) === literalToken(b);
const encoder = new TextEncoder();
function ensure(v: unknown): asserts v {
  if (!v)
    throw Error(
      'Keep the complete observed payment outcomes, current shop and original copy bytes.',
    );
}
function poolOf(input: unknown) {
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
    bytes += encoder.encode(n.json).length;
    ensure(bytes <= paymentArchiveMaxExpandedBytes);
    pool.set(n.digest, n.json);
  }
  return pool;
}
function merge(pool: Map<string, string>, nodes: readonly SharedJsonNode[]) {
  for (const [key, json] of poolOf(nodes)) {
    const old = pool.get(key);
    ensure(old === undefined || old === json);
    pool.set(key, json);
  }
}
function closure(roots: readonly string[], pool: ReadonlyMap<string, string>) {
  const pending = [...roots],
    seen = new Map<string, string>();
  let bytes = 0;
  while (pending.length) {
    const key = pending.pop()!;
    ensure(hash(key));
    if (seen.has(key)) continue;
    const json = pool.get(key);
    ensure(json !== undefined);
    bytes += encoder.encode(json).length;
    ensure(
      bytes <= paymentArchiveMaxExpandedBytes && seen.size < sharedJsonMaxNodes,
    );
    seen.set(key, json);
    pending.push(...originalCopyNodeRefs(json));
  }
  return [...seen]
    .map(([digest, json]) => ({ digest, json }))
    .sort((a, b) => a.digest.localeCompare(b.digest));
}
function refs(root: string, pool: ReadonlyMap<string, string>) {
  const json = pool.get(root);
  ensure(json !== undefined);
  const v: unknown = JSON.parse(json);
  ensure(
    Array.isArray(v) &&
      v.length === 2 &&
      v[0] === 'a' &&
      Array.isArray(v[1]) &&
      v[1].every(hash),
  );
  return v[1] as string[];
}
function addRoot(
  writer: ReturnType<typeof sharedJsonWriter>,
  roots: readonly string[],
) {
  const json = literalToken(['a', roots]),
    root = sharedJsonHash(json);
  writer.nodes.set(root, json);
  return root;
}
export interface PaymentObservationEvidence extends DecodedPortableBackup {
  originalBases: PaymentOriginalBasis[];
  originalNodes: PaymentOriginalNode[];
  knownOutcomes?: readonly {
    invocation: NativePaymentWorkingFact['invocation'];
    receipt: NonNullable<
      | NativePaymentWorkingFact['observed']['nativeReceipt']
      | NativePaymentWorkingFact['observed']['withdrawalReceipt']
    >;
  }[];
}
export function paymentObservationEvidence(
  base: DecodedPortableBackup,
  extra?: { bases: PaymentOriginalBasis[]; nodes: PaymentOriginalNode[] },
  knownOutcomes: NonNullable<PaymentObservationEvidence['knownOutcomes']> = [],
): PaymentObservationEvidence {
  const bases = new Map<string, PaymentOriginalBasis>(),
    nodes = new Map<string, string>();
  for (const graph of [base, ...(extra ? [extra] : [])]) {
    for (const b of graph.bases) {
      const old = bases.get(b.root);
      ensure(!old || same(old, b));
      bases.set(b.root, b);
    }
    for (const n of graph.nodes) {
      const old = nodes.get(n.digest);
      ensure(old === undefined || old === n.json);
      nodes.set(n.digest, n.json);
    }
  }
  return {
    current: base.current,
    bases: base.bases,
    nodes: base.nodes,
    originalBases: [...bases.values()],
    originalNodes: [...nodes].map(([digest, json]) => ({ digest, json })),
    ...(knownOutcomes.length
      ? {
          knownOutcomes: knownOutcomes.map((o) => ({
            invocation: o.invocation,
            receipt: o.receipt,
          })),
        }
      : {}),
  };
}
export async function readPaymentObservationBase(base: PaymentObservationBase) {
  if (base.formatVersion === 4) {
    const decoded = await parseNativePaymentWorkingBackup(base),
      n = decoded.native;
    return {
      evidence: paymentObservationEvidence(n, n.projection.originals, [
        ...n.projection.actions,
        ...(n.projection.withdrawals ?? []),
      ]),
      native: n.wire,
      workingFacts: decoded.facts.wire,
      nativePaymentCount: decoded.facts.working.payments.length,
    };
  }
  if (base.formatVersion === 3) {
    const n = await parseNativePaymentBackup(base);
    return {
      evidence: paymentObservationEvidence(n, n.projection.originals, [
        ...n.projection.actions,
        ...(n.projection.withdrawals ?? []),
      ]),
      native: n.wire,
      workingFacts: null,
      nativePaymentCount: n.projection.payments.length,
    };
  }
  return {
    evidence: paymentObservationEvidence(parsePortableBackup(base)),
    native: null,
    workingFacts: null,
    nativePaymentCount: 0,
  };
}

/** These are historical observations only. They neither alter current money
 * nor supply an outgoing group, SDK identity, target, cursor or permission. */
export function parsePaymentObservationGraph(
  input: unknown,
  base: PaymentObservationEvidence,
) {
  ensure(
    object(input) &&
      exact(input, 'id,version,root,values') &&
      input.id === 'active' &&
      input.version === 1 &&
      hash(input.root),
  );
  const pool = poolOf(input.values),
    roots = refs(input.root, pool);
  ensure(roots.length >= 1 && closure([input.root], pool).length === pool.size);
  const header = sharedJsonReader(pool).read(
    roots[0],
    paymentArchiveMaxExpandedBytes,
  );
  ensure(
    object(header) &&
      exact(header, 'format,version,facts,copies') &&
      header.format === 'mise-payment-observations' &&
      header.version === 1 &&
      Array.isArray(header.facts) &&
      header.facts.length > 0 &&
      header.facts.length <= 512 &&
      Array.isArray(header.copies) &&
      header.copies.length <= 512,
  );
  const facts = header.facts.map(parseNativePaymentWorkingFact),
    manifests = header.copies.map(parseOriginalCopyManifest),
    ids = new Set(facts.map((f) => f.id)),
    copies = new Map<string, OriginalCopyPlan>(),
    copySources = new Map<string, DecodedPortableBackup>(),
    graphs = [{ bases: base.originalBases, nodes: base.originalNodes }];
  ensure(ids.size === facts.length && roots.length === manifests.length + 1);
  for (const [i, manifest] of manifests.entries()) {
    ensure(
      !copies.has(manifest.id) &&
        roots[i + 1] === manifest.root &&
        facts.some((f) => f.observed.copyId === manifest.id),
    );
    const plan = { manifest, nodes: closure([manifest.root], pool) },
      decoded = readOriginalCopy(manifest, (key) => pool.get(key));
    copies.set(manifest.id, plan);
    copySources.set(manifest.id, decoded);
    // The retained base must independently contain the complete original.
    // Copy bytes prove membership; they never manufacture an accepted plane.
  }
  const archive = paymentObservationEvidence({
    current: base.current,
    bases: [],
    nodes: [],
  });
  const bases = new Map<string, PaymentOriginalBasis>(),
    nodes = new Map<string, string>();
  for (const graph of graphs) {
    for (const b of graph.bases) {
      const old = bases.get(b.root);
      ensure(!old || same(old, b));
      bases.set(b.root, b);
    }
    for (const n of graph.nodes) {
      const old = nodes.get(n.digest);
      ensure(old === undefined || old === n.json);
      nodes.set(n.digest, n.json);
    }
  }
  archive.originalBases = [...bases.values()];
  archive.originalNodes = [...nodes].map(([digest, json]) => ({
    digest,
    json,
  }));
  const readers = new Map<string, ReturnType<typeof paymentOriginalReader>>(),
    business = base.current.tables.businesses[0],
    outlet = base.current.tables.outlets[0];
  ensure(
    base.current.tables.businesses.length === 1 &&
      base.current.tables.outlets.length === 1,
  );
  for (const fact of facts) {
    const c = fact.invocation.command;
    const known = base.knownOutcomes?.find(
        (o) => o.invocation.command.id === fact.id,
      ),
      observed = fact.observed.nativeReceipt ?? fact.observed.withdrawalReceipt;
    if (known)
      ensure(
        same(known.invocation, fact.invocation) &&
          (!observed || same(observed, known.receipt)),
      );
    ensure(c.businessId === business.id && c.outletId === outlet.id);
    let reader = readers.get(fact.source.root);
    if (!reader) {
      const b = bases.get(fact.source.root);
      ensure(b);
      reader = paymentOriginalReader(b, (key) => nodes.get(key));
      readers.set(b.root, reader);
    }
    assertNativePaymentWorkingFactSource(fact, reader);
    if (fact.observed.copyId !== null) {
      const copy = copies.get(fact.observed.copyId);
      ensure(
        copy &&
          copy.manifest.businessId === c.businessId &&
          copy.manifest.outletId === c.outletId &&
          copy.manifest.actorId === c.actorId,
      );
      if (fact.observed.copyReceipt)
        parseOriginalCopyReceipt(fact.observed.copyReceipt, copy.manifest);
      const decoded = copySources.get(copy.manifest.id)!;
      ensure(decoded.bases.some((b) => b.root === fact.source.root));
    } else
      ensure(
        !fact.observed.copyReceipt &&
          !fact.observed.nativeReceipt &&
          !fact.observed.withdrawalReceipt,
      );
  }
  return {
    wire: structuredClone(input) as unknown as PaymentObservationGraph,
    facts,
    copies: [...copies.values()],
    evidence: archive,
  };
}
function buildPaymentObservationGraph(
  facts: readonly NativePaymentWorkingFact[],
  copies: readonly OriginalCopyPlan[],
) {
  const pool = new Map<string, string>();
  for (const c of copies) merge(pool, c.nodes);
  const sorted = [...copies].sort((a, b) =>
      a.manifest.id.localeCompare(b.manifest.id),
    ),
    writer = sharedJsonWriter(pool),
    header = writer.write({
      format: 'mise-payment-observations',
      version: 1,
      facts: [...facts].sort((a, b) => a.id.localeCompare(b.id)),
      copies: sorted.map((c) => c.manifest),
    }),
    root = addRoot(writer, [header, ...sorted.map((c) => c.manifest.root)]),
    wire: PaymentObservationGraph = {
      id: 'active',
      version: 1,
      root,
      values: closure([root], writer.nodes),
    };
  return wire;
}

export function createPaymentObservationGraph(
  base: PaymentObservationEvidence,
  facts: readonly NativePaymentWorkingFact[],
  copies: readonly OriginalCopyPlan[],
) {
  const wire = buildPaymentObservationGraph(facts, copies);
  parsePaymentObservationGraph(wire, base);
  return wire;
}

/** A negative identifier guard only. Historical declarations can reserve an
 * original ID; this does not validate an accepted result or grant any write. */
export function reservedObservedPaymentIds(input: unknown) {
  ensure(
    object(input) &&
      exact(input, 'id,version,root,values') &&
      input.id === 'active' &&
      input.version === 1 &&
      hash(input.root),
  );
  const pool = poolOf(input.values),
    roots = refs(input.root, pool);
  ensure(roots.length >= 1 && closure([input.root], pool).length === pool.size);
  const h = sharedJsonReader(pool).read(
    roots[0],
    paymentArchiveMaxExpandedBytes,
  );
  ensure(
    object(h) &&
      exact(h, 'format,version,facts,copies') &&
      h.format === 'mise-payment-observations' &&
      h.version === 1 &&
      Array.isArray(h.facts) &&
      h.facts.length > 0 &&
      h.facts.length <= 512 &&
      Array.isArray(h.copies) &&
      h.copies.length <= 512,
  );
  const facts = h.facts.map(parseNativePaymentWorkingFact),
    copies = h.copies.map(parseOriginalCopyManifest);
  ensure(
    new Set(facts.map((f) => f.id)).size === facts.length &&
      new Set(copies.map((c) => c.id)).size === copies.length &&
      same(
        roots.slice(1),
        copies.map((c) => c.root),
      ),
  );
  return new Set(
    facts.filter((f) => f.observed.withdrawalReceipt).map((f) => f.id),
  );
}
function bounded(input: unknown): PaymentObservationBackup {
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  ensure(
    typeof text === 'string' &&
      text.length <= MAX_BACKUP_BYTES &&
      encoder.encode(text).length <= MAX_BACKUP_BYTES,
  );
  const v: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  ensure(
    object(v) &&
      exact(
        v,
        'format,formatVersion,schemaVersion,encoding,exportedAt,root,values',
      ) &&
      v.format === 'mise-backup' &&
      v.formatVersion === 5 &&
      v.schemaVersion === 13 &&
      v.encoding === 'mise-payment-observations-shared-json-v1' &&
      typeof v.exportedAt === 'number' &&
      Number.isSafeInteger(v.exportedAt) &&
      v.exportedAt >= 0 &&
      hash(v.root) &&
      Array.isArray(v.values),
  );
  return v as unknown as PaymentObservationBackup;
}
function baseParts(
  base: PaymentObservationBase,
  writer: ReturnType<typeof sharedJsonWriter>,
) {
  if (base.formatVersion === 1)
    return { header: { formatVersion: 1 }, roots: [writer.write(base)] };
  const { values, ...header } = base;
  merge(writer.nodes, values);
  return {
    header,
    roots:
      base.formatVersion === 2
        ? [base.current, ...base.originals.map((n) => n.value)]
        : [base.root],
  };
}
export async function createPaymentObservationBackup(
  base: PaymentObservationBase,
  observations: PaymentObservationGraph,
) {
  const decoded = await readPaymentObservationBase(base);
  parsePaymentObservationGraph(observations, decoded.evidence);
  return packagePaymentObservationBackup(base, observations);
}

/** Product preparation owns both inputs. Check the genuine base and complete
 * observation graph together once, retaining all independent source/outcome
 * checks without building and parsing the same container twice. */
export async function createPaymentObservationBackupFromFacts(
  base: PaymentObservationBase,
  facts: readonly NativePaymentWorkingFact[],
  copies: readonly OriginalCopyPlan[],
) {
  const decoded = await readPaymentObservationBase(base),
    observations = buildPaymentObservationGraph(facts, copies);
  parsePaymentObservationGraph(observations, decoded.evidence);
  return packagePaymentObservationBackup(base, observations);
}

function packagePaymentObservationBackup(
  base: PaymentObservationBase,
  observations: PaymentObservationGraph,
) {
  const writer = sharedJsonWriter();
  merge(writer.nodes, observations.values);
  const parts = baseParts(base, writer),
    header = writer.write({
      format: 'mise-payment-observations-backup',
      version: 1,
      base: parts.header,
    }),
    root = addRoot(writer, [header, observations.root, ...parts.roots]);
  const result = bounded({
    format: 'mise-backup',
    formatVersion: 5,
    schemaVersion: 13,
    encoding: 'mise-payment-observations-shared-json-v1',
    exportedAt: base.exportedAt,
    root,
    values: closure([root], writer.nodes),
  });
  // Each constituent parser already checked every bound and complete source.
  return result;
}
export async function parsePaymentObservationBackup(input: unknown) {
  const wire = bounded(input),
    pool = poolOf(wire.values),
    roots = refs(wire.root, pool);
  ensure(roots.length >= 3 && closure([wire.root], pool).length === pool.size);
  const data = sharedJsonReader(pool),
    header = data.read(roots[0], paymentArchiveMaxExpandedBytes);
  ensure(
    object(header) &&
      exact(header, 'format,version,base') &&
      header.format === 'mise-payment-observations-backup' &&
      header.version === 1 &&
      object(header.base),
  );
  const b = header.base;
  let base: PaymentObservationBase;
  if (b.formatVersion === 1) {
    ensure(exact(b, 'formatVersion') && roots.length === 3);
    base = parseBackup(data.read(roots[2], MAX_BACKUP_BYTES));
  } else {
    ensure(
      b.formatVersion === 2 || b.formatVersion === 3 || b.formatVersion === 4,
    );
    const expected =
      b.formatVersion === 2 &&
      typeof b.current === 'string' &&
      Array.isArray(b.originals)
        ? [
            b.current,
            ...b.originals.map((n) => {
              ensure(object(n) && hash(n.value));
              return n.value;
            }),
          ]
        : [b.root];
    ensure(expected.every(hash) && same(roots.slice(2), expected));
    base = {
      ...b,
      values: closure(expected as string[], pool),
    } as unknown as PaymentObservationBase;
  }
  ensure(base.exportedAt === wire.exportedAt);
  const decoded = await readPaymentObservationBase(base),
    observations = parsePaymentObservationGraph(
      {
        id: 'active',
        version: 1,
        root: roots[1],
        values: closure([roots[1]], pool),
      },
      decoded.evidence,
    );
  return { wire, base, ...decoded, observations };
}
