// Checks search.wasm's query operation (../rust/src/query.rs, op 101, numMatchAll) against query.ts's TypeScript bodies
// (numMatchTs, and runQueryTs, the objects one at a time): the same answers to the bit, on seeded made-up values
// (NaN, -0, the 1e-6 band, equal and near values) and on a made-up drawing with two layers of random objects, lines,
// polygons, arcs, text, symbols and records, under queries that compare numbers, text, records and both junctions, with
// a visible filter and with limits that cap the hits. Then times runQueryTs against runQuery on 18,000 objects. Run
// from web/:
//   npx tsx packages/search/src/queryWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure search.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { VwxDocument } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { numMatchTs, runQuery, runQueryTs } from "./query.ts";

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

console.log(`queryWasm.check: ${cases} cases, ${nonEmpty} with a non-empty answer, ${failures} failures`);
if (failures) process.exit(1);
console.log("all checks passed");
