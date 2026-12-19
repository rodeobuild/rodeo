// rhino.wasm's op 66 (matchRhino, rust/src/trip.rs) against matchRhinoTs on made-up drawings and Rhino prints: faces,
// instances of blocks, arcs, texts, points and lines, on several layers, with duplicate prints, ties, stays, missing
// tags and blocks, and pieces that are not whole triangles. Run: npx tsx packages/rhino/src/rhinoTripWasm.check.ts

import { readFileSync } from "node:fs";
import type { FlatObject, Model3D, ModelObject, ModelPiece, ModelSymbol } from "@rodeo.build/vwx/scene3d";
import { assembleMatch, flattenMatch, matchRhinoTs, matchRhino, type RhinoMatch, type RhinoPrint, type RhinoPrints, type RhinoSymbolPrint } from "./rhinoTrip.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

/** mulberry32: a seeded generator, so a failure can be run again. */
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

// the same reach and area as matchRhinoTs's piecesPrint (a copy, as the oracle for the made-up drawings)
function piecesPrint(pieces: readonly { triangles: ArrayLike<number> }[]): { box: number[]; area: number } {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let area = 0;
  for (const p of pieces) {
    const t = p.triangles;
    for (let i = 0; i + 8 < t.length; i += 9) {
      for (let c = 0; c < 3; c++) {
        const x = t[i + 3 * c];
        const y = t[i + 3 * c + 1];
        const z = t[i + 3 * c + 2];
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.min(box[2], z);
        box[3] = Math.max(box[3], x);
        box[4] = Math.max(box[4], y);
        box[5] = Math.max(box[5], z);
      }
      const ux = t[i + 3] - t[i];
      const uy = t[i + 4] - t[i + 1];
      const uz = t[i + 5] - t[i + 2];
      const wx = t[i + 6] - t[i];
      const wy = t[i + 7] - t[i + 1];
      const wz = t[i + 8] - t[i + 2];
      area += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    }
  }
  return { box, area };
}

function planBox(pts: readonly { x: number; y: number }[]): number[] {
  const box = [Infinity, Infinity, 0, -Infinity, -Infinity, 0];
  for (const p of pts) {
    box[0] = Math.min(box[0], p.x);
    box[1] = Math.min(box[1], p.y);
    box[3] = Math.max(box[3], p.x);
    box[4] = Math.max(box[4], p.y);
  }
  return box;
}

const CLASSES = ["None", "Walls", "Doors", "Glass"];
const TEXTS = ["Room", "A1\nB2", "x"];

function genPieces(r: () => number): ModelPiece[] {
  const out: ModelPiece[] = [];
  const n = Math.floor(r() * 4);
  for (let p = 0; p < n; p++) {
    const tris = Math.floor(r() * 12);
    const len = r() < 0.08 ? 9 * tris + 1 + Math.floor(r() * 7) : 9 * tris;
    const a = new Float32Array(len);
    for (let i = 0; i < len; i++) a[i] = Math.round(r() * 400 - 200) * (r() < 0.2 ? 0.5 : 1);
    out.push({ color: "#808080", opacity: 1, triangles: a } as ModelPiece);
  }
  return out;
}

function genObject(r: () => number, id: string, symbols: number, instances: boolean): ModelObject {
  const className = CLASSES[Math.floor(r() * CLASSES.length)];
  if (instances && r() < 0.3) {
    const matrix = Array.from({ length: 12 }, (_, k) => (k < 9 ? (r() < 0.5 ? 1 : 0) : Math.round(r() * 3000 - 1500)));
    // a symbol index past the model's (undefined to the match) now and then
    const symbol = r() < 0.1 ? symbols + 1 : Math.floor(r() * Math.max(1, symbols));
    return { id, name: "Block", className, pieces: [], instance: { symbol, matrix } } as unknown as ModelObject;
  }
  return { id, name: "Obj", className, pieces: genPieces(r) } as unknown as ModelObject;
}

/** A print that may be off by a little, so matches are close but not exact now and then. */
function near(r: () => number, v: number): number {
  return r() < 0.8 ? v : v + (r() - 0.5) * 1e-3;
}

interface Case {
  prints: RhinoPrints;
  model: Model3D;
  flat: FlatObject[];
  valid: boolean;
}

function genCase(r: () => number): Case {
  // the model's symbols, then its layers' objects
  const symCount = Math.floor(r() * 4);
  const symbols: ModelSymbol[] = [];
  for (let k = 0; k < symCount; k++) {
    const objects = Array.from({ length: 1 + Math.floor(r() * 3) }, (_, j) => genObject(r, `s${k}.${j}`, 0, false));
    symbols.push({ name: r() < 0.7 ? `S${k}` : "S0", objects });
  }
  const layers = Array.from({ length: 1 + Math.floor(r() * 3) }, (_, li) => ({
    id: `L${li}`,
    name: `Layer ${li}`,
    elevation: 0,
    objects: Array.from({ length: Math.floor(r() * 14) }, (_, j) => genObject(r, `o${li}.${j}`, symCount, true)),
  }));
  const model: Model3D = { layers, symbols };

  // the file's blocks, each from the model's parts (near the time) or made up
  const symbolPrints: RhinoSymbolPrint[] = [];
  for (const s of symbols) {
    const parts = s.objects.filter((o) => !o.instance && o.pieces.length);
    if (parts.length && r() < 0.8) {
      const own = piecesPrint(parts.flatMap((o) => o.pieces));
      symbolPrints.push({ id: r() < 0.9 ? `b${symbolPrints.length}` : "", name: s.name, box: own.box.map((v) => near(r, v)), area: near(r, own.area), parts: parts.length });
    } else {
      symbolPrints.push({ id: `b${symbolPrints.length}`, name: s.name, box: r() < 0.7 ? [0, 0, 0, 1, 1, 1] : null, area: Math.floor(r() * 9), parts: Math.floor(r() * 3) });
    }
  }
  if (r() < 0.3) symbolPrints.push({ id: "b9", name: "S0", box: [-1, -1, -1, 1, 1, 1], area: 2, parts: 1 });

  const objects: RhinoPrint[] = [];
  const tagOf = (): string | undefined => (r() < 0.1 ? undefined : r() < 0.5 ? "None" : CLASSES[Math.floor(r() * CLASSES.length)]);
  for (const l of layers) {
    for (const o of l.objects) {
      if (r() > 0.75) continue;
      if (o.instance) {
        const m = o.instance.matrix;
        const sym = r() < 0.85 && symbolPrints.length ? Math.floor(r() * symbolPrints.length) : 0;
        objects.push({ id: o.id, kind: "instance", box: [m[9], m[10], m[11], m[9], m[10], m[11]], size: 0, symbol: sym, matrix: m.map((v, k) => (r() < 0.9 ? v : v + 1e-3 * (k - 5))), tag: tagOf() } as RhinoPrint);
      } else if (o.pieces.length) {
        const { box, area } = piecesPrint(o.pieces);
        objects.push({ id: o.id, kind: "faces", box: box.map((v) => near(r, v)), size: r() < 0.8 ? area : area * 1.01, tag: tagOf() } as RhinoPrint);
      }
    }
  }
  // 2D shapes: lines, polylines, arcs, texts and points on the layers
  const flat: FlatObject[] = [];
  const shapeCount = Math.floor(r() * 7);
  for (let j = 0; j < shapeCount; j++) {
    const id = `f${j}`;
    const className = CLASSES[Math.floor(r() * CLASSES.length)];
    const pt = () => ({ x: Math.round(r() * 400 - 200), y: Math.round(r() * 400 - 200) });
    const kind = Math.floor(r() * 5);
    let shape: unknown;
    if (kind === 0) {
      const a = pt();
      const b = pt();
      shape = { kind: "line", a, b, points: [a, b] };
      objects.push({ id, kind: "path", box: planBox([a, b]), size: 0, tag: "None" } as RhinoPrint);
    } else if (kind === 1) {
      const points = [pt(), pt(), pt()];
      shape = { kind: "polyline", points };
      objects.push({ id, kind: "path", box: planBox(points), size: 0, tag: "Walls" } as RhinoPrint);
    } else if (kind === 2) {
      const center = pt();
      const rx = Math.round(r() * 100) + 1;
      const sweepAngle = r() < 0.5 ? 90 : 450;
      shape = { kind: "arc", center, rx, sweepAngle };
      objects.push({ id, kind: "arc", box: planBox([center]), size: Math.abs(rx), more: Math.min(Math.abs(sweepAngle), 360), tag: "None" } as RhinoPrint);
    } else if (kind === 3) {
      const at = pt();
      const text = TEXTS[Math.floor(r() * TEXTS.length)];
      shape = { kind: "text", anchor: at, text };
      objects.push({ id, kind: "text", box: planBox([at]), size: 0, more: text.replace(/\r\n|\r/g, "\n").trim(), tag: "None" } as RhinoPrint);
    } else {
      const at = pt();
      shape = { kind: "locus", points: [at] };
      objects.push({ id, kind: "point", box: planBox([at]), size: 0, tag: "None" } as RhinoPrint);
    }
    flat.push({ id, layerId: "L0", className, z: 0, color: "#000000", scale: 50, shape } as unknown as FlatObject);
  }
  // prints that match nothing, and duplicates of a print (ties in the sort)
  for (let k = 0; k < 4; k++) if (r() < 0.5) objects.push({ id: `x${k}`, kind: "faces", box: [0, 0, 0, 5, 5, 5], size: 1, tag: "None" } as RhinoPrint);
  if (objects.length && r() < 0.4) objects.push({ ...objects[0], id: "dup" });
  for (const p of objects) if (r() < 0.1) (p as { stays?: boolean }).stays = true;
  // the file's order is not the drawing's, so the sort and the search have work to do
  for (let i = objects.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [objects[i], objects[j]] = [objects[j], objects[i]];
  }
  const prints: RhinoPrints = { objects, symbols: symbolPrints };
  // a matrix of eleven numbers now and then: the module hands it to the TypeScript (not valid for the module)
  const short = r() < 0.02;
  if (short && layers.length && layers[0].objects.length) {
    const inst = layers[0].objects.find((o) => o.instance);
    if (inst?.instance) inst.instance.matrix = inst.instance.matrix.slice(0, 11);
  }
  return { prints, model, flat, valid: !short };
}

function keyOf(m: RhinoMatch, prints: RhinoPrints): string {
  const index = new Map(prints.objects.map((p, i) => [p, i]));
  return JSON.stringify({ gone: m.gone, kept: [...m.kept].map(([id, p]) => [id, index.get(p) ?? -1]), blocks: m.blocks });
}

const COUNT = 1400;
let failures = 0;
let valid = 0;
let handed = 0;
let matched = 0;
let goneTotal = 0;
let blocksTotal = 0;
let firstMismatch = "";
for (let i = 0; i < COUNT; i++) {
  const r = rng(0x3dd + i * 7919);
  const c = genCase(r);
  const flatIn = flattenMatch(c.prints, c.model, c.flat);
  if (!flatIn) {
    handed++;
    continue;
  }
  let got: RhinoMatch;
  try {
    const out = wasm.strict(66, flatIn.args);
    got = assembleMatch(c.prints, flatIn.ids, out);
  } catch (e) {
    failures++;
    if (!firstMismatch) firstMismatch = `case ${i}: ${(e as Error).message}`;
    continue;
  }
  const expect = matchRhinoTs(c.prints, c.model, c.flat);
  valid++;
  matched += expect.kept.size;
  goneTotal += expect.gone.length;
  blocksTotal += expect.blocks.filter((b) => b !== null).length;
  if (keyOf(got, c.prints) !== keyOf(expect, c.prints)) {
    failures++;
    if (!firstMismatch) firstMismatch = `case ${i}: module ${keyOf(got, c.prints).slice(0, 200)} against TypeScript ${keyOf(expect, c.prints).slice(0, 200)}`;
  }
  // the routed wrapper gives the same answer (it falls back to the TypeScript only on a hand-off, which strict above rules out)
  if (keyOf(matchRhino(c.prints, c.model, c.flat), c.prints) !== keyOf(expect, c.prints)) {
    failures++;
    if (!firstMismatch) firstMismatch = `case ${i}: routed wrapper differs`;
  }
}
console.log(`matchRhino (op 66): ${valid} valid compared, ${handed} handed to the TypeScript (matrix not twelve), ${failures} differ`);
console.log(`matches ${matched}, gone ${goneTotal}, block matches ${blocksTotal}`);
if (firstMismatch) console.log(`first mismatch: ${firstMismatch}`);
if (valid < 1000) {
  console.log(`only ${valid} valid cases`);
  failures++;
}

// timing: a typical drawing (200 objects of two pieces of 40 triangles, 60 of them placing a block with faces)
{
  const r = rng(12345);
  const layers = [{ id: "L0", name: "L", elevation: 0, objects: [] as ModelObject[] }];
  const objects: RhinoPrint[] = [];
  for (let j = 0; j < 200; j++) {
    const pieces = [0, 1].map(() => {
      const a = new Float32Array(9 * 40);
      for (let k = 0; k < a.length; k++) a[k] = Math.round(r() * 2000 - 1000) / 4;
      return { color: "#808080", opacity: 1, triangles: a } as ModelPiece;
    });
    layers[0].objects.push({ id: `o${j}`, name: "Obj", className: "Walls", pieces } as unknown as ModelObject);
    const { box, area } = piecesPrint(pieces);
    objects.push({ id: `o${j}`, kind: "faces", box, size: area, tag: "Walls" } as RhinoPrint);
  }
  const prints: RhinoPrints = { objects, symbols: [] };
  const model = { layers } as unknown as Model3D;
  const best = (fn: () => unknown): number => {
    let b = Infinity;
    for (let k = 0; k < 3; k++) {
      const t = performance.now();
      fn();
      b = Math.min(b, performance.now() - t);
    }
    return b;
  };
  const ts = best(() => matchRhinoTs(prints, model, []));
  const routed = best(() => matchRhino(prints, model, []));
  console.log(`timing, 200 objects of two pieces of 40 triangles, best of three: TypeScript ${ts.toFixed(2)} ms, module (flatten, call, assemble) ${routed.toFixed(2)} ms`);
}

console.log(failures === 0 ? "ok" : `failed: ${failures}`);
process.exitCode = failures === 0 ? 0 : 1;
