// Checks Model.resources() in Rust (model_resources_list.rs, op 1110) against the TypeScript (resources.ts's
// readResources), to the bit and in key order: every public sample, blank drawings, and seeded resource edits through the
// session after each (new hatches, gradients, text styles and image textures, renames, edits and deletes), with names
// of printable ASCII and some that are not (which the module hands over: localeCompare's collation is a table for
// printable ASCII only). Op 1111, that table, is compared with localeCompare on random strings first. Then times
// the list both sides on the largest public sample and a made-up drawing of many resources.
//
//   npx tsx packages/vwx/src/vwxResourcesWasm.check.ts

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import { withHeldPreviews } from "./resources.ts";
import type { EditSession, GradientStop, HatchFill, ResourceInfo } from "./types.ts";
import { best, dropDoc, mod, pick, rng, ts } from "./vwxViewports.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");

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
const counts = { lists: 0, resources: 0, kinds: new Map<string, number>(), folders: 0, previews: 0, shaders: 0, images: 0, errors: 0, notHeld: 0 };
const handed = new Map<string, number>();
const handedSamples: string[] = [];

// (1) the collation table against localeCompare
const t0 = performance.now();
{
  const r = rng(1);
  const alphabets = [
    " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ",
    "aAbB -_.1",
    "aA",
    "-_ .",
  ];
  const word = (): string => {
    const abc = pick(r, alphabets);
    const n = Math.floor(r() * 8);
    let s = "";
    for (let i = 0; i < n; i++) s += abc[Math.floor(r() * abc.length)];
    return s;
  };
  const pairs: [string, string][] = [];
  for (let c = 0x20; c <= 0x7e; c++) for (let d = 0x20; d <= 0x7e; d++) pairs.push([String.fromCharCode(c), String.fromCharCode(d)]);
  for (let i = 0; i < 200_000; i++) {
    const a = word();
    // half the pairs share a start, so the later characters and the tertiary level decide
    const b = r() < 0.5 ? a.slice(0, Math.floor(r() * (a.length + 1))) + word() : word();
    pairs.push([a, b]);
  }
  const got = wasm.strict(1111, [pairs]) as ArrayLike<number>;
  let bad = 0;
  pairs.forEach(([a, b], i) => {
    const want = Math.sign(a.localeCompare(b));
    if (got[i] !== want) {
      bad++;
      if (bad <= 5) fail("collation", `${JSON.stringify(a)} vs ${JSON.stringify(b)}: localeCompare ${want}, module ${got[i]}`);
    }
  });
  console.log(`collation: ${pairs.length} pairs against localeCompare, ${bad} differ (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

/** Compares the module's resources of `m` with the TypeScript's. */
function compare(label: string, m: Model): void {
  const held = m.heldMirror();
  if (!held) {
    counts.notHeld++;
    return;
  }
  counts.lists++;
  const want = ts(() => m.resources());
  const got = mod(1110, [held.id]);
  if ("handed" in got) {
    handed.set(got.handed, (handed.get(got.handed) ?? 0) + 1);
    if (!label.includes(" edit") && !label.startsWith("blank")) handedSamples.push(`${label}: ${got.handed}`);
    return;
  }
  if ("error" in want || "error" in got) {
    counts.errors++;
    const a = "error" in want ? want.error : "(no error)";
    const b = "error" in got ? got.error : "(no error)";
    if (a !== b) fail(label, `errors differ: TypeScript ${a}; module ${b}`);
    return;
  }
  const list = want.value as { kind: string; folder: string; preview: unknown; shaders?: object; image?: unknown }[];
  // the module names each picture's record instead of copying its bytes (c3a1fd43): read them the way Model.resources()
  // does, with withHeldPreviews over the same records, then compare the lists whole
  const read = withHeldPreviews(got.value as ResourceInfo[], (i) => m.dataList.get(i));
  if (!read) return fail(label, "the module named a record with no picture (Model.resources() would fall back to the TypeScript)");
  const d = differ(read, list);
  if (d) fail(label, d);
  counts.resources += list.length;
  for (const x of list) {
    counts.kinds.set(x.kind, (counts.kinds.get(x.kind) ?? 0) + 1);
    if (x.folder) counts.folders++;
    if (x.preview) counts.previews++;
    if (x.shaders && Object.keys(x.shaders).length) counts.shaders++;
    if (x.image) counts.images++;
  }
}

// a 1x1 PNG, for previews and image textures
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

function nameOf(r: () => number): string {
  const ascii = " _-.,()#&+0123456789aAbBcCdDeExXyYzZ";
  const n = 1 + Math.floor(r() * 10);
  let s = "";
  for (let i = 0; i < n; i++) s += ascii[Math.floor(r() * ascii.length)];
  // one name in twelve is not ASCII: the module hands such a list over
  if (r() < 1 / 12) s += pick(r, ["é", "ß", "Ω", "木"]);
  return s.trim() || "x";
}

function hatchOf(r: () => number): HatchFill {
  const lines = Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({
    base: { x: r() * 10, y: r() * 10 },
    period: { x: r() * 5, y: 1 + r() * 5 },
    offset: { x: r() * 3, y: 1 + r() * 3 },
    dash: r(),
    color: Math.floor(r() * 256),
    weight: Math.floor(r() * 20),
  }));
  return { lines, page: r() < 0.5, background: Math.floor(r() * 256) };
}

function stopsOf(r: () => number): GradientStop[] {
  const hex = (): string => `#${Math.floor(r() * 0xffffff).toString(16).padStart(6, "0")}`;
  return Array.from({ length: 2 + Math.floor(r() * 3) }, () => ({ at: r(), color: hex(), opacity: Math.round(r() * 100) / 100, midpoint: r() }));
}

function randomEdit(s: EditSession, r: () => number): string {
  const doc = s.doc;
  const list = doc.resources();
  const of = (kind: string): number[] => list.filter((x) => x.kind === kind).map((x) => x.index);
  // previews must be PNGs of the preview's own size; none given keeps the copied ones
  const previews = new Map<number, Uint8Array>();
  const k = Math.floor(r() * 9);
  if (k === 0) return (s.createHatch(nameOf(r), hatchOf(r), previews, pick(r, [undefined, ...of("hatch")])), "new hatch");
  if (k === 1) return (s.createGradient(nameOf(r), stopsOf(r), previews, pick(r, [undefined, ...of("gradient")])), "new gradient");
  if (k === 2) return (s.createTextStyle(nameOf(r), { font: pick(r, ["Arial", "Helvetica", "Courier New"]), points: 6 + r() * 30, hAlign: 1 + Math.floor(r() * 3), vAlign: 1 + Math.floor(r() * 5) }, previews), "new text style");
  if (k === 3) return (s.addImageTexture(nameOf(r), { image: PNG, mime: "image/png", width: 1, height: 1, size: 100 + r() * 900, color: [Math.floor(r() * 255), 40, 90] } as never), "new image texture");
  if (k === 4 && list.length) {
    const x = pick(r, list);
    s.renameResource(x.index, nameOf(r));
    return `rename ${x.kind}`;
  }
  if (k === 5 && of("hatch").length) return (s.editHatch(pick(r, of("hatch")), hatchOf(r), previews), "edit hatch");
  if (k === 6 && of("gradient").length) return (s.editGradient(pick(r, of("gradient")), stopsOf(r), previews), "edit gradient");
  if (k === 7 && of("hatch").length) return (s.deleteHatch(pick(r, of("hatch"))), "delete hatch");
  if (k === 8 && of("gradient").length) return (s.deleteGradient(pick(r, of("gradient"))), "delete gradient");
  return "none";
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
    compare(`${label} edit ${i} (${what})`, s.doc as Model);
  }
}

// (2) the public samples and blank drawings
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
  const label = p.slice(sampleDir.length + 1);
  compare(label, s.doc as Model);
  editsCheck(label, s, 21, 12);
}
for (const units of ["mm", "ftin"] as const) {
  const s = openVwx(blankDrawing(units), `blank-${units}.vwx`);
  compare(`blank ${units}`, s.doc as Model);
  editsCheck(`blank ${units}`, s, units === "mm" ? 5 : 6, 60);
}
console.log(`samples and edits: ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log(
  `compared: ${counts.lists} lists, ${counts.resources} resources (${[...counts.kinds].map(([k, n]) => `${n} ${k}`).join(", ")}); ` +
    `${counts.folders} in folders, ${counts.previews} with a preview, ${counts.shaders} textures with shaders, ${counts.images} with an image; ${counts.errors} errors; ${counts.notHeld} not held`,
);
for (const [why, n] of handed) console.log(`handed to the TypeScript: ${why} x${n}`);
console.log(`public samples handed over as opened (before the seeded edits, whose names are sometimes not ASCII): ${handedSamples.length} of ${samples.length}`);
for (const x of handedSamples) console.log(`  ${x}`);
if (counts.resources === 0) fail("coverage", "no resource compared");

// (3) timing: the list cold (the Model's cached list dropped; the module's Doc dropped) and warm
function timing(label: string, s: EditSession): void {
  const m = s.doc as Model;
  const held = m.heldMirror();
  if (!held) return console.log(`| ${label} | not held |`);
  const x = m as unknown as { resourceList: unknown };
  const tsCold = best(5, () => {
    x.resourceList = null;
    m.resources();
  });
  const modCold = best(5, () => {
    dropDoc(held.id);
    wasm.call(1110, [held.id]);
  });
  const modWarm = best(5, () => wasm.call(1110, [held.id]));
  // the list built in the module and not crossed (its pictures borrowed): what the writers' gather in Rust pays
  const inCold = best(5, () => {
    dropDoc(held.id);
    wasm.call(1112, [held.id]);
  });
  const inWarm = best(5, () => wasm.call(1112, [held.id]));
  const n = m.resources().length;
  console.log(`| ${label} | ${n} | ${tsCold.toFixed(2)} | ${modCold.toFixed(2)} | ${modWarm.toFixed(2)} | ${inCold.toFixed(2)} | ${inWarm.toFixed(2)} |`);
}
console.log("\nresources(), best of 5, ms");
console.log("| drawing | resources | TypeScript (list dropped) | module cold (Doc built) | module warm | not crossed, cold | not crossed, warm |");
console.log("|---|---|---|---|---|---|---|");
if (largest) timing("largest public sample", openVwx(new Uint8Array(readFileSync(largest.path)), "largest.vwx"));
{
  const s = openVwx(blankDrawing("mm"), "many.vwx");
  const r = rng(77);
  for (let i = 0; i < 400; i++) {
    const name = `r${i} ${nameOf(r).replace(/[^\x20-\x7e]/g, "")}`;
    if (i % 3 === 0) s.createHatch(name, hatchOf(r), new Map());
    else if (i % 3 === 1) s.createGradient(name, stopsOf(r), new Map());
    else s.createTextStyle(name, { font: "Arial", points: 12, hAlign: 1, vAlign: 1 }, new Map());
  }
  timing("made-up, 400 resources", s);
}

for (const line of shown) console.log(line);
console.log(`${failures} failure(s), ${((performance.now() - t0) / 1000).toFixed(1)} s`);
if (failures) process.exit(1);
