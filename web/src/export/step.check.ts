// Node check of the STEP export. Run from web/: npx tsx src/export/step.check.ts

import assert from "node:assert/strict";
import "../convert/node.ts";
import type { MeshPart } from "@rodeo.build/format";
import type { MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { occtLib } from "../app/occtLib.ts";
import { readStep } from "@rodeo.build/step/read";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { exportStep, STEP_DEFAULT, STEP_VERSIONS, type StepVersion } from "@rodeo.build/step/write";
import { faceCount } from "@rodeo.build/format";

type V3 = [number, number, number];

/** A box's 12 triangles, counter-clockwise from outside. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip: number[] = []): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.filter((_, i) => !skip.includes(i)).flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

const model = (objects: { name: string; pieces: { color: string; triangles: number[] }[] }[], layer = "Design Layer-1"): Model3D => ({
  layers: [
    {
      id: "L",
      name: layer,
      elevation: 0,
      objects: objects.map((o, i) => ({ id: `o${i}`, name: o.name, className: "None", pieces: o.pieces.map((p) => ({ color: p.color, opacity: 1, triangles: new Float32Array(p.triangles) })) })),
    },
  ],
});

/** The arguments of a STEP entity's text, split at its top-level commas. */
function args(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let cur = "";
  for (const ch of body) {
    if (ch === "'") quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (!quoted && depth === 0 && ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

const ARITY: Record<string, number> = {
  APPLICATION_CONTEXT: 1,
  APPLICATION_PROTOCOL_DEFINITION: 4,
  PRODUCT_CONTEXT: 3,
  PRODUCT: 4,
  PRODUCT_RELATED_PRODUCT_CATEGORY: 3,
  PRODUCT_DEFINITION_FORMATION: 3,
  PRODUCT_DEFINITION_CONTEXT: 3,
  PRODUCT_DEFINITION: 4,
  PRODUCT_DEFINITION_SHAPE: 3,
  UNCERTAINTY_MEASURE_WITH_UNIT: 4,
  CARTESIAN_POINT: 2,
  DIRECTION: 2,
  AXIS2_PLACEMENT_3D: 4,
  SHAPE_REPRESENTATION: 3,
  SHAPE_DEFINITION_REPRESENTATION: 2,
  COLOUR_RGB: 4,
  FILL_AREA_STYLE_COLOUR: 2,
  FILL_AREA_STYLE: 2,
  SURFACE_STYLE_FILL_AREA: 1,
  SURFACE_SIDE_STYLE: 2,
  SURFACE_STYLE_USAGE: 2,
  PRESENTATION_STYLE_ASSIGNMENT: 1,
  VERTEX_POINT: 2,
  VECTOR: 3,
  LINE: 3,
  EDGE_CURVE: 5,
  ORIENTED_EDGE: 5,
  EDGE_LOOP: 2,
  FACE_OUTER_BOUND: 3,
  PLANE: 2,
  ADVANCED_FACE: 4,
  CLOSED_SHELL: 2,
  OPEN_SHELL: 2,
  MANIFOLD_SOLID_BREP: 2,
  SHELL_BASED_SURFACE_MODEL: 2,
  STYLED_ITEM: 3,
  PRESENTATION_LAYER_ASSIGNMENT: 3,
  SHAPE_REPRESENTATION_RELATIONSHIP: 4,
  ADVANCED_BREP_SHAPE_REPRESENTATION: 3,
  MANIFOLD_SURFACE_SHAPE_REPRESENTATION: 3,
  MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION: 3,
  MECHANICAL_CONTEXT: 3,
  DESIGN_CONTEXT: 3,
  PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE: 4,
  ORGANIZATION: 3,
  PERSON: 6,
  PERSON_AND_ORGANIZATION: 2,
  PERSON_AND_ORGANIZATION_ROLE: 1,
  CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT: 3,
  COORDINATED_UNIVERSAL_TIME_OFFSET: 3,
  LOCAL_TIME: 4,
  CALENDAR_DATE: 3,
  DATE_AND_TIME: 2,
  DATE_TIME_ROLE: 1,
  CC_DESIGN_DATE_AND_TIME_ASSIGNMENT: 3,
  APPROVAL_STATUS: 1,
  APPROVAL: 2,
  APPROVAL_ROLE: 1,
  APPROVAL_PERSON_ORGANIZATION: 3,
  APPROVAL_DATE_TIME: 2,
  CC_DESIGN_APPROVAL: 2,
  SECURITY_CLASSIFICATION_LEVEL: 1,
  SECURITY_CLASSIFICATION: 3,
  CC_DESIGN_SECURITY_CLASSIFICATION: 2,
};

interface Entity {
  readonly type: string;
  readonly args: string[];
}

/** The file's entities by number, checked: numbered in order, of known types and arities, every reference to one there. */
function read(text: string, schema = "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));"): Map<number, Entity> {
  assert.ok(text.startsWith("ISO-10303-21;\nHEADER;"));
  assert.ok(text.includes(schema));
  assert.ok(text.trimEnd().endsWith("END-ISO-10303-21;"));
  const data = text.slice(text.indexOf("DATA;\n") + 6, text.lastIndexOf("ENDSEC;"));
  const out = new Map<number, Entity>();
  for (const line of data.trim().split("\n")) {
    const m = /^#(\d+)=(.*);$/.exec(line);
    assert.ok(m, line);
    const n = Number(m[1]);
    assert.equal(n, out.size + 1, "numbered in order");
    const body = m[2];
    const simple = /^([A-Z_0-9]+)\((.*)\)$/.exec(body);
    if (simple && !body.startsWith("(")) {
      const a = args(simple[2]);
      assert.ok(simple[1] in ARITY, `unknown ${simple[1]}`);
      assert.equal(a.length, ARITY[simple[1]], line);
      out.set(n, { type: simple[1], args: a });
    } else out.set(n, { type: "COMPLEX", args: [body] });
  }
  for (const [n, e] of out) for (const r of e.args.join(",").matchAll(/#(\d+)/g)) assert.ok(out.has(Number(r[1])), `#${n} refers to #${r[1]}`);
  return out;
}

const refs = (s: string): number[] => [...s.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
const nums = (s: string): number[] => s.replace(/[()]/g, "").split(",").map(Number);
const ofType = (es: Map<number, Entity>, type: string): [number, Entity][] => [...es].filter(([, e]) => e.type === type);
const pointOf = (es: Map<number, Entity>, vertex: number): V3 => nums(es.get(refs(es.get(vertex)!.args[1])[0])!.args[1]) as V3;

/** Checks a closed shell: its loops run on, each edge twice opposite ways, V − E + F = 2, its faces' normals out from `centre`. */
function checkSolid(es: Map<number, Entity>, shell: number, centre: V3): { v: number; e: number; f: number } {
  const faces = refs(es.get(shell)!.args[1]);
  const uses = new Map<number, string[]>();
  const vertices = new Set<number>();
  for (const f of faces) {
    const face = es.get(f)!;
    assert.equal(face.type, "ADVANCED_FACE");
    const loop = es.get(refs(es.get(refs(face.args[1])[0])!.args[1])[0])!;
    const ends = refs(loop.args[1]).map((o) => {
      const oe = es.get(o)!;
      const ec = es.get(refs(oe.args[3])[0])!;
      const forward = oe.args[4] === ".T.";
      uses.set(refs(oe.args[3])[0], [...(uses.get(refs(oe.args[3])[0]) ?? []), oe.args[4]]);
      const [a, b] = [refs(ec.args[1])[0], refs(ec.args[2])[0]];
      vertices.add(a).add(b);
      return forward ? [a, b] : [b, a];
    });
    ends.forEach(([, end], i) => assert.equal(end, ends[(i + 1) % ends.length][0], "the loop runs on"));
    // the plane's normal points away from the middle
    const axes = es.get(refs(es.get(refs(face.args[2])[0])!.args[1])[0])!;
    const normal = nums(es.get(refs(axes.args[2])[0])!.args[1]);
    const at = pointOf(es, ends[0][0]);
    const outward = normal.reduce((s, c, k) => s + c * (at[k] - centre[k]), 0);
    assert.ok(outward > 0, "the normal runs out");
  }
  for (const [, u] of uses) assert.deepEqual(u.sort(), [".F.", ".T."], "each edge once each way");
  const v = vertices.size;
  const e = uses.size;
  const f = faces.length;
  assert.equal(v - e + f, 2, "Euler");
  return { v, e, f };
}

// a cube: one solid of six faces, 8 vertices and 12 edges
{
  const r = exportStep(model([{ name: "Cube", pieces: [{ color: "#ff0000", triangles: box(0, 0, 0, 1000, 1000, 1000) }] }]), false, "Test", new Date("2026-11-03T12:00:00Z"));
  assert.deepEqual([r.solids, r.surfaces, r.faces], [1, 0, 6]);
  const es = read(r.text);
  assert.ok(r.text.includes("FILE_NAME('Test.stp','2026-11-03T12:00:00'"));
  assert.ok(r.text.includes("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))"));
  const [[, brep]] = ofType(es, "MANIFOLD_SOLID_BREP");
  assert.equal(brep.args[0], "'Cube'");
  assert.deepEqual(checkSolid(es, refs(brep.args[1])[0], [500, 500, 500]), { v: 8, e: 12, f: 6 });
  assert.equal(ofType(es, "ADVANCED_BREP_SHAPE_REPRESENTATION").length, 1);
  assert.equal(ofType(es, "MANIFOLD_SURFACE_SHAPE_REPRESENTATION").length, 0);
  assert.deepEqual(ofType(es, "COLOUR_RGB").map(([, e]) => e.args.slice(1)), [["1.", "0.", "0."]]);
  assert.equal(ofType(es, "STYLED_ITEM").length, 1);
  const [[, layer]] = ofType(es, "PRESENTATION_LAYER_ASSIGNMENT");
  assert.equal(layer.args[0], "'Design Layer-1'");
  // a corner's point
  assert.ok(ofType(es, "CARTESIAN_POINT").some(([, e]) => e.args[1] === "(1000.,1000.,1000.)"));
}

// trimmed surfaces: a cube as six bodies of one face each
{
  const r = exportStep(model([{ name: "Cube", pieces: [{ color: "#808080", triangles: box(0, 0, 0, 1000, 1000, 1000) }] }]), true, "Test");
  assert.deepEqual([r.solids, r.surfaces, r.faces], [0, 6, 6]);
  const es = read(r.text);
  assert.equal(ofType(es, "OPEN_SHELL").length, 6);
  assert.equal(ofType(es, "EDGE_CURVE").length, 24, "no edge shared between bodies");
  assert.equal(ofType(es, "MANIFOLD_SURFACE_SHAPE_REPRESENTATION").length, 1);
}

// an open box (no top) is a surface model; two boxes apart in one object are two solids
{
  const r = exportStep(
    model([
      { name: "Tray", pieces: [{ color: "#00ff00", triangles: box(0, 0, 0, 500, 500, 200, [1]) }] },
      { name: "Pair", pieces: [{ color: "#0000ff", triangles: [...box(0, 0, 0, 100, 100, 100), ...box(300, 0, 0, 400, 100, 100)] }] },
    ]),
    false,
    "Test",
  );
  assert.deepEqual([r.solids, r.surfaces, r.faces], [2, 1, 17]);
  const es = read(r.text);
  const breps = ofType(es, "MANIFOLD_SOLID_BREP");
  assert.deepEqual(
    breps.map(([, e]) => e.args[0]),
    ["'Pair'", "'Pair'"],
  );
  checkSolid(es, refs(breps[0][1].args[1])[0], [50, 50, 50]);
  checkSolid(es, refs(breps[1][1].args[1])[0], [350, 50, 50]);
  assert.equal(ofType(es, "SHELL_BASED_SURFACE_MODEL")[0][1].args[0], "'Tray'");
  assert.equal(ofType(es, "PRESENTATION_LAYER_ASSIGNMENT")[0][1].args[2].match(/#/g)?.length, 3);
}

// a box whose top is another colour: still one solid, its top styled on its own
{
  const r = exportStep(
    model([
      {
        name: "Lid é",
        pieces: [
          { color: "#ff0000", triangles: box(0, 0, 0, 1000, 1000, 1000, [1]) },
          { color: "#0000ff", triangles: box(0, 0, 0, 1000, 1000, 1000, [0, 2, 3, 4, 5]) },
        ],
      },
    ]),
    false,
    "Test",
  );
  assert.deepEqual([r.solids, r.surfaces, r.faces], [1, 0, 6]);
  const es = read(r.text);
  const [[, brep]] = ofType(es, "MANIFOLD_SOLID_BREP");
  assert.equal(brep.args[0], "'Lid \\X2\\00E9\\X0\\'");
  checkSolid(es, refs(brep.args[1])[0], [500, 500, 500]);
  const styledItems = ofType(es, "STYLED_ITEM").map(([, e]) => es.get(refs(e.args[2])[0])!.type);
  assert.deepEqual(styledItems, ["MANIFOLD_SOLID_BREP", "ADVANCED_FACE"]);
  assert.equal(ofType(es, "COLOUR_RGB").length, 2);
}

// a box with its bottom wound as its top (as an extrude's caps come) and one inside out: turned to close, facing out
{
  const flipped = (tris: number[]): number[] => {
    const out = [...tris];
    for (let i = 0; i < out.length; i += 9) for (let k = 0; k < 3; k++) [out[i + 3 + k], out[i + 6 + k]] = [out[i + 6 + k], out[i + 3 + k]];
    return out;
  };
  const capUp = [...flipped(box(0, 0, 0, 1000, 1000, 1000, [1, 2, 3, 4, 5])), ...box(0, 0, 0, 1000, 1000, 1000, [0])];
  const r = exportStep(
    model([
      { name: "Caps", pieces: [{ color: "#ff0000", triangles: capUp }] },
      { name: "Inside out", pieces: [{ color: "#ff0000", triangles: flipped(box(2000, 0, 0, 3000, 1000, 1000)) }] },
    ]),
    false,
    "Test",
  );
  assert.deepEqual([r.solids, r.surfaces], [2, 0]);
  const es = read(r.text);
  const breps = ofType(es, "MANIFOLD_SOLID_BREP");
  checkSolid(es, refs(breps[0][1].args[1])[0], [500, 500, 500]);
  checkSolid(es, refs(breps[1][1].args[1])[0], [2500, 500, 500]);
}

// a lone triangle, and nothing at all
{
  const r = exportStep(model([{ name: "Tri", pieces: [{ color: "#000000", triangles: [0, 0, 0, 100, 0, 0, 0, 100, 0] }] }]), false, "Test");
  assert.deepEqual([r.solids, r.surfaces, r.faces], [0, 1, 1]);
  read(r.text);
  const none = exportStep({ layers: [] }, false, "Empty");
  assert.deepEqual([none.solids, none.surfaces, none.faces], [0, 0, 0]);
  read(none.text);
}

// the versions. Each writes its own schema line and its own entities; read back in OpenCascade (occt-import-js),
// it gives the same shapes, faces and triangles the writer counted, and the colours its schema has (AP203 has none).
const SCHEMA_LINE: Record<StepVersion, string> = {
  ap203: "FILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));",
  ap214: "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
  ap242: "FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));",
};

/** An L-shaped prism, 1000 mm high, its top and bottom L-shaped (non-convex) faces, as four triangles each. */
function lPrism(): number[] {
  const outline: [number, number][] = [[0, 0], [2000, 0], [2000, 1000], [1000, 1000], [1000, 2000], [0, 2000]];
  const fan: [number, number][][] = [
    [[0, 0], [2000, 0], [2000, 1000]],
    [[0, 0], [2000, 1000], [1000, 1000]],
    [[0, 0], [1000, 1000], [1000, 2000]],
    [[0, 0], [1000, 2000], [0, 2000]],
  ];
  const at = ([x, y]: [number, number], z: number): V3 => [x, y, z];
  const out: number[] = [];
  for (const [a, b, c] of fan) out.push(...at(a, 1000), ...at(b, 1000), ...at(c, 1000));
  for (const [a, b, c] of fan) out.push(...at(a, 0), ...at(c, 0), ...at(b, 0));
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length];
    out.push(...at(p, 0), ...at(q, 0), ...at(q, 1000), ...at(p, 0), ...at(q, 1000), ...at(p, 1000));
  });
  return out;
}

/** The model a version check writes: a red box and a red box with a blue top, 3 m apart. */
const twoColours = (): Model3D => model([{ name: "Red box", pieces: [{ color: "#ff0000", triangles: box(0, 0, 0, 1000, 1000, 1000) }] }, { name: "Lid", pieces: [{ color: "#ff0000", triangles: box(3000, 0, 0, 4000, 1000, 1000, [1]) }, { color: "#0000ff", triangles: box(3000, 0, 0, 4000, 1000, 1000, [0, 2, 3, 4, 5]) }] }]);
/** A non-convex L-shaped bracket in green and a red box beside it. */
const lAndBox = (): Model3D => model([{ name: "Bracket", pieces: [{ color: "#00ff00", triangles: lPrism() }] }, { name: "Box", pieces: [{ color: "#ff0000", triangles: box(5000, 0, 0, 6000, 1000, 1000) }] }]);
/** A cube, its six faces as six bodies, blue. */
const blueCube = (): Model3D => model([{ name: "Cube", pieces: [{ color: "#0000ff", triangles: box(0, 0, 0, 1000, 1000, 1000) }] }]);

/** Every part of a read tree, its groups' too. */
function partsOf(n: MeshTreeNode): MeshPart[] {
  return [...n.parts, ...n.groups.flatMap(partsOf)];
}

/** A read file's top node. */
function topOf(f: { tree?: { top: MeshTreeNode } }): MeshTreeNode {
  if (!f.tree) throw new Error("the reader gave no tree");
  return f.tree.top;
}

/** A part's colour as #rrggbb, or "" for none. */
function hexOf(p: MeshPart): string {
  if (!p.color) return "";
  return "#" + [p.color.r, p.color.g, p.color.b].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("");
}

/** The triangles of a part set: each face of a part is one triangle. */
const triangles = (parts: readonly MeshPart[]): number => parts.reduce((n, p) => n + faceCount(p), 0);

const occt = await occtLib();
const when = new Date("2026-11-29T10:15:30Z");
const bytesText = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The cases: the model, whether each face is a body, the shapes, faces and triangles it must read back as, and its colours. */
const cases: { name: string; model: () => Model3D; trimmed: boolean; shapes: number; solids: number; faces: number; triangles: number; colours: string[] }[] = [
  { name: "two colours", model: twoColours, trimmed: false, shapes: 2, solids: 2, faces: 12, triangles: 24, colours: ["#0000ff", "#ff0000"] },
  { name: "non-convex L and a box", model: lAndBox, trimmed: false, shapes: 2, solids: 2, faces: 14, triangles: 32, colours: ["#00ff00", "#ff0000"] },
  { name: "trimmed cube", model: blueCube, trimmed: true, shapes: 6, solids: 0, faces: 6, triangles: 12, colours: ["#0000ff"] },
];

for (const version of STEP_VERSIONS) {
  for (const c of cases) {
    const r = exportStep(c.model(), c.trimmed, "Test", when, version);
    const what = `STEP ${version}, ${c.name}`;
    read(r.text, SCHEMA_LINE[version]);
    assert.equal(r.text.match(/FILE_SCHEMA/g)?.length, 1, "one schema line");
    assert.ok(r.text.includes(`\n${SCHEMA_LINE[version]}\n`), "the schema line is the file's");
    assert.deepEqual([r.solids, r.faces], [c.solids, c.faces], `${what}: the writer's solids and faces`);
    assert.equal(r.solids + r.surfaces, c.shapes, `${what}: the writer's shapes`);
    const raw = occt.ReadStepFile(bytesText(r.text), null);
    assert.ok(raw.success, `${what}: OpenCascade reads it`);
    assert.equal(raw.meshes.length, c.shapes, `${what}: shapes read back`);
    assert.equal(raw.meshes.reduce((n, m) => n + m.brep_faces.length, 0), c.faces, `${what}: faces read back`);
    assert.equal(raw.meshes.reduce((n, m) => n + m.index.array.length / 3, 0), c.triangles, `${what}: triangles read back`);
    const parts = partsOf(topOf(await readStep(bytesText(r.text), async () => occt)));
    assert.equal(triangles(parts), c.triangles, `${what}: Rodeo reads the same triangles`);
    const colours = [...new Set(parts.map(hexOf).filter((h) => h !== ""))].sort();
    if (version === "ap203") assert.deepEqual(colours, [], `${what}: no colours, AP203 has none`);
    else assert.deepEqual(colours, c.colours, `${what}: colours read back`);
    console.log(`ok   ${what}: ${c.shapes} shapes (${c.solids} solids), ${c.faces} faces, ${c.triangles} triangles, ${colours.length} colours`);
  }
  if (version === "ap203") {
    const text = exportStep(twoColours(), false, "Test", when, version).text;
    for (const entity of ["STYLED_ITEM", "COLOUR_RGB", "PRESENTATION_LAYER_ASSIGNMENT", "MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION"]) assert.ok(!text.includes(`${entity}(`), `AP203 has no ${entity}`);
    for (const entity of ["CC_DESIGN_APPROVAL", "CC_DESIGN_SECURITY_CLASSIFICATION", "CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT", "CC_DESIGN_DATE_AND_TIME_ASSIGNMENT"]) assert.ok(text.includes(`${entity}(`), `AP203 carries ${entity}`);
    assert.ok(text.includes("APPLICATION_PROTOCOL_DEFINITION('international standard','config_control_design',1994,"), "AP203's protocol");
    console.log("ok   STEP ap203: no colour or layer entities; the configuration entities are there");
  }
}
{
  const text = exportStep(twoColours(), false, "Test", when).text;
  assert.equal(text, exportStep(twoColours(), false, "Test", when, "ap214").text, "the default is AP214");
  assert.equal(STEP_DEFAULT, "ap214");
  assert.ok(text.includes(SCHEMA_LINE.ap214), "the default's schema is AP214's");
  assert.throws(() => exportStep(twoColours(), false, "Test", when, "ap999" as StepVersion), { message: "Rodeo doesn't write STEP ap999 (it writes ap203, ap214, ap242)" });
  console.log("ok   STEP: the default is AP214; an unknown version is refused");
}

console.log("step: all passed");
