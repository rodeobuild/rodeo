// Checks the DXF writer's entities in dxf.wasm (rust/src/write_entities.rs, write_dims.rs, write_entity_probe.rs, probes 123
// to 147) against the TypeScript (write.ts's entity writers, dxfDimension.ts, dxfLights.ts), to the bit: every entity's text
// and its handle counter, the layout and pairs of each dimension, the LIGHT's fields and pairs, the inks. The inputs are
// made-up ones from a seeded generator (every shape kind, degenerate and odd numbers, text with every alignment and
// special, hatches with holes, patterns and gradients, meshes of 0, 1 and many faces, inserts, viewports, dimensions and
// lights) and the entities of every public Vectorworks sample (DXF_ENTITY_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; DXF_ENTITY_STRIDE widens or shortens the run), each in every
// DXF version. A trap or any difference is a failure; an input the module hands to the TypeScript is counted. Ends with the
// time of the entities of the largest sample and of 100,000 mixed made-up shapes, module against TypeScript, warm.
// Run from web/ (after `npx tsx scripts/rust.ts build dxf`):
//   npx tsx packages/dxf/src/dxfEntitiesWasm.check.ts </dev/null
// DXF_ENTITY_ROUNDS multiplies the made-up cases (default 1).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import { textBaselines } from "@rodeo.build/vwx/geometry";
import type { BBox, Pt, Shape, Light3D } from "@rodeo.build/vwx/types";
import * as W from "./write.ts";
import { anyDimensionLayout, dimensionPairs } from "./dxfDimension.ts";
import { dxfLightOf, lightPairs } from "./dxfLights.ts";
import { Handles } from "./dxfModern.ts";
import { polyMeshOf } from "./dxf3d.ts";
import { gatherDxf } from "./dxfGather.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));
check(wasm.inUse(), "dxf.wasm is loaded for the entity checks");

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const ROUNDS = Math.max(1, Number(process.env.DXF_ENTITY_ROUNDS ?? 1));
const STRIDE = Math.max(1, Number(process.env.DXF_ENTITY_STRIDE ?? 1));
const SAMPLES = process.env.DXF_ENTITY_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");

// a seeded generator, so a failure repeats
let seed = 20261214;
function rand(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

const counts: Record<string, { cases: number; handed: number; bad: number }> = {};

/** Whether a value holds a string with an unpaired surrogate (which the module is never handed: the TypeScript writes it). */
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
async function compare(op: number, args: unknown[], ts: () => unknown): Promise<void> {
  const c = (counts[op] ??= { cases: 0, handed: 0, bad: 0 });
  c.cases++;
  if (hasLone(args)) {
    c.handed++;
    return;
  }
  let rust: unknown;
  try {
    rust = wasm.strict(op, args);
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
  // a TypeScript that throws must be matched by a hand-off (the module can't throw its own error)
  let expected: unknown;
  try {
    expected = ts();
  } catch (e) {
    c.bad++;
    if (c.bad <= 3) console.log(`   op ${op} ${show(args)}: the TypeScript throws ${String(e).slice(0, 120)} and the module returns a value`);
    return;
  }
  const d = differ(rust, expected);
  if (d) {
    c.bad++;
    if (c.bad <= 3) console.log(`   op ${op} ${show(args)}: ${d}`);
  }
}

// ---- the writer's state, as the module is given it and the TypeScript builds it

type State = { version: string | null; handle: number; owner: string; pen: { rgb: number; mils: number | null; opacity?: number } | null; paper: boolean; clearLayers?: boolean };

/** The Writer a state describes (R12 has no context), and its handles. */
function mk(st: State): { w: W.Writer; h: Handles | null } {
  let ctx: W.Ctx | null = null;
  let h: Handles | null = null;
  if (st.version !== null) {
    h = new Handles();
    for (let i = 0; i < st.handle; i++) h.next();
    ctx = { version: st.version as W.Ctx["version"], handles: h, owner: st.owner, clearLayers: st.clearLayers ?? false };
  }
  const w = new W.Writer(ctx, st.paper);
  w.pen = st.pen ? { rgb: st.pen.rgb, mils: st.pen.mils, opacity: st.pen.opacity } : null;
  return { w, h };
}

/** The probe's result from a TypeScript writer: its text, the handle counter after it (0 for R12) and what the writer returned. */
function result(w: W.Writer, h: Handles | null, ret: unknown): unknown {
  return { text: w.parts().join(""), handle: h ? parseInt(h.seed(), 16) - 1 : 0, ret };
}

const VERSIONS: (string | null)[] = [null, "2000", "2004", "2007", "2010", "2013", "2018"];

function randState(): State {
  return {
    version: pick(VERSIONS),
    handle: pick([0, 1, 7, 255, int(5000)]),
    clearLayers: int(3) === 0,
    owner: pick(["1F", "A0", "7", "FFFF", "2"]),
    pen: int(3) === 0 ? null : { rgb: pick([0, 0xffffff, 0x123456, int(0x1000000), 0xff0000]), mils: pick([null, null, 0, 5, 13, 25, 100, 211, 1000]), opacity: pick([undefined, 100, 0, 3, 30, 33.3, 40, 99.9, 150, NaN]) },
    paper: int(4) === 0,
  };
}

// ---- made-up values

const NUMS = [0, -0, 1, -1, 0.5, -0.5, 2.5, 1e21, -1e21, 1e-7, 9.9999995e-7, 1e-12, 5e-13, 1e-13, NaN, Infinity, -Infinity, 1e22, 1234.5678, 360, -360, 90, 180, 270, 45, 450, 1e-9, 3.0000005, 0.125];
const num = (): number => (int(3) === 0 ? pick(NUMS) : (rand() - 0.5) * pick([10, 1000, 1e6]));
const pt = (): Pt => ({ x: num(), y: num() });
const pts = (max: number): Pt[] => Array.from({ length: int(max + 1) }, pt);

const TEXTS = [
  "Hello",
  "line one\nline two",
  "a\\Pb",
  "{x} \\{y\\}",
  "100%%d %%c",
  "^I ^J",
  "é ü 漢字",
  "😀",
  "tab\there",
  "",
  "a\rb\r\nc",
  "\\\\ back",
  "'quotes\" <&>'",
  "x".repeat(300),
  "y".repeat(254) + "😀",
  "z".repeat(255) + "é",
  "p\u0001\u007f",
  "lone \ud800 surrogate", // handed to the TypeScript (counted, not compared)
  // a long several-line text: its MTEXT body is cut into pieces of 250 units, here through a surrogate pair
  "x".repeat(120) + "\n" + "y".repeat(124) + "😀" + "\n" + "z{}\\",
];
const LAYERS = ["0", "Walls", "A/B", "", "é", "x".repeat(40), "Wall (ext)", "sym\\bol", "Layer:1"];
const LTYPES: (string | null)[] = [null, null, "DASHED", "CONT", "a:b"];

function randShape(): Shape {
  const k = int(10);
  const bbox = (): BBox => ({ x0: num(), y0: num(), x1: num(), y1: num() });
  switch (k) {
    case 0:
      return { kind: "locus", points: pts(2) } as unknown as Shape;
    case 1:
      return { kind: "line", points: pts(3) } as unknown as Shape;
    case 2:
      return { kind: "rect", points: pts(4), closed: pick([true, false]) } as unknown as Shape;
    case 3: {
      const s: Record<string, unknown> = { kind: "polygon", points: pts(5), closed: pick([true, false]) };
      if (int(2)) s.roundRect = { corners: Array.from({ length: 4 }, pt), rx: pick([0, 1, 2.5, -1, NaN]), ry: pick([0, 1, 2.5, 1e9]) };
      return s as unknown as Shape;
    }
    case 4: {
      const p = pts(6);
      const s: Record<string, unknown> = { kind: "polyline", points: p, closed: pick([true, false]) };
      if (int(2)) s.vertices = p.map((q) => ({ p: q, kind: pick(["corner", "bezier", "cubic", "arc", "through"]), radius: num() }));
      return s as unknown as Shape;
    }
    case 5: {
      const rx = pick([3, 3, 0, 1e-9, 5, NaN, -4]);
      const ry = pick([3, rx, 2, 0, 7]);
      return {
        kind: "arc",
        center: pt(),
        rx,
        ry,
        startAngle: pick([0, 30, -90, 270, 720, NaN, -0]),
        sweepAngle: pick([90, -90, 360, -360, 450, 0, 1e-9, 180, NaN]),
      } as unknown as Shape;
    }
    case 6:
    case 7: {
      const s: Record<string, unknown> = { kind: "text", anchor: pt(), text: pick(TEXTS), bbox: bbox() };
      if (int(4) !== 0) {
        s.textSize = pick([1, 2.5, 10, 0.5, 0, -1, NaN, 3.3]);
        s.textAngle = pick([0, 30, 90, -45, 180]);
        s.hAlign = pick([1, 2, 3]);
        s.vAlign = pick([1, 2, 3, 4, 5]);
      }
      return s as unknown as Shape;
    }
    case 8:
      return { kind: "text", text: pick(TEXTS), bbox: undefined, anchor: undefined } as unknown as Shape;
    default:
      return { kind: "other", points: pts(2) } as unknown as Shape;
  }
}

function randTriangles(): Float32Array {
  const n = pick([0, 1, 2, 3, 12, 40]);
  const t = new Float32Array(9 * n + pick([0, 0, 4]));
  const corners = [0, 1, -0, 2.5, 1e10, NaN];
  for (let i = 0; i < t.length; i++) t[i] = int(3) === 0 ? pick(corners) : Math.floor(rand() * 4) / 2;
  return t;
}

function randLoops(): unknown[] {
  const n = int(4);
  return Array.from({ length: n }, () => ({
    points: pts(5),
    bulges: Array.from({ length: int(6) }, () => pick([0, 0.5, -1, NaN, 0.414])),
    outer: int(2) === 0,
  }));
}

function randLight(): Light3D {
  return {
    id: "L",
    objectId: "O",
    layerId: "Y",
    classIndex: 0,
    name: pick([undefined, "", "Key light", "a".repeat(40)]),
    kind: pick(["point", "directional", "spot"]),
    on: int(2) === 0,
    position: [num(), num(), num()],
    direction: pick([[0, 0, -1], [0, 0, 0], [1, 2, 3], [NaN, 0, 1], [1e-9, 0, 0]]),
    own: { position: [0, 0, 0], direction: [0, 0, -1] },
    color: pick(["#a1b2c3", "#ABCDEF", "red", "#abcdef0", "", "#12345g", "rgb(1,2,3)"]),
    brightness: pick([1, 0.5, 0, -1, 10, 11, 0.0001, NaN]),
    spread: pick([0.5, 1, 0, 2]),
    beam: pick([0.3, 0.1, 1, 0]),
    placedBy: "drawing",
  } as unknown as Light3D;
}

function randFacts(): unknown {
  switch (int(4)) {
    case 0:
      return { a: pt(), b: pt(), u: pick([{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 0.6, y: 0.8 }, { x: 0, y: 0 }, { x: -1, y: 0.0001 }]), offset: num() };
    case 1:
      return { kind: "angular", a: pt(), b: pt(), vertex: pt(), arc: pt() };
    case 2:
      return { kind: "radial", a: pt(), b: pt(), diameter: int(2) === 0 };
    default:
      return { kind: "ordinate", origin: pt(), feature: pt(), leader: pt(), xType: int(2) === 0, measurement: num() };
  }
}

function randGradient(): unknown {
  return {
    name: pick(["LINEAR", "SPHERICAL"]),
    angle: pick([0, 1.5, -2, NaN]),
    colour1: { color: pick(["#112233", "#ffffff", "nope", "#abcdef"]), at: 0, mid: 0 },
    colour2: { color: pick(["#000000", "#00ff00", ""]), at: 1, mid: 0 },
    dropped: 0,
  };
}

function randPattern(): unknown {
  return { angle: pick([0, 45, -30, 270]), base: pt(), offset: pt(), dashes: pick([[], [1, -0.5], [0.25, -0.1, 2]]) };
}

// ---- the made-up cases, one probe at a time

async function madeUpCases(): Promise<void> {
  const n = 250 * ROUNDS;
  for (let i = 0; i < n; i++) {
    const st = randState();
    const layer = pick(LAYERS);
    const ltype = pick(LTYPES);
    const shape = randShape();

    await compare(123, [shape, layer, ltype, st], () => {
      const { w, h } = mk(st);
      const ret = W.emit(w, shape, layer, ltype);
      return result(w, h, ret);
    });

    const list = pts(4);
    const closed = int(2) === 0;
    const bulges: number[] | null = int(2) ? null : Array.from({ length: int(5) }, () => pick([0, 0.5, NaN, -1]));
    await compare(124, [list, closed, layer, ltype, bulges, st], () => {
      const { w, h } = mk(st);
      return result(w, h, W.polyline(w, list, closed, layer, ltype, bulges ?? undefined));
    });

    const sp = { control: pts(5), degree: pick([1, 2, 3, NaN]), knots: Array.from({ length: int(6) }, () => num()) };
    await compare(125, [sp, layer, ltype, st], () => {
      const { w, h } = mk(st);
      W.spline(w, sp, layer, ltype);
      return result(w, h, true);
    });

    await compare(126, [shape, layer, ltype, st], () => {
      const { w, h } = mk(st);
      return result(w, h, W.arc(w, shape, layer, ltype));
    });

    await compare(127, [shape, layer, st], () => {
      const { w, h } = mk(st);
      return result(w, h, W.text(w, shape, layer));
    });

    // a text with several lines and an anchor is one MTEXT from 2000 on
    const laidShape = { kind: "text", anchor: pt(), text: pick(TEXTS), textSize: pick([1, 2.5, 10]), textAngle: pick([0, 30]), hAlign: pick([1, 2, 3]), vAlign: pick([1, 2, 3, 4]) } as unknown as Shape;
    const laid = textBaselines(laidShape);
    // the TypeScript's mtext is only ever called on a file after R12
    if (laid && st.version !== null) {
      await compare(128, [laidShape, layer, st], () => {
        const { w, h } = mk(st);
        return result(w, h, W.mtext(w, laidShape, laid, layer));
      });
    }

    const at = pt();
    const value = pick(TEXTS);
    const size = pick([2.5, 10, 0, NaN, 0.1]);
    const angle = pick([0, 30, NaN]);
    const just = pick([0, 1, 2]);
    await compare(129, [layer, at, size, value, angle, just, st], () => {
      const { w, h } = mk(st);
      W.textEntity(w, layer, at, size, value, angle, just);
      return result(w, h, null);
    });

    const loops = randLoops() as { points: Pt[]; bulges: number[]; outer: boolean }[];
    await compare(130, [loops, layer, st], () => {
      const { w, h } = mk(st);
      W.hatch(w, loops, layer);
      return result(w, h, null);
    });
    await compare(131, [loops, st], () => {
      const { w, h } = mk(st);
      W.boundary(w, loops);
      return result(w, h, null);
    });
    const line = randPattern() as { angle: number; base: Pt; offset: Pt; dashes: number[] };
    const name = pick(["ANSI31", "Brick", "a b", "x".repeat(60)]);
    await compare(132, [loops, layer, name, line, st], () => {
      const { w, h } = mk(st);
      W.patternHatch(w, loops, layer, name, line);
      return result(w, h, null);
    });
    const grad = randGradient() as Parameters<typeof W.gradientHatch>[3];
    await compare(133, [loops, layer, grad, st], () => {
      const { w, h } = mk(st);
      W.gradientHatch(w, loops, layer, grad);
      return result(w, h, null);
    });

    const tris = randTriangles();
    await compare(134, [tris, layer, st], () => {
      const { w, h } = mk(st);
      W.meshEntity(w, polyMeshOf(tris), layer);
      return result(w, h, null);
    });
    const leaf = { className: "Wall", color: pick(["#33aa66", "#000000", "no"]), opacity: pick([1, 0, 0.3, 0.4, 0.333, NaN]), triangles: tris };
    await compare(135, [leaf, layer, st], () => {
      const { w, h } = mk(st);
      W.mesh3d(w, leaf, layer);
      return result(w, h, null);
    });

    const block = pick(["Door", "A B", "x".repeat(50), ""]);
    const ins = { x: num(), y: num(), sx: pick([1, -1, 0, 2.5]), sy: pick([1, 0.5, NaN]), rot: pick([0, 90, -45, 360]) };
    await compare(136, [block, layer, ins, st], () => {
      const { w, h } = mk(st);
      W.insert(w, block, layer, ins);
      return result(w, h, null);
    });
    const ins3 = {
      at: { x: num(), y: num(), z: num() },
      ext: pick([{ x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 0 }, { x: 0.6, y: 0, z: 0.8 }]),
      sx: 1,
      sy: pick([1, 2]),
      sz: pick([1, -1, 0.25]),
      rot: pick([0, 33.3]),
    };
    await compare(137, [block, layer, ins3, st], () => {
      const { w, h } = mk(st);
      W.insert3(w, block, layer, ins3);
      return result(w, h, null);
    });
    const spec: W.ViewportSpec = {
      id: pick([1, 2, 3]),
      centre: pt(),
      width: num(),
      height: num(),
      at: pt(),
      twist: pick([0, 30, -45.123456789, NaN]),
      viewHeight: pick([0, 100, 1e6, NaN]),
      frozen: Array.from({ length: int(3) }, () => pick(["1A", "2B", "FF"])),
    };
    await compare(138, [spec, st], () => {
      const { w, h } = mk(st);
      W.viewportEntity(w, spec);
      return result(w, h, null);
    });

    // dimensions: the layout from the facts, then its pairs and its entity
    const facts = randFacts();
    const dtext = int(2) === 0 ? null : pt();
    await compare(140, [facts, dtext], () => anyDimensionLayout(facts as never, dtext));
    const layout = anyDimensionLayout(facts as never, dtext);
    const dblock = pick(["*D1", "*D12", "x"]);
    const modern = st.version !== null;
    await compare(141, [layout, dblock, modern], () => dimensionPairs(layout, dblock, modern).map(([c, v]) => [c, v]));
    await compare(139, [layer, dblock, layout, st], () => {
      const { w, h } = mk(st);
      W.dimensionEntity(w, layer, dblock, layout);
      return result(w, h, null);
    });

    const light = randLight();
    await compare(142, [light], () => dxfLightOf(light));
    const fields = dxfLightOf(light);
    const index = int(256);
    await compare(143, [fields, index], () => lightPairs(fields, index));

    const ink = { rgb: pick([0, 0xffffff, 0x123456, int(0x1000000)]), mils: pick([null, 0, 5, 25, 211, NaN]) };
    await compare(144, [ink, st], () => {
      const { w, h } = mk(st);
      W.inkPairs(w, ink as W.Ink);
      return result(w, h, null);
    });
    const layerInkArg = int(2) ? (ink as W.Ink) : null;
    await compare(145, [layerInkArg, st], () => {
      const { w, h } = mk(st);
      W.layerInk(w, layerInkArg ?? undefined);
      return result(w, h, null);
    });

    const typ = pick(["POINT", "LINE", "TEXT", "SEQEND", "X"]);
    const sub = pick([null, null, "AcDbText", "AcDbEntity"]);
    await compare(147, [typ, layer, ltype, sub, st], () => {
      const { w, h } = mk(st);
      W.start(w, typ, layer, ltype, sub ?? undefined);
      return result(w, h, null);
    });
  }
}

// ---- the entities of the public samples, in every version

function walk(dir: string): string[] {
  try {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  } catch {
    return [];
  }
}

type Obj = { shape: Shape | null; layer: string };

async function sampleCases(): Promise<{ bytes: number; objects: Obj[]; path: string } | null> {
  const samples = walk(SAMPLES).filter((f) => /\.(vwx|mcd)$/i.test(f)).sort();
  let biggest: { bytes: number; objects: Obj[]; path: string } | null = null;
  for (let s = 0; s < samples.length; s += STRIDE) {
    const path = samples[s];
    const bytes = readFileSync(path);
    let doc;
    try {
      doc = openVwx(bytes, path.split("/").pop()!).doc;
    } catch {
      continue;
    }
    const g = gatherDxf(doc, { version: "r12" });
    const objects: Obj[] = [];
    for (const o of g.objects) for (const obj of o.list) if (obj.shape) objects.push({ shape: obj.shape, layer: o.layer });
    console.log(`  ${path.replace(SAMPLES, "")}: ${objects.length} shapes`);
    for (let i = 0; i < objects.length; i++) {
      const { shape, layer } = objects[i];
      const st: State = { version: pick(VERSIONS), handle: int(100), owner: "1F", pen: int(2) ? null : { rgb: 0x336699, mils: 25 }, paper: false };
      await compare(123, [shape, layer, null, st], () => {
        const { w, h } = mk(st);
        return result(w, h, W.emit(w, shape!, layer, null));
      });
    }
    for (const d of g.dimensions) {
      if (!d.facts) continue;
      const layout = anyDimensionLayout(d.facts as never, null);
      await compare(140, [d.facts, null], () => anyDimensionLayout(d.facts as never, null));
      await compare(141, [layout, "*D1", true], () => dimensionPairs(layout, "*D1", true).map(([c, v]) => [c, v]));
    }
    for (const light of doc.lights3d()) {
      const fields = dxfLightOf(light);
      await compare(142, [light], () => dxfLightOf(light));
      await compare(143, [fields, 7], () => lightPairs(fields, 7));
    }
    if (!biggest || bytes.length > biggest.bytes) biggest = { bytes: bytes.length, objects, path };
  }
  return biggest;
}

// ---- the run

await madeUpCases();
const big = await sampleCases();
for (const op of Object.keys(counts).map(Number).sort((a, b) => a - b)) {
  const c = counts[op];
  check(c.bad === 0, `op ${op}: ${c.cases} cases, ${c.handed} handed to the TypeScript, ${c.bad} differ`);
}

// the timing: the entities of the largest sample (R12 and 2018, warm), and 100,000 mixed made-up shapes
function timeTs(f: () => unknown): number {
  f();
  const t = performance.now();
  f();
  return performance.now() - t;
}
function timeWasm(args: unknown[]): number {
  wasm.strict(146, args);
  const t = performance.now();
  wasm.strict(146, args);
  return performance.now() - t;
}
{
  if (big) {
    for (const version of ["r12", "2018"] as const) {
      const st: State = { version: version === "r12" ? null : "2018", handle: 0, owner: "1F", pen: null, paper: false };
      const list = big.objects.map((o) => ({ shape: o.shape, layer: o.layer, ltype: null }));
      const tsMs = timeTs(() => drawEntities2(big.objects, st));
      const wasmMs = timeWasm([list, st]);
      const d = differ(wasm.strict(146, [list, st]), drawEntities2(big.objects, st));
      check(!d, `entities of the largest sample (${big.objects.length} shapes, ${version}) match${d ? `: ${d}` : ""}: TS ${tsMs.toFixed(1)} ms, wasm ${wasmMs.toFixed(1)} ms`);
    }
  }

  // the timing's shapes avoid lone surrogates (a string WebAssembly is not passed strictly); the cases above count those
  const mixed: Obj[] = Array.from({ length: 100_000 }, () => {
    let shape = randShape();
    while (hasLone(shape)) shape = randShape();
    return { shape, layer: pick(LAYERS) };
  });
  const st: State = { version: "2013", handle: 0, owner: "1F", pen: { rgb: 0x112233, mils: 13 }, paper: false };
  const list = mixed.map((o) => ({ shape: o.shape, layer: o.layer, ltype: null }));
  const tsMs = timeTs(() => drawEntities2(mixed, st));
  const wasmMs = timeWasm([list, st]);
  const d = differ(wasm.strict(146, [list, st]), drawEntities2(mixed, st));
  if (d) {
    failures++;
    console.log(`FAIL 100,000 mixed shapes: ${d}`);
  }
  check(!d, `100,000 mixed made-up shapes (2013): TS ${tsMs.toFixed(0)} ms, wasm ${wasmMs.toFixed(0)} ms`);
}

/** The TypeScript's entities of a list of shapes on a writer of the state (the timing's TypeScript side). */
function drawEntities2(objects: Obj[], st: State): unknown {
  const { w, h } = mk(st);
  for (const o of objects) W.emit(w, o.shape!, o.layer, null);
  return result(w, h, null);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all dxfEntitiesWasm checks pass");
