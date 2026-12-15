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
import { occtLib } from "../app/occtLib.ts";
import { readStep } from "@rodeo.build/step/read";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { placedSolidsOf } from "@rodeo.build/step/stepAssembly";
import { layersOfStep } from "@rodeo.build/step/stepLayers";
import { faceTriangles, surfaceTriangles, tessContext } from "@rodeo.build/step/stepTessellated";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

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
  check(facesOfMaybe(parts[0]).length === 2, `its square is two triangles (${facesOfMaybe(parts[0]).length})`);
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
  const xs = parts.flatMap((p) => facesOf(p).flatMap((t) => [t[0] as number, t[3] as number, t[6] as number]));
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

// 6. tolerances: a magnitude in inches (CONVERSION_BASED_UNIT 'INCH', 0.008 in = 0.2032 mm), its kind, and its datums A|B through a
// DATUM_SYSTEM of two DATUM_REFERENCE_COMPARTMENTs; the product is named "Part", so its sets are keyed by name
{
  const text = stepText([
    ...COMMON,
    ...productChain(7, "Part", 2),
    SQUARE_COORDS,
    "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
    "#31=TESSELLATED_SOLID('Part',(#30),$);",
    "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
    "#33=SHAPE_DEFINITION_REPRESENTATION(#10,#32);",
    "#60=SHAPE_ASPECT('','GDT',#10,.T.);",
    "#61=DATUM('',$,#10,.F.,'A');",
    "#62=DATUM('',$,#10,.F.,'B');",
    "#63=DATUM_REFERENCE_COMPARTMENT('',$,#10,.F.,#61,$);",
    "#64=DATUM_REFERENCE_COMPARTMENT('',$,#10,.F.,#62,$);",
    "#65=DATUM_SYSTEM('',$,#10,.F.,(#63,#64));",
    "#70=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#5);",
    "#71=DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);",
    "#72=(CONVERSION_BASED_UNIT('INCH',#70)LENGTH_UNIT()NAMED_UNIT(#71));",
    "#74=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(0.008),#72)REPRESENTATION_ITEM(''));",
    "#75=(GEOMETRIC_TOLERANCE('Position.9','',#74,#60)GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE((#65))POSITION_TOLERANCE());",
    // dimensions: a diameter of 4 inches (101.6 mm), and a linear location of 12.5 mm whose item has no name
    "#81=DIMENSIONAL_SIZE(#60,'diameter');",
    "#82=SHAPE_DIMENSION_REPRESENTATION('',(#83),#6);",
    "#83=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(4.),#72)REPRESENTATION_ITEM('nominal value'));",
    "#84=DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(#81,#82);",
    "#85=DIMENSIONAL_LOCATION('linear distance',$,#60,#60);",
    "#86=SHAPE_DIMENSION_REPRESENTATION('',(#87),#6);",
    "#87=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(12.5),#5)REPRESENTATION_ITEM(''));",
    "#88=DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(#85,#86);",
    // a dimensional note (text) on a location of its own
    "#92=DIMENSIONAL_LOCATION('note location',$,#60,#60);",
    "#89=DESCRIPTIVE_REPRESENTATION_ITEM('dimensional note','theoretical');",
    "#90=SHAPE_DIMENSION_REPRESENTATION('',(#89),#6);",
    "#91=DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(#92,#90);",
  ]);
  const f = await readStep(new TextEncoder().encode(text), load);
  const part = partsOf(topOf(f))[0];
  const props = ((part?.extras as { step?: { sets?: Record<string, { name: string; kind: string; value: unknown }[]> } } | undefined)?.step?.sets ?? {})["Tolerances and dimensions"] ?? [];
  const lines = props.map((p) => `${p.name} = ${String(p.value)}`);
  check(lines.includes("Tolerance 1 = Position.9: position 0.2032 mm | A|B"), `a geometric tolerance is one line on its product's part: name, kind, 0.008 inch as 0.2032 mm, datums A|B through the DATUM_SYSTEM (${JSON.stringify(lines)})`);
  const dims = props.filter((p) => /^Dimension \d+$/.test(p.name)).map((p) => p.value);
  check(dims.includes("diameter: 101.6 mm"), `a dimension's line has its nominal value, 4 inch as 101.6 mm (${JSON.stringify(dims)})`);
  check(dims.includes("linear distance: 12.5 mm"), "a dimensional location's line has its value, 12.5 mm");
  check(dims.includes("note location: theoretical"), "a dimensional note is kept as text on its dimension's line");
  check(dims.length === 3 && props.every((p) => p.kind === "text"), `three dimensions, each its own numbered line (${dims.length})`);
  check(Object.keys(f.skipped ?? {}).length === 0, `nothing left out (${JSON.stringify(f.skipped ?? {})})`);
}

// 7. a tolerance on a product with no name: keyed by its definition's number (#13), so its part gets it and no other
{
  const text = stepText([
    ...COMMON,
    ...productChain(11, "", 2),
    SQUARE_COORDS,
    "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
    "#31=TESSELLATED_SOLID('',(#30),$);",
    "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
    "#33=SHAPE_DEFINITION_REPRESENTATION(#14,#32);",
    "#100=SHAPE_ASPECT('','GDT',#14,.T.);",
    "#101=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(0.5),#5)REPRESENTATION_ITEM(''));",
    "#102=(GEOMETRIC_TOLERANCE('Flat.1','',#101,#100)FLATNESS_TOLERANCE());",
  ]);
  const f = await readStep(new TextEncoder().encode(text), load);
  const parts = partsOf(topOf(f));
  const sets = parts.map((p) => (p.extras as { step?: { sets?: Record<string, { name: string; value: unknown }[]> } } | undefined)?.step?.sets?.["Tolerances and dimensions"] ?? []);
  check(parts.length === 1 && sets[0]?.some((p) => p.name === "Tolerance 1" && p.value === "Flat.1: flatness 0.5 mm"), `a tolerance on a product with no name is on that product's part, by its definition, its kind flatness (${JSON.stringify(sets[0])})`);
}

// 8. triangulated surfaces of an annotation: a COMPLEX_TRIANGULATED_SURFACE_SET (a fan of three) and a TRIANGULATED_SURFACE_SET
// (a triangle), both held by a complex TESSELLATED_GEOMETRIC_SET, on the plane their callout leads to; a surface no annotation
// holds is counted as left out; a strip of four corners gives two triangles from surfaceTriangles
{
  const text = stepText([
    ...COMMON,
    ...productChain(7, "Part", 2),
    SQUARE_COORDS,
    "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
    "#31=TESSELLATED_SOLID('Part',(#30),$);",
    "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
    "#33=SHAPE_DEFINITION_REPRESENTATION(#10,#32);",
    "#60=COORDINATES_LIST('arrow',3,((0.,0.,0.),(10.,0.,0.),(0.,10.,0.)));",
    "#61=COMPLEX_TRIANGULATED_SURFACE_SET('arrow',#60,3,(),(),(),((1,2,3)));",
    "#62=TRIANGULATED_SURFACE_SET('plain',#60,3,(),(),((1,3,2)));",
    "#63=COMPLEX_TRIANGULATED_SURFACE_SET('loose',#60,3,(),(),(),((1,2,3)));",
    "#64=(GEOMETRIC_REPRESENTATION_ITEM()REPRESENTATION_ITEM('holder')TESSELLATED_GEOMETRIC_SET((#61,#62))TESSELLATED_ITEM());",
    "#65=PRESENTATION_STYLE_ASSIGNMENT(());",
    "#66=TESSELLATED_ANNOTATION_OCCURRENCE('Arrow.1',(#65),#64);",
    "#67=DRAUGHTING_CALLOUT('callout',(#66));",
    "#68=ANNOTATION_PLANE('PLANE Q',(#65),#6,(#67));",
    "#69=COMPLEX_TRIANGULATED_SURFACE_SET('strip',#70,4,(),(),((1,2,3,4)),());",
    "#70=COORDINATES_LIST('square',4,((0.,0.,0.),(10.,0.,0.),(10.,10.,0.),(0.,10.,0.)));",
  ]);
  const f = await readStep(new TextEncoder().encode(text), load);
  const pmi = topOf(f).groups.find((g) => g.name === "PMI");
  const plane = pmi?.groups.find((g) => g.name === "PLANE Q");
  const surfaces = plane?.parts ?? [];
  check(surfaces.length === 2 && surfaces.every((p) => p.name === "Arrow.1" && p.tag === "PMI"), `the two surfaces of the annotation are parts of the PMI class in its plane's group (${surfaces.length})`);
  const fan = surfaces.find((p) => faceCount(p) === 1 && facesOf(p)[0]?.[3] === 10);
  check(!!fan && facesOf(fan)[0]?.every((c, i) => c === [0, 0, 0, 10, 0, 0, 0, 10, 0][i]), "the fan's triangle has the corners 1, 2, 3 of its coordinates (0,0,0), (10,0,0), (0,10,0)");
  const plain = surfaces.find((p) => faceCount(p) === 1 && facesOf(p)[0]?.[3] === 0);
  check(!!plain && facesOf(plain)[0]?.every((c, i) => c === [0, 0, 0, 0, 10, 0, 10, 0, 0][i]), "a TRIANGULATED_SURFACE_SET gives its triangle as listed (corners 1, 3, 2: (0,0,0), (0,10,0), (10,0,0))");
  check(f.skipped?.["triangulated surface not on an annotation"] === 2, `the two surfaces no annotation holds (loose, strip) are counted as left out (${JSON.stringify(f.skipped ?? {})})`);
  const layers = layersOfStep(text);
  const sctx = tessContext(layers.ents, 1);
  const strip = surfaceTriangles(sctx, 69) ?? [];
  check(strip.length === 2 && near(area(strip[0] as number[]) + area(strip[1] as number[]), 100), `a strip of four corners in a surface set makes two triangles covering the 10 mm square (${strip.length})`);
}

// 10. plus-minus limits and modifiers: a TOLERANCE_VALUE of -0.05 and 0.1 mm on a 25.4 mm diameter reads "25.4 +0.1/−0.05"; a
// LIMITS_AND_FITS('G6','hole','','') on a 10 mm diameter reads "10 G6 hole"; a simple GEOMETRIC_TOLERANCE_WITH_MODIFIERS with
// maximum material and free state reads "Ⓜ F", and an unknown modifier is counted as not read
{
  const text = stepText([
    ...COMMON,
    ...productChain(7, "Part", 2),
    SQUARE_COORDS,
    "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
    "#31=TESSELLATED_SOLID('Part',(#30),$);",
    "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
    "#33=SHAPE_DEFINITION_REPRESENTATION(#10,#32);",
    "#60=SHAPE_ASPECT('','GDT',#10,.T.);",
    "#300=DIMENSIONAL_SIZE(#60,'diameter');",
    "#301=SHAPE_DIMENSION_REPRESENTATION('',(#302),#6);",
    "#302=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#5)REPRESENTATION_ITEM('nominal value'));",
    "#303=DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(#300,#301);",
    "#304=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(-0.05),#5)REPRESENTATION_ITEM(''));",
    "#305=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(0.1),#5)REPRESENTATION_ITEM(''));",
    "#306=TOLERANCE_VALUE(#304,#305);",
    "#307=PLUS_MINUS_TOLERANCE(#306,#300);",
    "#310=DIMENSIONAL_SIZE(#60,'diameter');",
    "#311=SHAPE_DIMENSION_REPRESENTATION('',(#312),#6);",
    "#312=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(10.),#5)REPRESENTATION_ITEM('nominal value'));",
    "#313=DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(#310,#311);",
    "#314=LIMITS_AND_FITS('G6','hole','','');",
    "#315=PLUS_MINUS_TOLERANCE(#314,#310);",
    "#320=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(0.2),#5)REPRESENTATION_ITEM(''));",
    "#321=GEOMETRIC_TOLERANCE_WITH_MODIFIERS('Pos.2','',#320,#60,(.MAXIMUM_MATERIAL_REQUIREMENT.,.FREE_STATE.,.SOMETHING_NEW.));",
  ]);
  const f = await readStep(new TextEncoder().encode(text), load);
  const part = partsOf(topOf(f))[0];
  const props = ((part?.extras as { step?: { sets?: Record<string, { name: string; kind: string; value: unknown }[]> } } | undefined)?.step?.sets ?? {})["Tolerances and dimensions"] ?? [];
  const values = props.map((p) => String(p.value));
  check(values.includes("diameter: 25.4 mm +0.1/−0.05") && values.includes("diameter: 10 mm fit G6 hole"), `plus-minus limits are on their dimensions' lines (${JSON.stringify(values)})`);
  const tols = props.filter((p) => /^Tolerance \d+$/.test(p.name)).map((p) => p.value);
  check(tols.length === 1 && tols[0] === "Pos.2: 0.2 mm Ⓜ F", `a simple tolerance with modifiers is one line, its modifiers as symbols, not read twice (${JSON.stringify(tols)})`);
  check(JSON.stringify(f.skipped ?? {}) === JSON.stringify({ "tolerance modifier not read": 1 }), `only the unknown modifier is left out (${JSON.stringify(f.skipped ?? {})})`);
}

// 11. callout links (CAx-IF section 7.3 and 10.1.5): a validation property on a CHARACTERIZED_ITEM_WITHIN_REPRESENTATION reaches its
// callout, the callout's DRAUGHTING_MODEL_ITEM_ASSOCIATION gives the tolerance it presents, and the affected area is kept on the product as
// "affected area (Position.1)". A callout whose association gives only a text note's property has nothing behind it: it is counted as an
// annotation only, and no value is placed. A LIMITS_AND_FITS('G','','6','') on a 10 mm diameter reads "diameter: 10 mm fit G6"
{
  const text = stepText([
    ...COMMON,
    ...productChain(7, "Part", 2),
    SQUARE_COORDS,
    "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
    "#31=TESSELLATED_SOLID('Part',(#30),$);",
    "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
    "#33=SHAPE_DEFINITION_REPRESENTATION(#10,#32);",
    "#60=SHAPE_ASPECT('','GDT',#10,.T.);",
    // a tolerance on the shape aspect, its callout, and the association that says the callout presents it
    "#71=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(0.2),#5)REPRESENTATION_ITEM(''));",
    "#70=GEOMETRIC_TOLERANCE('Position.1','',#71,#60);",
    "#80=DRAUGHTING_CALLOUT('Position.1',());",
    "#91=DRAUGHTING_MODEL('MBD',(#80),#6);",
    "#90=DRAUGHTING_MODEL_ITEM_ASSOCIATION('PMI representation to presentation link','',#70,#91,#80);",
    // the validation property on the callout link: its affected area, 12.5 mm2
    "#100=CHARACTERIZED_ITEM_WITHIN_REPRESENTATION('Position.1','',#80,#91);",
    "#101=PROPERTY_DEFINITION('pmi validation property','',#100);",
    "#102=PROPERTY_DEFINITION_REPRESENTATION(#101,#103);",
    "#103=REPRESENTATION('',(#104),#6);",
    "#104=MEASURE_REPRESENTATION_ITEM('affected area',AREA_MEASURE(12.5),#5);",
    // a callout whose association gives a text note's property (not a tolerance or dimension): an annotation only
    "#200=DRAUGHTING_CALLOUT('Text.1',());",
    "#203=PROPERTY_DEFINITION('semantic text',$,#60);",
    "#202=DRAUGHTING_MODEL_ITEM_ASSOCIATION('','',#203,#91,#200);",
    "#210=CHARACTERIZED_ITEM_WITHIN_REPRESENTATION('Text.1','',#200,#91);",
    "#211=PROPERTY_DEFINITION('pmi validation property','',#210);",
    "#212=PROPERTY_DEFINITION_REPRESENTATION(#211,#213);",
    "#213=REPRESENTATION('',(#214),#6);",
    "#214=MEASURE_REPRESENTATION_ITEM('affected area',AREA_MEASURE(3),#5);",
    // a 10 mm diameter with a LIMITS_AND_FITS of form G, grade 6 (the form and grade run together as G6)
    "#300=DIMENSIONAL_SIZE(#60,'diameter');",
    "#301=SHAPE_DIMENSION_REPRESENTATION('',(#302),#6);",
    "#302=(LENGTH_MEASURE_WITH_UNIT()MEASURE_WITH_UNIT(LENGTH_MEASURE(10.),#5)REPRESENTATION_ITEM('nominal value'));",
    "#303=DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(#300,#301);",
    "#330=LIMITS_AND_FITS('G','','6','');",
    "#331=PLUS_MINUS_TOLERANCE(#330,#300);",
  ]);
  const f = await readStep(new TextEncoder().encode(text), load);
  const part = partsOf(topOf(f))[0];
  const props = ((part?.extras as { step?: { sets?: Record<string, { name: string; kind: string; value: unknown }[]> } } | undefined)?.step?.sets ?? {});
  const valid = props["Validation properties"] ?? [];
  const tols = props["Tolerances and dimensions"] ?? [];
  const linked = valid.find((p) => p.name === "affected area (Position.1)");
  check(linked !== undefined && linked.kind === "area" && linked.value === 12.5, `a validation property on a callout link reaches its tolerance's product: "affected area (Position.1)" 12.5 mm2 (${JSON.stringify(valid)})`);
  check(!valid.some((p) => p.name.includes("Text.1")), `a callout whose association gives only a text note's property places no value (${JSON.stringify(valid)})`);
  check((f.skipped ?? {})["callout with no tolerance or dimension behind it"] === 1, `that callout is counted as an annotation only (${JSON.stringify(f.skipped ?? {})})`);
  check(tols.some((p) => String(p.value) === "diameter: 10 mm fit G6"), `a LIMITS_AND_FITS(G, '', 6) dimension reads as its fit "diameter: 10 mm fit G6" (${JSON.stringify(tols.map((p) => p.value))})`);
}

// 9. public files (optional): every STEP file in STEP_PMI_SAMPLES, read and printed as one row, and its PMI counted against the
// file's own entities (each GEOMETRIC_TOLERANCE, DIMENSIONAL_SIZE / LOCATION and triangulated surface set, by a text count)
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
      const tris = parts.reduce((n, p) => n + faceCount(p), 0);
      console.log(`row ${name}: parts ${parts.length}, triangles ${tris}, PMI lines ${lines}, property sets [${[...sets].join(", ")}], skipped ${JSON.stringify(f.skipped ?? {})}`);
      // the file's own count of each PMI entity (a text count: each tolerance and dimension is one entity with its name)
      const text = new TextDecoder("latin1").decode(bytes);
      const want = {
        tol: (text.match(/\bGEOMETRIC_TOLERANCE\(/g) ?? []).length + (text.match(/^#\d+\s*=\s*GEOMETRIC_TOLERANCE_WITH_MODIFIERS\(/gm) ?? []).length,
        dim: (text.match(/\bDIMENSIONAL_(?:SIZE|LOCATION)\(/g) ?? []).length,
        // a tolerance is its plain GEOMETRIC_TOLERANCE( sub (complex or not) or a simple GEOMETRIC_TOLERANCE_WITH_MODIFIERS(
        mods: (text.match(/\bGEOMETRIC_TOLERANCE_WITH_MODIFIERS\(/g) ?? []).length,
        pm: (text.match(/\bPLUS_MINUS_TOLERANCE\(/g) ?? []).length,
        surf: (text.match(/\b(?:COMPLEX_)?TRIANGULATED_SURFACE_SET\(/g) ?? []).length,
      };
      // placed: each product's set counted once (its parts share it)
      // the parts of one product hold the same sets object, so a set is counted once by its identity (not its text)
      const distinct = new Set<Record<string, { name: string; value: unknown }[]>>();
      for (const p of parts) {
        const s = (p.extras as { step?: { sets?: Record<string, { name: string; value: unknown }[]> } } | undefined)?.step?.sets;
        if (s) distinct.add(s);
      }
      const props = [...distinct].flatMap((s) => s["Tolerances and dimensions"] ?? []);
      // each tolerance and dimension is one numbered line: its value, modifiers and limits are read back from the line's text
      const tolLines = props.filter((p) => /^Tolerance \d+$/.test(p.name)).map((p) => String(p.value).replace(/^[^:]*: /, ""));
      const dimLines = props.filter((p) => /^Dimension \d+$/.test(p.name)).map((p) => String(p.value).replace(/^[^:]*: /, ""));
      const got = {
        tol: tolLines.length,
        tolValues: tolLines.filter((t) => /^(?:[a-z ]+ )?-?[\d.e-]+ mm\b/.test(t)).length,
        dim: dimLines.length,
        surf: (function count(n: { parts: unknown[]; groups: { name: string; parts: unknown[]; groups: unknown[] }[] }, inPmi: boolean): number {
          return n.parts.length * 0 + (inPmi ? n.parts.length : 0) + n.groups.reduce((k, g) => k + count(g as typeof n, inPmi || g.name === "PMI"), 0);
        })(topOf(f) as never, false),
      };
      const sk = f.skipped ?? {};
      const tolLeft = (sk["geometric tolerance on no product"] ?? 0) + (sk["geometric tolerance on a product with no part"] ?? 0);
      check(got.tol + tolLeft === want.tol, `${name}: every tolerance of the file is named or counted as left out (${got.tol} + ${tolLeft} of ${want.tol})`);
      check(got.tolValues + (sk["tolerance value not read"] ?? 0) === got.tol, `${name}: every tolerance has a value or is counted as unread (${got.tolValues} + ${sk["tolerance value not read"] ?? 0} of ${got.tol})`);
      const dimLeft = (sk["dimensional size on no product"] ?? 0) + (sk["dimensional location on no product"] ?? 0) + (sk["dimension on a product with no part"] ?? 0);
      const pmLeft = (sk["plus-minus tolerance not read"] ?? 0) + (sk["plus-minus tolerance on no product"] ?? 0) + (sk["plus-minus tolerance on a product with no part"] ?? 0);
      const got2 = dimLines.reduce((n, t) => n + (t.match(/[+−][\d.e-]+\/[+−][\d.e-]+|\bfit /g) ?? []).length, 0);
      check(got2 + pmLeft === want.pm, `${name}: every plus-minus limit is read or counted as left out (${got2} + ${pmLeft} of ${want.pm})`);
      const withMods = tolLines.filter((t) => /[ⓂⓁ]|(?:^| )(?:F|T|SEP)(?= |$)/.test(t.replace(/ \|.*$/, ""))).length;
      check(withMods <= want.mods, `${name}: modifiers read (${withMods} of ${want.mods} modifier-bearing tolerances, unknown names counted ${sk["tolerance modifier not read"] ?? 0})`);
      check(got.dim + dimLeft === want.dim, `${name}: every dimension of the file is named or counted as left out (${got.dim} + ${dimLeft} of ${want.dim})`);
      check(got.surf + (sk["triangulated surface not on an annotation"] ?? 0) === want.surf, `${name}: every triangulated surface is a part or counted as left out (${got.surf} + ${sk["triangulated surface not on an annotation"] ?? 0} of ${want.surf})`);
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
