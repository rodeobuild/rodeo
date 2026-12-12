// Checks Model.viewports and Model.viewportStyles in Rust (model_viewports.rs, ops 1100 and 1101) against the TypeScript,
// to the bit and in key order, on drawings held in the module (the Model's mirror, heldModel.ts). Every layer of each
// drawing is asked for, one call each: a sheet's plan viewports, a design layer's design-layer viewports. A design-layer
// viewport's box reads the object index, which has no Rust reader yet, so the check passes each layer's objects' box as
// drawnBox takes it (`boxes`), and also checks that without them such a layer is handed to the TypeScript. A viewport
// with data visualisations the drawing holds is handed over too (its styles read the object index); the check counts
// those and fails if any other read is handed over. An error the TypeScript throws must be the module's error.
// Run from web/: npx tsx packages/vwx/src/vwxViewportsWasm.check.ts </dev/null
// Parts: (1) every public sample (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; .vwx
// and .sta), and blank drawings in mm and in feet and inches; (2) made-up drawings with sheets of plan viewports;
// (3) seeded random edits through the session (objects, layers, sheets, viewports, classes, undo, redo), compared after
// each; (4) timings, best of five: TypeScript cold (a fresh Model) and warm (its caches), and the module, on the largest
// public sample and a made-up drawing of 200,000 objects (VWX_BIG, default 200000).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import type { EditSession } from "./types.ts";
import { best, boxesOf, dropDoc, madeUp, mod, randomEdit, rng, ts } from "./vwxViewports.fixtures.ts";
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
const counts = { layers: 0, sheets: 0, planViews: 0, designViews: 0, viaLayers: 0, cropped: 0, styles: 0, handedViz: 0, handedBox: 0, errors: 0, fromIndex: 0 };

/** Compares every layer's viewports and every sheet's viewportStyles of `m` with the module's. */
function compareModel(label: string, m: Model): void {
  const held = m.heldMirror();
  if (!held) {
    fail(label, "not held");
    return;
  }
  const boxes = boxesOf(m);
  for (const l of m.layers()) {
    counts.layers++;
    const want = ts(() => m.viewports(l.id));
    const got = mod(1100, [held.id, [l.id], boxes]);
    if ("handed" in got) {
      if (/data visualisations/.test(got.handed)) counts.handedViz++;
      else fail(`${label} layer ${l.name}`, `handed over: ${got.handed}`);
      continue;
    }
    if ("error" in want || "error" in got) {
      counts.errors++;
      const a = "error" in want ? want.error : "(no error)";
      const b = "error" in got ? got.error : "(no error)";
      if (a !== b) fail(`${label} layer ${l.name}`, `errors differ: TypeScript ${a}; module ${b}`);
      continue;
    }
    const views = want.value as { uncropped?: true; clip: { outline?: unknown }; layers: { via?: unknown }[] }[];
    const d = differ((got.value as unknown[])[0], views);
    if (d) fail(`${label} layer ${l.name}`, d);
    for (const v of views) {
      if (v.uncropped) counts.designViews++;
      else counts.planViews++;
      if (v.clip.outline) counts.cropped++;
      counts.viaLayers += v.layers.filter((x) => x.via).length;
    }
    // the boxes read from the module's own object index (the drawing's units given instead of the boxes)
    const own = mod(1100, [held.id, [l.id], null, m.info.units ?? ""]);
    if ("handed" in own) fail(`${label} layer ${l.name}`, `handed over with the units: ${own.handed}`);
    else if (!("value" in own)) fail(`${label} layer ${l.name}`, `error with the units: ${own.error}`);
    else {
      const dd = differ((own.value as unknown[])[0], views);
      if (dd) fail(`${label} layer ${l.name} (boxes from the module's index)`, dd);
      else if (l.kind !== "sheet" && views.length) counts.fromIndex++;
    }
    // without the boxes, a layer whose design-layer viewports need them is handed over, and any other reads the same
    if (l.kind !== "sheet") {
      const bare = mod(1100, [held.id, [l.id], null]);
      const needs = views.length > 0;
      if (needs && !("handed" in bare)) fail(`${label} layer ${l.name}`, "read without the boxes it needs");
      else if (needs) counts.handedBox++;
      else if (!("value" in bare) || differ((bare.value as unknown[])[0], views)) fail(`${label} layer ${l.name}`, "differs without the boxes");
    }
    if (l.kind === "sheet") {
      counts.sheets++;
      const sw = ts(() => m.viewportStyles(l.id));
      const sg = mod(1101, [held.id, [l.id]]);
      if ("handed" in sg) {
        if (/data visualisations/.test(sg.handed)) counts.handedViz++;
        else fail(`${label} sheet ${l.name} styles`, `handed over: ${sg.handed}`);
        continue;
      }
      if ("value" in sw && sw.value) counts.styles++;
      const a = "value" in sw ? sw.value : `error ${sw.error}`;
      const b = "value" in sg ? (sg.value as unknown[])[0] : `error ${sg.error}`;
      const dd = differ(b, a);
      if (dd) fail(`${label} sheet ${l.name} styles`, dd);
    }
  }
}

function editsCheck(label: string, s: EditSession, seed: number, count: number): void {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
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
  let s: EditSession;
  try {
    s = openVwx(new Uint8Array(bytes), p.split("/").pop()!);
  } catch (e) {
    console.log(`skip ${p.slice(sampleDir.length + 1)}: ${(e as Error).message.slice(0, 80)}`);
    continue;
  }
  compareModel(p.slice(sampleDir.length + 1), s.doc as Model);
  editsCheck(`${p.slice(sampleDir.length + 1)}`, s, 11, 12);
}
for (const units of ["mm", "ftin"] as const) {
  const s = openVwx(blankDrawing(units), `blank-${units}.vwx`);
  compareModel(`blank ${units}`, s.doc as Model);
  editsCheck(`blank ${units}`, s, 5, 30);
}
console.log(`samples: ${samples.length}, ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// (2) and (3) made-up drawings, then seeded edits on them
for (let seed = 1; seed <= 12; seed++) {
  const s = madeUp(seed, 200 + seed * 50, 1 + (seed % 3), 1 + (seed % 4));
  compareModel(`made-up ${seed}`, s.doc as Model);
  editsCheck(`made-up ${seed}`, s, 100 + seed, 25);
}
console.log(`made-up drawings and edits: ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log(
  `compared: ${counts.layers} layers (${counts.sheets} sheets), ${counts.planViews} plan viewports (${counts.cropped} cropped by an outline), ` +
    `${counts.designViews} design-layer viewports (${counts.viaLayers} layers through one), ${counts.styles} sheets with styles, ${counts.errors} errors; ` +
    `handed over: ${counts.handedViz} with data visualisations, ${counts.handedBox} design layers without their boxes (as they must be); ${counts.fromIndex} design layers with their boxes from the module's index`,
);
if (counts.planViews === 0) fail("coverage", "no plan viewport compared");

function timing(label: string, open: () => EditSession): void {
  const s = open();
  const m = s.doc as Model;
  const ids = m.layers().map((l) => l.id);
  const sheetIds = m.layers().filter((l) => l.kind === "sheet").map((l) => l.id);
  const held = m.heldMirror();
  if (!held) return console.log(`${label}: not held`);
  const boxes = boxesOf(m);
  // cold: the Model's viewport caches dropped (planViews, dlvps, vizs, cachedViewStyles), the index kept (it is not this slice's)
  const drop = (): void => {
    const x = m as unknown as { planViews: Map<string, unknown>; cachedViewStyles: Map<string, unknown>; dlvps: unknown; vizs: unknown };
    x.planViews.clear();
    x.cachedViewStyles.clear();
    x.dlvps = null;
    x.vizs = null;
  };
  const tsCold = best(5, () => {
    drop();
    for (const id of ids) m.viewports(id);
  });
  const tsWarm = best(5, () => {
    for (const id of ids) m.viewports(id);
  });
  // the module cold: its cached tree and Doc dropped first, so the call builds them; warm: kept from the call before
  const modCold = best(5, () => {
    dropDoc(held.id);
    wasm.call(1100, [held.id, ids, boxes]);
  });
  const modOne = best(5, () => wasm.call(1100, [held.id, ids, boxes]));
  // the boxes from the module's own index: cold builds the Doc and the index of every layer; warm keeps them
  const units = m.info.units ?? "";
  const ownCold = best(5, () => {
    dropDoc(held.id);
    wasm.call(1100, [held.id, ids, null, units]);
  });
  const ownWarm = best(5, () => wasm.call(1100, [held.id, ids, null, units]));
  const stCold = best(5, () => {
    drop();
    for (const id of sheetIds) m.viewportStyles(id);
  });
  const stModCold = best(5, () => {
    dropDoc(held.id);
    wasm.call(1101, [held.id, sheetIds]);
  });
  const stMod = best(5, () => wasm.call(1101, [held.id, sheetIds]));
  console.log(
    `| ${label} | ${ids.length} (${sheetIds.length} sheets) | ${tsCold.toFixed(2)} | ${tsWarm.toFixed(3)} | ${modCold.toFixed(2)} | ${modOne.toFixed(2)} | ${ownCold.toFixed(2)} | ${ownWarm.toFixed(2)} | ${stCold.toFixed(2)} | ${stModCold.toFixed(2)} | ${stMod.toFixed(2)} |`,
  );
}
console.log("| drawing | layers | viewports TS cold ms | TS warm | module cold | module warm | module, own boxes, cold | warm | viewportStyles TS cold | module cold | module warm |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|");
if (largest) timing(largest.path.split("/").pop()!, () => openVwx(new Uint8Array(readFileSync(largest!.path)), "largest.vwx"));
timing(`made-up, ${BIG} objects`, () => madeUp(7, BIG, 4, 6));

if (failures) {
  console.log(shown.join("\n"));
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log(`all viewports checks pass, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
