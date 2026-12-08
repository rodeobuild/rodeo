// Checks a STEP file's saved views read as cameras (stepViews.ts) and handed on by readStep. Run from web/:
//   npx tsx src/import/stepViews.check.ts
// Built cases: a MODEL_GEOMETRIC_VIEW naming a Top camera (looking down −z, the view reference system's x along −X, read with
// its right along +X and up +Y, its window and distance), a camera in a draughting model that no MODEL_GEOMETRIC_VIEW names,
// two unnamed views whose cameras share a name (told apart by their draughting models), a perspective (.CENTRAL.) camera,
// a file in inches (its unit a MEASURE_WITH_UNIT, as NIST's CTC 5 writes it), a camera with no view plane distance (the older
// form the AP203 files write) counted and left out, and the views on readStep's result. Each view's own PMI: annotations in one
// view's draughting model, in two, and in none, on their classes, each view showing its own and hiding the others (by the pure
// functions and through readStep), and a file whose views list no annotations leaving its PMI on "PMI". With STEP_PMI_SAMPLES set
// to the folder of NIST's PMI files (public domain), each AP242 file's views are counted against its cameras, its annotations'
// classes counted, and a row printed per file.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MeshView } from "@rodeo.build/format";
import { occtLib } from "../app/occtLib.ts";
import { readStep } from "@rodeo.build/step/read";
import { layersOfStep } from "@rodeo.build/step/stepLayers";
import { graphicalPmiOf } from "@rodeo.build/step/stepPmi";
import { pmiClassesOf, PMI_IN_NO_VIEW, savedViewsOf, shownInOf } from "@rodeo.build/step/stepViews";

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

// 8. each view's own PMI. Four annotations: o1 on a plane MBD_A lists, o2 in a callout both MBD_A and MBD_B list, o3 in a
// callout only MBD_B lists, o4 in a callout on a plane no view lists; and a Top view whose model lists no annotation
const SHAPE = [
  "#2=PRODUCT_CONTEXT('',#3,'mechanical');",
  "#3=APPLICATION_CONTEXT('check');",
  "#4=PRODUCT_DEFINITION_CONTEXT('',#2,'design');",
  "#7=PRODUCT('Part','Part','',(#2));",
  "#8=PRODUCT_DEFINITION_FORMATION('','',#7);",
  "#9=PRODUCT_DEFINITION('design','',#8,#4);",
  "#10=PRODUCT_DEFINITION_SHAPE('','',#9);",
  "#20=COORDINATES_LIST('',4,((0.,0.,0.),(10.,0.,0.),(10.,10.,0.),(0.,10.,0.)));",
  "#30=COMPLEX_TRIANGULATED_FACE('',#20,4,(),$,(),((1,2,3,4)),());",
  "#31=TESSELLATED_SOLID('Part',(#30),$);",
  "#32=TESSELLATED_SHAPE_REPRESENTATION('',(#31),#6);",
  "#33=SHAPE_DEFINITION_REPRESENTATION(#10,#32);",
];
/** An annotation occurrence #n+3 with a two-point leader at height y. */
const note = (n: number, name: string, y: number): string[] => [
  `#${n}=COORDINATES_LIST('',2,((0.,${y}.,0.),(1.,${y}.,0.)));`,
  `#${n + 1}=TESSELLATED_CURVE_SET('',#${n},((1,2)));`,
  `#${n + 2}=TESSELLATED_GEOMETRIC_SET((#${n + 1}));`,
  `#${n + 3}=TESSELLATED_ANNOTATION_OCCURRENCE('${name}',(#590),#${n + 2});`,
];
const ANNOTATED = [
  ...MM,
  ...camera(100, "cam A", "0.,0.,500.", "0.,0.,-1.", "-1.,0.,0.", "500."),
  ...camera(200, "cam B", "0.,-500.,0.", "0.,1.,0.", "-1.,0.,0.", "500."),
  ...camera(300, "Top", "0.,0.,500.", "0.,0.,-1.", "-1.,0.,0.", "500."),
  ...note(500, "o1", 1),
  ...note(510, "o2", 2),
  ...note(520, "o3", 3),
  ...note(530, "o4", 4),
  "#590=PRESENTATION_STYLE_ASSIGNMENT(());",
  "#540=DRAUGHTING_CALLOUT('c1',(#503));",
  "#541=DRAUGHTING_CALLOUT('c2',(#513));",
  "#542=DRAUGHTING_CALLOUT('c3',(#523));",
  "#543=DRAUGHTING_CALLOUT('c4',(#533));",
  "#550=ANNOTATION_PLANE('Plane 1',(#590),#6,(#540));",
  "#551=ANNOTATION_PLANE('Plane 2',(#590),#6,(#541,#542,#543));",
  "#120=DRAUGHTING_MODEL('MBD_A',(#109,#550,#541),#6);",
  "#220=DRAUGHTING_MODEL('MBD_B',(#209,#541,#542),#6);",
  "#320=DRAUGHTING_MODEL('Top',(#309),#6);",
  "#121=MODEL_GEOMETRIC_VIEW('MBD_A','',#109,#120);",
  "#221=MODEL_GEOMETRIC_VIEW('MBD_B','',#209,#220);",
  "#321=MODEL_GEOMETRIC_VIEW('Top','',#309,#320);",
];
const WANT: Record<string, string> = { o1: "PMI-MBD_A", o2: "PMI-MBD_A+MBD_B", o3: "PMI-MBD_B", o4: PMI_IN_NO_VIEW };
const SHOWS: Record<string, Record<string, "visible" | "hidden">> = {
  MBD_A: { PMI: "visible", "PMI-MBD_A": "visible", "PMI-MBD_A+MBD_B": "visible", "PMI-MBD_B": "hidden", [PMI_IN_NO_VIEW]: "hidden" },
  MBD_B: { PMI: "visible", "PMI-MBD_A": "hidden", "PMI-MBD_A+MBD_B": "visible", "PMI-MBD_B": "visible", [PMI_IN_NO_VIEW]: "hidden" },
  Top: { PMI: "visible", "PMI-MBD_A": "hidden", "PMI-MBD_A+MBD_B": "hidden", "PMI-MBD_B": "hidden", [PMI_IN_NO_VIEW]: "hidden" },
};
const sameClasses = (a: Readonly<Record<string, string>> | undefined, b: Readonly<Record<string, string>>): boolean => !!a && Object.keys(a).length === Object.keys(b).length && Object.entries(b).every(([k, v]) => a[k] === v);
{
  const layers = layersOfStep(stepText(ANNOTATED));
  const views = savedViewsOf(layers);
  const shownIn = shownInOf(layers, views.flatMap((v) => (v.draughtingModel !== undefined ? [v.draughtingModel] : [])));
  const sets = (o: number): string => [...(shownIn.get(o) ?? [])].sort().join(",");
  check(sets(503) === "120" && sets(513) === "120,220" && sets(523) === "220" && sets(533) === "", `each annotation is shown in the models that list it, through a plane or a callout (o1 ${sets(503)}, o2 ${sets(513)}, o3 ${sets(523)}, o4 ${sets(533) || "none"})`);
  const sorted = pmiClassesOf(views, shownIn, [503, 513, 523, 533]);
  const got = { o1: sorted.classOf.get(503), o2: sorted.classOf.get(513), o3: sorted.classOf.get(523), o4: sorted.classOf.get(533) };
  check(JSON.stringify(got) === JSON.stringify(WANT), `each annotation's class names the views that show it (${JSON.stringify(got)})`);
  for (const v of sorted.views) check(sameClasses(v.classes, SHOWS[v.name] ?? {}), `${v.name} shows its own PMI and hides the rest (${JSON.stringify(v.classes)})`);
  check(sorted.views.every((v) => !("draughtingModel" in v) && !("modelName" in v)), "the views handed on carry no draughting model");
}

// 9. the same through readStep: the lines on their classes, in their planes' groups, and the views with their classes
{
  const occt = await occtLib();
  const f = await readStep(new TextEncoder().encode(stepText([...SHAPE, ...ANNOTATED])), async () => occt);
  const pmi = f.tree?.top.groups.find((g) => g.name === "PMI");
  const lines = pmi?.groups.flatMap((g) => (g.lines ?? []).map((l) => ({ y: l.points[1], tag: l.tag, plane: g.name }))) ?? [];
  const byY = Object.fromEntries(lines.map((l) => [`o${l.y}`, l.tag]));
  check(lines.length === 4 && JSON.stringify(byY, Object.keys(WANT)) === JSON.stringify(WANT) && pmi?.tag === "PMI", `readStep puts each annotation's line on its class (${JSON.stringify(byY)})`);
  check(lines.every((l) => !("occurrence" in l)) && (pmi?.groups.flatMap((g) => g.lines ?? []) ?? []).every((l) => !("occurrence" in l)), "the tree's lines carry no occurrence number");
  const named = f.views?.named ?? [];
  check(named.length === 3 && named.every((v) => sameClasses(v.classes, SHOWS[v.name] ?? {})), `readStep's views show their own PMI (${named.map((v) => `${v.name} ${JSON.stringify(v.classes)}`).join("; ")})`);
}

// 10. views that list no annotations (cameras only): the PMI stays on "PMI" and the views leave the classes alone
{
  const text = stepText([...SHAPE, ...MM, ...camera(100, "Top", "0.,0.,500.", "0.,0.,-1.", "-1.,0.,0.", "500."), ...note(500, "o1", 1), "#590=PRESENTATION_STYLE_ASSIGNMENT(());", "#540=DRAUGHTING_CALLOUT('c1',(#503));", "#550=ANNOTATION_PLANE('Plane 1',(#590),#6,(#540));", "#120=DRAUGHTING_MODEL('Top',(#109),#6);", "#121=MODEL_GEOMETRIC_VIEW('Top','',#109,#120);"]);
  const occt = await occtLib();
  const f = await readStep(new TextEncoder().encode(text), async () => occt);
  const lines = f.tree?.top.groups.find((g) => g.name === "PMI")?.groups.flatMap((g) => g.lines ?? []) ?? [];
  const v = f.views?.named[0];
  check(lines.length === 1 && lines[0]?.tag === "PMI" && v?.name === "Top" && v.classes === undefined, `a file whose views list no annotation keeps its PMI on "PMI" (${lines.map((l) => l.tag).join(", ")}; view classes ${JSON.stringify(v?.classes)})`);
}

// 11. public files (optional): each NIST AP242 file's views against its cameras, and its annotations' classes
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
    // the annotations' classes: each view shows exactly the classes of the annotations its model lists
    const layers = layersOfStep(text);
    const occurrences = [...new Set(graphicalPmiOf(layers, {}).map((l) => l.occurrence))];
    const shownIn = shownInOf(layers, views.flatMap((v) => (v.draughtingModel !== undefined ? [v.draughtingModel] : [])));
    const sorted = pmiClassesOf(views, shownIn, occurrences);
    const counts = new Map<string, number>();
    for (const c of sorted.classOf.values()) counts.set(c, (counts.get(c) ?? 0) + 1);
    console.log(`    ${occurrences.length} annotations drawn: ${sorted.classOf.size ? [...counts].map(([c, n]) => `${c} ${n}`).join(", ") : "on PMI (no view lists one)"}`);
    const exact = sorted.views.every((v, i) => {
      const m = views[i]?.draughtingModel;
      if (!v.classes || m === undefined) return sorted.classOf.size === 0 || m === undefined;
      return occurrences.every((o) => (v.classes?.[sorted.classOf.get(o) ?? ""] === "visible") === (shownIn.get(o)?.has(m) ?? false));
    });
    check(exact, `${name}: each view shows exactly the annotations its draughting model lists`);
  }
}

if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all passed");
