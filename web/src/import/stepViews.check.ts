// Checks a STEP file's saved views read as cameras (stepViews.ts) and handed on by readStep. Run from web/:
//   npx tsx src/import/stepViews.check.ts
// Built cases: a MODEL_GEOMETRIC_VIEW naming a Top camera (looking down −z, the view reference system's x along −X, read with
// its right along +X and up +Y, its window and distance), a camera in a draughting model that no MODEL_GEOMETRIC_VIEW names,
// two unnamed views whose cameras share a name (told apart by their draughting models), a perspective (.CENTRAL.) camera,
// a file in inches (its unit a MEASURE_WITH_UNIT, as NIST's CTC 5 writes it), a camera with no view plane distance (the older
// form the AP203 files write) counted and left out, and the views on readStep's result. With STEP_PMI_SAMPLES set to the folder
// of NIST's PMI files (public domain), each AP242 file's views are counted against its cameras and a row printed per file.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MeshView } from "./mesh.ts";
import { occtLib } from "./occt.ts";
import { readStep } from "./step.ts";
import { layersOfStep } from "./stepLayers.ts";
import { savedViewsOf } from "./stepViews.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

function stepText(data: string[]): string {
  return ["ISO-10303-21;", "HEADER;", "FILE_DESCRIPTION(('check'),'2;1');", "FILE_NAME('check.stp','',(''),(''),'','','');", "FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));", "ENDSEC;", "DATA;", ...data, "ENDSEC;", "END-ISO-10303-21;"].join("\n");
}

const near = (a: readonly number[] | null | undefined, b: readonly number[], tol = 1e-6): boolean => !!a && a.length === b.length && a.every((v, i) => Math.abs(v - (b[i] as number)) <= tol);
const show = (v: MeshView | undefined): string => (v ? JSON.stringify({ name: v.name, p: v.projection, at: v.location, to: v.target, dir: v.direction, right: v.right, up: v.up, f: v.frustum }) : "none");

/** A camera's entities from #n on: its view reference system at `at` looking along `z` with x along `x`, its volume and window. */
function camera(n: number, name: string, at: string, z: string, x: string, distance: string, kind = ".PARALLEL.", window = "200.,100.", corner = "-100.,-50."): string[] {
  return [
    `#${n}=CARTESIAN_POINT('',(${at}));`,
    `#${n + 1}=DIRECTION('',(${z}));`,
    `#${n + 2}=DIRECTION('',(${x}));`,
    `#${n + 3}=AXIS2_PLACEMENT_3D('',#${n},#${n + 1},#${n + 2});`,
    `#${n + 4}=CARTESIAN_POINT('',(0.,0.,0.));`,
    `#${n + 5}=CARTESIAN_POINT('',(${corner},${distance}));`,
    `#${n + 6}=AXIS2_PLACEMENT_3D('',#${n + 5},$,$);`,
    `#${n + 7}=PLANAR_BOX('',${window},#${n + 6});`,
    `#${n + 8}=VIEW_VOLUME(${kind},#${n + 4},${distance},0.,.F.,0.,.F.,.F.,#${n + 7});`,
    `#${n + 9}=CAMERA_MODEL_D3('${name}',#${n + 3},#${n + 8});`,
  ];
}

const MM = ["#5=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));", "#6=GEOMETRIC_REPRESENTATION_CONTEXT(3);"];

// 1. a MODEL_GEOMETRIC_VIEW named Top joining a draughting model and its camera: looking down −z from 500 mm up, x along −X
{
  const text = stepText([...MM, ...camera(100, "cam", "0.,0.,500.", "0.,0.,-1.", "-1.,0.,0.", "500."), "#120=DRAUGHTING_MODEL('Model A',(#109),#6);", "#121=MODEL_GEOMETRIC_VIEW('Top','',#109,#120);"]);
  const views = savedViewsOf(layersOfStep(text));
  const v = views[0];
  check(views.length === 1 && v?.name === "Top", `a MODEL_GEOMETRIC_VIEW's name names the view, not its camera's (${views.map((x) => x.name).join(", ")})`);
  check(near(v?.location, [0, 0, 500]) && near(v?.target, [0, 0, 0]) && near(v?.direction, [0, 0, -1]), `the eye at the view reference system's origin, the target the view plane distance along z (${show(v)})`);
  check(near(v?.right, [1, 0, 0]) && near(v?.up, [0, 1, 0]), `seen the right way round: x along −X reads as right +X, y as up +Y (${show(v)})`);
  check(v?.projection === "parallel" && near([v.frustum.left, v.frustum.right, v.frustum.bottom, v.frustum.top, v.frustum.near], [-100, 100, -50, 50, 500]), `a parallel view of the 200 by 100 window (${show(v)})`);
}

// 2. a camera among a draughting model's items with no MODEL_GEOMETRIC_VIEW (a file written before it): named by the camera
{
  const text = stepText([...MM, ...camera(100, "MBD_A", "0.,-1000.,0.", "0.,1.,0.", "-1.,0.,0.", "1000."), "#120=DRAUGHTING_MODEL('Model A',(#109),#6);"]);
  const v = savedViewsOf(layersOfStep(text));
  check(v.length === 1 && v[0]?.name === "MBD_A" && near(v[0]?.up, [0, 0, 1]) && near(v[0]?.right, [1, 0, 0]), `a draughting model's own camera is a view named by the camera, a front view up +Z (${show(v[0])})`);
}

// 3. two unnamed MODEL_GEOMETRIC_VIEWs whose cameras are both "Iso": each takes its draughting model's name after the camera's
{
  const text = stepText([
    ...MM,
    ...camera(100, "Iso", "100.,-100.,100.", "-1.,1.,-1.", "-1.,-1.,0.", "173.2"),
    ...camera(200, "Iso", "100.,-100.,100.", "-1.,1.,-1.", "-1.,-1.,0.", "173.2"),
    "#120=DRAUGHTING_MODEL('A',(#109),#6);",
    "#220=DRAUGHTING_MODEL('B',(#209),#6);",
    "#121=MODEL_GEOMETRIC_VIEW('','',#109,#120);",
    "#221=MODEL_GEOMETRIC_VIEW('','',#209,#220);",
  ]);
  const names = savedViewsOf(layersOfStep(text)).map((v) => v.name);
  check(JSON.stringify(names) === JSON.stringify(["Iso A", "Iso B"]), `cameras with one name are told apart by their draughting models (${names.join(", ")})`);
}

// 4. a perspective camera (.CENTRAL.): its window is at its near distance
{
  const text = stepText([...MM, ...camera(100, "Eye", "0.,-1000.,0.", "0.,1.,0.", "-1.,0.,0.", "1000.", ".CENTRAL."), "#120=DRAUGHTING_MODEL('M',(#109),#6);"]);
  const v = savedViewsOf(layersOfStep(text))[0];
  check(v?.projection === "perspective" && v.frustum.near === 1000 && v.frustum.top === 50, `a .CENTRAL. camera is a perspective through its window (${show(v)})`);
}

// 5. a file in inches, its unit a MEASURE_WITH_UNIT holding a LENGTH_MEASURE: the camera in millimetres
{
  const text = stepText([
    "#1=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#2)) REPRESENTATION_CONTEXT('',''));",
    "#2=(CONVERSION_BASED_UNIT('inch',#3) LENGTH_UNIT() NAMED_UNIT(#4));",
    "#3=MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#5);",
    "#4=DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);",
    "#5=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));",
    ...camera(100, "Top", "0.,0.,10.", "0.,0.,-1.", "-1.,0.,0.", "10.", ".PARALLEL.", "4.,2.", "-2.,-1."),
    "#120=DRAUGHTING_MODEL('M',(#109),#1);",
  ]);
  const layers = layersOfStep(text);
  const v = savedViewsOf(layers)[0];
  check(layers.mmPerUnit === 25.4, `a MEASURE_WITH_UNIT inch gives 25.4 mm a unit (${layers.mmPerUnit})`);
  check(near(v?.location, [0, 0, 254]) && near(v?.target, [0, 0, 0]) && near([v?.frustum.right ?? 0, v?.frustum.top ?? 0], [50.8, 25.4]), `an inch camera comes in millimetres (${show(v)})`);
}

// 6. a camera with no view plane distance (the older form NIST's AP203 files write): counted and left out
{
  const text = stepText([...MM, ...camera(100, "Old", "0.,0.,0.", "0.,0.,1.", "1.,0.,0.", "0."), "#120=DRAUGHTING_MODEL('M',(#109),#6);"]);
  const skipped: Record<string, number> = {};
  const v = savedViewsOf(layersOfStep(text), skipped);
  check(v.length === 0 && skipped["saved view not read"] === 1, `a camera with a view plane distance of 0 is counted, not read (${JSON.stringify(skipped)})`);
}

// 7. readStep hands the views on: a tessellated part with a saved view
{
  const text = stepText([
    "#2=PRODUCT_CONTEXT('',#3,'mechanical');",
    "#3=APPLICATION_CONTEXT('check');",
    "#4=PRODUCT_DEFINITION_CONTEXT('',#2,'design');",
    ...MM,
    "#7=PRODUCT('Part','Part','',(#2));",
    "#8=PRODUCT_DEFINITION_FORMATION('','',#7);",
    "#9=PRODUCT_DEFINITION('design','',#8,#4);",
    "#10=PRODUCT_DEFINITION_SHAPE('','',#9);",
    "#20=COORDINATES_LIST('',4,((0.,0.,0.),(10.,0.,0.),(10.,10.,0.),(0.,10.,0.)));",
    "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
    "#31=TESSELLATED_SOLID('Part',(#30),$);",
    "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
    "#33=SHAPE_DEFINITION_REPRESENTATION(#10,#32);",
    ...camera(100, "cam", "5.,5.,100.", "0.,0.,-1.", "-1.,0.,0.", "100."),
    "#120=DRAUGHTING_MODEL('Model A',(#109),#6);",
    "#121=MODEL_GEOMETRIC_VIEW('Top','',#109,#120);",
  ]);
  const occt = await occtLib();
  const f = await readStep(new TextEncoder().encode(text), async () => occt);
  const named = f.views?.named ?? [];
  check(named.length === 1 && named[0]?.name === "Top" && near(named[0]?.target, [5, 5, 0]), `readStep gives the file's saved view as a named view (${named.map(show).join("; ") || "none"})`);
}

// 8. public files (optional): each NIST AP242 file's views against its cameras
const folder = process.env.STEP_PMI_SAMPLES;
if (folder) {
  for (const name of readdirSync(folder).filter((f) => /ap242.*\.stp$/i.test(f)).sort()) {
    const text = readFileSync(join(folder, name), "latin1");
    const skipped: Record<string, number> = {};
    const views = savedViewsOf(layersOfStep(text), skipped);
    // every camera (a subtype too: CAMERA_MODEL_D3_MULTI_CLIPPING) is in one saved view in these files; a DEFAULT_MODEL_GEOMETRIC_VIEW
    // names the same camera and model as another saved view, so it is not one more
    const cameras = (text.match(/CAMERA_MODEL_D3(_[A-Z_]+)?\(/g) ?? []).length;
    const mgv = (text.match(/MODEL_GEOMETRIC_VIEW\(/g) ?? []).length;
    console.log(`  ${name}: ${views.length} views (${cameras} cameras, ${mgv} MODEL_GEOMETRIC_VIEW) ${views.map((v) => v.name).join(", ")}`);
    check(views.length === cameras && !skipped["saved view not read"], `${name}: a view for each camera`);
    // a Top view is seen from above, right +X, up +Y
    for (const v of views.filter((x) => x.name === "Top")) check(near(v.direction, [0, 0, -1], 1e-6) && near(v.right, [1, 0, 0], 1e-6) && near(v.up, [0, 1, 0], 1e-6), `${name}: Top looks down with right +X and up +Y (${show(v)})`);
  }
}

if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all passed");
