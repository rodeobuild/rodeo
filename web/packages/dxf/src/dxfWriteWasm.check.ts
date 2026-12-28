// Checks the DXF writer's small pieces in dxf.wasm (rust/src/write_probe.rs, write_text.rs, write_geom.rs) against
// the TypeScript (write.ts, dxfModern.ts, dxfBlocks.ts, dxf3d.ts, dxfHatch.ts): the same value to the bit (numbers by
// Object.is, strings, objects with their keys in order), on made-up inputs from a seeded generator, every DXF version,
// and the cases each branch reads (control characters, forbidden names, escapes, unpaired surrogates, cuts in the
// rings, repeated corners, NaN, infinities, ties at the rounding digit). A trap is a failure. An input the module hands
// to the TypeScript (an unpaired surrogate in a name) is counted, not compared. Run from web/:
//   npx tsx packages/dxf/src/dxfWriteWasm.check.ts </dev/null
// DXF_WRITE_ROUNDS multiplies the made-up cases (default 1). Ends with the time of the two triangle probes on a big piece.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Attributes, BBox, FillMapping, GradientStop, Pt, Shape } from "@rodeo.build/vwx/types";
import { preciseNum } from "./dxfBlocks.ts";
import { polyMeshOf, rgbOf, xyBoundsOf } from "./dxf3d.ts";
import { dxfGradientOf, fillLoops, patternLineOf, roundRectLoop, smoothSpline, solidFill } from "./dxfHatch.ts";
import { Handles, ellipseFrame, encodeChar, escapesText, fitText } from "./dxfModern.ts";
import { aciOf, DXF_VERSIONS, dxfString, mtextText, normDeg, num, patternName, symbolName, uniqueName, weightOf } from "./write.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));
check(wasm.inUse(), "dxf.wasm is loaded for the writer's checks");

let failures = 0;
const counts: Record<string, { cases: number; handed: number; bad: number }> = {};
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const ROUNDS = Math.max(1, Number(process.env.DXF_WRITE_ROUNDS ?? 1));

// a seeded generator, so a failure repeats
let seed = 20261211;
function rand(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

/** Compares the module's result with the TypeScript's, counting hand-offs; returns the failure text or "". */
/** Whether a value holds a string with an unpaired surrogate (which the module is never handed: the TypeScript reads it). */
function hasLone(v: unknown): boolean {
  if (typeof v === "string") return /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(v);
  if (Array.isArray(v)) return v.some(hasLone);
  if (v !== null && typeof v === "object" && !ArrayBuffer.isView(v)) return Object.values(v).some(hasLone);
  return false;
}

/** Waits until the module is in use again (a trap restarts it in the background). */
async function settle(): Promise<void> {
  for (let i = 0; i < 500 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 10));
}

const show = (args: unknown[]): string => JSON.stringify(args, (_, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v)).slice(0, 300);

/** Compares the module's result with the TypeScript's; a hand-off is counted, a trap or a difference fails. */
async function compare(op: string, args: unknown[], ts: () => unknown): Promise<void> {
  const c = (counts[op] ??= { cases: 0, handed: 0, bad: 0 });
  c.cases++;
  if (hasLone(args)) {
    c.handed++;
    return;
  }
  let rust: unknown;
  try {
    rust = wasm.strict(Number(op), args);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      c.handed++;
      return;
    }
    c.bad++;
    if (c.bad <= 3) console.log(`   op ${op} ${show(args)}: ${String(e).slice(0, 160)}`);
    await settle();
    return;
  }
  const d = differ(rust, ts());
  if (d) {
    c.bad++;
    if (c.bad <= 3) console.log(`   op ${op} ${show(args)}: ${d}`);
  }
}

// ---- made-up numbers
const NUMBERS: number[] = [0, -0, 1, -1, 0.5, -0.5, 2.5, 1e21, -1e21, 1e-7, 9.9999995e-7, 1e-12, 5e-13, 1e-13, 9.99e-13, NaN, Infinity, -Infinity, 1e22, 1e23, 1e-21,
  123456789012345.67, 0.1 + 0.2, 1 / 3, 2 / 3, 1e15 + 0.5, 1.0000000000000005, 999999999999999.9, 0.000001, 12.3456785, 1e300, 5e-324, 1.7976931348623157e308,
  0.0000005, 0.0000015, 2.0000005, 1.5, 1e-6 * 3, 100, 360, -360, 720.5, -45.25, 1234.5678901234567, 0.30000000000000004, 1e16, 1e16 + 2, 4.35, 0.15];
function randomNumber(): number {
  switch (int(6)) {
    case 0:
      return pick(NUMBERS);
    case 1:
      return (rand() < 0.5 ? -1 : 1) * rand() * 10 ** (int(40) - 20);
    case 2:
      return Math.round(rand() * 2000000) / 1000000 + (int(2) ? 0.0000005 : 0);
    case 3:
      return int(3000) - 1500 + (int(2) ? 0.5 : 0);
    case 4:
      return (rand() < 0.5 ? -1 : 1) * 10 ** int(25) * (1 + (rand() < 0.5 ? 1 : -1) * 2 ** -52 * int(4));
    default:
      return (rand() - 0.5) * 2000;
  }
}

// ---- made-up strings
const CHARS = ["a", "z", "A", "Z", "0", "9", " ", "_", "-", "$", "\\", "{", "}", "\"", "<", ">", "/", ":", ";", "?", "*", "|", "=", "`", "\t", "\n", "\r", "\u0000", "\u001f", "\u007f",
  "é", "Ω", "中", "😀", " ", " ", "ß", "İ", "Σ", "ÿ"];
const LONE = "\ud800";
function randomText(max: number, lone = false): string {
  const n = int(max + 1);
  let s = "";
  for (let i = 0; i < n; i++) s += pick(CHARS);
  if (lone && int(4) === 0) s += LONE;
  return s;
}
const NAMES = ["Layer", "LAYER", "layer", "0", "Walls", "walls_2", "A/B", "x:y", "é", "Wall (ext)", "a".repeat(40), "b".repeat(300), "", "Dim-1", "Dim_1", "Dim_2", "sym\\bol", "ok"];
function randomName(): string {
  return int(3) === 0 ? pick(NAMES) : randomText(12, true) + (int(3) === 0 ? pick(NAMES) : "");
}

const VERSIONS = [...DXF_VERSIONS];
const MODERN = VERSIONS.filter((v) => v !== "r12") as Exclude<(typeof VERSIONS)[number], "r12">[];

for (let round = 0; round < ROUNDS; round++) {
  // numbers
  for (let i = 0; i < 400; i++) {
    const v = randomNumber();
    await compare("100", [v], () => num(v));
    await compare("101", [v], () => preciseNum(v));
    await compare("103", [v], () => normDeg(v));
    await compare("105", [Math.abs(v) * 10], () => weightOf(Math.abs(v) * 10));
  }
  for (const v of NUMBERS) {
    await compare("100", [v], () => num(v));
    await compare("101", [v], () => preciseNum(v));
    await compare("103", [v], () => normDeg(v));
    await compare("105", [v], () => weightOf(v));
  }
  for (let i = 0; i < 300; i++) {
    const r = rand() < 0.5 ? int(0x1000000) : pick([0, 0xffffff, 7, 0xff, 0x00ff00, 0xffff00, 0x808080, 1.5, -1, NaN, 0x1000000, 0x123456]);
    await compare("104", [r], () => aciOf(r));
  }
  // strings
  for (let i = 0; i < 300; i++) {
    const s = randomText(300, true);
    await compare("102", [s], () => dxfString(s));
    const version = pick(VERSIONS);
    await compare("108", [s, version], () => mtextText(s, version));
    await compare("111", [s, version], () => fitText(s, version));
    await compare("110", [version], () => escapesText(version));
    const raw = randomText(260, true);
    const n = pick([0, 1, 2, 3, 3.5, -1, NaN, 1e21, 12]);
    await compare("107", [raw, n], () => patternName(raw, n));
  }
  for (const version of MODERN) {
    for (let i = 0; i < 200; i++) {
      const ch = [...randomText(4)][0] ?? "a";
      await compare("109", [ch, version], () => encodeChar(ch, version));
    }
  }
  // names in a file: R12 (null) and each version after it
  for (let i = 0; i < 300; i++) {
    const raws = Array.from({ length: 1 + int(8) }, () => randomName());
    const taken0 = int(2) ? ["0"] : ["0", "layer", "walls_2", "DIM"];
    const version = int(3) === 0 ? null : pick(MODERN);
    await compare("106", [raws, version, taken0], () => {
      const taken = new Set(taken0);
      const ctx = version === null ? null : { version, handles: new Handles(), owner: "", clearLayers: false };
      return raws.map((raw) => symbolName(raw, taken, ctx));
    });
  }
  // the R12 rule on its own, as the writer's uniqueName
  for (let i = 0; i < 100; i++) {
    const raws = Array.from({ length: 1 + int(6) }, () => randomName());
    await compare("106", [raws, null, ["0"]], () => {
      const taken = new Set(["0"]);
      return raws.map((raw) => uniqueName(raw, taken));
    });
  }
  // handles
  for (const n of [0, 1, 2, 17, 300]) {
    await compare("112", [n], () => {
      const h = new Handles();
      const handles = Array.from({ length: n }, () => h.next());
      return { handles, seed: h.seed() };
    });
  }
  // ellipse frames
  for (let i = 0; i < 300; i++) {
    const rx = pick([1, 2, 5, 0.5, 0, -3, NaN]) * (rand() < 0.5 ? 1 : randomNumber());
    const ry = rand() < 0.3 ? rx : pick([1, 3, 0.25, -2, 0]) * (rand() < 0.5 ? 1 : randomNumber());
    const a0 = pick([0, 45, -90, 720, 359.9, -720, 1e3, NaN]) + (int(2) ? randomNumber() : 0);
    const sweep = pick([0, 90, -90, 360, -360, 180, 720, -45.5, 1e-9]) + (int(2) ? randomNumber() / 1000 : 0);
    const full = rand() < 0.3;
    await compare("113", [rx, ry, a0, sweep, full], () => ellipseFrame(rx, ry, a0, sweep, full));
  }
  // colours
  for (const css of ["#aabbcc", "#AABBCCDD", "#aabbc", "#12345g", "abc", "", "#ffffff", "#000000", "é#aabbcc", "x#ffffff", "#FFFFFF"]) await compare("114", [css], () => rgbOf(css));
  for (let i = 0; i < 200; i++) {
    const css = "#" + Array.from({ length: 6 }, () => "0123456789abcdefABCDEF"[int(22)]).join("") + (int(3) === 0 ? "zz" : "");
    await compare("114", [css], () => rgbOf(css));
  }
  // triangles: corners from a small grid so that they repeat, with -0 and 0 and NaN
  const CORNERS = [0, -0, 1, 2, 2.5, -1, NaN, Infinity, 1e-30];
  for (let i = 0; i < 200; i++) {
    const triangles = Array.from({ length: 9 * int(12) }, () => (rand() < 0.5 ? pick(CORNERS) : int(4) - 1));
    const f = new Float32Array(triangles);
    await compare("115", [f], () => xyBoundsOf(f));
    await compare("116", [f], () => polyMeshOf(f));
  }
  await compare("115", [new Float32Array([1, 2])], () => xyBoundsOf(new Float32Array([1, 2])));
  // solid fills
  for (let i = 0; i < 300; i++) {
    const fillBack = int(200) + 1;
    const fillFore = fillBack + 1 + int(50);
    const attrs = {
      fillPattern: pick([0, 1, 2, 3, 4, 5, 10, 63, 255, -1, -5, 1.5, NaN, 2]),
      fillOpacity: pick([0, 1, 0.5, -1, NaN, 100]),
      fillBack,
      fillFore,
    };
    const css = (): string => `#${int(0x1000000).toString(16).padStart(6, "0")}`;
    const colours = new Map<number, string>([[fillBack, css()], [fillFore, css()]]);
    const doc = { color: (index: number): string => colours.get(index) ?? "#000000" };
    const back = colours.get(fillBack)!;
    const fore = colours.get(fillFore)!;
    await compare("117", [attrs, back, fore], () => solidFill(doc, attrs as Attributes));
  }
  // rounded rectangles
  for (let i = 0; i < 300; i++) {
    const n = pick([4, 4, 4, 3, 5]);
    const corners = Array.from({ length: n }, (): Pt => ({ x: int(10) - 3, y: int(10) - 3 }));
    const rx = pick([1, 2, 0, -1, NaN, 0.5]) + (int(3) === 0 ? 1e-12 : 0);
    const ry = int(3) === 0 ? rx * (1 + 1e-10) : pick([1, 2, 0, rx]);
    await compare("118", [corners, rx, ry], () => roundRectLoop(corners, rx, ry));
  }
  // closed shapes: loops, cuts, holes, arcs
  for (let i = 0; i < 400; i++) {
    const kind = pick(["rect", "polygon", "polyline", "arc", "line", "text"]);
    const shape: Record<string, unknown> = { kind, closed: rand() < 0.8 };
    if (kind === "arc") {
      shape.center = { x: int(5), y: int(5) };
      shape.rx = pick([2, 2, 3, -2, 0, NaN]);
      shape.ry = pick([2, 3, 2.0000001, -2]);
      if (int(4)) shape.sweepAngle = pick([360, -360, 180, 720, 359, undefined]);
      if (int(5) === 0) delete shape.center;
    } else {
      const n = int(12);
      shape.points = Array.from({ length: n }, () => ({ x: int(4), y: int(4) }));
      if (int(3) === 0 && n > 0) {
        // a cut out to a hole and back along the same edge
        const pts = shape.points as Pt[];
        pts.push(pts[0], { x: int(4), y: int(4) }, ...pts.slice(0, 1));
      }
      if ((kind === "polygon" || kind === "polyline" || kind === "rect") && int(4) === 0) {
        shape.roundRect = { corners: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }], rx: pick([1, 2, 0, 0.5]), ry: pick([1, 2, 0.5]) };
      }
    }
    await compare("119", [shape], () => fillLoops(shape as unknown as Shape));
  }
  // smooth open polylines
  for (let i = 0; i < 300; i++) {
    const n = int(9);
    const kinds = ["corner", "bezier", "cubic", "arc", "through", "weird"] as const;
    const shape = {
      kind: pick(["polyline", "polyline", "polyline", "rect"]),
      closed: rand() < 0.2,
      vertices: Array.from({ length: n }, (_, k) => ({
        p: { x: int(8) + (k % 3) * 0.25, y: int(8) },
        kind: k > 0 && k < n - 1 && int(4) ? pick(["bezier", "cubic", "cubic"]) : pick(kinds),
        radius: 0,
      })),
    };
    await compare("120", [shape], () => smoothSpline(shape as unknown as Shape));
  }
  // hatch families and gradients
  for (let i = 0; i < 300; i++) {
    const period = pick([1, 2, 3.5, 0, 1e-9, NaN]) * (int(2) ? 1 : 2);
    const family = {
      color: int(256),
      weight: int(50),
      base: { x: randomNumber(), y: randomNumber() },
      offset: { x: pick([0, 1, -1, 0.5]), y: pick([1, 2, 0]) },
      dir: { x: pick([1, 0, -1, 0.6, -0.6, 0]), y: pick([0, 1, -1, 0.8, 0]) },
      period,
      on: pick([0, 0.5, 1, 2, period, period / 2, -1]),
    };
    await compare("121", [family], () => patternLineOf(family));
  }
  for (let i = 0; i < 300; i++) {
    const n = int(6);
    const stops = Array.from({ length: n }, () => ({ at: pick([0, 0.5, 1, 0.5, 0.25, NaN, 2]) + (int(3) ? 0 : randomNumber() / 1000), color: `#${int(0xffffff).toString(16).padStart(6, "0")}`, mid: int(9) }));
    const map: FillMapping | undefined = int(4) === 0 ? undefined : { origin: { x: int(5), y: int(5) }, u: { x: int(9) - 4, y: int(9) - 4 }, v: { x: 0, y: 1 }, shape: pick([0, 1, 2]) };
    const b: BBox = { x0: pick([0, -1, 2]), y0: 0, x1: pick([4, 10, -2]), y1: pick([4, 1]) };
    await compare("122", [stops, map, b], () => dxfGradientOf(stops as unknown as GradientStop[], map, b));
  }
}

for (const op of Object.keys(counts).sort()) {
  const c = counts[op];
  check(c.bad === 0, `op ${op}: ${c.cases} cases, ${c.handed} handed to the TypeScript, ${c.bad} differ`);
}

// the two triangle probes on a big piece, timed: the same answers, and both times
{
  const n = 1_000_000;
  const big = new Float32Array(n * 9);
  for (let i = 0; i < big.length; i++) big[i] = (i * 37) % 1001 / 7;
  const time = (f: () => unknown): number => {
    f();
    const t = performance.now();
    f();
    return performance.now() - t;
  };
  const tsBounds = time(() => xyBoundsOf(big));
  const wasmBounds = time(() => wasm.strict(115, [big]));
  check(!differ(wasm.strict(115, [big]), xyBoundsOf(big)), `xyBoundsOf of a million triangles: TS ${tsBounds.toFixed(1)} ms, wasm ${wasmBounds.toFixed(1)} ms`);
  const tsMesh = time(() => polyMeshOf(big));
  const wasmMesh = time(() => wasm.strict(116, [big]));
  check(!differ(wasm.strict(116, [big]), polyMeshOf(big)), `polyMeshOf of a million triangles: TS ${tsMesh.toFixed(0)} ms, wasm ${wasmMesh.toFixed(0)} ms`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all dxfWriteWasm checks pass");
