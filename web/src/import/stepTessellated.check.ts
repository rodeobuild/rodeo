// Checks the tessellated geometry, the PMI and the property reading of STEP files. Run from web/:
//   npx tsx src/import/stepTessellated.check.ts
// Every case is built here as STEP text, so nothing is needed from outside: a COMPLEX_TRIANGULATED_FACE read by its strips,
// its fans and its pnindex; a tessellated-only product read as a part with its colour and its product's name; an assembly
// whose child is moved by 100 mm in x (its triangles come out at x 100 to 110); a product with a B-rep and a tessellated
// copy of its body (the B-rep kept); graphical PMI polylines on an annotation plane's name; and a validation property's
// area as an Object Info set. With STEP_PMI_SAMPLES set to a folder of public STEP files (never committed), each file is
// read through readStep and printed as one row: parts, triangles, PMI lines and the property sets its parts carry.
// NIST's MBE PMI test models (public domain, US government) are the intended files.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { occtLib } from "./occt.ts";
import { readStep } from "./step.ts";
import type { MeshFile, MeshPart, MeshTreeNode } from "./mesh.ts";
import { placedSolidsOf } from "./stepAssembly.ts";
import { layersOfStep } from "./stepLayers.ts";
import { faceTriangles, tessContext } from "./stepTessellated.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A STEP file's text from its DATA lines, with the header and the millimetre unit every case needs. */
function stepText(data: string[]): string {
  return [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('check'),'2;1');",
    "FILE_NAME('check.stp','',(''),(''),'','','');",
    "FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));",
    "ENDSEC;",
    "DATA;",
    ...data,
    "ENDSEC;",
    "END-ISO-10303-21;",
  ].join("\n");
}

/** The product, definition and shape chain of one product, numbered from `n`: its PDS is `n+4`, its definition `n+3`. */
function productChain(n: number, name: string, ctx: number): string[] {
  return [
    `#${n}=PRODUCT('${name}','${name}','',(#${ctx}));`,
    `#${n + 1}=PRODUCT_DEFINITION_FORMATION('','',#${n});`,
    `#${n + 2}=PRODUCT_DEFINITION('design','',#${n + 1},#${ctx + 1});`,
    `#${n + 3}=PRODUCT_DEFINITION_SHAPE('','',#${n + 2});`,
  ];
}

/** The common entities: a product context, a unit (millimetre) and a colour for styled items. */
const COMMON = [
  "#2=PRODUCT_CONTEXT('',#3,'mechanical');",
  "#3=APPLICATION_CONTEXT('check');",
  "#4=PRODUCT_DEFINITION_CONTEXT('',#2,'design');",
  "#5=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));",
  "#6=GEOMETRIC_REPRESENTATION_CONTEXT(3);",
];

/** A square of side 10 mm as a COMPLEX_TRIANGULATED_FACE, its corners numbered through pnindex (4,3,2,1). */
const SQUARE_COORDS = "#20=COORDINATES_LIST('',4,((0.,0.,0.),(10.,0.,0.),(10.,10.,0.),(0.,10.,0.)));";

/** Area and the triangles of a flat triangle list (nine numbers each). */
function area(t: readonly number[]): number {
  const [ax, ay, az, bx, by, bz, cx, cy, cz] = t as [number, number, number, number, number, number, number, number, number];
  const u = [bx - ax, by - ay, bz - az];
  const v = [cx - ax, cy - ay, cz - az];
  return Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

/** A file's top tree (every file read here has one). */
function topOf(f: MeshFile): MeshTreeNode {
  return (f.tree as NonNullable<MeshFile["tree"]>).top;
}

/** The parts of a tree, all of them, and its lines. */
function partsOf(n: MeshTreeNode): MeshPart[] {
  return [...n.parts, ...n.groups.flatMap(partsOf)];
}

const occt = await occtLib();
const load = async () => occt;

// 1. strips and pnindex: a strip alternates its winding and its corners are looked up through pnindex (4,3,2,1)
{
  const text = stepText([
    ...COMMON,
    SQUARE_COORDS,
    "#21=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(4,3,2,1),((1,2,3,4)),());",
    "#22=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(4,3,2,1),(),((1,2,3,4)));",
    "#23=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,1,2)),());",
    "#24=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,9)),());",
  ]);
  const layers = layersOfStep(text);
  const ctx = tessContext(layers.ents, 1);
  const strip = faceTriangles(ctx, 21) ?? [];
  check(strip.length === 2, `a strip of four corners makes two triangles (${strip.length})`);
  check(strip.length === 2 && near(area(strip[0] as number[]) + area(strip[1] as number[]), 100), "the strip's two triangles cover the 10 mm square (100 mm2)");
  // corner 1 is index 4 of the coordinates (0,10,0): the first triangle starts there
  check(strip.length > 0 && near((strip[0] as number[])[0] as number, 0) && near((strip[0] as number[])[1] as number, 10), "pnindex maps the first strip corner to coordinate 4 (0, 10, 0)");
  const fan = faceTriangles(ctx, 22) ?? [];
  check(fan.length === 2 && near(area(fan[0] as number[]) + area(fan[1] as number[]), 100), `a fan of four corners makes two triangles covering the square (${fan.length})`);
  const bad = faceTriangles(ctx, 23) ?? [];
  check(bad.length === 0 && Object.keys(ctx.skipped).length === 0, "a triangle with a repeated corner (a strip's turn) has no area: dropped, and not counted as left out");
  const out = faceTriangles(ctx, 24) ?? [];
  check(out.length === 0 && ctx.skipped["triangle with a corner its points don't have"] === 1, "a triangle with a corner past its points is left out and counted");
}

// 2. a tessellated-only product: one part named for the product, its colour from the styled item, 2 triangles
const colour = [
  "#40=COLOUR_RGB('',0.2,0.4,0.6);",
  "#41=FILL_AREA_STYLE_COLOUR('',#40);",
  "#42=FILL_AREA_STYLE('',(#41));",
  "#43=SURFACE_STYLE_FILL_AREA(#42);",
  "#44=SURFACE_SIDE_STYLE('',(#43));",
  "#45=SURFACE_STYLE_USAGE(.BOTH.,#44);",
  "#46=PRESENTATION_STYLE_ASSIGNMENT((#45));",
  "#47=STYLED_ITEM('',(#46),#31);",
];
const PRODUCT_ONLY = [
  ...COMMON,
  ...productChain(7, "Bar", 2),
  SQUARE_COORDS,
  "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
  "#31=TESSELLATED_SOLID('Bar',(#30),$);",
  "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
  "#33=SHAPE_DEFINITION_REPRESENTATION(#10,#32);",
  ...colour,
];
{
  const f = await readStep(new TextEncoder().encode(stepText(PRODUCT_ONLY)), load);
  const parts = partsOf(topOf(f));
  check(parts.length === 1 && parts[0]?.name === "Bar", `a tessellated-only product reads as one part named for it (${parts.map((p) => p.name).join(", ")})`);
  check(parts[0]?.faces.length === 2, `its square is two triangles (${parts[0]?.faces.length})`);
  const c = parts[0]?.color;
  check(!!c && near(c.r, 0.2) && near(c.g, 0.4) && near(c.b, 0.6), "its colour is the one the file gives (0.2, 0.4, 0.6), as written");
  check(topOf(f).lines === undefined && !topOf(f).groups.some((g) => g.name === "PMI"), "no PMI, so no lines");
}

// 3. placement: the child's frame is moved to x = 100 by its usage, so its triangles come out at x 100 to 110
{
  const text = stepText([
    ...COMMON,
    ...productChain(7, "Top", 2),
    ...productChain(11, "Bar", 2),
    "#40=NEXT_ASSEMBLY_USAGE_OCCURRENCE('1','','',#9,#13,$);",
    "#41=(REPRESENTATION_RELATIONSHIP('','',#16,#17)REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#79)SHAPE_REPRESENTATION_RELATIONSHIP('',''));",
    "#42=CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#41,#43);",
    "#43=PRODUCT_DEFINITION_SHAPE('','',#40);",
    "#79=ITEM_DEFINED_TRANSFORMATION('','',#80,#82);",
    "#80=AXIS2_PLACEMENT_3D('',#81,#83,#84);",
    "#81=CARTESIAN_POINT('',(0.,0.,0.));",
    "#82=AXIS2_PLACEMENT_3D('',#85,#83,#84);",
    "#85=CARTESIAN_POINT('',(100.,0.,0.));",
    "#83=DIRECTION('',(0.,0.,1.));",
    "#84=DIRECTION('',(1.,0.,0.));",
    SQUARE_COORDS,
    "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
    "#31=TESSELLATED_SOLID('Bar',(#30),$);",
    "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
    "#34=SHAPE_DEFINITION_REPRESENTATION(#14,#32);",
  ]);
  const f = await readStep(new TextEncoder().encode(text), load);
  const parts = partsOf(topOf(f));
  const xs = parts.flatMap((p) => p.faces.flatMap((t) => [t[0] as number, t[3] as number, t[6] as number]));
  check(parts.length === 1 && xs.length > 0 && Math.min(...xs) > 99.9 && Math.max(...xs) < 110.1, `an assembly's child is placed by its usage (x from ${Math.min(...xs)} to ${Math.max(...xs)})`);
  check(topOf(f).groups.length === 0, "a leaf of the top product is a part at the top, as occt's leaves are");
}

// 4. a B-rep and a tessellated copy of one product's body: the B-rep is kept and the copy counted
{
  const text = stepText([
    ...COMMON,
    ...productChain(7, "Both", 2),
    SQUARE_COORDS,
    "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
    "#31=TESSELLATED_SOLID('Both',(#30),$);",
    "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
    "#33=SHAPE_DEFINITION_REPRESENTATION(#10,#32);",
    "#50=MANIFOLD_SOLID_BREP('Brep',#51);",
    "#51=VERTEX_POINT('',#52);",
    "#52=CARTESIAN_POINT('',(0.,0.,0.));",
    "#53=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#50),#6);",
    "#54=SHAPE_REPRESENTATION_RELATIONSHIP('','',#32,#53);",
  ]);
  const layers = layersOfStep(text);
  const placed = placedSolidsOf(layers);
  check(!!placed && placed.copies === 1 && placed.solids.length === 1 && placed.solids[0]?.kind === "brep", "a tessellated copy of a B-rep body is left out (copies 1), the B-rep kept");
}

// 5. graphical PMI: a tessellated curve set in a geometric set of an annotation, its plane named by the plane's callout
{
  const text = stepText([
    ...COMMON,
    ...productChain(7, "Part", 2),
    ...productChain(11, "Bar", 2),
    SQUARE_COORDS,
    "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
    "#31=TESSELLATED_SOLID('Part',(#30),$);",
    "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
    "#33=SHAPE_DEFINITION_REPRESENTATION(#10,#32);",
    "#60=COORDINATES_LIST('',3,((0.,0.,0.),(5.,0.,0.),(5.,5.,0.)));",
    "#61=TESSELLATED_CURVE_SET('leader',#60,((1,2,3)));",
    "#62=TESSELLATED_GEOMETRIC_SET((#61));",
    "#63=TESSELLATED_ANNOTATION_OCCURRENCE('Note.1',(#64),#62);",
    "#64=PRESENTATION_STYLE_ASSIGNMENT(());",
    "#65=DRAUGHTING_CALLOUT('callout',(#63));",
    "#66=ANNOTATION_PLANE('PMI PLANE',(#64),#6,(#65));",
    "#67=PROPERTY_DEFINITION('pmi validation property','',#10);",
    "#68=MEASURE_REPRESENTATION_ITEM('affected area',AREA_MEASURE(2.5),#6);",
    "#69=REPRESENTATION('pmi',(#68),#6);",
    "#70=PROPERTY_DEFINITION_REPRESENTATION(#67,#69);",
  ]);
  const f = await readStep(new TextEncoder().encode(text), load);
  const pmi = topOf(f).groups.find((g) => g.name === "PMI");
  const lines = pmi?.groups.flatMap((g) => (g.lines ?? []).map((l) => ({ ...l, plane: g.name }))) ?? [];
  check(lines.length === 1 && lines[0]?.plane === "PMI PLANE" && lines[0]?.tag === "PMI" && pmi?.tag === "PMI" && lines[0]?.points.length === 9 && lines[0]?.closed === false, `the annotation's polyline comes in once, on the PMI class in a group named for its plane (${lines.length} line, group ${lines[0]?.plane}, tag ${lines[0]?.tag})`);
  const part = partsOf(topOf(f))[0];
  const set = (part?.extras as { step?: { sets?: Record<string, { name: string; kind: string; value: number }[]> } } | undefined)?.step?.sets?.["Validation properties"]?.[0];
  check(set?.name === "affected area" && set?.kind === "area" && near(set.value, 2.5), "the validation property's area is an Object Info value of its part (2.5 mm2)");
}

// 6. public files (optional): every STEP file in STEP_PMI_SAMPLES, read and printed as one row
const folder = process.env.STEP_PMI_SAMPLES;
if (folder && existsSync(folder)) {
  const files = readdirSync(folder).filter((n) => /\.stp$|\.step$/i.test(n) && statSync(join(folder, n)).isFile()).sort();
  for (const name of files) {
    const bytes = new Uint8Array(readFileSync(join(folder, name)));
    try {
      const f = await readStep(bytes, load);
      const parts = partsOf(topOf(f));
      const lines = (topOf(f).groups.find((g) => g.name === "PMI")?.groups ?? []).reduce((n, g) => n + (g.lines?.length ?? 0), 0);
      const sets = new Set(parts.flatMap((p) => Object.keys((p.extras as { step?: { sets?: object } } | undefined)?.step?.sets ?? {})));
      const tris = parts.reduce((n, p) => n + p.faces.length, 0);
      console.log(`row ${name}: parts ${parts.length}, triangles ${tris}, PMI lines ${lines}, property sets [${[...sets].join(", ")}], skipped ${JSON.stringify(f.skipped ?? {})}`);
    } catch (e) {
      console.log(`row ${name}: refused: ${(e as Error).message}`);
    }
  }
}

if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
