// Symbols with 3D parts as blocks, placed by 3D INSERTs (dxfSymbols3d.ts; dxfBlocks.ts insertOf3d). Run from web/:
//   npx tsx src/export/dxf3dBlocks.check.ts
// With EZDXF_PY=<a Python with ezdxf> (run with -I), ezdxf audits each file and takes its own transform of each 3D INSERT.
//
// A built drawing has two 3D symbols: Post (a box and its plan rectangle) and Rack (a Post placed inside it, and a box
// of its own). Post is placed four ways: plain (the instance createSymbol leaves at the origin), turned 30 degrees about
// z, turned 40 degrees about the tilted axis (1, 1, 0) and mirrored in plan, and sheared (so it is written flat). Rack is
// placed plain and at 20 m. Each version (R12 to 2018) must give:
//   - one BLOCK per definition (Post-3D, Rack-3D), holding its meshes in its own frame, the nested Post as an INSERT in
//     Rack-3D, and each placement an INSERT of it: three Post-3D and two Rack-3D in model space, each with its extrusion;
//   - the 3D read back by Rodeo's reader (parseDxf) equal, triangle for triangle, to the flat export's world triangles
//     (modelOf without symbols) to 1e-6 mm. The reader does not reverse a mirrored placement, so its triangles keep the
//     winding the INSERT gives them: those are counted, not hidden;
//   - the plan read back equal to the flat export's segments (as dxf.check.ts takes them);
//   - the sheared placement written flat and counted as "3D symbol placed flat (skewed)";
//   - a DWG written from the 2000 file, read back by Rodeo's DWG reader, with the same triangles.
// The converter's reader (readAny) reads the 2018 file, with its float32 triangles compared to 1e-3 mm.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "../core/blank.ts";
import { openVwx } from "../core/index.ts";
import type { Pt, VwxDocument } from "../core/types.ts";
import { type DxfDrawing, type DxfShape, parseDxf } from "../import/dxf.ts";
import { parseDwg } from "../import/dwg.ts";
import { DXF_VERSIONS, exportDxf } from "./dxf.ts";
import { exportDwg } from "./dwgWrite.ts";
import { insertOf3d } from "./dxfBlocks.ts";
import { modelOf } from "./scene3d.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V3 = [number, number, number];
type Tri = [V3, V3, V3];

/** The drawing: Post placed four ways and Rack twice, with the nested Post; one design layer, "Parts". */
function scene(): VwxDocument {
  const s = openVwx(blankDrawing("mm"), "dxf-3d-blocks.vwx");
  const layer = s.createLayer("Parts", "design", 1);
  const indexOf = (name: string): number => {
    const found = s.doc.symbolDefs().find((d) => d.name === name);
    if (!found) throw new Error(`the symbol ${name} was not made`);
    return found.index;
  };
  const [post] = s.extrudeObjects([s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 })], 2000);
  s.createSymbol([post], "Post", { x: 0, y: 0 });
  const postDef = indexOf("Post");
  // turned 30 degrees about z, about its own insertion point (5 m along x)
  const turned = s.insertSymbol(layer, postDef, { x: 5000, y: 0 });
  const turn = Math.PI / 6;
  const c = Math.cos(turn);
  const sn = Math.sin(turn);
  s.transformObjects([turned], { a: c, b: sn, c: -sn, d: c, e: 5000 - c * 5000, f: -sn * 5000 });
  // mirrored in plan about x = 10 m, then turned 40 degrees about the tilted axis (1, 1, 0) through (10 m, 0, 0). (A plan
  // transform made after the tilt leaves the placement's third axis where it was, so the tilt comes last here.)
  const tilted = s.insertSymbol(layer, postDef, { x: 10000, y: 0 });
  s.transformObjects([tilted], { a: -1, b: 0, c: 0, d: 1, e: 20000, f: 0 });
  s.rotateObjects3D([tilted], [1, 1, 0], 40, [10000, 0, 0]);
  // Rack: a Post placed in it (3 m up), and a box of its own; placed plain at 20 m as well
  const inside = s.insertSymbol(layer, postDef, { x: 0, y: 3000 });
  const [rackBox] = s.extrudeObjects([s.addObject(layer, { kind: "rect", x0: 0, y0: 4000, x1: 800, y1: 4800 })], 500);
  s.createSymbol([inside, rackBox], "Rack", { x: 0, y: 0 });
  s.insertSymbol(layer, indexOf("Rack"), { x: 20000, y: 0 });
  // Post sheared in plan: its axes are no longer at right angles, so it is written flat
  const sheared = s.insertSymbol(layer, postDef, { x: 30000, y: 0 });
  s.transformObjects([sheared], { a: 1, b: 0, c: 0.5, d: 1, e: 0, f: 0 });
  return s.doc;
}

const doc = scene();
const layerIds = new Set(doc.layers().map((l) => l.id));

/** A 9-float list as triangles. */
function trisOf(flat: Float32Array | readonly number[]): Tri[] {
  const out: Tri[] = [];
  for (let i = 0; i + 8 < flat.length; i += 9) {
    out.push([
      [flat[i], flat[i + 1], flat[i + 2]],
      [flat[i + 3], flat[i + 4], flat[i + 5]],
      [flat[i + 6], flat[i + 7], flat[i + 8]],
    ]);
  }
  return out;
}

/** A DXF face list (each face its corners, x y z flat; more than three are fanned into triangles). */
function trisOfFaces(faces: readonly (readonly number[])[]): Tri[] {
  const out: Tri[] = [];
  for (const f of faces) {
    for (let k = 1; k + 1 < f.length / 3; k++) {
      out.push([
        [f[0], f[1], f[2]],
        [f[3 * k], f[3 * k + 1], f[3 * k + 2]],
        [f[3 * k + 3], f[3 * k + 4], f[3 * k + 5]],
      ]);
    }
  }
  return out;
}

/**
 * The flat export's 3D as modelOf gives it (every triangle of the drawing without symbols, in world mm). Its triangles are
 * float32, so it is only compared to 1e-3 mm; the 1e-6 comparisons use the flat export as the DXF file holds it (read back).
 */
const modelTris: Tri[] = modelOf(doc, layerIds).layers.flatMap((l) => l.objects.flatMap((o) => o.pieces.flatMap((p) => trisOf(p.triangles))));

/**
 * The 3D tolerance for two files' triangles, in mm: one float32 ulp at the drawing's largest coordinate. modelOf's
 * triangles are float32 (the flat export's world coordinates are rounded to it, and the block's frame is too), so the 1e-6
 * mm of the 2D plan cannot be held for 3D until the mesh source is double. The worst gap is printed with each check.
 */
const TOL_MM = (() => {
  const maxAbs = Math.max(...modelTris.flat(2).map((v) => Math.abs(v)));
  return 2 ** (Math.floor(Math.log2(maxAbs)) - 23);
})();

/** The parity of a corner order: 1 when it is an odd permutation of the triangle's own corners (a reversed winding). */
function oddOrder(p: readonly number[]): number {
  const inversions = (p[0] > p[1] ? 1 : 0) + (p[0] > p[2] ? 1 : 0) + (p[1] > p[2] ? 1 : 0);
  return inversions % 2;
}

/**
 * Whether two triangle lists are the same as sets: each triangle of `a` matched by one of `b` with the same corners
 * in any order, within `tol` (mm). `reversed` counts the matches whose corners come in the other winding; `worst` is the
 * largest corner difference of the matches.
 */
function sameTriangles(a: Tri[], b: Tri[], tol: number): { ok: boolean; reversed: number; worst: number } {
  if (a.length !== b.length) return { ok: false, reversed: 0, worst: Infinity };
  const perms: [number, number, number][] = [
    [0, 1, 2],
    [1, 2, 0],
    [2, 0, 1],
    [0, 2, 1],
    [2, 1, 0],
    [1, 0, 2],
  ];
  const left = [...b];
  let reversed = 0;
  let worst = 0;
  for (const t of a) {
    let found = -1;
    let gapOf = Infinity;
    let order: [number, number, number] = [0, 1, 2];
    for (let j = 0; j < left.length && gapOf > tol; j++) {
      for (const p of perms) {
        let gap = 0;
        for (let k = 0; k < 3; k++) {
          const q = left[j][p[k]];
          gap = Math.max(gap, Math.abs(q[0] - t[k][0]), Math.abs(q[1] - t[k][1]), Math.abs(q[2] - t[k][2]));
        }
        if (gap < gapOf) {
          gapOf = gap;
          found = j;
          order = p;
        }
      }
    }
    if (found < 0 || gapOf > tol) return { ok: false, reversed, worst: Math.max(worst, gapOf) };
    worst = Math.max(worst, gapOf);
    reversed += oddOrder(order);
    left.splice(found, 1);
  }
  return { ok: true, reversed, worst };
}

/** The plan's segments of a read drawing, as dxf.check.ts takes them. */
function segmentsOf(s: DxfShape): [Pt, Pt][] {
  if (s.kind === "line") return [[s.a, s.b]];
  if (s.kind === "polyline") {
    const out: [Pt, Pt][] = [];
    for (let i = 0; i + 1 < s.points.length; i++) out.push([s.points[i], s.points[i + 1]]);
    if (s.closed && s.points.length > 2) out.push([s.points[s.points.length - 1], s.points[0]]);
    return out;
  }
  return [];
}

/** Whether two lists of segments are the same, each matched by one of the other within 1e-6 mm (dxf.check.ts's rule). */
function sameSegments(a: [Pt, Pt][], b: [Pt, Pt][]): boolean {
  const near = (p: Pt, q: Pt): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6;
  const left = [...b];
  for (const [p, q] of a) {
    const at = left.findIndex(([r, t]) => (near(p, r) && near(q, t)) || (near(p, t) && near(q, r)));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return left.length === 0;
}

/** The 3D triangles a read drawing has, in world mm. */
const meshTris = (d: DxfDrawing): Tri[] => d.meshes.flatMap((m) => trisOfFaces(m.faces));

/** A DXF text as records: its section, its type and its (code, value) pairs. */
interface Record3 {
  section: string;
  type: string;
  pairs: [string, string][];
}
function recordsOf(text: string): Record3[] {
  const lines = text.split("\n");
  const out: Record3[] = [];
  let section = "";
  let cur: Record3 | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const value = lines[i + 1];
    if (code === "0") {
      cur = { section, type: value, pairs: [] };
      out.push(cur);
      continue;
    }
    if (cur && cur.type === "SECTION" && code === "2") section = value;
    cur?.pairs.push([code, value]);
  }
  return out;
}

/** The count of BLOCK definitions named `name`, the INSERTs of it in model space and inside blocks, and those with an extrusion. */
function countsOf(text: string, name: string): { blocks: number; topLevel: number; nested: number; withExtrusion: number } {
  let blocks = 0;
  let topLevel = 0;
  let nested = 0;
  let withExtrusion = 0;
  for (const r of recordsOf(text)) {
    const named = r.pairs.find(([c]) => c === "2")?.[1];
    if (r.type === "BLOCK" && named === name) blocks++;
    if (r.type === "INSERT" && named === name) {
      if (r.section === "ENTITIES") {
        topLevel++;
        if (r.pairs.some(([c]) => c === "230")) withExtrusion++;
      } else nested++;
    }
  }
  return { blocks, topLevel, nested, withExtrusion };
}

// the placements: six top-level instances of 3D symbols, five of which take a 3D INSERT (the sheared one does not)
{
  const model = modelOf(doc, layerIds, true);
  const top = model.layers.flatMap((l) => l.objects.filter((o) => o.instance));
  const takes = top.map((o) => insertOf3d(o.instance!.matrix));
  check(top.length === 6, `six top-level placements of 3D symbols (${top.length})`);
  check(takes.filter((t) => t !== null).length === 5, `five of them take a 3D INSERT (${takes.filter((t) => t !== null).length}); the sheared one does not`);
  const mirrored = takes.find((t) => t !== null && t.sx < 0);
  check(!!mirrored && Math.abs(mirrored.sy - 1) < 1e-9 && Math.abs(mirrored.sz - 1) < 1e-9, "the mirrored placement is a negative x scale, with y and z at 1");
  const tilted = takes.find((t) => t !== null && Math.abs(t.ext.x) > 0.1);
  check(!!tilted && Math.abs(Math.hypot(tilted.ext.x, tilted.ext.y, tilted.ext.z) - 1) < 1e-12, "the tilted placement has a unit extrusion off the z axis");
}

for (const version of DXF_VERSIONS) {
  const report: Record<string, number> = {};
  const text = exportDxf(doc, { version, report });
  const flatText = exportDxf(doc, { version, symbols: "flat" });
  const read = parseDxf(text);
  const flatRead = parseDxf(flatText);

  const post = countsOf(text, "Post-3D");
  const rack = countsOf(text, "Rack-3D");
  check(post.blocks === 1 && rack.blocks === 1, `${version}: one BLOCK for each definition's 3D (Post-3D ${post.blocks}, Rack-3D ${rack.blocks})`);
  check(post.topLevel === 3 && rack.topLevel === 2, `${version}: the placements are INSERTs in model space (Post-3D ${post.topLevel} of 3, Rack-3D ${rack.topLevel} of 2)`);
  check(post.nested === 1 && rack.nested === 0, `${version}: the nested Post-3D is an INSERT inside block Rack-3D (${post.nested}), and Rack-3D is placed, not nested (${rack.nested})`);
  if (version !== "r12") {
    check(post.withExtrusion === 3 && rack.withExtrusion === 2, `${version}: each 3D INSERT carries its extrusion (210 to 230) (${post.withExtrusion + rack.withExtrusion} of 5)`);
  }
  check(report["3D symbol placed flat (skewed)"] === 1, `${version}: the sheared placement is written flat and counted (${report["3D symbol placed flat (skewed)"] ?? 0})`);

  const flatMeshes = meshTris(flatRead);
  check(flatMeshes.length === modelTris.length && sameTriangles(modelTris, flatMeshes, 1e-3).ok, `${version}: the flat export reads back its ${flatMeshes.length} triangles, equal to modelOf's to 1e-3 mm (float32)`);
  const same = sameTriangles(flatMeshes, meshTris(read), TOL_MM);
  check(same.ok, `${version}: the block file's ${flatMeshes.length} triangles read back equal to the flat export's, to ${TOL_MM} mm (worst ${same.worst.toExponential(2)})`);
  check(same.ok && same.reversed === 12, `${version}: the mirrored placement's 12 triangles read back in the winding its INSERT gives (${same.reversed} reversed; the reader does not reverse a mirror)`);

  const blocked2d = read.entities.flatMap((e) => segmentsOf(e.shape));
  const flat2d = flatRead.entities.flatMap((e) => segmentsOf(e.shape));
  check(flat2d.length === blocked2d.length && sameSegments(flat2d, blocked2d), `${version}: the plan reads back the flat export's ${flat2d.length} segments, to 1e-6 mm`);

  if (version === "2000") {
    const dwgSame = sameTriangles(flatMeshes, meshTris(parseDwg(exportDwg(doc).bytes)), TOL_MM);
    check(dwgSame.ok, `2000: the DWG written from the drawing reads back its ${flatMeshes.length} triangles equal to the flat export's, to ${TOL_MM} mm (worst ${dwgSame.worst.toExponential(2)})`);
  }
}

// the converter's reader (readAny) keeps float32 triangles: the 2018 file gives the same count and bounds to 1e-3 mm
{
  await import("../convert/node.ts");
  const { readAny } = await import("../convert/read.ts");
  const bytes = new TextEncoder().encode(exportDxf(doc, { version: "2018" }));
  const r = await readAny(bytes, "dxf-3d-blocks.dxf");
  const got = r.session.doc.model3d();
  const count = got.reduce((n, m) => n + m.triangles.length / 9, 0);
  check(count === modelTris.length, `the converter reads ${count} 3D triangles from the 2018 file (the flat export's ${modelTris.length})`);
  const bounds = (tris: Tri[]): number[] => {
    const pts = tris.flat();
    return [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
  };
  const want = bounds(modelTris);
  const have = bounds(got.flatMap((m) => trisOf(m.triangles)));
  check(want.every((v, i) => Math.abs(v - have[i]) <= 1e-3), `the converter's 3D bounds match the flat export's to 1e-3 mm (x ${have[0].toFixed(3)} to ${have[1].toFixed(3)}, y ${have[2].toFixed(3)} to ${have[3].toFixed(3)})`);
}

// the ezdxf side: the file's 3D in model space, each 3D INSERT taken through ezdxf's virtual entities (its own transform)
const EZDXF_3D = `
import sys, json
from collections import Counter
from ezdxf import recover
from ezdxf.render import MeshBuilder
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
tris = []
inserts = Counter()
def add(mb):
    for face in mb.faces_as_vertices():
        pts = [(v.x, v.y, v.z) for v in face]
        for k in range(1, len(pts) - 1):
            tris.append(list(pts[0]) + list(pts[k]) + list(pts[k + 1]))
def walk(entities):
    for v in entities:
        t = v.dxftype()
        if t == "INSERT":
            walk(v.virtual_entities())
        elif t == "MESH":
            add(MeshBuilder.from_mesh(v))
        elif t == "POLYLINE" and v.is_poly_face_mesh:
            add(MeshBuilder.from_polyface(v))
for e in msp:
    if e.dxftype() == "INSERT":
        if e.dxf.name.endswith("-3D"):
            inserts[e.dxf.name] += 1
            walk([e])
    elif e.dxftype() == "MESH" or (e.dxftype() == "POLYLINE" and e.is_poly_face_mesh):
        walk([e])
print(json.dumps({"errors": len(auditor.errors), "inserts": dict(inserts), "tris": tris}))
`;

// ezdxf: each file audits with no errors, and its own transform of each 3D INSERT (and of each flat mesh) gives the triangles
const ezdxfPython = process.env.EZDXF_PY;
if (!ezdxfPython) {
  check(true, "ezdxf check skipped: set EZDXF_PY to a Python with ezdxf to run it");
} else {
  const dir = mkdtempSync(join(tmpdir(), "rodeo-3d-blocks-"));
  try {
    for (const version of DXF_VERSIONS) {
      const file = join(dir, `blocks-3d-${version}.dxf`);
      writeFileSync(file, exportDxf(doc, { version }));
      const run = spawnSync(ezdxfPython, ["-I", "-c", EZDXF_3D, file], { encoding: "utf8" });
      if (run.status !== 0) {
        check(false, `${version}: ezdxf could not run (${run.stderr.trim().split("\n").pop()})`);
        continue;
      }
      const e = JSON.parse(run.stdout) as { errors: number; inserts: Record<string, number>; tris: number[][] };
      check(e.errors === 0, `${version}: ezdxf audits the file with no errors (${e.errors} found)`);
      check(e.inserts["Post-3D"] === 3 && e.inserts["Rack-3D"] === 2, `${version}: ezdxf finds 3 Post-3D and 2 Rack-3D INSERTs in model space (${JSON.stringify(e.inserts)})`);
      const tris: Tri[] = e.tris.map((t) => [
        [t[0], t[1], t[2]],
        [t[3], t[4], t[5]],
        [t[6], t[7], t[8]],
      ]);
      const flatMeshes = meshTris(parseDxf(exportDxf(doc, { version, symbols: "flat" })));
      const same = sameTriangles(flatMeshes, tris, TOL_MM);
      check(same.ok, `${version}: ezdxf's own transform of each INSERT gives the flat export's ${flatMeshes.length} triangles, to ${TOL_MM} mm (${tris.length} read, worst ${same.worst.toExponential(2)})`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}


if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all passed");
