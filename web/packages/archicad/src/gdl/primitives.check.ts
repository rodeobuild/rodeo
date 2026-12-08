// Checks GDL's own B-rep (./primitives.ts) on scripts written here: a unit cube from VERT, EDGE, PGON
// and BODY, which must be closed, outward (volume +1) and made of six faces; a square with a square
// hole (one face, area 0.75 once its triangles are summed); corners written under a transformation
// (ADDX 2 before VERT, a body placed at the origin again) land where the script put them; and BASE
// starts the numbering again, so a second cube after BASE is a second body rather than a reference to
// the first one's corners. A bad index is counted, not thrown.
//   npx tsx packages/archicad/src/gdl/primitives.check.ts

import { parse } from "./parser.ts";
import { run } from "./interp.ts";
import { defaultState, Model3, Plan2, Space, type Body } from "./runtime.ts";
import { signedVolume } from "./prisms.ts";
import "./primitives.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function bodiesOf(src: string): { out: Body[]; warnings: Map<string, number> } {
  const space = new Space();
  const model = new Model3(space);
  const warnings = new Map<string, number>();
  run(parse(src), {
    script: "3d",
    vars: new Map(),
    globals: new Map(),
    space,
    model,
    plan: new Plan2(space),
    state: defaultState(),
    buffer: [],
    warnings,
  });
  return { out: model.out, warnings };
}

const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps;

/** The unit cube: eight corners, twelve edges, six faces (signed edge indices; the outward order is worked out per face). */
const CUBE = [
  "VERT 0,0,0", "VERT 1,0,0", "VERT 1,1,0", "VERT 0,1,0",
  "VERT 0,0,1", "VERT 1,0,1", "VERT 1,1,1", "VERT 0,1,1",
  "EDGE 1,2,0,0,0", "EDGE 2,3,0,0,0", "EDGE 3,4,0,0,0", "EDGE 4,1,0,0,0",
  "EDGE 5,6,0,0,0", "EDGE 6,7,0,0,0", "EDGE 7,8,0,0,0", "EDGE 8,5,0,0,0",
  "EDGE 1,5,0,0,0", "EDGE 2,6,0,0,0", "EDGE 3,7,0,0,0", "EDGE 4,8,0,0,0",
  "PGON 4,0,0,-4,-3,-2,-1",
  "PGON 4,0,0,5,6,7,8",
  "PGON 4,0,0,1,10,-5,-9",
  "PGON 4,0,0,3,12,-7,-11",
  "PGON 4,0,0,9,-8,-12,4",
  "PGON 4,0,0,2,11,-6,-10",
  "BODY 1",
];

// The cube: one closed body of twelve triangles (two per quad face), outward (volume +1).
{
  const r = bodiesOf(CUBE.join("\n"));
  const f = r.out.flatMap((b) => b.faces);
  check(r.out.length === 1 && r.out[0].closed && f.length === 12, `cube from VERT, EDGE, PGON, BODY: one closed body of twelve triangles (got ${r.out.length} bodies, ${f.length} faces)`);
  check(r.out.length === 1 && near(signedVolume(f), 1), `cube is outward (volume ${signedVolume(f).toFixed(6)}, want 1)`);
  check(r.warnings.size === 0, "cube counts no warnings");
}

// A square with a square hole, one face: its triangles cover 1 - 0.25 = 0.75.
{
  const src = [
    "VERT 0,0,0", "VERT 1,0,0", "VERT 1,1,0", "VERT 0,1,0",
    "VERT 0.25,0.25,0", "VERT 0.75,0.25,0", "VERT 0.75,0.75,0", "VERT 0.25,0.75,0",
    "EDGE 1,2,0,0,0", "EDGE 2,3,0,0,0", "EDGE 3,4,0,0,0", "EDGE 4,1,0,0,0",
    "EDGE 5,6,0,0,0", "EDGE 6,7,0,0,0", "EDGE 7,8,0,0,0", "EDGE 8,5,0,0,0",
    "PGON 9,0,0,1,2,3,4,0,-8,-7,-6,-5",
    "BODY 0",
  ].join("\n");
  const r = bodiesOf(src);
  const f = r.out.flatMap((b) => b.faces);
  let area = 0;
  for (const face of f) {
    const [a, b, c] = face.pts;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    area += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
  }
  check(r.out.length === 1 && !r.out[0].closed && near(area, 0.75, 1e-9), `square with a square hole is one open face of area 0.75 (got ${area.toFixed(6)}, ${f.length} faces)`);
}

// Corners written under a stack: the cube made with ADDX 2 in force at its VERT statements and none at
// BODY lands two metres along x, and the same statements at BODY time land it there too.
{
  const src = [
    "ADDX 2", ...CUBE.slice(0, 8), "DEL 1", ...CUBE.slice(8),
  ].join("\n");
  const r = bodiesOf(src);
  const xs = r.out.flatMap((b) => b.faces).flatMap((f) => f.pts.map((p) => p[0]));
  check(r.out.length === 1 && Math.min(...xs) > 1.999 && Math.max(...xs) < 3.001, `corners given under ADDX 2 land at x 2..3 when BODY has no stack (x ${Math.min(...xs).toFixed(3)}..${Math.max(...xs).toFixed(3)})`);
}

// BASE starts the numbering again: a cube, BASE, then a second cube made from its own corners is a second body.
{
  const src = [...CUBE, "BASE", ...CUBE].join("\n");
  const r = bodiesOf(src);
  const f = r.out.flatMap((b) => b.faces);
  check(r.out.length === 2 && f.length === 24 && r.out.every((b) => b.closed), `BASE makes a second cube's indices count from 1 (${r.out.length} bodies, ${f.length} faces)`);
}

// A PGON that names a missing edge is counted and makes nothing.
{
  const r = bodiesOf(["VERT 0,0,0", "VERT 1,0,0", "VERT 0,1,0", "EDGE 1,2,0,0,0", "PGON 3,0,0,1,9,1", "BODY 0"].join("\n"));
  check(r.out.length === 0 && r.warnings.size === 1, "a PGON with a missing edge makes no body and counts one warning");
}

// PGON{2} carries a wrap value and four texture triplets before its edges: a flat square with that
// block (the shape of a tree's billboard) makes one open body of two triangles, and the same square
// with its block missing its edges counts one warning rather than reading the texture values as edges.
{
  const square = ["VERT 0,0,0", "VERT 1,0,0", "VERT 1,0,1", "VERT 0,0,1", "EDGE 1,2,0,0,0", "EDGE 2,3,0,0,0", "EDGE 3,4,0,0,0", "EDGE 4,1,0,0,0"];
  const texture = "0,0,0, 1,0,0, 0,0,1, 0,1,0";
  const r = bodiesOf([...square, `PGON{2} 4,0,0,6, ${texture}, 1,2,3,4`, "BODY 1"].join("\n"));
  const f = r.out.flatMap((b) => b.faces);
  check(r.out.length === 1 && f.length === 2 && !r.out[0].closed && r.warnings.size === 0, `PGON{2} with a texture block draws its square as one open body of two triangles (${r.out.length} bodies, ${f.length} faces, ${r.warnings.size} warnings)`);
  const bad = bodiesOf([...square, `PGON{2} 4,0,0,6, ${texture}, 1,2,3,9`, "BODY 1"].join("\n"));
  check(bad.out.length === 0 && bad.warnings.size === 1, "PGON{2} with a missing edge makes no body and counts one warning");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
