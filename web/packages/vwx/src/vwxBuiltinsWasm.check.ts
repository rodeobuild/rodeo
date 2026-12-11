// Checks vwx.wasm's builtins (rust/src/builtins.rs, ops 1000 to 1010) against builtins.ts, the writeAttrs and newPreview
// helpers they use, to the bit: every built-in record template (builtinTemplates and each exported template by name),
// and the parametrised builders (wallShell, plainWall, layeredWall, edgesBody, imageTexture, colorTexture, whitePng,
// newPreview, writeAttrs) on seeded made-up arguments: zero, negative, huge, NaN, Infinity, -0, fractional values, empty
// lists, lists with counts that don't match, optional keys left out. Plan buffers are mutated by the TypeScript, so each
// side gets its own copy of the same seeded arguments. A trap or any difference fails; an error compares by message; a
// hand-off to the TypeScript (the module's own refusal of a size it can't give) is counted, not failed.
// Run from web/:
//   npx tsx packages/vwx/src/vwxBuiltinsWasm.check.ts </dev/null
// VWX_BUILTINS_N sets the cases per parametrised builder (default 300). The last lines are the timings of
// builtinTemplates, the module against the TypeScript, warm, copy in and out included.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import {
  builtinTemplates,
  colorTexture,
  edgesBody,
  extrudeShell,
  fillMappingTemplate,
  hatchTemplate,
  imageTexture,
  layeredWall,
  lightTemplate,
  lineTypeTemplate,
  meshShell,
  plainWall,
  poly3dHead,
  pluginTemplate,
  recordFormatTemplate,
  shaderFormatList,
  symbolDefinitionTemplate,
  symbolLibraryTemplate,
  viewportShell,
  wallShell,
  whitePng,
  worksheetImageTemplate,
} from "./builtins.ts";
import { writeAttrs } from "./attrs.ts";
import { newPreview } from "./resources.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not load");

const N = Number(process.env.VWX_BUILTINS_N ?? 300);
let failures = 0;
let compared = 0;
let handed = 0;
const shown: string[] = [];
const SHOW = Number(process.env.VWX_SHOW ?? 12);

function fail(what: string): void {
  failures++;
  if (shown.length < SHOW) shown.push(what);
}

// ---- seeded made-up values ----------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPECIAL = [0, -0, 1, -1, 2, 2.5, -2.5, 0.5, 1e-9, 255, 256, 300, 1e9, -1e9, 1e300, -1e300, Number.MAX_VALUE, -Number.MAX_VALUE, NaN, Infinity, -Infinity, 25.4, 0.254, 65535, 65536, -32768, 32767, 100, 1000];

/** A number from a seed: a special value, a small integer or a fraction */
function num(r: () => number): number {
  const x = r();
  if (x < 0.25) return SPECIAL[Math.floor(r() * SPECIAL.length)];
  if (x < 0.55) return Math.floor(r() * 600) - 100;
  return (r() - 0.5) * 2000;
}

/** A finite-ish length like a wall's: mostly sane, sometimes special */
function len(r: () => number): number {
  return r() < 0.15 ? SPECIAL[Math.floor(r() * SPECIAL.length)] : Math.floor(r() * 4000) / 4;
}

function bytes(r: () => number, n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor(r() * 256);
  return b;
}

function point(r: () => number): [number, number, number] {
  return [num(r), num(r), num(r)];
}

function edges(r: () => number, max: number): [[number, number, number], [number, number, number]][] {
  const n = Math.floor(r() * (max + 1));
  return Array.from({ length: n }, () => [point(r), point(r)] as [[number, number, number], [number, number, number]]);
}

/** Builds the same made-up arguments from a seed; each side calls its own, since the TypeScript mutates its plans */
function attrsOf(r: () => number): Partial<Record<"lineStyle" | "lineWeight" | "fillFore" | "fillBack" | "penFore" | "penBack" | "fillOpacity" | "penOpacity" | "fillPattern", number>> {
  const keys = ["lineStyle", "lineWeight", "fillFore", "fillBack", "penFore", "penBack", "fillOpacity", "penOpacity", "fillPattern"] as const;
  const out: Partial<Record<(typeof keys)[number], number>> = {};
  for (const k of keys) if (r() < 0.6) out[k] = num(r);
  return out;
}

// ---- comparison ---------------------------------------------------------------------------------------------------

/** The first difference between two results (bytes by value, numbers by Object.is, objects by key order), or null */
function diff(a: unknown, b: unknown, path = ""): string | null {
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.length !== b.length) return `${path}: ${a.length} bytes is not ${b.length}`;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `${path}[${i}]: ${a[i]} is not ${b[i]}`;
    return null;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: length ${a.length} is not ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = diff(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b) ? null : `${path}: ${a} is not ${b}`;
  if (a && b && typeof a === "object" && typeof b === "object" && !(a instanceof Uint8Array) && !(b instanceof Uint8Array)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.join("|") !== kb.join("|")) return `${path}: keys ${ka.join(",")} is not ${kb.join(",")}`;
    for (const k of ka) {
      const d = diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return a === b ? null : differ(a, b, path) || `${path}: ${String(a)} is not ${String(b)}`;
}

/** The module's result against the TypeScript's: a value by `diff`, an error by its message; a hand-off is counted */
/** A trapped module restarts in the background: wait for it before the next call (the check's own calls only) */
async function ready(): Promise<void> {
  for (let i = 0; i < 1000 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 5));
}

async function both(op: number, args: () => unknown[], ts: (a: unknown[]) => unknown, label: string, post: (v: unknown) => unknown = (v) => v): Promise<void> {
  await ready();
  compared++;
  let want: unknown;
  let wantErr: string | undefined;
  try {
    want = post(ts(args()));
  } catch (e) {
    wantErr = (e as Error).message;
  }
  let rust: unknown;
  let rustErr: string | undefined;
  try {
    rust = post(wasm.strict(op, args()));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    rustErr = (e as Error).message;
  }
  if (wantErr !== undefined || rustErr !== undefined) {
    if (wantErr !== rustErr) fail(`${label}: the TypeScript ${wantErr === undefined ? "gave a value" : `threw "${wantErr}"`}, the module ${rustErr === undefined ? "gave a value" : `threw "${rustErr}"`}`);
    return;
  }
  const d = diff(rust, want);
  if (d) fail(`${label}: ${d}`);
}

/** A Map of templates as the TypeScript and the module give them: entries in order, as plain objects */
const mapEntries = (v: unknown): unknown => (v instanceof Map ? [...v.entries()].map(([k, t]) => [k, { recs: t.recs, parent: t.parent }]) : v);

// ---- builtinTemplates and the named templates ---------------------------------------------------------------------

await both(1000, () => [], () => builtinTemplates(), "builtinTemplates", mapEntries);

const NAMED: [string, () => unknown][] = [
  ["symbolLibrary", () => symbolLibraryTemplate()],
  ["symbolDefinition", () => symbolDefinitionTemplate()],
  ["worksheetImage", () => worksheetImageTemplate()],
  ["recordFormat", () => recordFormatTemplate()],
  ["plugin", () => pluginTemplate()],
  ["viewport", () => viewportShell()],
  ["extrudeShell", () => extrudeShell()],
  ["light", () => lightTemplate()],
  ["fillMapping", () => fillMappingTemplate()],
  ["hatch", () => hatchTemplate()],
  ["lineType", () => lineTypeTemplate()],
  ["poly3dHead", () => poly3dHead()],
  ["meshShell", () => meshShell()],
  ["shaderFormatList", () => shaderFormatList()],
];
for (const [name, ts] of NAMED) await both(1001, () => [name], () => ts(), `template ${name}`);

// ---- the parametrised builders, on seeded arguments ----------------------------------------------------------------

for (let c = 0; c < N; c++) {
  const seed = 1000 + c;
  const args = (): [number, number, Uint8Array] => {
    const r = rng(seed);
    return [len(r), len(r), bytes(r, Math.floor(r() * 40))];
  };
  await both(1002, () => args(), (a) => {
    const [t, h, plan] = a as [number, number, Uint8Array];
    return wallShell(t, h, plan);
  }, `wallShell ${c}`);
}

function plainWallArgs(seed: number): unknown[] {
  const r = rng(seed);
  const plans = Array.from({ length: Math.floor(r() * 3) }, () => bytes(r, Math.floor(r() * 30)));
  const box = r() < 0.5 ? [num(r), num(r), num(r), num(r), num(r), num(r)] : undefined;
  return [
    { x: num(r), y: num(r) },
    { x: num(r), y: num(r) },
    num(r),
    num(r),
    num(r),
    plans,
    edges(r, 4),
    box,
  ];
}
for (let c = 0; c < N; c++) {
  const seed = 5000 + c;
  await both(1003, () => plainWallArgs(seed), (a) => {
    const [start, end, thickness, bottom, top, plans, es, box] = a as [{ x: number; y: number }, { x: number; y: number }, number, number, number, Uint8Array[], [[number, number, number], [number, number, number]][], number[] | undefined];
    return plainWall(start, end, thickness, bottom, top, plans, es, box as [number, number, number, number, number, number] | undefined);
  }, `plainWall ${c}`);
}

function layeredArgs(seed: number): unknown[] {
  const r = rng(seed);
  const plans = Array.from({ length: Math.floor(r() * 3) }, () => bytes(r, Math.floor(r() * 30)));
  const solids = Array.from({ length: Math.floor(r() * 4) }, () => ({ edges: edges(r, 5), attrs: attrsOf(r) }));
  return [{ x: num(r), y: num(r) }, { x: num(r), y: num(r) }, num(r), num(r), num(r), plans, solids];
}
for (let c = 0; c < N; c++) {
  const seed = 9000 + c;
  await both(1004, () => layeredArgs(seed), (a) => {
    const [start, end, thickness, bottom, top, plans, solids] = a as [{ x: number; y: number }, { x: number; y: number }, number, number, number, Uint8Array[], { edges: [[number, number, number], [number, number, number]][]; attrs: Partial<Record<string, number>> }[]];
    return layeredWall(start, end, thickness, bottom, top, plans, solids as never);
  }, `layeredWall ${c}`);
}

for (let c = 0; c < N; c++) {
  const seed = 13000 + c;
  await both(1005, () => [edges(rng(seed), 60)], (a) => edgesBody((a as [[[number, number, number], [number, number, number]][]])[0]), `edgesBody ${c}`);
}

/** a PNG-like image of seeded bytes, sometimes with its colour type set (PNG byte 25) */
function picture(r: () => number, n: number, png: boolean): Uint8Array {
  const b = bytes(r, n);
  if (png && n > 25 && r() < 0.5) b[25] = r() < 0.5 ? 4 : 6;
  return b;
}

function textureArgs(seed: number, color: boolean): unknown {
  const r = rng(seed);
  const png = r() < 0.7;
  const spec: Record<string, unknown> = {
    image: picture(r, Math.floor(r() * 80), png),
    mime: png ? "image/png" : "image/jpeg",
    width: r() < 0.8 ? Math.floor(r() * 3000) : num(r),
    height: r() < 0.8 ? Math.floor(r() * 3000) : num(r),
    size: num(r),
    color: [Math.floor(r() * 300) - 20, Math.floor(r() * 256), num(r)],
    previews: { large: picture(r, Math.floor(r() * 40), true), small: picture(r, Math.floor(r() * 40), true) },
  };
  if (!color && r() < 0.5) spec.mask = { image: picture(r, Math.floor(r() * 50), true), mime: r() < 0.5 ? "image/png" : "image/jpeg", width: Math.floor(r() * 2000), height: num(r) };
  if (color) return { size: num(r), color: spec.color, previews: spec.previews };
  return spec;
}
for (let c = 0; c < N; c++) {
  const seed = 17000 + c;
  await both(1006, () => [textureArgs(seed, false)], (a) => imageTexture((a as [never])[0]), `imageTexture ${c}`);
}
for (let c = 0; c < N; c++) {
  const seed = 21000 + c;
  await both(1007, () => [textureArgs(seed, true)], (a) => colorTexture((a as [never])[0]), `colorTexture ${c}`);
}

// whitePng on whole sizes (zero, one, the blocks of the stored data), and on sizes it must refuse
const PNG_SIZES: [number, number][] = [
  [0, 0],
  [0, 5],
  [5, 0],
  [1, 1],
  [2, 3],
  [256, 256],
  [64, 64],
  [300, 300],
  [1000, 40],
  [-1, 2],
  [2, -1],
  [NaN, 2],
  [2, NaN],
  [1.5, 2],
  [Infinity, 1],
  [100000, 100000],
];
for (const [w, h] of PNG_SIZES) await both(1008, () => [w, h], (a) => whitePng((a as number[])[0], (a as number[])[1]), `whitePng ${w}x${h}`);
for (let c = 0; c < N; c++) {
  const r = rng(25000 + c);
  const w = r() < 0.9 ? Math.floor(r() * 90) : num(r);
  const h = r() < 0.9 ? Math.floor(r() * 90) : num(r);
  await both(1008, () => [w, h], (a) => whitePng((a as number[])[0], (a as number[])[1]), `whitePng seeded ${c}`);
}

// newPreview: sizes whole and not, the PNG and JPEG codecs, the alpha colour types, roles
for (let c = 0; c < N; c++) {
  const seed = 29000 + c;
  const args = (): unknown[] => {
    const r = rng(seed);
    const png = r() < 0.7;
    const image = picture(r, Math.floor(r() * 60), png);
    const w = r() < 0.85 ? Math.floor(r() * 400) : num(r);
    const h = r() < 0.85 ? Math.floor(r() * 400) : num(r);
    const role = r() < 0.5 ? undefined : Math.floor(r() * 300) - 10;
    return [image, w, h, png ? "image/png" : "image/jpeg", role];
  };
  await both(1009, args, (a) => {
    const [image, w, h, mime, role] = a as [Uint8Array, number, number, "image/png" | "image/jpeg", number | undefined];
    return role === undefined ? newPreview(image, w, h, mime) : newPreview(image, w, h, mime, role);
  }, `newPreview ${c}`);
}
await both(1009, () => [new Uint8Array(0), 65536, 1, "image/png", 0], (a) => { const [i, w, h, m, r] = a as [Uint8Array, number, number, "image/png", number]; return newPreview(i, w, h, m, r); }, "newPreview over 65535");
await both(1009, () => [new Uint8Array(3), 0, 1, "image/png", 0], (a) => { const [i, w, h, m, r] = a as [Uint8Array, number, number, "image/png", number]; return newPreview(i, w, h, m, r); }, "newPreview zero width");

// writeAttrs: records of their own bytes (shorter ones refused), every attribute with specials
for (let c = 0; c < N; c++) {
  const seed = 33000 + c;
  const args = (): unknown[] => {
    const r = rng(seed);
    const n = r() < 0.1 ? Math.floor(r() * 0x68) : 0x68 + Math.floor(r() * 0x100);
    return [bytes(r, n), attrsOf(r)];
  };
  await both(1010, args, (a) => {
    const [d, attrs] = a as [Uint8Array, Parameters<typeof writeAttrs>[1]];
    writeAttrs(d, attrs);
    return d;
  }, `writeAttrs ${c}`);
}

// ---- timings ------------------------------------------------------------------------------------------------------

function time(label: string, reps: number, f: () => unknown): number {
  f();
  const t = performance.now();
  for (let i = 0; i < reps; i++) f();
  const per = (performance.now() - t) / reps;
  console.log(`${label}: ${per.toFixed(4)} ms per call`);
  return per;
}
console.log(`${compared} comparisons, ${handed} handed to the TypeScript, ${failures} failures, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
for (const s of shown) console.log(`FAIL ${s}`);
if (failures) process.exit(1);

await ready();
const REPS = 2000;
const tsMs = time("builtinTemplates, TypeScript", REPS, () => builtinTemplates());
const rustMs = time("builtinTemplates, module (copy in and out)", REPS, () => wasm.strict(1000, []));
console.log(`builtinTemplates: the TypeScript ${tsMs.toFixed(4)} ms, the module ${rustMs.toFixed(4)} ms`);
console.log("ok");
