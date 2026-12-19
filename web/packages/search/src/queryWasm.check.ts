// Checks search.wasm's query operation (../rust/src/query.rs, op 101, numMatchAll) against query.ts's TypeScript bodies
// (numMatchTs, and runQueryTs, the objects one at a time): the same answers to the bit, on seeded made-up values
// (NaN, -0, the 1e-6 band, equal and near values) and on a made-up drawing with two layers of random objects, lines,
// polygons, arcs, text, symbols and records, under queries that compare numbers, text, records and both junctions, with
// a visible filter and with limits that cap the hits. Then times runQueryTs against runQuery on 18,000 objects. Run
// from web/:
//   npx tsx packages/search/src/queryWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure search.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { openVwx, type VwxDocument } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { numMatchTs, runQuery, runQueryTs, snapshotStats } from "./query.ts";
import { blankDrawing } from "@rodeo.build/vwx/blank";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../search.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `search.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Object.is on numbers, the same keys in the same order, recursively. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((v, i) => same(v, (b as unknown[])[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

// ---- the module's numeric test, against numMatchTs ----------------------------------------------
const r = prng(20261221);
const OPS = ["=", "!=", ">", "<", ">=", "<=", "contains", "startswith"] as const;
for (let c = 0; c < 300; c++) {
  cases++;
  const op = OPS[c % OPS.length]!;
  const wanted = r() < 0.1 ? NaN : r() < 0.3 ? -0 : Math.floor(r() * 9) - 4 + (r() < 0.5 ? 1e-6 : 0);
  const values = Array.from({ length: 1 + Math.floor(r() * 40) }, () => {
    const k = r();
    if (k < 0.1) return NaN;
    if (k < 0.2) return -0;
    if (k < 0.35) return wanted + (r() - 0.5) * 2e-6;
    return Math.floor(r() * 9) - 4 + (r() < 0.5 ? 1e-6 : 0);
  });
  const got = wasm.strict(101, [op, Float64Array.from(values), wanted]) as Uint8Array;
  const want = values.map((a) => numMatchTs(op, a, wanted));
  check(same(Array.from(got, (x) => x === 1), want), `numMatch ${op} ${wanted} over ${values.length} values`);
  if (want.some(Boolean)) nonEmpty++;
}

// ---- runQuery against runQueryTs, on a made-up drawing --------------------------------------------
type Obj = Record<string, unknown>;
function madeDoc(seed: number, perLayer: number): VwxDocument {
  const rnd = prng(seed);
  const layers = [
    { id: "L1", name: "Walls" },
    { id: "L2", name: "Notes" },
    { id: "L3", name: "Plan" },
  ];
  const objects: Record<string, Obj[]> = {};
  const records: Record<string, { name: string; fields: { name: string; value: unknown }[] }[]> = {};
  let serial = 0;
  for (const layer of layers) {
    objects[layer.id] = [];
    for (let i = 0; i < perLayer; i++) {
      const id = `o${serial++}`;
      const kinds = ["line", "rect", "polygon", "polyline", "arc", "text", "symbol"] as const;
      const kind = kinds[Math.floor(rnd() * kinds.length)]!;
      const x = Math.floor(rnd() * 200) - 50;
      const y = Math.floor(rnd() * 200) - 50;
      const w = 1 + Math.floor(rnd() * 80);
      const h = 1 + Math.floor(rnd() * 80);
      let shape: Obj | null = null;
      let symbol: number | undefined;
      if (kind === "line") shape = { kind, points: [{ x, y }, { x: x + w, y: y + h }], closed: false, bbox: { x0: x, y0: y, x1: x + w, y1: y + h } };
      else if (kind === "rect") shape = { kind, points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], closed: true, bbox: { x0: x, y0: y, x1: x + w, y1: y + h } };
      else if (kind === "polygon" || kind === "polyline") {
        const n = 3 + Math.floor(rnd() * 5);
        const points = Array.from({ length: n }, () => ({ x: x + Math.floor(rnd() * w), y: y + Math.floor(rnd() * h) }));
        shape = { kind, points, closed: kind === "polygon" };
      } else if (kind === "arc") shape = { kind, center: { x, y }, rx: w / 2, ry: h / 2, startAngle: 0, sweepAngle: rnd() < 0.5 ? 360 : 90, points: [] };
      else if (kind === "text") shape = { kind, anchor: { x, y }, text: rnd() < 0.5 ? "fire exit" : "room", textSize: 2 + Math.floor(rnd() * 4), points: [] };
      else symbol = Math.floor(rnd() * 2);
      const attrs = rnd() < 0.1 ? null : { lineStyle: [0, 1, -2][Math.floor(rnd() * 3)], lineWeight: Math.floor(rnd() * 6) * 0.1, fillPattern: rnd() < 0.5 ? 0 : 1, fillFore: Math.floor(rnd() * 8), penFore: Math.floor(rnd() * 8) };
      const o: Obj = {
        id,
        layerId: layer.id,
        kind: kind === "symbol" ? "symbol" : kind,
        typeName: kind === "rect" ? "Rectangle" : kind === "symbol" ? "Symbol" : kind[0]!.toUpperCase() + kind.slice(1),
        className: rnd() < 0.5 ? "None" : "Walls",
        name: rnd() < 0.3 ? "foo" : null,
        parentId: null,
        shape,
        attrs,
        symbol,
      };
      objects[layer.id]!.push(o);
      if (rnd() < 0.4) records[id] = [{ name: "Thing", fields: [{ name: "Name", value: rnd() < 0.5 ? "foo" : "bar" }, { name: "Count", value: Math.floor(rnd() * 5) }] }];
    }
  }
  const doc = {
    layers: () => layers,
    objects: (id: string) => (objects[id] ?? []) as never,
    revision: () => 0,
    object: () => null,
    records: (id: string) => (records[id] ?? []) as never,
    lineTypes: () => [{ style: -2, name: "Dashed" }],
    colors: () => [{ index: 3, name: "Red" }],
    color: (index: number) => (index === 3 ? "#ff0000" : "#000000"),
    symbolDefs: () => [{ index: 0, name: "Break" }, { index: 1, name: "Door" }],
  };
  return doc as unknown as VwxDocument;
}

const doc = madeDoc(77, 120);
const queries = [
  "objects",
  "lines",
  "text",
  'text where text contains "fire"',
  "rectangles where area > 10",
  "polygons where area > 1",
  "lines where length > 20",
  "lines where length >= 10 and length < 30",
  "objects where lineweight >= 0.25",
  "objects where fill = none",
  "objects where width > 5 and height > 5",
  "objects where x > 10 or y > 10",
  "objects where record.Count = 3",
  "objects where record.Count > 2",
  "objects where record.Name = foo",
  "arcs where x <= 0",
  "objects where x != 3",
  "objects where width >= 40 or name = foo and layer = Walls",
  'objects where class = "None" and linetype = "Dashed"',
  "symbols where symbol startswith \"Br\"",
  "objects where kind = line and pen = \"1\"",
  "objects where length = 0",
];
const visible = (o: { id: string }): boolean => o.id.charCodeAt(1) % 3 !== 0;
for (const q of queries) {
  for (const options of [{}, { visible }, { limit: 7 }, { visible, limit: 3 }]) {
    cases++;
    const got = runQuery(doc, q, options);
    const want = runQueryTs(doc, q, options);
    check(same(got, want), `runQuery ${q} ${JSON.stringify(Object.keys(options))}`);
    if (got.ok && got.run.hits.length) nonEmpty++;
  }
}
// every operator and field kind: each numeric field with each comparison (NaN where an object has no box, area, length or
// line weight), each text field with each operator (empty strings; objects with no name, text, symbol, fill or pen), the
// record fields, and the kinds; the module's answer must equal runQueryTs's, and so must the answer with no module in use
{
  const numericFields = ["width", "height", "x", "y", "area", "length", "lineweight"];
  const numOps = ["=", "!=", ">", "<", ">=", "<="];
  const numValues = ["0", "5", "2.5cm", "-10", "300"];
  const textFields = ["kind", "class", "layer", "name", "text", "symbol", "linetype", "fill", "pen"];
  const textOps = ["=", "!=", ">", "<", ">=", "<=", "contains", "startswith"];
  const textValues = ['""', '"line"', '"none"', '"walls"', '"fire exit"', '"Ro"'];
  const made: string[] = [];
  for (const f of numericFields) for (const op of numOps) for (const v of numValues) made.push(`objects where ${f} ${op} ${v}`);
  for (const f of textFields) for (const op of textOps) for (const v of textValues) made.push(`objects where ${f} ${op} ${v}`);
  for (const op of numOps) made.push(`objects where record.Count ${op} 3`);
  for (const op of ["=", "!=", "contains", "startswith"]) made.push(`objects where record.Name ${op} "foo"`);
  made.push('objects where width > 5 or height > 5 and name = "" or record.Count >= 2');
  made.push("lines where width > 1 and width < 50 or kind = arc");
  made.push('text where name = "" and text != ""');
  for (const q of made) {
    for (const options of [{}, { visible }, { limit: 3 }]) {
      cases++;
      const got = runQuery(doc, q, options);
      const want = runQueryTs(doc, q, options);
      check(same(got, want), `made ${q} ${JSON.stringify(Object.keys(options))}`);
      if (got.ok && got.run.hits.length) nonEmpty++;
    }
  }
  // a sample also with no module in use: the TypeScript per-object path must agree too
  await wasm.use(null);
  made.forEach((q, qi) => {
    if (qi % 9 !== 0) return;
    cases++;
    check(same(runQuery(doc, q), runQueryTs(doc, q)), `made, no module: ${q}`);
  });
  await wasm.use(bytes);
}
// the same answers with the module not in use (the batch's own TypeScript fallback)
const plainBefore = runQuery(doc, "objects where x > 10 or y > 10", { limit: 9 });
await wasm.use(null);
check(same(runQuery(doc, "objects where x > 10 or y > 10", { limit: 9 }), plainBefore), "runQuery without the module");
await wasm.use(bytes);

// timing: 18,000 objects, a query with a numeric and a text test, best of three each side
const big = madeDoc(5, 6000);
const timed = (f: () => unknown): number => {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
};
const q = "objects where width > 5 and kind = line or x <= 20";
const tsMs = timed(() => runQueryTs(big, q));
const wasmMs = timed(() => runQuery(big, q));
console.log(`timing (best of 3, warm): runQuery on 18,000 objects: TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms`);

// The snapshot follows the document (keyed on doc.revision()): a query with no edit in between reuses it; a rename and a
// class change, made through the edit API, are seen by the next query, which agrees with runQueryTs.
{
  const s = openVwx(blankDrawing("mm"), "snapshot-check.vwx");
  const d = s.doc;
  const layer = d.layers()[0]!.id;
  const cls = s.createClass("Snapshot check");
  const ids = s.addObjects(layer, [
    { kind: "rect", x0: 0, y0: 0, x1: 30, y1: 20 },
    { kind: "rect", x0: 40, y0: 0, x1: 70, y1: 20 },
    { kind: "rect", x0: 80, y0: 0, x1: 90, y1: 5 },
  ]);
  const hitsOf = (run: typeof runQuery, src: string): string[] => {
    const out = run(d, src);
    if (!out.ok) throw new Error(`${src}: ${out.error}`);
    return out.run.hits.map((h) => h.id);
  };
  const wide = "objects where width > 20";
  check(same(hitsOf(runQuery, wide), [ids[0], ids[1]]), "the first query finds the two wide rectangles");
  const built = snapshotStats.built;
  const reused = snapshotStats.reused;
  check(same(hitsOf(runQuery, wide), [ids[0], ids[1]]), "a repeat query with no edit in between gives the same hits");
  check(snapshotStats.built === built && snapshotStats.reused === reused + 1, "a repeat query with no edit in between reuses the snapshot");

  // a rename: the name is patched in place inside the index, after the revision went up
  s.setObjectName(ids[0], "Renamed snapshot");
  check(d.object(ids[0])?.name === "Renamed snapshot", "the rename reads back on the object");
  const byName = hitsOf(runQuery, "objects where name = \"Renamed snapshot\"");
  check(same(byName, [ids[0]]), `the query after the rename sees the new name (${byName.length} hits)`);
  check(snapshotStats.built === built + 1, "the rename made a new snapshot");
  check(same(byName, hitsOf(runQueryTs, "objects where name = \"Renamed snapshot\"")), "after the rename runQuery agrees with runQueryTs");

  // a class change
  s.setObjectClass([ids[1]], cls);
  check(d.object(ids[1])?.className === "Snapshot check", "the class change reads back on the object");
  const byClass = hitsOf(runQuery, "objects where class = \"Snapshot check\"");
  check(same(byClass, [ids[1]]), `the query after the class change sees the new class (${byClass.length} hits)`);
  check(same(byClass, hitsOf(runQueryTs, "objects where class = \"Snapshot check\"")), "after the class change runQuery agrees with runQueryTs");

  // and a repeat after the edits reuses the new snapshot
  const built2 = snapshotStats.built;
  const reused2 = snapshotStats.reused;
  hitsOf(runQuery, "objects where class = \"Snapshot check\"");
  check(snapshotStats.built === built2 && snapshotStats.reused === reused2 + 1, "after the edits, a repeat query reuses the new snapshot");
}

// The module holds a snapshot's numeric columns (ops 102 to 104): two columns for the two numeric tests, dropped when the
// edit replaces the snapshot (so the count goes back, not up), and held again after a renew.
{
  const s = openVwx(blankDrawing("mm"), "held-check.vwx");
  const d = s.doc;
  const layer = d.layers()[0]!.id;
  const ids = s.addObjects(layer, [
    { kind: "rect", x0: 0, y0: 0, x1: 30, y1: 20 },
    { kind: "rect", x0: 40, y0: 0, x1: 70, y1: 20 },
    { kind: "rect", x0: 80, y0: 0, x1: 90, y1: 5 },
    { kind: "rect", x0: 100, y0: 0, x1: 140, y1: 20 },
  ]);
  const numeric = "objects where width > 20 and x <= 120";
  const idsOf = (run: typeof runQuery, src: string): string[] => {
    const out = run(d, src);
    if (!out.ok) throw new Error(`${src}: ${out.error}`);
    return out.run.hits.map((h) => h.id);
  };
  const expected = idsOf(runQueryTs, numeric);
  const base = wasm.held();
  check(same(idsOf(runQuery, numeric), expected), "held: the numeric query agrees with runQueryTs");
  check(wasm.held() === base + 5, `held: the snapshot holds its two columns, its kind and visibility blobs, and its program (5) (${wasm.held() - base} more)`);
  check(same(idsOf(runQuery, numeric), expected), "held: a repeat numeric query agrees");
  check(wasm.held() === base + 5, `held: a repeat query holds nothing more (${wasm.held() - base} more)`);

  // an edit replaces the snapshot: its columns are dropped, and the new one's are held
  s.setObjectName(ids[0]!, "held rename");
  check(same(idsOf(runQuery, numeric), expected), "held: after an edit the numeric query agrees");
  check(wasm.held() === base + 5, `held: the replaced snapshot's columns were dropped (${wasm.held() - base} more)`);

  // a renewed module holds nothing: the columns are copied in again, and the answer is the same
  await wasm.use(null);
  await wasm.use(bytes);
  check(wasm.held() === 0, `held: a renewed module holds nothing (${wasm.held()})`);
  check(same(idsOf(runQuery, numeric), expected), "held: after a renew the numeric query agrees");
  check(wasm.held() === 5, `held: after a renew the snapshot is held again (${wasm.held()})`);
}

console.log(`queryWasm.check: ${cases} cases, ${nonEmpty} with a non-empty answer, ${failures} failures`);
if (failures) process.exit(1);
console.log("all checks passed");
