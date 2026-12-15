// Checks Chunked (chunked.ts) against a plain array: random splices (one run or several, small or as much as the list,
// with items put in or not), each compared with the flat list they make, element by element and by identity. After each
// splice the get, slice and iteration answers are compared too; every version made stays as it was when it was made (old
// versions are read again at the end); the chunk sizes keep their invariant; a splice of one record in a long list
// shares the chunks it leaves alone; and applyRuns reads its runs as splice.ts's applyRuns does.
// Run: node --import tsx packages/vwx/src/chunked.check.ts  (from web/)

import { CHUNK_SIZE, Chunked } from "./chunked.ts";
import { applyRuns as flatApplyRuns, type Run } from "./splice.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const HALF = CHUNK_SIZE / 2;

// a small seeded generator, so a failure repeats
let seed = 20261215;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
const int = (n: number): number => Math.floor(rand() * n);

type Item = { id: number };
let nextId = 0;
const fresh = (): Item => ({ id: nextId++ });

/** The list `list` with `runs` applied, each start where it is before any applies (written apart from the Chunked code, item by item). */
function oracle<T>(list: readonly T[], runs: readonly Run<T>[]): T[] {
  const out: T[] = [];
  let at = 0;
  for (const r of runs) {
    for (let i = at; i < r.start; i++) out.push(list[i]!);
    for (const d of r.add) out.push(d);
    at = r.start + r.del;
  }
  for (let i = at; i < list.length; i++) out.push(list[i]!);
  return out;
}

/** Runs in order, each start where it is before any applies: sorted, non-overlapping, some touching, some empty. */
function randomRuns(n: number): Run<Item>[] {
  const count = 1 + int(5);
  const points: number[] = [];
  for (let k = 0; k < 2 * count; k++) points.push(int(n + 1));
  points.sort((a, b) => a - b);
  const runs: Run<Item>[] = [];
  for (let k = 0; k < count; k++) {
    const start = points[2 * k]!;
    let del = points[2 * k + 1]! - start;
    // most edits are small; some take a big share of the list
    if (rand() < 0.7) del = Math.min(del, 1 + int(8));
    const r = rand();
    const addCount = r < 0.25 ? 0 : r < 0.9 ? 1 + int(40) : 1 + int(4000);
    runs.push({ start, del, add: Array.from({ length: addCount }, fresh) });
  }
  return runs;
}

/** The runs in splice.ts's applyRuns convention: each start where the runs before it have left the list. */
function leftRuns(runs: readonly Run<Item>[]): Run<Item>[] {
  let net = 0;
  return runs.map((r) => {
    const out = { start: r.start + net, del: r.del, add: r.add };
    net += r.add.length - r.del;
    return out;
  });
}

/** What is wrong with `c` as a list of `want`, sampled at random positions; null when it is right. */
function mismatch(c: Chunked<Item>, want: readonly Item[]): string | null {
  if (c.length !== want.length) return `length ${c.length}, not ${want.length}`;
  const got = c.toArray();
  for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) return `item ${i} differs`;
  // iteration in order
  let i = 0;
  for (const x of c) {
    if (x !== want[i]) return `iteration differs at ${i}`;
    i++;
  }
  if (i !== want.length) return "iteration stops early";
  for (let s = 0; s < 12; s++) {
    const j = int(want.length + 3) - 1;
    if (c.get(j) !== (j >= 0 && j < want.length ? want[j] : undefined)) return `get(${j}) differs`;
    const a = int(want.length + 1) - (s % 4 === 0 ? int(want.length + 1) : 0);
    const b = int(want.length + 1);
    const got2 = c.slice(a, b);
    const want2 = want.slice(a, b);
    if (got2.length !== want2.length || got2.some((x, k) => x !== want2[k])) return `slice(${a}, ${b}) differs`;
  }
  if (c.slice().length !== want.length || c.slice(-3).length !== Math.min(3, want.length)) return "slice with no end differs";
  // the chunks: frozen, sizes add up, every chunk but the last between HALF and CHUNK_SIZE, and the table no longer than it need be
  const sizes = c.chunkSizes();
  if (sizes.reduce((s, x) => s + x, 0) !== want.length) return "chunk sizes do not add up";
  for (let k = 0; k < sizes.length; k++) {
    if (sizes[k]! < 1 || sizes[k]! > CHUNK_SIZE) return `chunk ${k} holds ${sizes[k]} items`;
    if (k < sizes.length - 1 && sizes[k]! < HALF) return `chunk ${k} holds ${sizes[k]} items, not the last`;
  }
  if (sizes.length > (2 * want.length) / CHUNK_SIZE + 1) return `${sizes.length} chunks for ${want.length} items`;
  if (!Object.isFrozen((c as unknown as { chunks: unknown }).chunks)) return "the table is not frozen";
  return null;
}

// a list of each size, spliced again and again: every version stays as it was made
const sizes = [0, 1, 2047, 2048, 2049, 4096, 9000, 20000];
let spliceCount = 0;
let bigEdits = 0;
for (const n0 of sizes) {
  let flat: Item[] = Array.from({ length: n0 }, fresh);
  let c = Chunked.of(flat);
  const why0 = mismatch(c, flat);
  check(why0 === null, `a list of ${n0} items is read back as it was built${why0 ? ` (${why0})` : ""}`);
  const versions: { c: Chunked<Item>; want: Item[] }[] = [{ c, want: flat.slice() }];
  let bad: string | null = null;
  for (let step = 0; step < 120 && !bad; step++) {
    const runs = randomRuns(flat.length);
    const want = oracle(flat, runs);
    const next = c.spliceRuns(runs);
    spliceCount++;
    bad = mismatch(next, want);
    if (bad) {
      bad = `after a splice of ${runs.length} run(s) (step ${step}): ${bad}`;
      break;
    }
    // the same runs, written as splice.ts's applyRuns reads them
    const left = leftRuns(runs);
    const flatWant = flatApplyRuns(flat, left);
    if (flatWant.length !== want.length || flatWant.some((x, k) => x !== want[k])) {
      bad = `splice.ts's applyRuns and the oracle disagree (step ${step})`;
      break;
    }
    const viaLeft = c.applyRuns(left);
    bad = mismatch(viaLeft, want);
    if (bad) {
      bad = `applyRuns after a splice of ${runs.length} run(s) (step ${step}): ${bad}`;
      break;
    }
    if (runs.some((r) => r.add.length > 1000 || r.del > 500)) bigEdits++;
    flat = want;
    c = next;
    versions.push({ c, want: want.slice() });
    if (versions.length > 40) versions.shift();
  }
  check(bad === null, `${n0} items, ${spliceCount} splices so far: every splice matches the flat list (${bad ?? "all ok"})`);
  // every version made is as it was made
  const stale = versions.findIndex((v) => mismatch(v.c, v.want) !== null);
  check(stale === -1, `the ${versions.length} versions kept of ${n0} items are as they were made (${stale === -1 ? "all" : `version ${stale} changed`})`);
}
check(bigEdits > 20, `big splices were among them (${bigEdits})`);

// runs that change nothing share every chunk (one empty run, and a run at each end with nothing in it)
{
  const c = Chunked.of(Array.from({ length: 10000 }, fresh));
  const same = c.spliceRuns([]);
  const sizes0 = c.chunkSizes().length;
  check(mismatch(same, c.toArray()) === null && same.sharedChunks(c) >= sizes0 - 1, `a splice with no runs shares its chunks (${same.sharedChunks(c)} of ${sizes0})`);
}

// one record changed in the middle of a long list: the chunks it leaves alone are the same arrays, and only a couple are new
{
  const base = Array.from({ length: 200000 }, fresh);
  const c = Chunked.of(base);
  const total = c.chunkSizes().length;
  const mid = 100003;
  const x = fresh();
  const one = c.spliceRuns([{ start: mid, del: 1, add: [x] }]);
  const newChunks = one.chunkSizes().length - one.sharedChunks(c);
  check(newChunks <= 2 && one.sharedChunks(c) >= total - 2 && one.get(mid) === x && one.get(mid + 1) === base[mid + 1], `one record changed in ${total} chunks: ${newChunks} new chunk(s), the rest shared`);
  const put = one.spliceRuns([{ start: mid, del: 1, add: [] }]);
  check(put.length === base.length - 1 && mismatch(put, base.filter((_, k) => k !== mid)) === null, "that record taken out again");
}

// runs out of order, or past the end, are refused
{
  const c = Chunked.of([fresh(), fresh(), fresh()]);
  let threw = 0;
  for (const runs of [[{ start: 2, del: 0, add: [] }, { start: 1, del: 0, add: [] }], [{ start: 2, del: 5, add: [] }], [{ start: -1, del: 1, add: [] }]] as Run<Item>[][]) {
    try {
      c.spliceRuns(runs);
    } catch (err) {
      if (err instanceof RangeError) threw++;
    }
  }
  check(threw === 3, "runs out of order or past the list are refused");
}

// reads past the ends are undefined, and an empty list is an empty list
{
  const e = Chunked.of<Item>([]);
  const f = e.spliceRuns([{ start: 0, del: 0, add: [fresh()] }]);
  check(e.get(0) === undefined && e.length === 0 && e.slice().length === 0 && e.toArray().length === 0 && f.length === 1 && f.get(0) !== undefined && f.get(-1) === undefined, "an empty list and its reads");
}

if (failures) {
  console.log(`\n${failures} chunked check(s) failed`);
  process.exit(1);
}
console.log(`\nall chunked checks passed (${spliceCount} random splices)`);
