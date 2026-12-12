// Checks shapefile.wasm's geometry helpers (operations 7 to 11 in ../rust: fieldsOf, recordsOf, polygonOf, shapefileSets,
// projectionFile) against geo.ts and write.ts, to the bit (the same values, keys in the same order, the same tally) or
// by handing over to the TypeScript (counted apart). Run from web/:
//   npx tsx packages/shapefile/src/shapefileGeoWasm.check.ts </dev/null
// On the public sets under SHAPE_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/shp), made-up records of every
// kind (points, lines, polygons, Z heights, closed and open rings, holes, odd numbers, strings and props), damaged records,
// and every EPSG code up to 40,000 with odd numbers; then timed TypeScript against the module, each alone, on sizes from
// 10 to 100,000. Set SHP_GEO_ROUNDS for more made-up rounds (default 1).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { fieldsOf as fieldsOfTs, polygonOf as polygonOfTs, recordsOf as recordsOfTs, shapefileSets as shapefileSetsTs, Tally, type GeoRecord } from "./geo.ts";
import { projectionFile as projectionFileTs } from "./write.ts";
import { readShapefiles as readShapefilesTs, type Shapefile } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../shapefile.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `shapefile.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ----------------------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;

let compared = 0;
let handed = 0;
let diffs = 0;
const failed: string[] = [];
function differs(msg: string): void {
  diffs++;
  if (failed.length < 10) failed.push(msg);
}

/** A hand-over: the module gave NO_WASM's reason (strict throws it), or the input held a lone surrogate it can't pass. */
function handOver(e: unknown): boolean {
  return e instanceof HandedToTypeScript || (e instanceof Error && /unpaired surrogate/.test(e.message));
}

/**
 * Runs the module's operation (rust) and the TypeScript (ts) on one input. Equal to the bit, or a hand-over (counted apart).
 * A trap, or a module error that is not a hand-over, is a failure; so is a TypeScript throw the module answers with a value.
 */
function compareCase(label: string, rust: () => unknown, ts: () => unknown): void {
  compared++;
  let t: unknown;
  let tsThrew = false;
  try {
    t = ts();
  } catch (e) {
    tsThrew = true;
    t = e;
  }
  let r: unknown;
  try {
    r = rust();
  } catch (e) {
    if (handOver(e)) {
      handed++;
      return;
    }
    if (tsThrew) {
      // both threw: the module must say the TypeScript's message
      const same = e instanceof Error && t instanceof Error && e.message === t.message;
      if (!same) differs(`${label}: module threw "${(e as Error).message}", ts threw "${(t as Error).message}"`);
      return;
    }
    differs(`${label}: module threw ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  if (tsThrew) {
    differs(`${label}: ts threw "${(t as Error).message}", but the module gave a value`);
    return;
  }
  const d = differ(r, t);
  if (d) differs(`${label}: ${d}`);
}

/** One check line for a group of cases: no difference in them since `before` (the count of differences then). */
function section(what: string, before: number): void {
  const n = diffs - before;
  check(n === 0, `${what}${n ? `: ${n} differ, first: ${failed[failed.length - n] ?? failed[0]}` : ""}`);
}

// ---- made-up values (a small seeded PRNG, as the other shapefile checks use) ---------------------------------------------

let seed = 9137;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

/** An own enumerable key, set the way JSON.parse sets one (so "__proto__" is a key, not the prototype). */
function setOwn(o: Obj, k: string, v: unknown): Obj {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  return o;
}

const KEYS = ["a", "b", "NAME", "0", "17", "__proto__", "x y", "é", "", "constructor", "toString", "4294967295", "007", "-1", "日本", "VALUE"];

function scalar(): unknown {
  switch (int(10)) {
    case 0:
      return pick([0, -0, 1, -1, 2.5, 1e21, 1e-7, 123456.789, NaN, Infinity, -Infinity, 0.1 + 0.2, 2 ** 53, 1e300]);
    case 1:
      return pick(["", "a", "abc", "é", "日本", "x\u0000y", "😀", "1.5", "NaN", "null", "0x1f", "tab\there", "  padded  "]);
    case 2:
      return rand() < 0.5;
    case 3:
      return null;
    case 4:
      return rand() * 1000 - 500;
    case 5:
      return int(100);
    case 6:
      return Math.round(rand() * 2000) / 8;
    case 7:
      return pick([true, false, 12, "12", "true"]);
    case 8:
      return [1, "two", null, true];
    default:
      return rand() < 0.5 ? int(3) : rand() * 1e6;
  }
}

function value(depth: number): unknown {
  const r = rand();
  if (depth > 2 || r < 0.6) return scalar();
  if (r < 0.75) return Array.from({ length: int(4) }, () => value(depth + 1));
  const o: Obj = {};
  for (let i = int(4); i > 0; i--) setOwn(o, pick(KEYS), value(depth + 1));
  return o;
}

/** A record's props: a plain object, with keys in some order and a value each. */
function props(): Obj {
  const o: Obj = {};
  for (let i = int(7); i > 0; i--) setOwn(o, pick(KEYS), rand() < 0.3 ? value(0) : rand() < 0.5 ? int(20) : scalar());
  return o;
}

function coord(): number {
  const k = int(12);
  if (k === 0) return NaN;
  if (k === 1) return -0;
  if (k === 2) return 1e300;
  if (k === 3) return int(5) - 2;
  return Math.round(rand() * 2000 - 1000) / 8;
}

/** A vertex {x, y} or {x, y, z}; now and then keys in another order, an extra key or an undefined one (handed over). */
function vertex(withZ: boolean): Obj {
  const k = int(40);
  const p: Obj = {};
  if (k === 0) return setOwn(setOwn({}, "y", coord()), "x", coord());
  if (k === 1) return setOwn(setOwn(setOwn({}, "x", coord()), "y", coord()), "m", 1);
  setOwn(p, "x", coord());
  setOwn(p, "y", coord());
  if (k === 2) return setOwn(p, "z", undefined);
  if (withZ && (k < 20 || rand() < 0.5)) setOwn(p, "z", rand() < 0.1 ? NaN : rand() * 50);
  return p;
}

function ring(withZ: boolean): Obj[] {
  const n = pick([0, 1, 2, 3, 3, 4, 5, 8]);
  const pts = Array.from({ length: n }, () => vertex(withZ));
  if (n > 2 && rand() < 0.4) pts.push({ ...pts[0] });
  return pts;
}

function geom(): unknown {
  const k = int(30);
  if (k === 0) return null;
  if (k === 1) return setOwn({}, "kind", "mystery");
  const kind = pick(["point", "line", "polygon"]);
  if (kind === "point") return setOwn(setOwn({}, "kind", "point"), "points", Array.from({ length: int(5) }, () => vertex(true)));
  if (kind === "line") return setOwn(setOwn({}, "kind", "line"), "parts", Array.from({ length: int(3) }, () => ring(true)));
  const polygons = Array.from({ length: int(3) }, () => setOwn(setOwn({}, "outer", ring(true)), "holes", Array.from({ length: int(3) }, () => ring(true))));
  return setOwn(setOwn({}, "kind", "polygon"), "polygons", polygons);
}

function record(): Obj {
  const k = int(40);
  if (k === 0) return setOwn({}, "geom", geom()); // no props: handed over
  if (k === 1) return setOwn(setOwn({}, "props", undefined), "geom", geom());
  return setOwn(setOwn({}, "props", props()), "geom", rand() < 0.03 ? null : geom());
}

const ROUNDS = Number(process.env.SHP_GEO_ROUNDS ?? 1);
const N = 500 * ROUNDS;

// ---- fieldsOf (op 7): the attribute table of the records' props -------------------------------------------------------

{
  const before = diffs;
  for (let k = 0; k < N; k++) {
    const recs = Array.from({ length: int(9) }, () => record());
    compareCase(`fieldsOf ${k}`, () => wasm.strict(7, recs), () => fieldsOfTs(recs as unknown as GeoRecord[]));
  }
  section(`${(N).toLocaleString("en")} made-up record lists give the same attribute table (fieldsOf)`, before);
}

// ---- recordsOf (op 8) ----------------------------------------------------------------------------------------------------

{
  const before = diffs;
  for (let k = 0; k < N; k++) {
    const p = rand() < 0.03 ? undefined : props();
    const parts = Array.from({ length: int(5) }, () => geom());
    compareCase(`recordsOf ${k}`, () => wasm.strict(8, [p, parts]), () => recordsOfTs(p as Obj as Record<string, unknown>, parts as never));
  }
  section(`${N.toLocaleString("en")} made-up props and parts give the same records (recordsOf)`, before);
}

// ---- polygonOf (op 9): the polygon and the tally's counts ------------------------------------------------------------------

{
  const before = diffs;
  for (let k = 0; k < N; k++) {
    const rings = Array.from({ length: int(4) }, () => ring(rand() < 0.5));
    compareCase(
      `polygonOf ${k}`,
      () => {
        const r = wasm.strict(9, [rings]) as { polygon: unknown; tally: [string, number][] };
        const t = new Tally();
        for (const [what, n] of r.tally) t.add(what, n);
        return { polygon: r.polygon, lines: t.lines };
      },
      () => {
        const t = new Tally();
        const polygon = polygonOfTs(rings as never, t);
        return { polygon, lines: t.lines };
      },
    );
  }
  section(`${N.toLocaleString("en")} made-up rings give the same polygon and tally (polygonOf)`, before);
}

// ---- shapefileSets (op 10): one set per kind present --------------------------------------------------------------------

const CRS: unknown[] = [
  null,
  { name: "WGS 84", geographic: true, metresPerUnit: 1, unitName: "degree" },
  { name: "WGS 84 / UTM zone 33N", geographic: false, metresPerUnit: 1, unitName: "metre", datum: "WGS_1984", epsg: 32633 },
  { name: "odd", geographic: false, metresPerUnit: 0.3048, unitName: "US_survey_foot", ellipsoid: "x", epsg: NaN },
];
{
  const before = diffs;
  for (let k = 0; k < N; k++) {
    const recs = Array.from({ length: int(9) }, () => record());
    const name = pick(["roads", "é", "", "a b", "日本", "Zones 2"]);
    const crs = rand() < 0.05 ? undefined : pick(CRS);
    compareCase(`shapefileSets ${k}`, () => wasm.strict(10, [name, recs, crs]), () => shapefileSetsTs(name, recs as unknown as GeoRecord[], crs as never));
  }
  section(`${N.toLocaleString("en")} made-up record lists give the same sets (shapefileSets)`, before);
}

// ---- projectionFile (op 11): every EPSG code up to 40,000, and odd numbers -----------------------------------------------------

{
  const before = diffs;
  for (let e = 0; e <= 40000; e++) compareCase(`projectionFile ${e}`, () => wasm.strict(11, [e]), () => projectionFileTs(e));
  const odd = [NaN, -0, 0, 3857, 3857.5, 32601.5, 32660, 32661, 32701, 32760.0, 32700, 1e300, -Infinity, Infinity, 32633.000000001];
  for (const e of odd) compareCase(`projectionFile ${e}`, () => wasm.strict(11, [e]), () => projectionFileTs(e));
  compareCase("projectionFile undefined", () => wasm.strict(11, [undefined]), () => projectionFileTs(undefined as never));
  section(`every EPSG code from 0 to 40,000, and odd numbers, give the same .prj text (projectionFile)`, before);
}

// ---- the public samples: every set's records, through each helper ------------------------------------------------------------

const SAMPLES = process.env.SHAPE_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/shp`;
function folders(dir: string): string[] {
  const out = [dir];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...folders(p));
  }
  return out;
}
{
  const before = diffs;
  let sets = 0;
  let sampleRecords = 0;
  for (const dir of folders(SAMPLES)) {
    const files = new Map<string, Uint8Array>();
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isFile() && !/\.(json|tsv)$/i.test(n)) files.set(n, new Uint8Array(readFileSync(p)));
    }
    if (!files.size) continue;
    let read: Shapefile[];
    try {
      read = readShapefilesTs(files);
    } catch (e) {
      console.log(`note  a folder of the samples did not read as a set: ${(e as Error).message}`);
      continue;
    }
    for (const s of read) {
      sets++;
      const records: GeoRecord[] = [];
      s.features.forEach((g, i) => {
        if (!g) return;
        const p: Obj = {};
        s.fields.forEach((f, j) => setOwn(p, f.name, s.rows[i]?.[j] ?? null));
        records.push({ props: p, geom: g } as GeoRecord);
      });
      sampleRecords += records.length;
      compareCase(`sample ${s.name} fieldsOf`, () => wasm.strict(7, records), () => fieldsOfTs(records));
      compareCase(`sample ${s.name} shapefileSets`, () => wasm.strict(10, [s.name, records, s.crs]), () => shapefileSetsTs(s.name, records, s.crs));
      for (const r of records.slice(0, 200)) compareCase(`sample ${s.name} recordsOf`, () => wasm.strict(8, [r.props, [r.geom]]), () => recordsOfTs(r.props, [r.geom]));
      const polys = records.filter((r) => r.geom.kind === "polygon").slice(0, 300);
      for (const r of polys) {
        for (const poly of (r.geom as { polygons: { outer: unknown[]; holes: unknown[][] }[] }).polygons) {
          const rings = [poly.outer, ...poly.holes];
          compareCase(`sample ${s.name} polygonOf`, () => {
            const res = wasm.strict(9, [rings]) as { polygon: unknown; tally: [string, number][] };
            const t = new Tally();
            for (const [what, n] of res.tally) t.add(what, n);
            return { polygon: res.polygon, lines: t.lines };
          }, () => {
            const t = new Tally();
            return { polygon: polygonOfTs(rings as never, t), lines: t.lines };
          });
        }
      }
    }
  }
  section(`${sets} sets of the public samples (${sampleRecords.toLocaleString("en")} records) give the same tables, sets, records and polygons`, before);
}

// ---- timings: each input size, TypeScript and the module, best of three ----------------------------------------------------

function best(f: () => unknown): number {
  let b = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}

function sampleRecords(n: number): GeoRecord[] {
  return Array.from({ length: n }, (_, i) => ({
    props: { ID: i, NAME: `n${i}`, V: i / 8, OK: i % 2 === 0 },
    geom: { kind: "polygon", polygons: [{ outer: [{ x: i, y: 0 }, { x: i + 1, y: 0 }, { x: i + 1, y: 1 }], holes: [] }] },
  })) as unknown as GeoRecord[];
}

const timed: string[] = [];
for (const n of [10, 1000, 100_000]) {
  const recs = sampleRecords(n);
  const geoms = recs.map((r) => r.geom);
  const outer = recs.flatMap((r) => (r.geom as unknown as { polygons: { outer: unknown[] }[] }).polygons[0]!.outer);
  const tsFields = best(() => fieldsOfTs(recs));
  const rsFields = best(() => wasm.strict(7, recs));
  const tsSets = best(() => shapefileSetsTs("big", recs, null));
  const rsSets = best(() => wasm.strict(10, ["big", recs, null]));
  const tsRecords = best(() => recordsOfTs({ a: 1 }, geoms));
  const rsRecords = best(() => wasm.strict(8, [{ a: 1 }, geoms]));
  const tsPoly = best(() => polygonOfTs(outer as never, new Tally()));
  const rsPoly = best(() => wasm.strict(9, [[outer]]));
  timed.push(
    `n=${n}: fieldsOf ts ${tsFields.toFixed(2)} ms, wasm ${rsFields.toFixed(2)} ms; shapefileSets ts ${tsSets.toFixed(2)}, wasm ${rsSets.toFixed(2)}; recordsOf ts ${tsRecords.toFixed(2)}, wasm ${rsRecords.toFixed(2)}; polygonOf (${outer.length} corners) ts ${tsPoly.toFixed(3)}, wasm ${rsPoly.toFixed(3)}`,
  );
}
{
  const codes = Array.from({ length: 100_000 }, (_, i) => 32601 + (i % 60));
  const tsPrj = best(() => codes.forEach((e) => projectionFileTs(e)));
  const rsPrj = best(() => codes.forEach((e) => wasm.strict(11, [e])));
  timed.push(`projectionFile, 100,000 calls: ts ${tsPrj.toFixed(1)} ms, wasm ${rsPrj.toFixed(1)} ms`);
}
for (const line of timed) console.log(`timing  ${line}`);

// ---- no module: the TypeScript answers --------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(7, []) === NO_WASM && wasm.call(11, [32633]) === NO_WASM, "with no module, the helpers' operations give NO_WASM (the TypeScript answers)");

console.log(`\n${compared.toLocaleString("en")} cases compared, ${handed.toLocaleString("en")} handed to TypeScript, ${diffs} differences`);
for (const f of failed) console.log(`  ${f}`);
if (diffs) failures++;
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
