// Checks the SketchUp reader under Node. Run from web/:
//   npx tsx packages/skp/src/skp.check.ts
// A model written here with openskp's writer (SketchUp 2013-2020's format) reads back as symbols
// and groups: a component made a symbol once however often it is placed, again for each paint an
// instance gives its unpainted faces, its instances placed painted, tagged, mirrored, scaled and
// nested under a turned one; a group's own name, a face with a hole cut into triangles that face
// its way, a see-through material, loose faces on the model, a face painted only on its back
// taking its back's paint, a closed box's back-only paint by which side of it is out (its back out takes the paint, its
// back inside the instance's paint or the front colour), the instance's paint for a box inside a painted instance; edges no face uses joined into lines (a loop open, back to its start, as
// it is no face), guide lines and points tagged
// Guides or on their own tag (hidden ones left out, those in a group placed with it), an image a group of its textured face, an instance on a hidden tag read and the tag
// named hidden; hidden instances, endless guide lines, dimensions and section planes left
// out and counted; a text comes in as text at its label with its leader, and a flat arc as an arc. Unfolded, every face lands where SketchUp shows it. Put into a blank drawing,
// the symbols are made, the instances placed in their tags' classes, the lines made 3D polygons
// and the points 3D loci, and the 3D view shows the same faces. Bytes that aren't SketchUp are refused. With SKP_DIR set to a folder of .skp files
// (SketchUp's own public test models, say, from github.com/SketchUp/testup-2), each is read or
// refused with a reason, and the faces read, unfolded, cover the same area as openskp's own
// triangles of the file where nothing was left out as hidden.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { buildScene, create, createVff, type Matrix3x3 } from "openskp";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type MeshNode } from "@rodeo.build/vwx";
import { type MeshFile, type MeshTree, type MeshTreeNode, shapeOnLayer } from "@rodeo.build/vwx/meshFile";
import { type MeshPart, faceCount, facesOf, flatFaces, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";
import { lengthText, parseSkp, readReason } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) < tol;

/** a face's area and its normal times that area (Newell's) */
function newell(f: readonly number[]): [number, number, number] {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < f.length; i += 3) {
    const j = (i + 3) % f.length;
    x += (f[i + 1] - f[j + 1]) * (f[i + 2] + f[j + 2]);
    y += (f[i + 2] - f[j + 2]) * (f[i] + f[j]);
    z += (f[i] - f[j]) * (f[i + 1] + f[j + 1]);
  }
  return [x / 2, y / 2, z / 2];
}
const area = (f: readonly number[]): number => Math.hypot(...newell(f));
const areaOf = (parts: readonly MeshPart[]): number => parts.reduce((n, p) => n + facesOf(p).reduce((m, f) => m + area(f), 0), 0);

/** the box round a set of parts' corners */
function box3(parts: readonly MeshPart[]): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (const f of facesOf(p))
      for (let i = 0; i < f.length; i++) {
        min[i % 3] = Math.min(min[i % 3], f[i]);
        max[i % 3] = Math.max(max[i % 3], f[i]);
      }
  return { min, max };
}
const boxIs = (parts: readonly MeshPart[], min: number[], max: number[]): boolean => {
  const b = box3(parts);
  return [0, 1, 2].every((i) => near(b.min[i], min[i]) && near(b.max[i], max[i]));
};

/** every face of a closed solid faces out of its middle */
function facesOut(parts: readonly MeshPart[]): boolean {
  const b = box3(parts);
  const mid = [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2);
  return parts.every((p) =>
    facesOf(p).every((f) => {
      const n = newell(f);
      const c = [0, 1, 2].map((k) => f.filter((_, i) => i % 3 === k).reduce((s, v) => s + v, 0) / (f.length / 3));
      return n[0] * (c[0] - mid[0]) + n[1] * (c[1] - mid[1]) + n[2] * (c[2] - mid[2]) > 0;
    }),
  );
}

// ---- a model written by openskp's writer -------------------------------------------------------

const skp = create();
const blue = skp.addMaterial("Blue", [0, 0, 255]);
const red = skp.addMaterial("Red", [255, 0, 0]);
const glass = skp.addMaterial("Glass", [100, 150, 255], 0.4);
const walls = skp.addLayer("Walls");
const off = skp.addLayer("Off", { hidden: true });
// a 10-inch cube, its faces wound to face out, unpainted so a placement's paint shows on it
const cube = skp.addComponentDefinition("Cube", (d) => {
  const c = (x: number, y: number, z: number): [number, number, number] => [10 * x, 10 * y, 10 * z];
  d.addFace([c(0, 0, 0), c(0, 1, 0), c(1, 1, 0), c(1, 0, 0)]);
  d.addFace([c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1)]);
  d.addFace([c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1)]);
  d.addFace([c(1, 0, 0), c(1, 1, 0), c(1, 1, 1), c(1, 0, 1)]);
  d.addFace([c(1, 1, 0), c(0, 1, 0), c(0, 1, 1), c(1, 1, 1)]);
  d.addFace([c(0, 1, 0), c(0, 0, 0), c(0, 0, 1), c(0, 1, 1)]);
});
// two cubes, one tagged Walls, inside a component placed turned a quarter about z
const pair = skp.addComponentDefinition("Pair", (d) => {
  d.addInstance(cube, { translation: [0, 0, 0] });
  d.addInstance(cube, { translation: [20, 0, 0], layer: walls });
});
skp.addGroup(
  (d) =>
    d.addFace(
      [
        [0, 0, 0],
        [20, 0, 0],
        [20, 20, 0],
        [0, 20, 0],
      ],
      {
        material: red,
        holes: [
          [
            [5, 5, 0],
            [15, 5, 0],
            [15, 15, 0],
            [5, 15, 0],
          ],
        ],
      },
    ),
  { name: "Plate", translation: [0, 0, -50] },
);
const turn: Matrix3x3 = [0, 1, 0, -1, 0, 0, 0, 0, 1];
const mirror: Matrix3x3 = [-1, 0, 0, 0, 1, 0, 0, 0, 1];
const twice: Matrix3x3 = [2, 0, 0, 0, 2, 0, 0, 0, 2];
skp.addInstance(cube, { name: "Box", translation: [100, 0, 0], material: blue, layer: walls });
skp.addInstance(cube, { name: "Box", translation: [200, 0, 0], matrix3x3: mirror });
skp.addInstance(cube, { translation: [300, 0, 0], matrix3x3: twice });
skp.addInstance(cube, { name: "Gone", translation: [400, 0, 0], hidden: true });
skp.addInstance(cube, { name: "Off", translation: [500, 0, 0], layer: off });
skp.addInstance(pair, { translation: [0, 100, 0], matrix3x3: turn });
skp.addFace(
  [
    [0, -100, 0],
    [30, -100, 0],
    [30, -100, 30],
  ],
  { material: glass },
);
// painted only on its back, as a face drawn the wrong way round often is
skp.addFace(
  [
    [0, -150, 0],
    [30, -150, 0],
    [30, -150, 30],
  ],
  { backMaterial: red },
);
// edges no face uses: an open run of two, and a closed square of four
skp.addPolyline([
  [0, -200, 0],
  [10, -200, 0],
  [10, -210, 0],
]);
skp.addPolyline(
  [
    [0, -300, 0],
    [10, -300, 0],
    [10, -310, 0],
    [0, -310, 0],
  ],
  { closed: true },
);
skp.addText("note", [0, 0, 0]);
// an arc lying flat on the ground
skp.addArc([0, -400, 0], [0, 0, 1], 2, 0, Math.PI / 2);
skp.addConstructionLine([0, 0, 0], { direction: [1, 0, 0] });
skp.addConstructionLine([0, 0, 0], { point2: [0, 0, 40] });
skp.addConstructionPoint([1, 2, 3]);
skp.addDimension([0, 0, 0], [10, 0, 0]);
skp.addSectionPlane([0, 0, 5], [0, 0, 1]);

/** A face as placed: its corners and what it came in under at the top of the model. */
interface Placed extends MeshPart {
  /** the top-level instance's or group's name, "" for the loose faces, repeats numbered "Box 2" */
  label: string;
}

/** The tree unfolded: every part placed through the instances above it, with the tag it shows on. */
function unfold(tree: MeshTree): Placed[] {
  const out: Placed[] = [];
  const seen = new Map<string, number>();
  const label = (name: string): string => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} ${n}`;
  };
  const walk = (n: MeshTreeNode, m: readonly number[], at: string, tag: string | undefined): void => {
    const flip = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0;
    for (const p of n.parts) {
      const faces = facesOf(p).map((f) => {
        const q: number[] = [];
        for (let i = 0; i < f.length; i += 3) q.push(...[0, 1, 2].map((k) => f[i] * m[k] + f[i + 1] * m[3 + k] + f[i + 2] * m[6 + k] + m[9 + k]));
        if (!flip) return q;
        const r: number[] = [];
        for (let i = q.length - 3; i >= 0; i -= 3) r.push(q[i], q[i + 1], q[i + 2]);
        return r;
      });
      const shows = p.tag ?? tag;
      out.push({ ...p, ...flatFaces(faces), label: at, ...(shows ? { tag: shows } : {}) });
    }
    for (const g of n.groups) walk(g, m, at || label(g.name || "Group"), g.tag ?? tag);
    for (const i of n.instances) {
      const k = i.matrix;
      // m after the instance's matrix
      const c = [0, 1, 2, 3].flatMap((r) => [0, 1, 2].map((j) => k[3 * r] * m[j] + k[3 * r + 1] * m[3 + j] + k[3 * r + 2] * m[6 + j] + (r === 3 ? m[9 + j] : 0)));
      walk(tree.symbols[i.symbol].content, c, at || label(i.name || tree.symbols[i.symbol].name), i.tag ?? tag);
    }
  };
  walk(tree.top, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], "", undefined);
  return out;
}

const read: MeshFile = parseSkp(skp.toBytes());
check(read.frame?.mm === 25.4 && read.frame.yUp === false, "in inches and z up, as SketchUp keeps every model");
check(read.parts.length === 0 && !!read.tree, "as a tree of symbols and groups");
const tree = read.tree!;
const names = tree.symbols.map((x) => x.name).sort();
check(names.join() === "Cube,Cube (Blue),Pair", `a symbol per component, and another for the paint one instance gives it (${names.join()})`);
const named = (name: string) => tree.symbols.findIndex((x) => x.name === name);
const top = tree.top;
check(
  top.instances.map((i) => tree.symbols[i.symbol].name).join() === "Cube (Blue),Cube,Cube,Cube,Pair",
  `the top-level components placed, the one on a hidden tag too, the hidden one not (${top.instances.map((i) => tree.symbols[i.symbol].name).join()})`,
);
check(top.instances[3].tag === "Off" && read.hiddenTags?.join() === "Off", `the one on a hidden tag keeps it, and the file names the tag hidden (${read.hiddenTags})`);
check(top.instances[0].name === "Box" && top.instances[0].tag === "Walls", "an instance keeps its name and its tag");
check(top.instances[2].name === undefined, `one named only as its component has no name of its own (${JSON.stringify(top.instances.map((i) => i.name))})`);
const pairContent = tree.symbols[named("Pair")].content;
check(
  pairContent.instances.length === 2 && pairContent.instances.every((i) => i.symbol === named("Cube")) && pairContent.instances.filter((i) => i.tag === "Walls").length === 1,
  "a component inside a component placed as the plain symbol, its own tag kept",
);
check(named("Cube") < named("Pair"), "a symbol made before any that place it");
const cubeParts = tree.symbols[named("Cube")].content.parts;
check(cubeParts.length === 1 && faceCount(cubeParts[0]) === 6 && !!cubeParts[0].color && near(cubeParts[0].color.r, 242 / 255) && !cubeParts[0].tag, `the symbol's own faces once, unpainted and untagged, in the file's front colour (${JSON.stringify(cubeParts[0].color)})`);
check(top.groups.filter((g) => g.name !== "Dimension").map((g) => g.name).join() === "Plate", "a group placed as a group of its own contents");
check(
  top.lines?.length === 3 && top.lines.every((l) => !l.tag || l.tag === "Guides"),
  `the edges no face uses joined into two lines, and the bounded guide line a third (${JSON.stringify(top.lines?.map((l) => [l.points.length / 3, l.closed, l.tag]))})`,
);
{
  const [run, square, guide] = top.lines ?? [];
  check(
    !!run && !run.closed && run.points.length === 9 && !!square && !square.closed && square.points.length === 15 && square.points.slice(0, 3).join() === square.points.slice(12).join(),
    "an open run of two edges, and a square of four running back to its start, open so it shows no face",
  );
  check(!!guide && guide.tag === "Guides" && near(guide.points[5], 40), "the guide line from its start to its end, tagged Guides");
  check(top.points?.length === 1 && top.points[0].tag === "Guides" && top.points[0].at.join() === "1,2,3", `the guide point where it was put, tagged Guides (${JSON.stringify(top.points)})`);
}

const placed = unfold(tree);
const byGroup = (g: string): Placed[] => placed.filter((p) => p.label === g);
const groups = [...new Set(placed.map((p) => p.label))];
check(groups.join() === ",Plate,Box,Box 2,Cube,Off,Pair", `unfolded: each shown top-level instance and group, the loose faces in none (${groups.join()})`);

const a = byGroup("Box");
check(a.length === 1 && faceCount(a[0]) === 6 && facesOf(a[0]).every((f) => f.length === 12), "the cube's six faces whole, as quadrilaterals");
check(boxIs(a, [100, 0, 0], [110, 10, 10]), "placed by its translation");
check(!!a[0].color && near(a[0].color.b, 1) && near(a[0].color.r, 0) && a[0].name === "Blue", "unpainted faces take the instance's paint");
check(a[0].tag === "Walls", "and its tag");
check(facesOut(a), "its faces face out");

const m = byGroup("Box 2");
check(boxIs(m, [190, 0, 0], [200, 10, 10]), "a mirrored instance placed mirrored");
check(facesOut(m), "its faces turned back to face out");
check(m.every((p) => !!p.color && near(p.color.r, 242 / 255) && !p.tag), "unpainted and untagged: the file's front colour, no tag");

check(boxIs(byGroup("Cube"), [300, 0, 0], [320, 20, 20]), "a scaled instance scaled");

const p = byGroup("Pair");
check(p.length === 2 && p.some((q) => q.tag === "Walls") && p.some((q) => !q.tag), "a nested instance's tag splits its faces from its untagged sibling's");
// turned a quarter clockwise: (x, y) to (y, 100 − x)
check(boxIs(p, [0, 70, 0], [10, 100, 10]), "nested instances placed through the turned one above them");
check(facesOut(p.filter((q) => q.tag === "Walls")) && facesOut(p.filter((q) => !q.tag)), "and still face out");

const plate = byGroup("Plate");
check(plate.length === 1 && facesOf(plate[0]).every((f) => f.length === 9), "a face with a hole cut into triangles");
check(near(areaOf(plate), 300), "covering the face less its hole");
check(
  facesOf(plate[0]).every((f) => newell(f)[2] > 0),
  "each facing the face's way",
);
check(!!plate[0].color && near(plate[0].color.r, 1) && facesOf(plate[0]).every((f) => near(f[2], -50)), "red, where the group was placed");

const loose = byGroup("");
check(loose.length === 2 && loose.every((q) => faceCount(q) === 1) && near(loose[0].opacity ?? 1, 0.4), "the loose faces, the first see-through as its material");
check(!!loose[1].color && near(loose[1].color.r, 1) && loose[1].name === "Red", "a face painted only on its back takes its back's paint");

const sk = read.skipped;
check(sk["hidden face"] === 6, `the hidden instance's faces left out (${sk["hidden face"]})`);
check(
  sk.text === undefined && sk["endless guide line"] === 1 && sk.dimension === undefined && sk["section plane not upright"] === undefined && read.sections?.length === 1 && sk["section plane"] === undefined && !sk.line && !sk.guide && !sk.image,
  `an endless guide line counted once, the plan dimension drawn, the upright-less section plane counted (${JSON.stringify(sk)})`,
);
// the plan dimension is drawn as its own group, in plan
check(top.groups.map((g) => g.name).join() === "Dimension,Plate", `the dimension is a group of its own, before the Plate (${top.groups.map((g) => g.name).join()})`);
// dimensions in plan and section planes, built with openskp's writer: a plan dimension with a text of its own, an
// elevation and a hidden dimension counted, a dimension inside a component placed plain and turned, and a section plane
// across a sheet's extent in plan, an upright-less and a hidden one counted
type Shp = NonNullable<MeshTreeNode["shapes"]>[number]["shape"];
const lineEnds = (s: Shp | undefined): number[] | null => (s?.kind === "line" ? [s.a.x, s.a.y, s.b.x, s.b.y] : null);
const textOfShape = (s: Shp | undefined): { at: { x: number; y: number }; text: string; angle?: number; hAlign?: number; vAlign?: number } | null =>
  s?.kind === "text" ? { at: s.at, text: s.text, ...(s.angle !== undefined ? { angle: s.angle } : {}), ...(s.hAlign !== undefined ? { hAlign: s.hAlign } : {}), ...(s.vAlign !== undefined ? { vAlign: s.vAlign } : {}) } : null;
const near2 = (p: { x: number; y: number }, x: number, y: number): boolean => near(p.x, x) && near(p.y, y);

const ann = create();
const ruler = ann.addComponentDefinition("Ruler", (d) => {
  d.addFace([
    [0, 0, 0],
    [10, 0, 0],
    [10, 1, 0],
    [0, 1, 0],
  ]);
  d.addDimension([0, 0, 0], [10, 0, 0], [0, 5, 0]);
});
ann.addDimension([0, 0, 0], [30, 0, 0], [0, 10, 0]); // plan, read back as lying up (normal z)
ann.addDimension([0, 0, 0], [0, 0, 10], [0, 5, 0]); // an elevation: its normal lies across the plan
ann.addDimension([0, 0, 0], [5, 0, 0], [0, 3, 0], { hidden: true });
ann.addDimension([0, 20, 0], [0, 0, 0], [5, 0, 0], { text: "Sill" }); // plan, the file's own text
ann.addInstance(ruler, { translation: [100, 0, 0] });
ann.addInstance(ruler, { translation: [0, 100, 0], matrix3x3: turn });
const annRead = parseSkp(ann.toBytes());
const annTop = annRead.tree!.top;
const dimGroups = annTop.groups.filter((g) => g.name === "Dimension");
check(dimGroups.length === 4, `four dimensions drawn: the plan one, the one with its own text, and the ruler's in each of its two placements (${dimGroups.length})`);
check(annRead.skipped["dimension not in plan"] === 1 && annRead.skipped["hidden dimension"] === 1 && annRead.skipped.dimension === undefined, `the elevation and the hidden dimension counted, once each (${JSON.stringify(annRead.skipped)})`);
const [planDim, sillDim, rulerAt, rulerTurned] = dimGroups;
check(planDim.shapes?.length === 6, `a dimension is its line, two extension lines, an end mark at each end and its text (${planDim.shapes?.length})`);
const pl = planDim.shapes ?? [];
// 30 inches along x at y 10: the line 10 inches off the points, in millimetres
const dimLine = lineEnds(pl[0]?.shape);
check(!!dimLine && near(dimLine[0], 0) && near(dimLine[1], 254) && near(dimLine[2], 762) && near(dimLine[3], 254), `the dimension line runs from (0,254) to (762,254) mm (${dimLine})`);
const extA = lineEnds(pl[1]?.shape);
const extB = lineEnds(pl[2]?.shape);
check(!!extA && near(extA[0], 0) && near(extA[1], 0) && near(extA[2], 0) && near(extA[3], 254), `the first extension line runs from its point to the line (${extA})`);
check(!!extB && near(extB[0], 762) && near(extB[1], 0) && near(extB[2], 762) && near(extB[3], 254), `the second runs from the other point to the line (${extB})`);
const planText = textOfShape(pl[5]?.shape);
check(!!planText && near2(planText.at, 381, 254.5) && planText.text === "762" && near(planText.angle ?? 0, 0) && planText.hAlign === 2 && planText.vAlign === 4, `its text is the length in millimetres at the middle, just above the line, not turned (${JSON.stringify(planText)})`);
const sillLine = lineEnds(sillDim.shapes?.[0]?.shape);
check(!!sillLine && near(sillLine[0], 127) && near(sillLine[1], 508) && near(sillLine[2], 127) && near(sillLine[3], 0), `a dimension offset by its vector runs at x 127 mm, from its first point's side (${sillLine})`);
const sillText = textOfShape(sillDim.shapes?.[5]?.shape);
check(!!sillText && sillText.text === "Sill" && near(sillText.angle ?? 0, 90), `the file's own text replaces the measured length, turned along the line (${JSON.stringify(sillText)})`);
// the ruler placed plain: its line is its points moved by its offset, 10 inches long
const rulerLine = lineEnds(rulerAt.shapes?.[0]?.shape);
check(!!rulerLine && near(rulerLine[0], 2540) && near(rulerLine[1], 127) && near(rulerLine[2], 2794) && near(rulerLine[3], 127), `a dimension inside a component comes in at its placement (${rulerLine})`);
// the ruler placed turned: the same length, its text on its midpoint's offset, turned along the line
const turnedLine = lineEnds(rulerTurned.shapes?.[0]?.shape);
const turnedText = textOfShape(rulerTurned.shapes?.[5]?.shape);
const lineLen = turnedLine ? Math.hypot(turnedLine[2] - turnedLine[0], turnedLine[3] - turnedLine[1]) : 0;
// the text reads along the line, turned to within 90 degrees either way
const readable = (deg: number): number => (deg > 90 ? deg - 180 : deg <= -90 ? deg + 180 : deg);
const expectAngle = turnedLine ? readable((Math.atan2(turnedLine[3] - turnedLine[1], turnedLine[2] - turnedLine[0]) * 180) / Math.PI) : NaN;
check(!!turnedLine && near(lineLen, 254, 1e-6), `a turned dimension keeps its length (${lineLen} mm)`);
check(!!turnedText && turnedLine !== null && near(turnedText.text.length, 3) && near(expectAngle, turnedText.angle ?? NaN, 1e-6), `and its text turns with the line (${turnedText?.angle} against ${expectAngle})`);
const midX = turnedLine ? (turnedLine[0] + turnedLine[2]) / 2 : NaN;
const midY = turnedLine ? (turnedLine[1] + turnedLine[3]) / 2 : NaN;
check(!!turnedText && near(Math.hypot(turnedText.at.x - midX, turnedText.at.y - midY), 0.5, 1e-6), "and sits half a millimetre off the middle of the line");
// the end marks and the text's gap are paper sizes: on a 1:48 layer the mark is 48 times as long about its end, and the
// text 48 times as far off the line, while the line itself keeps its model length
const markA = pl[3];
const onPlan = markA ? lineEnds(shapeOnLayer(markA, 48)) : null;
const markLen = onPlan ? Math.hypot(onPlan[2] - onPlan[0], onPlan[3] - onPlan[1]) : 0;
const markMid = onPlan ? { x: (onPlan[0] + onPlan[2]) / 2, y: (onPlan[1] + onPlan[3]) / 2 } : { x: NaN, y: NaN };
check(!!markA?.paper && near(markLen, 2 * 1.5 * 48, 1e-6) && near2(markMid, 0, 254), `an end mark is 3 mm on paper, 144 mm on a 1:48 layer, about the line's end (${markLen})`);
const textOn = pl[5] ? shapeOnLayer(pl[5], 48) : null;
check(textOn?.kind === "text" && near2(textOn.at, 381, 254 + 0.5 * 48) && near(textOn.height, 12 * (25.4 / 72) * 48, 1e-6), `its text is 12 points and half a millimetre off the line on paper at 1:48 (${JSON.stringify(textOn)})`);
const lineOn = lineEnds(shapeOnLayer(pl[0], 48));
check(!!lineOn && near(lineOn[2] - lineOn[0], 762), "the dimension line keeps its length in the model at 1:48");
// the measured length in the file's own units, where a 2021-on file names them, else millimetres
check(
  lengthText(762, "Inches") === '30"' && lengthText(762, "Feet") === "2.5'" && lengthText(1234.5, "Millimeter") === "1234.5" && lengthText(1234.5, "Centimeter") === "123.5cm" && lengthText(1234.5, "Meter") === "1.235m" && lengthText(762, null) === "762",
  `a length in inches, feet, millimetres, centimetres, metres, and millimetres for a file that names none (${["Inches", "Feet", "Millimeter", "Centimeter", "Meter", null].map((u) => lengthText(u === "Inches" || u === "Feet" || u === null ? 762 : 1234.5, u)).join(" ")})`,
);

// a section plane across the sheet's extent in plan, with its name, its arrow, and the upright-less and hidden ones counted
const sec = create();
sec.addGroup((d) =>
  d.addFace([
    [0, 0, 0],
    [100, 0, 0],
    [100, 80, 0],
    [0, 80, 0],
  ]),
);
sec.addSectionPlane([50, 0, 0], [1, 0, 0]);
sec.addSectionPlane([10, 0, 0], [1, 0, 0], { hidden: true });
sec.addSectionPlane([0, 0, 5], [0, 0, 1]);
const secRead = parseSkp(sec.toBytes());
const marks = secRead.tree!.top.groups.filter((g) => g.name === "Section plane");
check(marks.length === 1 && secRead.skipped["hidden section plane"] === 1 && secRead.skipped["section plane not upright"] === undefined && secRead.sections?.length === 1, `one upright section plane drawn, the hidden one counted, the level one a section (${JSON.stringify(secRead.skipped)})`);
const ms = marks[0]?.shapes ?? [];
const cut = lineEnds(ms[0]?.shape);
check(!!cut && near(cut[0], 1270) && near(cut[1], 0) && near(cut[2], 1270) && near(cut[3], 2032), `the plane is a line across the sheet at x 50 in, from y 0 to y 80 in (${cut})`);
const shaft = lineEnds(ms[1]?.shape);
check(!!shaft && near(shaft[0], 1270) && near(shaft[1], 1016) && near(shaft[2], 1276) && near(shaft[3], 1016), `its arrow points along the normal in plan (${shaft})`);
const shaftOn = ms[1] ? lineEnds(shapeOnLayer(ms[1], 48)) : null;
check(!!shaftOn && near(shaftOn[0], 1270) && near(shaftOn[1], 1016) && near(shaftOn[2], 1270 + 6 * 48) && near(shaftOn[3], 1016), `its arrow is 6 mm on paper: 288 mm on a 1:48 layer, from the line (${shaftOn})`);
const label = textOfShape(ms[4]?.shape);
check(!!label && label.text === "Section" && near2(label.at, 1270, 2033.5) && near(label.angle ?? 0, 90), `its label sits at the line's far end (${JSON.stringify(label)})`);

// the text at the origin comes in as text, its pushpin leader (openskp's writer gives one) as a line to the label, 12 points
const textShape = top.shapes?.find((x) => x.shape.kind === "text" && x.shape.text === "note");
check(!!textShape && near(textShape.shape.kind === "text" ? textShape.shape.at.x : 1, 381) && textShape.points === 12, `a text comes in as text at its label, 12 points (${JSON.stringify(textShape)})`);
check(!!top.shapes?.find((x) => x.shape.kind === "line" && near(x.shape.a.x, 0) && near(x.shape.a.y, 0)), "its pushpin leader as a line from the anchor to the label");
// the arc lying flat on the ground comes in as an arc (centre, radius, angles in degrees); the arc standing up stays lines
check(
  (top.shapes ?? []).filter((x) => x.shape.kind === "arc").length === 1 && (top.shapes ?? []).some((x) => x.shape.kind === "arc" && near(x.shape.center.x, 0) && near(x.shape.center.y, -400 * 25.4) && near(x.shape.radius, 50.8) && near(x.shape.startAngle, 0) && near(x.shape.sweepAngle, 90)),
  "an arc lying flat comes in as an arc: centre, 2 inches radius, 0 to 90 degrees",
);


// a second model for what the first doesn't hold: a standing arc (lines), a face on a tag of its own, a
// text in a group (placed with it) and texts in components (placed by each instance beside it, as a symbol
// holding a 2D object would show only that in Top/Plan), and the scene's camera as a named view
const more = create();
const wall = more.addLayer("Walls");
const labelled = more.addComponentDefinition("Labelled", (d) => {
  d.addText("in component", [0, 0, 0]);
});
// a component with a face and a text, inside another component, placed twice (once turned a quarter about z)
const tile = more.addComponentDefinition("Tile", (d) => {
  d.addFace([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]);
  d.addText("tile", [5, 5, 0]);
});
const holder = more.addComponentDefinition("Holder", (d) => {
  d.addInstance(tile, { translation: [100, 0, 0] });
});
more.addGroup(
  (d) => {
    d.addText("in group", [0, 0, 0]);
  },
  { name: "Labels", translation: [0, 400, 0] },
);
more.addInstance(labelled, { translation: [0, 300, 0] });
more.addInstance(holder, { translation: [0, 600, 0] });
more.addInstance(holder, { translation: [0, 800, 0], rotation: { axis: [0, 0, 1], angleRadians: Math.PI / 2 } });
more.addFace(
  [
    [0, 0, 0],
    [10, 0, 0],
    [10, 10, 0],
  ],
  { layer: wall },
);
more.addArc([0, -500, 0], [0, 1, 0], 2, 0, Math.PI / 2);
const extra = parseSkp(more.toBytes());
const extraTop = extra.tree!.top;
check(!!extraTop.lines?.some((l) => l.points.length >= 9) && !extraTop.shapes?.some((x) => x.shape.kind === "arc"), "an arc standing up stays as lines, not an arc");
const wallParts = extraTop.parts.filter((p) => p.tag === "Walls");
check(wallParts.length === 1 && faceCount(wallParts[0]) === 1, `a face on a tag of its own keeps its tag (${extraTop.parts.map((p) => p.tag ?? "-").join()})`);
const grp = extraTop.groups.find((g) => g.name === "Labels");
const leader = grp?.shapes?.find((x) => x.shape.kind === "line");
check(!!grp?.shapes?.some((x) => x.shape.kind === "text" && x.shape.text === "in group") && leader?.shape.kind === "line" && near(leader.shape.a.y, 400 * 25.4), "a text in a group comes in with its group, its leader's anchor placed through the group");
const textAt = (text: string): { x: number; y: number }[] => (extraTop.shapes ?? []).flatMap((x) => (x.shape.kind === "text" && x.shape.text === text ? [x.shape.at] : []));
check(!extra.skipped.text && textAt("in component").length === 1 && near(textAt("in component")[0].x, 15 * 25.4) && near(textAt("in component")[0].y, 315 * 25.4), `a text in a component (one with no faces, so no symbol) comes in at its instance's place, its label at the end of its (15, 15) pushpin leader (${JSON.stringify(textAt("in component"))}, ${JSON.stringify(extra.skipped)})`);
const tiles = textAt("tile");
check(
  tiles.length === 2 && tiles.some((p) => near(p.x, 120 * 25.4) && near(p.y, 620 * 25.4)) && tiles.some((p) => near(p.x, -20 * 25.4) && near(p.y, 920 * 25.4)),
  `a text in a component nested in another comes in once for each placement, through both, its leader turned with it (${JSON.stringify(tiles.map((p) => [p.x / 25.4, p.y / 25.4]))})`,
);
check(extra.tree!.symbols.every((x) => !x.content.shapes?.length), "no symbol holds a 2D object, so each shows its faces in Top/Plan");
check(!!read.views?.named.some((v) => v.name === "Model view" && near(v.location[0], 90 * 25.4) && near(v.location[1], -120 * 25.4) && near(v.location[2], 80 * 25.4)), `the model's camera comes in as a named view at its eye (${read.views?.named.map((v) => v.name).join()})`);
// a 2025 file's scene, as a named view too
const vff = createVff();
vff.addFace([
  [0, 0, 0],
  [10, 0, 0],
  [10, 10, 0],
]);
vff.addScene("Front", [0, -1000, 50], [0, 0, 0], [0, 0, 1], { perspective: true, fov: 50 });
const scened = parseSkp(vff.toBytes()).views?.named.find((v) => v.name === "Front");
check(!!scened && scened.projection === "perspective" && near(scened.location[1], -1000 * 25.4) && near(scened.frustum.top / scened.frustum.right, 0.75) && near(scened.frustum.top / scened.frustum.near, Math.tan((25 * Math.PI) / 180)), `a scene comes in as a named view at its eye, 4 by 3, its 50 degrees up the window's height (${scened?.projection})`);
// a screen text (a note pinned to the window, not the model) is left out and counted: its anchor is no place in the model
const screened = create();
screened.addText("screen note", [0, 0, 0], undefined, { screenPosition: [0.4, 0.4] });
screened.addText("model note", [5, 5, 0]);
const screenRead = parseSkp(screened.toBytes());
const screenTexts = (screenRead.tree?.top.shapes ?? []).flatMap((x) => (x.shape.kind === "text" ? [x.shape.text] : []));
check(!screenTexts.includes("screen note") && screenTexts.includes("model note") && screenRead.skipped["screen text"] === 1, `a screen text is left out and counted, not put at the origin (${JSON.stringify(screenTexts)}, ${JSON.stringify(screenRead.skipped)})`);
// a scene that hides a tag opens with that tag hidden and the model's other tags shown (SketchUp keeps the tags a scene hides)
const tagged = create();
const tagWalls = tagged.addLayer("Walls");
const tagNotes = tagged.addLayer("Notes");
tagged.addFace(
  [
    [0, 0, 0],
    [10, 0, 0],
    [10, 10, 0],
  ],
  { layer: tagWalls },
);
tagged.addFace(
  [
    [0, 0, 0],
    [0, 10, 0],
    [0, 10, 10],
  ],
  { layer: tagNotes },
);
tagged.addScene("Hides notes", [0, -1000, 50], [0, 0, 0], [0, 0, 1], { hiddenLayers: [tagNotes] });
const hiding = parseSkp(tagged.toBytes()).views?.named.find((v) => v.name === "Hides notes");
check(hiding?.classes?.Notes === "hidden" && hiding.classes?.Walls === "visible", `a scene that hides a tag comes in with that tag hidden and the others shown (${JSON.stringify(hiding?.classes)})`);

// into a blank drawing, as File > Import SketchUp puts it: symbols made, instances in their tags' classes
{
  const session = openVwx(blankDrawing("mm"), "blank.vwx");
  const layer = session.doc.layers()[0].id;
  const none = session.doc.classes().find((c) => c.name === "None")!.index;
  const wallsClass = session.createClass("Walls");
  const guidesClass = session.createClass("Guides");
  const classOf = (tag: string | undefined): number => (tag === "Walls" ? wallsClass : tag === "Guides" ? guidesClass : none);
  const node = (n: MeshTreeNode): MeshNode => ({
    parts: n.parts.map((q) => ({ xyz: q.xyz.map((v) => v * 25.4), starts: q.starts })),
    classes: n.parts.map((q) => classOf(q.tag)),
    lines: (n.lines ?? []).map((q) => ({ points: q.points.map((v) => v * 25.4), closed: q.closed, classIndex: classOf(q.tag) })),
    loci: (n.points ?? []).map((q) => ({ at: q.at.map((v) => v * 25.4), classIndex: classOf(q.tag) })),
    groups: n.groups.map((g) => ({ ...node(g), name: g.name, classIndex: classOf(g.tag) })),
    instances: n.instances.map((i) => ({ symbol: i.symbol, matrix: i.matrix.map((v, k) => (k >= 9 ? v * 25.4 : v)), name: i.name, classIndex: classOf(i.tag) })),
  });
  const made = session.addMeshModel(layer, { symbols: tree.symbols.map((x) => ({ name: x.name, content: node(x.content) })), top: node(tree.top) }, none);
  const defs = session.doc.symbolDefs().map((d) => d.name).sort();
  check(made.symbols.length === 3 && defs.join() === "Cube,Cube (Blue),Pair", `three symbol definitions made (${defs.join()})`);
  check(made.instances === 7 && made.meshes === 5, `seven instances placed (five on the layer, two in Pair) and five meshes made: one in each Cube symbol, the Plate's and the two loose faces' (${made.instances}, ${made.meshes})`);
  check(made.lines === 3 && made.loci === 1, `three 3D polygons and a 3D locus made (${made.lines}, ${made.loci})`);
  for (const [when, doc] of [
    ["made", session.doc],
    ["saved and reopened", openVwx(session.doc.toBytes(), "again.vwx").doc],
  ] as const) {
    const held = doc.objects(layer).filter((o) => o.parentId === made.id);
    check(
      held.map((o) => o.typeName).sort().join() === "3d-locus,3d-polygon,3d-polygon,3d-polygon,group,mesh,mesh,symbol,symbol,symbol,symbol,symbol",
      `${when}: the top group holds the five instances, the Plate group, the two loose faces, the three lines and the locus (${held.map((o) => o.typeName).sort().join()})`,
    );
    const polys = held.filter((o) => o.typeName === "3d-polygon");
    check(polys.filter((o) => o.classIndex === guidesClass).length === 1 && held.find((o) => o.typeName === "3d-locus")?.classIndex === guidesClass, `${when}: the guide line and point in the Guides class`);
  }
  const held = session.doc.objects(layer).filter((o) => o.parentId === made.id);
  const box = held.find((o) => o.kind === "symbol" && o.name === "Box");
  check(!!box && box.classIndex === wallsClass, "the tagged instance in its tag's class, by its name");
  // the 3D view: the same faces, in millimetres, where the unfolded tree has them
  const tris = session.doc.model3d().flatMap((m3) => {
    const out: number[][] = [];
    for (let i = 0; i + 8 < m3.triangles.length; i += 9) out.push([...m3.triangles.subarray(i, i + 9)]);
    return out;
  });
  const shown = tris.reduce((n, t) => n + area(t), 0);
  const want = areaOf(placed) * 25.4 ** 2;
  check(near(shown, want, 1e-3 * want), `the 3D view shows the unfolded faces' area (${shown.toFixed(0)} and ${want.toFixed(0)} mm²)`);
  const lo = [0, 1, 2].map((k) => Math.min(...tris.flatMap((t) => [t[k], t[k + 3], t[k + 6]])));
  const hi = [0, 1, 2].map((k) => Math.max(...tris.flatMap((t) => [t[k], t[k + 3], t[k + 6]])));
  const b = box3(placed);
  check([0, 1, 2].every((k) => near(lo[k], b.min[k] * 25.4, 1e-3) && near(hi[k], b.max[k] * 25.4, 1e-3)), `and spans the same box (${lo.map((v) => v.toFixed(1))} to ${hi.map((v) => v.toFixed(1))})`);
  // each cube's twelve triangles face out, the mirrored one's too
  const cubes = session.doc.model3d().filter((m3) => m3.triangles.length === 12 * 9);
  check(
    cubes.length === 6 && cubes.every((m3) => facesOut([{ name: "", ...flatFaces([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((t) => [...m3.triangles.subarray(9 * t, 9 * t + 9)])) }])),
    `each placed cube's triangles in 3D face out, the mirrored one's too (${cubes.length}: ${cubes.map((m3) => `${m3.triangles[0].toFixed(0)}:${facesOut([{ name: "", ...flatFaces([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((t) => [...m3.triangles.subarray(9 * t, 9 * t + 9)])) }])}`).join(" ")})`,
  );
}

// ---- textures ------------------------------------------------------------------------------

/** A PNG of `w` × `h` pixels in two greys, with alpha or without. */
function png(w: number, h: number, alpha: boolean): Uint8Array {
  const crc = (b: Uint8Array): number => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    out.set(data, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const size = alpha ? 4 : 3;
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = alpha ? 6 : 2;
  const raw = Buffer.alloc((1 + w * size) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.fill(x % 2 ? 200 : 60, y * (1 + w * size) + 1 + x * size, y * (1 + w * size) + 1 + (x + 1) * size);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]));
}

{
  // a brick image that SketchUp tiles every 16 inches across and 8 up
  const image = png(4, 2, false);
  const t = create();
  const brick = t.addTextureMaterial("Brick", image, "brick.png", 8, 16);
  t.addGroup((d) => d.addFace([[0, 0, 0], [32, 0, 0], [32, 16, 0], [0, 16, 0]], { material: brick }), { name: "Floor" });
  // pinned: one image across 10 inches along y, two up 20 inches, in a group mirrored in x
  const pins: [[number, number, number], [number, number]][] = [
    [[0, 0, 0], [0, 0]],
    [[0, 10, 0], [1, 0]],
    [[0, 0, 20], [0, 2]],
  ];
  t.addGroup((d) => d.addFace([[0, 0, 0], [0, 10, 0], [0, 10, 20], [0, 0, 20]], { material: brick, frontUv: pins }), { name: "Wall", translation: [5, -50, 0], matrix3x3: mirror });
  const tile = t.addComponentDefinition("Tile", (d) => d.addFace([[0, 0, 0], [16, 0, 0], [16, 8, 0], [0, 8, 0]], { material: brick }));
  t.addInstance(tile, { translation: [100, 0, 0] });
  t.addInstance(tile, { translation: [200, 0, 0], matrix3x3: mirror });
  const file = parseSkp(t.toBytes());
  const tex = file.textures ?? [];
  check(tex.length === 1 && tex[0].name === "Brick" && tex[0].mime === "image/png" && tex[0].size === 16 && tex[0].image.length === image.length, `the textured material's image read once, 16 inches across (${JSON.stringify(tex.map((x) => [x.name, x.mime, x.size]))})`);
  // (u, v) where SketchUp puts the image: a plain one by the face's plane at the tile size, a
  // pinned one by its pins, in images across and up (openskp's writer keeps them over the tile size,
  // as SketchUp does, since 1.8); in inches, in the face's own frame
  const wall = (y: number, z: number): number[] => [y / 10, z / 10];
  const plain = (x: number, y: number): number[] => [x / 16, y / 8];
  const parts = [...file.tree!.top.groups.flatMap((g) => g.parts.map((p) => ({ p, at: g.name }))), ...file.tree!.symbols.flatMap((x) => x.content.parts.map((p) => ({ p, at: x.name })))];
  const uvsRight = parts.every(({ p, at }) =>
    p.texture === 0 &&
    uvsOfPart(p)?.length === faceCount(p) &&
    facesOf(p).every((f, i) => {
      for (let k = 0; k < f.length / 3; k++) {
        // the wall's group is placed: x mirrored about its own 0 and moved 5, y moved -50
        const want = at === "Wall" ? wall(f[3 * k + 1] + 50, f[3 * k + 2]) : plain(f[3 * k], f[3 * k + 1]);
        if (!near(uvsOfPart(p)![i][2 * k], want[0]) || !near(uvsOfPart(p)![i][2 * k + 1], want[1])) return false;
      }
      return true;
    }),
  );
  check(parts.length === 3 && uvsRight, `each corner's (u, v) as SketchUp places the image, a mirrored group's corners keeping theirs (${parts.map(({ p, at }) => `${at}: ${JSON.stringify(uvsOfPart(p))}`).join("; ")})`);

  // into a blank drawing: the image a texture, each textured mesh mapped by UV, kept when saved
  const session = openVwx(blankDrawing("mm"), "blank.vwx");
  const layer = session.doc.layers()[0].id;
  const texture = session.addImageTexture("Brick", { image, mime: "image/png", width: 4, height: 2, size: 16 * 25.4, color: [130, 130, 130], previews: { large: png(256, 256, true), small: png(64, 64, true) } });
  const info = session.doc.resources().find((r) => r.index === texture);
  check(info?.kind === "texture" && near(info.imageSize ?? 0, 16 * 25.4) && info.imagePixels?.width === 4 && info.imageMime === "image/png", `a blank drawing takes the image as a texture (${JSON.stringify(info && [info.kind, info.imageSize, info.imagePixels])})`);
  const node = (n: MeshTreeNode): MeshNode => ({
    parts: n.parts.map((q) => ({ xyz: q.xyz.map((v) => v * 25.4), starts: q.starts })),
    textures: n.parts.map((q) => (q.texture === 0 ? texture : undefined)),
    uvs: n.parts.map((q) => uvsOfPart(q)),
    groups: n.groups.map((g) => ({ ...node(g), name: g.name })),
    instances: n.instances.map((i) => ({ symbol: i.symbol, matrix: i.matrix.map((v, k) => (k >= 9 ? v * 25.4 : v)) })),
  });
  session.addMeshModel(layer, { symbols: file.tree!.symbols.map((x) => ({ name: x.name, content: node(x.content) })), top: node(file.tree!.top) });
  for (const [when, doc] of [
    ["made", session.doc],
    ["saved and reopened", openVwx(session.doc.toBytes(), "again.vwx").doc],
  ] as const) {
    const shown = doc.model3d().filter((m3) => m3.texture === texture && m3.uvs?.length === (m3.triangles.length / 9) * 6);
    // each corner shown: (u, v) as its place in the model says, the mirrored tile's too
    let corners = 0;
    let right = 0;
    for (const m3 of shown) {
      for (let c = 0; c < m3.triangles.length / 3; c++) {
        const [x, y, z] = [0, 1, 2].map((k) => m3.triangles[3 * c + k] / 25.4);
        const want = near(x, 5, 1e-3) ? wall(y + 50, z) : x > 150 ? plain(200 - x, y) : x > 50 ? plain(x - 100, y) : plain(x, y);
        corners++;
        if (near(m3.uvs![2 * c], want[0], 1e-5) && near(m3.uvs![2 * c + 1], want[1], 1e-5)) right++;
      }
    }
    check(shown.length === 4 && corners === 24 && right === corners, `${when}: the 3D view shows the texture on the floor, the wall and both tiles, each corner where SketchUp has it (${shown.length} meshes, ${right} of ${corners} corners)`);
    const tiles = shown.filter((m3) => near(m3.triangles[2], 0) && m3.triangles[0] / 25.4 > 50);
    check(tiles.length === 2 && tiles.every((m3) => [0, 9].every((t) => newell([...m3.triangles.subarray(t, t + 9)])[2] > 0)), `both tiles face up, the mirrored one too (${tiles.length})`);
  }
}

{
  // an image: a 48 by 24 inch picture, standing at y = 300
  const picture = png(4, 2, false);
  const t = create();
  t.addImage(picture, 48, 24, { translation: [0, 300, 0], rotation: { axis: [1, 0, 0], angleRadians: Math.PI / 2 } });
  const file = parseSkp(t.toBytes());
  const [image] = file.tree!.top.groups;
  const face = facesOfMaybe(image?.parts[0])[0] ?? [];
  const b = box3(image?.parts ?? []);
  check(
    file.tree!.top.groups.length === 1 && image.parts.length === 1 && faceCount(image.parts[0]) === 1 && image.parts[0].texture === 0 && file.textures?.[0]?.image.length === picture.length,
    `an image comes in as a group of its one face, showing its picture (${image?.parts.map((q) => [faceCount(q), q.texture])})`,
  );
  check(
    near(area(face), 48 * 24) && near(b.min[1], b.max[1]) && near(Math.abs(b.min[1] - 300), 1 / 25.4) && near(b.max[2], 24),
    `the picture 48 by 24 inches, standing where it was put, lifted a millimetre off its plane (${b.min} to ${b.max})`,
  );
  // its corners at the picture's corners: (0, 0) at its foot's start, (1, 1) at its top's end
  const uv = uvsOfPart(image?.parts[0])?.[0] ?? [];
  const right = face.length === 12 && uv.length === 8 && [0, 1, 2, 3].every((k) => near(uv[2 * k], face[3 * k] / 48, 1e-6) && near(uv[2 * k + 1], face[3 * k + 2] / 24, 1e-6));
  check(right, `its corners at the picture's corners (${uv.map((v) => v.toFixed(3))})`);
  check(!Object.keys(file.skipped).length, `nothing left out (${JSON.stringify(file.skipped)})`);
}

{
  // a great many guide points and a face: every point comes in, none left out
  const t = create();
  t.addGroup((d) => d.addFace([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]), { name: "Plate" });
  const many = 100_000;
  for (let i = 0; i < many; i++) t.addConstructionPoint([i, 0, 0]);
  let file: MeshFile | null = null;
  try {
    file = parseSkp(t.toBytes());
  } catch (err) {
    check(false, `the guide points still come in (${(err as Error).message})`);
  }
  if (file) {
    const points = file.tree!.top.points?.length ?? 0;
    check(
      points === many && !file.skipped["guide point"] && facesOfMaybe(file.tree!.top.groups[0]?.parts[0]).length === 1,
      `all ` + `${many.toLocaleString("en")} guide points come in and none is left out (${points}, ${JSON.stringify(file.skipped)})`,
    );
  }
}

{
  // guides on a tag of their own, hidden ones, and guides inside a group
  const t = create();
  const site = t.addLayer("Site");
  t.addGroup(
    (d) => {
      d.addFace([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]);
      d.addConstructionPoint([5, 5, 0]);
      d.addConstructionPoint([6, 6, 0], { layer: site });
    },
    { name: "Plate", translation: [0, 0, 100] },
  );
  t.addConstructionPoint([1, 0, 0], { layer: site });
  t.addConstructionLine([0, 0, 0], { point2: [0, 10, 0], layer: site });
  t.addConstructionPoint([2, 0, 0], { hidden: true });
  t.addConstructionLine([0, 0, 0], { point2: [0, 0, 10], hidden: true });
  t.addConstructionPoint([3, 0, 0]);
  const file = parseSkp(t.toBytes());
  const top = file.tree!.top;
  const pts = (n: MeshTreeNode): string => JSON.stringify((n.points ?? []).map((q) => [q.at.join(), q.tag]));
  check(pts(top) === JSON.stringify([["1,0,0", "Site"], ["3,0,0", "Guides"]]), `guide points on their own tag, else tagged Guides, the hidden one left out (${pts(top)})`);
  check(top.lines?.length === 1 && top.lines[0].tag === "Site", `the guide line on its tag, the hidden one left out (${JSON.stringify(top.lines?.map((l) => l.tag))})`);
  const plate = top.groups.find((g) => g.name === "Plate");
  check(!!plate && pts(plate) === JSON.stringify([["5,5,100", "Guides"], ["6,6,100", "Site"]]), `the guides inside a group, placed with it (${plate ? pts(plate) : "no group"})`);
  check(file.skipped["hidden guide"] === 2, `the two hidden guides counted (${JSON.stringify(file.skipped)})`);
}

for (const [bytes, what] of [
  [new TextEncoder().encode("not a SketchUp file"), "text"],
  [new Uint8Array(0), "nothing"],
] as const) {
  let message = "";
  try {
    parseSkp(bytes);
  } catch (err) {
    message = (err as Error).message;
  }
  check(message === "it isn't a SketchUp file", `${what} refused as not SketchUp (${message})`);
}

// ---- deeply nested copies, and the refusal's wording ----------------------------------------------

{
  // a doubling chain as openskp's vff_doubling_chain.skp has it: 22 levels, each component holding two placements of the one
  // below it, every placement named. Expanded as groups, that is 2^15 named copies, past the name table's room (65,535 names
  // in all); the reader places 4,096 of them and counts the rest, so the file reads, and what it draws is the first branch
  const t = create();
  let below = t.addComponentDefinition("Chain_0", (d) => d.addFace([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]));
  for (let i = 1; i <= 22; i++) {
    const under = below;
    below = t.addComponentDefinition(`Chain_${i}`, (d) => {
      d.addInstance(under, { name: `inst_${i}_0`, translation: [0, 0, 0] });
      d.addInstance(under, { name: `inst_${i}_1`, translation: [10, 0, 0] });
    });
  }
  t.addInstance(below, { name: "root_0", translation: [0, 0, 0] });
  t.addInstance(below, { name: "root_1", translation: [100, 0, 0] });
  const chain = parseSkp(t.toBytes());
  const groups = (n: MeshTreeNode): number => n.groups.reduce((k, g) => k + 1 + groups(g), 0);
  const named = (n: MeshTreeNode): number => n.groups.reduce((k, g) => k + (g.name ? 1 : 0) + named(g), n.instances.filter((i) => i.name).length);
  const placed = groups(chain.tree!.top);
  check(placed > 0 && placed <= 4096, `a doubling chain of 22 levels reads, with no more than 4,096 deeply nested copies placed (${placed})`);
  check((chain.skipped["deeply nested copy not placed (over 4,096)"] ?? 0) > 0, `the copies past the limit are counted as left out (${chain.skipped["deeply nested copy not placed (over 4,096)"]})`);
  check(named(chain.tree!.top) < 65536, `and they name fewer than 65,536 things (${named(chain.tree!.top)})`);
}

{
  // openskp's own refusal words for a file whose component list it can't find, in words for the person who opened it
  const said = readReason("legacy .skp parse failed: implausible definition count");
  check(/damaged/.test(said) && !/legacy|implausible|definition/.test(said), `a file whose component list openskp can't find is refused in plain words (${said})`);
  check(readReason("some other reason") === "some other reason", "any other reason keeps openskp's wording");
}

// ---- SketchUp's own files ------------------------------------------------------------------

/** the .skp files under a folder, its subfolders too, as paths relative to it */
function skpFiles(folder: string, within = ""): string[] {
  return readdirSync(join(folder, within), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => (e.isDirectory() ? skpFiles(folder, join(within, e.name)) : /\.skp$/i.test(e.name) ? [join(within, e.name)] : []));
}

const dir = process.env.SKP_DIR;
if (dir) {
  const files = skpFiles(dir);
  let read = 0;
  for (const name of files) {
    const bytes = new Uint8Array(readFileSync(join(dir, name)));
    const version = /\{[\d.]+\}/.exec(new TextDecoder("utf-16le").decode(bytes.subarray(0, 96)))?.[0] ?? "";
    let model: MeshFile;
    try {
      model = parseSkp(bytes);
    } catch (err) {
      console.log(`     ${name} ${version}: refused, ${(err as Error).message}`);
      continue;
    }
    read++;
    const all = model.tree ? unfold(model.tree) : [];
    const own = all.reduce((n, q) => n + faceCount(q), 0);
    const kinds = Object.entries(model.skipped).map(([k, n]) => `${n} ${k}`);
    console.log(
      `     ${name} ${version}: ${model.tree?.symbols.length ?? 0} symbols; ${own} faces placed in ${new Set(all.map((q) => q.label)).size} top-level groups and instances; left out ${kinds.join(", ") || "nothing"}`,
    );
    check(all.every((q) => facesOf(q).every((f) => f.length >= 9 && f.length % 3 === 0 && f.every(Number.isFinite))), `${name}: every face has three corners or more, all finite`);
    // openskp's triangles of a file whose copies Rodeo cut short are not built here: openskp expands every placement (its
    // doubling chain is 2^22 of them, which ran this check out of memory), so the comparison is for files with nothing cut
    if (model.skipped["hidden face"] || model.skipped.image || model.skipped["deeply nested copy not placed (over 4,096)"]) continue;
    // openskp's own triangles, each face once, in square metres
    const scene = buildScene(bytes.slice().buffer, { frontSideOnly: true });
    let theirs = 0;
    for (const prim of scene.glbPrimitives) {
      const at = (i: number): number[] => [prim.positions[3 * i], prim.positions[3 * i + 1], prim.positions[3 * i + 2]];
      for (let t = 0; t < prim.indices.length; t += 3) theirs += area([...at(prim.indices[t]), ...at(prim.indices[t + 1]), ...at(prim.indices[t + 2])]);
    }
    const ours = areaOf(all) * 0.0254 ** 2;
    check(near(ours, theirs, 1e-4 * Math.max(1, theirs)), `${name}: the faces cover openskp's triangles' area (${ours.toPrecision(6)} and ${theirs.toPrecision(6)} m²)`);
  }
  console.log(`     ${read} of ${files.length} read`);
}

// A closed box painted only on its back, by which side of it is out: wound fronts out, the back is the inside and the
// faces take the file's front colour, or the paint of the instance placing them; wound backs out, the back is seen and
// takes its paint. A box placed in a painted instance takes that paint when its back is inside.
const shell = create();
const paintRed = shell.addMaterial("Red", [255, 0, 0]);
const paintBlue = shell.addMaterial("Blue", [0, 0, 255]);
const boxFaces = (inward: boolean): [number, number, number][][] => {
  const c = (x: number, y: number, z: number): [number, number, number] => [10 * x, 10 * y, 10 * z];
  const faces: [number, number, number][][] = [
    [c(0, 0, 0), c(0, 1, 0), c(1, 1, 0), c(1, 0, 0)],
    [c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1)],
    [c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1)],
    [c(1, 0, 0), c(1, 1, 0), c(1, 1, 1), c(1, 0, 1)],
    [c(1, 1, 0), c(0, 1, 0), c(0, 1, 1), c(1, 1, 1)],
    [c(0, 1, 0), c(0, 0, 0), c(0, 0, 1), c(0, 1, 1)],
  ];
  return inward ? faces.map((f) => [...f].reverse()) : faces;
};
const outBox = shell.addComponentDefinition("Out Box", (d) => {
  for (const f of boxFaces(false)) d.addFace(f, { backMaterial: paintRed });
});
const inBox = shell.addComponentDefinition("In Box", (d) => {
  for (const f of boxFaces(true)) d.addFace(f, { backMaterial: paintRed });
});
const paintedBox = shell.addComponentDefinition("Painted Box", (d) => {
  for (const f of boxFaces(false)) d.addFace(f, { backMaterial: paintRed });
});
shell.addInstance(outBox, { name: "Out", translation: [0, 0, 0] });
shell.addInstance(inBox, { name: "In", translation: [100, 0, 0] });
shell.addInstance(paintedBox, { name: "Painted", translation: [200, 0, 0], material: paintBlue });
const shellPlaced = unfold(parseSkp(shell.toBytes()).tree!);
const shellOf = (label: string): Placed[] => shellPlaced.filter((p) => p.label === label);
const outParts = shellOf("Out");
check(outParts.reduce((n, p) => n + faceCount(p), 0) === 6 && outParts.every((p) => !p.color || p.color.g > 0.5), `a closed box fronts out, back-only paint: its back is inside, so it shows the front colour (${outParts.map((p) => JSON.stringify(p.color))})`);
const inParts = shellOf("In");
check(inParts.reduce((n, p) => n + faceCount(p), 0) === 6 && inParts.length > 0 && inParts.every((p) => !!p.color && near(p.color.r, 1) && near(p.color.g, 0)), `a closed box backs out, back-only paint: its back is seen, so it takes the back paint (${inParts.map((p) => JSON.stringify(p.color))})`);
const paintedParts = shellOf("Painted");
check(paintedParts.reduce((n, p) => n + faceCount(p), 0) === 6 && paintedParts.length > 0 && paintedParts.every((p) => !!p.color && near(p.color.b, 1) && near(p.color.r, 0)), `a closed box fronts out inside a painted instance, back-only paint: it takes the instance's paint (${paintedParts.map((p) => JSON.stringify(p.color))})`);

// flat section planes come in as horizontal sections, at their height in millimetres, looking the way their normal points:
// down on a plane whose normal is up, up from below one whose normal is down; a hidden one is counted, not made
const flat = create();
flat.addGroup((d) => d.addFace([[0, 0, 0], [100, 0, 0], [100, 80, 0], [0, 80, 0]]));
flat.addSectionPlane([0, 0, 10], [0, 0, 1]);
flat.addSectionPlane([0, 0, 20], [0, 0, -1]);
flat.addSectionPlane([0, 0, 30], [0, 0, 1], { hidden: true });
const flatRead = parseSkp(flat.toBytes());
const made = flatRead.sections ?? [];
check(made.length === 2 && near(made[0].height, 254) && made[0].look === "down" && made[0].name === "Section plane", `a flat plane with its normal up is a section at 10 inches, looking down (${JSON.stringify(made)})`);
check(made[1]?.height === 508 && made[1]?.look === "up" && made[1]?.name === "Section plane", `one whose normal points down is a section at 20 inches, looking up (${JSON.stringify(made[1])})`);
check(flatRead.skipped["hidden section plane"] === 1 && flatRead.tree!.top.groups.every((g) => g.name !== "Section plane"), "the hidden one counted, and no flat plane left as a line on plan");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
