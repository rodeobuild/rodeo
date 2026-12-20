// Checks the writers' gather's other Model reads in Rust (model_gather.rs, ops 1102 to 1107) against the TypeScript, to
// the bit and in key order, on drawings held in the module (the Model's mirror): layers(), classes(), lineTypes(),
// color(), viewportIds() and viewport(). The object counts layers() and classes() give come from the object index,
// which has no Rust reader yet, so the check passes the index's counts (`counts`) and also checks that without them the
// read is handed to the TypeScript. viewport(id) finds its record by GUID among the layers' object walks, where the
// TypeScript asks the index: every viewport, layer and object id is compared, and any hand-over is a failure unless it
// is of an id no single record has. An error the TypeScript throws must be the module's error.
// Run from web/: npx tsx packages/vwx/src/vwxGatherWasm.check.ts </dev/null
// Parts: (1) every public sample (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively), and
// blank drawings in mm and in feet and inches; (2) made-up drawings with sheets of plan viewports and design-layer
// viewports; (3) seeded random edits through the session, compared after each; (4) timings, best of five: the
// TypeScript cold (its caches dropped) and warm, and the module, on the largest public sample and a made-up drawing of
// 200,000 objects (VWX_BIG, default 200000).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import type { EditSession } from "./types.ts";
import { best, dropDoc, madeUp, mod, randomEdit, rng, ts, type Outcome, type TsOutcome } from "./vwxViewports.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const BIG = Number(process.env.VWX_BIG ?? 200000);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

let failures = 0;
const shown: string[] = [];
const fail = (what: string, detail: string): void => {
  failures++;
  if (shown.length < 30) shown.push(`${what}: ${detail}`);
};
const counts = { drawings: 0, layers: 0, classes: 0, lineTypes: 0, colors: 0, viewportLists: 0, viewports: 0, viewportNulls: 0, handedLookup: 0, errors: 0 };

/** The index's counts, as layers() and classes() give them. */
const layerCounts = (m: Model): Map<string, number> => new Map(m.layers().map((l) => [l.id, l.objectCount]));
const classCounts = (m: Model): Map<number, number> => new Map(m.classes().map((c) => [c.index, c.objectCount]));

/** Compares one read: the TypeScript's outcome against the module's (its first answer, as each op answers a list). */
function same(label: string, want: TsOutcome, got: Outcome, first = true): boolean {
  if ("handed" in got) {
    fail(label, `handed over: ${got.handed}`);
    return false;
  }
  if ("error" in want || "error" in got) {
    counts.errors++;
    const a = "error" in want ? want.error : "(no error)";
    const b = "error" in got ? got.error : "(no error)";
    if (a !== b) fail(label, `errors differ: TypeScript ${a}; module ${b}`);
    return false;
  }
  const d = differ(first ? (got.value as unknown[])[0] : got.value, want.value);
  if (d) fail(label, d);
  return !d;
}

function compareModel(label: string, m: Model): void {
  const held = m.heldMirror();
  if (!held) {
    fail(label, "not held");
    return;
  }
  counts.drawings++;
  const h = held.id;
  // layers and classes, with the index's counts and without
  const layers = ts(() => m.layers());
  if (same(`${label} layers`, layers, mod(1102, [h, layerCounts(m)]), false)) counts.layers += (layers as { value: unknown[] }).value.length;
  if (!("handed" in mod(1102, [h, null]))) fail(`${label} layers`, "read without the counts it needs");
  const classes = ts(() => m.classes());
  if (same(`${label} classes`, classes, mod(1103, [h, classCounts(m)]), false)) counts.classes += (classes as { value: unknown[] }).value.length;
  if (!("handed" in mod(1103, [h, undefined]))) fail(`${label} classes`, "read without the counts it needs");
  // line types and colours
  const lt = ts(() => m.lineTypes());
  if (same(`${label} lineTypes`, lt, mod(1104, [h]), false)) counts.lineTypes += (lt as { value: unknown[] }).value.length;
  const indexes = [...Array.from({ length: 262 }, (_, i) => i), -1, -0, 0.5, 300, 1e9, NaN];
  if (same(`${label} colors`, ts(() => indexes.map((i) => m.color(i))), mod(1105, [h, indexes]), false)) counts.colors += indexes.length;
  // viewportIds of every layer (and of an id no layer has), then viewport() of each id they give, the layers' and some objects'
  const layerIds = m.layers().map((l) => l.id);
  const asked = [...layerIds, "00000000-0000-0000-0000-000000000000"];
  const walk = (id: string): string[] => (m as unknown as { walkViewportIds(id: string): string[] }).walkViewportIds(id);
  const lists = ts(() => asked.map(walk));
  if (same(`${label} viewportIds`, lists, mod(1106, [h, asked]), false)) counts.viewportLists += asked.length;
  // Model.viewportIds is routed through op 1106 while the mirror is open: it must still be the walk's answer
  const routed = ts(() => asked.map((id) => m.viewportIds(id)));
  if ("value" in routed && "value" in lists && differ(routed.value, lists.value)) fail(`${label} viewportIds routed`, differ(routed.value, lists.value));
  const vpIds = "value" in lists ? (lists.value as string[][]).flat() : [];
  const objectIds = layerIds.flatMap((id) => m.objects(id).slice(0, 5).map((o) => o.id));
  for (const id of [...vpIds, ...layerIds, ...objectIds, "not a guid", "ABCDEF00-0000-0000-0000-000000000000", "abcdef00-1111-2222-3333-444455556666"]) {
    const want = ts(() => m.viewport(id));
    const got = mod(1107, [h, [id]]);
    if ("handed" in got && /no single record has its id/.test(got.handed)) {
      counts.handedLookup++;
      // a hand-over is only right where the TypeScript's index finds no single record either: never for a viewport it reads
      if ("value" in want && want.value) fail(`${label} viewport ${id}`, "handed over a viewport the index finds");
      continue;
    }
    if (same(`${label} viewport ${id}`, want, got)) {
      if ("value" in want && want.value) counts.viewports++;
      else counts.viewportNulls++;
    }
  }
}

function editsCheck(label: string, s: EditSession, seed: number, n: number): void {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    let what: string;
    try {
      what = randomEdit(s, r);
    } catch (e) {
      what = `refused (${(e as Error).message.slice(0, 40)})`;
    }
    compareModel(`${label} edit ${i} (${what})`, s.doc as Model);
  }
}

const t0 = performance.now();

// (1) the public samples and blank drawings
const samples = walk(sampleDir);
let largest: { path: string; size: number } | null = null;
for (const p of samples) {
  const bytes = readFileSync(p);
  if (!largest || bytes.length > largest.size) largest = { path: p, size: bytes.length };
  const name = p.slice(sampleDir.length + 1);
  let s: EditSession;
  try {
    s = openVwx(new Uint8Array(bytes), p.split("/").pop()!);
  } catch (e) {
    console.log(`skip ${name}: ${(e as Error).message.slice(0, 80)}`);
    continue;
  }
  compareModel(name, s.doc as Model);
  editsCheck(name, s, 17, 10);
}
for (const units of ["mm", "ftin"] as const) {
  const s = openVwx(blankDrawing(units), `blank-${units}.vwx`);
  compareModel(`blank ${units}`, s.doc as Model);
  editsCheck(`blank ${units}`, s, 9, 25);
}
console.log(`samples: ${samples.length}, ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// (2) and (3) made-up drawings, then seeded edits on them
for (let seed = 1; seed <= 10; seed++) {
  const s = madeUp(seed, 150 + seed * 40, 1 + (seed % 3), 1 + (seed % 4));
  compareModel(`made-up ${seed}`, s.doc as Model);
  editsCheck(`made-up ${seed}`, s, 200 + seed, 20);
}
console.log(
  `compared on ${counts.drawings} drawings: ${counts.layers} layers, ${counts.classes} classes, ${counts.lineTypes} line types, ${counts.colors} colours, ` +
    `${counts.viewportLists} viewport lists, ${counts.viewports} viewports and ${counts.viewportNulls} ids that are none, ${counts.errors} errors; ` +
    `${counts.handedLookup} ids no single record has, handed over`,
);
if (counts.viewports === 0) fail("coverage", "no viewport compared");
if (counts.lineTypes === 0) fail("coverage", "no line type compared");

// (4) timings, best of five
function timing(label: string, open: () => EditSession): void {
  const s = open();
  const m = s.doc as Model;
  const held = m.heldMirror();
  if (!held) return console.log(`${label}: not held`);
  const h = held.id;
  const lc = layerCounts(m);
  const cc = classCounts(m);
  const ids = m.layers().map((l) => l.id);
  const walk = (id: string): string[] => (m as unknown as { walkViewportIds(id: string): string[] }).walkViewportIds(id);
  const vps = ids.flatMap(walk);
  const x = m as unknown as { layerReads: WeakMap<object, unknown>; lineTypeList: unknown };
  // cold: the reads' own caches dropped (layerReads, lineTypeList); the index kept, as it is not this slice's
  const drop = (): void => {
    x.layerReads = new WeakMap();
    x.lineTypeList = null;
  };
  const all = (): void => {
    m.layers();
    m.classes();
    m.lineTypes();
    for (const id of ids) walk(id);
    for (const id of vps) m.viewport(id);
  };
  const tsCold = best(5, () => {
    drop();
    all();
  });
  const tsWarm = best(5, all);
  const modReads = (): void => {
    wasm.call(1102, [h, lc]);
    wasm.call(1103, [h, cc]);
    wasm.call(1104, [h]);
    wasm.call(1106, [h, ids]);
    wasm.call(1107, [h, vps]);
  };
  // the module cold: its cached tree and Doc dropped first; warm: kept from the call before
  const modCold = best(5, () => {
    dropDoc(h);
    modReads();
  });
  const modAll = best(5, modReads);
  const one = (f: () => unknown): string => best(5, f).toFixed(2);
  console.log(
    `| ${label} | ${ids.length} / ${vps.length} | ${tsCold.toFixed(2)} | ${tsWarm.toFixed(2)} | ${modCold.toFixed(2)} | ${modAll.toFixed(2)} | ` +
      `${one(() => (drop(), m.layers()))} / ${one(() => wasm.call(1102, [h, lc]))} | ${one(() => m.classes())} / ${one(() => wasm.call(1103, [h, cc]))} | ` +
      `${one(() => (drop(), m.lineTypes()))} / ${one(() => wasm.call(1104, [h]))} | ${one(() => vps.forEach((id) => m.viewport(id)))} / ${one(() => wasm.call(1107, [h, vps]))} |`,
  );
  // Model.objects of every layer (model_index.rs's op 1090, one call per layer): the TypeScript cold builds the object
  // index whole (its cache and its ObjectIndex dropped), warm reads it as built; the module cold builds its Doc again
  // an edit's rebuild drops the index and the plan predicates' caches (planParts, planBesides) together
  const y = m as unknown as { idx: unknown; objectIndex: object; planParts: WeakMap<object, boolean>; planBesides: WeakMap<object, boolean> };
  const fresh = y.objectIndex.constructor as new () => object;
  const layerIds = (m as unknown as { layerRecs: unknown[] }).layerRecs.map((_, k) => k);
  const tsObjects = (): void => {
    for (const id of ids) m.objects(id);
  };
  const units = (m as unknown as { info: { units: string } }).info.units;
  const modObjects = (): void => {
    for (const k of layerIds) wasm.call(1090, [h, k, units]);
  };
  const objCold = best(5, () => {
    y.idx = null;
    y.objectIndex = new fresh();
    y.planParts = new WeakMap();
    y.planBesides = new WeakMap();
    tsObjects();
  });
  const objWarm = best(5, tsObjects);
  const objModCold = best(5, () => {
    dropDoc(h);
    modObjects();
  });
  const objModWarm = best(5, modObjects);
  // building the index alone (op 1092 answers its counts, nothing else crosses): the TypeScript's whole build against
  // the module's, cold with its Doc built too, and with the Doc kept (a held drawing's tree built before, by another read)
  const idxCold = best(5, () => {
    y.idx = null;
    y.objectIndex = new fresh();
    y.planParts = new WeakMap();
    y.planBesides = new WeakMap();
    m.objects(ids[0]!);
  });
  const idxModCold = best(5, () => {
    dropDoc(h);
    wasm.call(1092, [h, units]);
  });
  const idxModDocKept = best(5, () => {
    dropDoc(h);
    wasm.call(1104, [h]);
    const t0 = performance.now();
    wasm.call(1092, [h, units]);
    return performance.now() - t0;
  }, true);
  const counts = wasm.call(1092, [h, units]) as { objects: number; handOver: number };
  objectRows.push(`| ${label} | ${layerIds.length} | ${objCold.toFixed(2)} | ${objWarm.toFixed(3)} | ${objModCold.toFixed(2)} | ${objModWarm.toFixed(2)} | ${counts.objects} (${counts.handOver} handed over) | ${idxCold.toFixed(2)} | ${idxModCold.toFixed(2)} | ${idxModDocKept.toFixed(2)} |`);
}
const objectRows: string[] = [];
console.log("| drawing | layers / viewports | all TS cold ms | TS warm | module cold | module warm | layers TS cold / module | classes TS / module | lineTypes TS cold / module | viewport TS / module |");
console.log("|---|---|---|---|---|---|---|---|---|---|");
if (largest) timing(largest.path.split("/").pop()!, () => openVwx(new Uint8Array(readFileSync(largest!.path)), "largest.vwx"));
timing(`made-up, ${BIG} objects`, () => madeUp(7, BIG, 4, 6));
console.log("| drawing | layers | Model.objects, all layers: TS cold ms | TS warm | op 1090 module cold | module warm | objects in the index | index build: TS cold | module cold (Doc built too) | module, Doc kept |");
console.log("|---|---|---|---|---|---|---|---|---|---|");
for (const row of objectRows) console.log(row);

if (failures) {
  console.log(shown.join("\n"));
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log(`all gather checks pass, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
