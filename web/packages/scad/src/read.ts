// A .scad file as a mesh model: its script run, one part for each top-level object, in millimetres, z up.

import { decodeText, type MeshModel, type MeshPart } from "@rodeo.build/format";
import { ScadError } from "./errors.ts";
import { Run, type ScadBooleans, type Shape } from "./eval.ts";
import { trianglesOf } from "./flat.ts";
import { parse, type Stmt } from "./parser.ts";
import { Scope } from "./scope.ts";

/** The name a top-level statement's part takes: the module it calls, looking through moves and colours. */
function nameOf(s: Stmt, scope: Scope): string {
  if (s.t === "mod") return nameOf(s.s, scope);
  const inner = s.t === "call" ? s.children : s.t === "for" || s.t === "cfor" || s.t === "let" ? s.body : s.t === "if" ? s.a : [];
  const wraps = s.t !== "call" || (!scope.mod(s.name) && ["translate", "rotate", "scale", "mirror", "multmatrix", "color", "resize", "union", "group", "render"].includes(s.name));
  const found = wraps ? inner.find((c) => c.t === "call" || c.t === "mod" || c.t === "for") : undefined;
  return found ? nameOf(found, scope) : s.t === "call" ? s.name : s.t;
}

function facesOf(shape: Shape): Float64Array {
  if (shape.d === 3) return shape.tris;
  if (shape.d === 0) return new Float64Array();
  // a 2D object is shown as flat faces on the XY plane
  const out: number[] = [];
  for (const poly of shape.region) {
    const pts = poly.flat();
    for (const t of trianglesOf(poly)) for (const i of t) out.push(pts[i]![0], pts[i]![1], 0);
  }
  return Float64Array.from(out);
}

function partOf(name: string, shape: Shape): MeshPart {
  const xyz = facesOf(shape);
  const starts = new Uint32Array(xyz.length / 9 + 1);
  for (let i = 0; i < starts.length; i++) starts[i] = 9 * i;
  const color = shape.d === 0 ? undefined : shape.color;
  return {
    name,
    xyz,
    starts,
    ...(color ? { color: { r: color[0], g: color[1], b: color[2] } } : {}),
    ...(color && color[3] < 1 ? { opacity: Math.max(0, color[3]) } : {}),
  };
}

/** Runs the script `source`. `booleans` combines its solids (see ScadBooleans). Throws a plain sentence with the line. */
export function parseScad(source: string | Uint8Array, booleans: ScadBooleans): MeshModel {
  const run = new Run(booleans);
  const made: { name: string; shape: Shape }[] = [];
  try {
    const stmts = parse(typeof source === "string" ? source : decodeText(source));
    const top = new Scope(null).hoist(stmts);
    for (const [name, v] of [["$fn", 0], ["$fa", 12], ["$fs", 2], ["$t", 0], ["$children", 0], ["$preview", false], ["PI", Math.PI]] as const) top.vars.set(name, v);
    // what is missing is known before anything that would have come from it is asked for
    for (const s of stmts) if (s.t === "file") run.missingFile(s.what);
    top.settle(run.eval);
    for (const s of stmts) {
      if (s.t === "file") continue;
      const shape = run.statement(s, top);
      if (shape && shape.d !== 0) made.push({ name: nameOf(s, top), shape });
    }
    if (run.roots.length) made.splice(0, made.length, ...run.roots.map((r) => ({ name: nameOf(r.stmt, top), shape: r.shape })));
  } catch (err) {
    // the engine's own stack or array limit, from a script that recurses or piles up without end
    if (err instanceof RangeError) throw new ScadError("the script recurses too deeply or makes too much");
    throw err;
  }
  const count = new Map<string, number>();
  const parts = made.map(({ name, shape }) => {
    const n = (count.get(name) ?? 0) + 1;
    count.set(name, n);
    return partOf(n === 1 ? name : `${name} ${n}`, shape);
  });
  return { parts, skipped: run.skipped, frame: { mm: 1, yUp: false }, ...(run.warnings.length ? { warnings: run.warnings } : {}) };
}
