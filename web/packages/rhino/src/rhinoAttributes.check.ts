// Checks the object, layer and document attributes the Rhino reader gives beside the geometry (rhinoAttributes.ts and
// the attribute reads in rhino.ts), under Node with rhino3dm loaded from web/node_modules. Run from web/:
//   npx tsx packages/rhino/src/rhinoAttributes.check.ts
// Each file is built in code with rhino3dm and read through parse3dm: lines and a mesh whose display orders, plot colour
// sources, user strings, modes and arrowheads differ; a layer with a plot colour, a locked state and user strings; the
// document's user strings, its angle tolerance, its render settings' named view, a layer's colour in a view, and a
// text dot's font. Nothing here needs a public file. With RHINO_SAMPLES naming the folder of public files, every file is
// read and one row printed for each (what it logged, its document strings, the per-view colours, its named render items);
// the public files have no display order other than 0 and no plot colour away from its layer's, so their drawing is
// unchanged by these reads (the Rhino checks in rhino.check.ts compare the shapes themselves).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import rhino3dm from "rhino3dm";
import type { File3dm, ObjectAttributes } from "rhino3dm";
import { parse3dm, HIDDEN_TAG, type RhinoMeshFile, type RhinoShape, type Rhino } from "./read.ts";
import { fontNameOf } from "./rhinoAttributes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number | undefined, b: number, tol = 1e-6): boolean => a !== undefined && Math.abs(a - b) <= tol;

const rhino: Rhino = await rhino3dm();

/** Every 2D shape a read gives, at the top of the file and in its tree (in the order the read put them). */
function shapesOf(out: RhinoMeshFile): RhinoShape[] {
  const all: RhinoShape[] = [...((out.shapes ?? []) as RhinoShape[])];
  const walk = (n: { shapes?: readonly unknown[]; groups: readonly { groups: readonly unknown[] }[] }): void => {
    all.push(...((n.shapes ?? []) as RhinoShape[]));
    (n.groups as typeof n.groups).forEach(walk as never);
  };
  if (out.tree) walk(out.tree.top as never);
  return all;
}

/** Every part a read gives, at the top of the file and in its tree. */
function partsOf(out: RhinoMeshFile): RhinoMeshFile["parts"] {
  const all: RhinoMeshFile["parts"] = [...out.parts];
  const walk = (n: { parts: RhinoMeshFile["parts"]; groups: readonly { groups: readonly unknown[]; parts: RhinoMeshFile["parts"] }[] }): void => {
    all.push(...n.parts);
    (n.groups as typeof n.groups).forEach(walk as never);
  };
  if (out.tree) walk(out.tree.top as never);
  return all;
}

/** A line from (0, y) to (10, 0) — its y tells a shape apart from the others in its file. */
function lineAt(f: File3dm, y: number, attrs: ObjectAttributes): void {
  f.objects().add(new rhino.LineCurve([0, y, 0], [10, y, 0]), attrs);
}

/** A layer added to the file, by its index. */
function addLayer(f: File3dm, name: string, colour: { r: number; g: number; b: number; a: number }, plot?: { r: number; g: number; b: number; a: number }): number {
  const l = new rhino.Layer();
  l.name = name;
  l.color = colour;
  if (plot) l.plotColor = plot;
  f.layers().add(l);
  return f.layers().count - 1;
}

const DISPLAY_YELLOW = { r: 255, g: 255, b: 0, a: 255 };
const RED = { r: 255, g: 0, b: 0, a: 255 };
const BLUE = { r: 0, g: 0, b: 255, a: 255 };
const GREEN = { r: 0, g: 255, b: 0, a: 255 };
const PURPLE = { r: 128, g: 0, b: 128, a: 255 };

// --- display order, plot colour sources and modes, on lines and a mesh ---------------------------------------------------

{
  const f = new rhino.File3dm();
  const layer = addLayer(f, "Plot", GREEN, PURPLE);
  // added front, normal, back: the read draws them back, normal, front
  const front = new rhino.ObjectAttributes();
  front.displayOrder = 1;
  lineAt(f, 3, front);
  const back = new rhino.ObjectAttributes();
  back.displayOrder = -1;
  lineAt(f, 1, back);
  const normal = new rhino.ObjectAttributes();
  lineAt(f, 2, normal);
  // four colours: display (yellow), object plot colour (red on a blue display), layer plot colour (purple on green), the file's default
  const shown = new rhino.ObjectAttributes();
  shown.colorSource = rhino.ObjectColorSource.ColorFromObject;
  shown.objectColor = DISPLAY_YELLOW;
  shown.plotColorSource = rhino.ObjectPlotColorSource.PlotColorFromDisplay;
  lineAt(f, 10, shown);
  const ownPlot = new rhino.ObjectAttributes();
  ownPlot.colorSource = rhino.ObjectColorSource.ColorFromObject;
  ownPlot.objectColor = BLUE;
  ownPlot.plotColorSource = rhino.ObjectPlotColorSource.PlotColorFromObject;
  ownPlot.plotColor = RED;
  lineAt(f, 11, ownPlot);
  const layerPlot = new rhino.ObjectAttributes();
  layerPlot.layerIndex = layer;
  layerPlot.plotColorSource = rhino.ObjectPlotColorSource.PlotColorFromLayer;
  lineAt(f, 12, layerPlot);
  // a locked object, a hidden one, and one with an arrowhead
  const locked = new rhino.ObjectAttributes();
  locked.mode = rhino.ObjectMode.Locked;
  lineAt(f, 20, locked);
  const hidden = new rhino.ObjectAttributes();
  hidden.visible = false;
  lineAt(f, 21, hidden);
  const arrow = new rhino.ObjectAttributes();
  arrow.objectDecoration = rhino.ObjectDecoration.EndArrowhead;
  lineAt(f, 22, arrow);
  // a mesh whose plot colour is its own: a 3D part keeps its display colour and the plot colour is logged
  const m = new rhino.Mesh();
  const verts = m.vertices();
  const faces = m.faces();
  faces.addTriFace(verts.add(0, 30, 0), verts.add(10, 30, 0), verts.add(0, 40, 0));
  const meshAttrs = new rhino.ObjectAttributes();
  meshAttrs.colorSource = rhino.ObjectColorSource.ColorFromObject;
  meshAttrs.objectColor = DISPLAY_YELLOW;
  meshAttrs.plotColorSource = rhino.ObjectPlotColorSource.PlotColorFromObject;
  meshAttrs.plotColor = RED;
  f.objects().add(m, meshAttrs);

  const out = parse3dm(f.toByteArray(), rhino);
  const sh = shapesOf(out);
  const ys = sh.map((s) => (s.shape.kind === "line" ? s.shape.a.y : NaN));
  const at = (y: number): RhinoShape | undefined => sh.find((s) => s.shape.kind === "line" && near(s.shape.a.y, y));

  const order = [ys.indexOf(1), ys.indexOf(2), ys.indexOf(3)];
  check(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], `display order: back (-1), normal (0), front (1) drawn in that order (${JSON.stringify(ys.slice(0, 3))})`);

  const colourOfAt = (y: number): string => {
    const c = at(y)?.color;
    return c ? `${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)}` : "none";
  };
  check(colourOfAt(10) === "255,255,0", `plot source display: the line draws in its display colour (${colourOfAt(10)})`);
  check(colourOfAt(11) === "255,0,0", `plot source object: the line draws in its own plot colour, red, not its blue display (${colourOfAt(11)})`);
  check(colourOfAt(12) === "128,0,128", `plot source layer: the line draws in its layer's plot colour, purple, not its green display (${colourOfAt(12)})`);
  check(at(20) !== undefined, "locked object: it comes in (not left out)");
  check(at(21)?.tag === HIDDEN_TAG, "hidden object: it comes in on the hidden class");
  const meshPart = partsOf(out)[0];
  check(!!meshPart && meshPart.color !== undefined && near(meshPart.color.r, 1) && near(meshPart.color.g, 1) && near(meshPart.color.b, 0), "3D part: keeps its display colour, not its plot colour");
  check(out.logged?.["plot colour on a 3D part (not drawn)"] === 1, `3D part: its plot colour is logged once (${JSON.stringify(out.logged)})`);
  check(out.logged?.["locked object"] === 1, "locked object: counted once in the log");
  check(out.logged?.["hidden object"] === 1, "hidden object: counted once in the log");
  check(out.logged?.["object with arrowheads"] === 1, "object with an arrowhead: counted once in the log");
  check(out.logged?.["plot colour from a block (not applied)"] === undefined, "no block: no plot colour from a parent is logged");
  check(out.logged?.["locked layer"] === undefined, "no locked layer: none logged");
}

// --- user strings: an object's and its layer's as Object Info properties, the document's in the result -------------------

{
  const f = new rhino.File3dm();
  // a locked layer with a user string of its own (set before the layer is added, as the table gives copies)
  const ly = new rhino.Layer();
  ly.name = "Strings";
  ly.color = GREEN;
  ly.locked = true;
  ly.setUserString("class note", "layer value");
  f.layers().add(ly);
  const layer = f.layers().count - 1;
  f.strings().set("docKey", "docValue");
  f.strings().set(".internal", "hidden from fields");
  const m = new rhino.Mesh();
  const verts = m.vertices();
  m.faces().addTriFace(verts.add(0, 0, 0), verts.add(5, 0, 0), verts.add(0, 5, 0));
  const a = new rhino.ObjectAttributes();
  a.layerIndex = layer;
  a.name = "Panel";
  a.setUserString("Mark", "P1");
  a.setUserString("Finish", "oak");
  a.setUserString("$block-instance-original-object-id$", "00000000-0000-0000-0000-000000000000");
  f.objects().add(m, a);
  // a line with user strings: its strings have no place in the drawing, so they are logged
  const ln = new rhino.ObjectAttributes();
  ln.setUserString("Mark", "L1");
  f.objects().add(new rhino.LineCurve([0, 9, 0], [5, 9, 0]), ln);

  const out = parse3dm(f.toByteArray(), rhino);
  const part = partsOf(out)[0];
  const psets = (part?.extras as { ifc?: { psets?: Record<string, { name: string; value: string | number | boolean }[]> } } | undefined)?.ifc?.psets;
  check(!!psets && (psets["User strings"] ?? []).map((p) => `${p.name}=${p.value}`).join(";") === "Mark=P1;Finish=oak", `part user strings: each by key under "User strings" (${JSON.stringify(psets)})`);
  check(!!psets && (psets["Layer user strings"] ?? []).some((p) => p.name === "class note" && p.value === "layer value"), "part layer strings: the layer's under \"Layer user strings\"");
  check(!psets?.["User strings"]?.some((p) => p.name.startsWith("$")), "rhino's own $ keys are not shown as user strings");
  check(out.logged?.["internal user string (not shown)"] === 1, "rhino's own $ key counted in the log");
  check(out.logged?.["2D object with user strings (not shown)"] === 1, "a 2D object's user strings are logged, as a 2D shape has no place for them");
  check(out.logged?.["locked layer"] === 1, "a locked layer is logged");
  check(out.logged?.["layer with user strings"] === 1, "a layer with user strings is logged");
  check((out.info?.documentStrings ?? []).some(([k, v]) => k === "docKey" && v === "docValue"), `document user strings: read into the result (${JSON.stringify(out.info?.documentStrings)})`);
  check((out.info?.documentStrings ?? []).some(([k]) => k === ".internal"), "document user strings: a dot key is kept in the result too (the layout fields drop it)");
}

// --- document settings: the angle tolerance, the render settings' named items, a layer's colour in a view -------------

{
  const f = new rhino.File3dm();
  f.settings().modelAngleToleranceDegrees = 5;
  const rs = f.settings().renderSettings();
  rs.namedView = "Top";
  rs.snapShot = "Snap 1";
  const v = new rhino.ViewInfo();
  v.name = "Plan view";
  f.views().add(v);
  // rhino3dm 8.35 gives a new view the nil viewport id and makes no other, so a layer's colour in a view can only be set
  // for the nil id, which is the layer's own colour: a view with no colour of its own gives none
  addLayer(f, "Plain", GREEN);
  f.objects().add(new rhino.LineCurve([0, 0, 0], [1, 0, 0]), new rhino.ObjectAttributes());

  const out = parse3dm(f.toByteArray(), rhino);
  check(near(out.info?.tolerances.model.angleRadians, (5 * Math.PI) / 180, 1e-6), `model angle tolerance: 5 degrees read (${out.info?.tolerances.model.angleRadians})`);
  check(out.info?.render?.named?.view === "Top" && out.info?.render?.named?.snapshot === "Snap 1", `render named items: the named view and snapshot read (${JSON.stringify(out.info?.render?.named)})`);
  check(out.info?.render?.named?.specificViewport === undefined, "render named items: an unset specific viewport is left out");
  const vlc = out.info?.viewLayerColours ?? [];
  check(vlc.length === 0, `layer colour in a view: a view with no colour of its own gives none (${JSON.stringify(vlc)})`);
}

// --- a text dot's font, and the font name the log gives -----------------------------------------------------------------

{
  const f = new rhino.File3dm();
  // rhino3dm's typings give TextDot no constructor arguments; its runtime takes the text and the point (as rhino.check.ts builds it)
  const dot = new (rhino.TextDot as unknown as new (text: string, point: number[]) => InstanceType<Rhino["TextDot"]>)("Note", [0, 0, 0]);
  dot.fontFace = "Arial";
  f.objects().add(dot, new rhino.ObjectAttributes());
  const out = parse3dm(f.toByteArray(), rhino);
  check(out.logged?.["font Arial"] === 1, `text dot font: its face logged as "font Arial" (${JSON.stringify(out.logged)})`);
  check(shapesOf(out).some((s) => s.shape.kind === "text"), "text dot font: the dot itself still comes in as text");
  check(fontNameOf({ quartetName: "Arial", faceName: "Regular", bold: true, italic: false }) === "font Arial bold", "font name: the family, then bold");
  check(fontNameOf({ quartetName: "", faceName: "Regular", bold: false, italic: true }) === "font Regular italic", "font name: the face when there is no family, then italic");
}

// --- public files, when RHINO_SAMPLES names them: one row each -------------------------------------------------------------

const dir = process.env.RHINO_SAMPLES;
if (dir) {
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : n.toLowerCase().endsWith(".3dm") ? [p] : [];
    });
  const list = walk(dir).sort();
  let read = 0;
  let threw = 0;
  for (const p of list) {
    try {
      const out = parse3dm(new Uint8Array(readFileSync(p)), rhino);
      read++;
      const name = p.slice(dir.length + 1);
      const logged = JSON.stringify(out.logged ?? {});
      console.log(`     ${name}: documentStrings ${out.info?.documentStrings?.length ?? 0}, viewLayerColours ${out.info?.viewLayerColours?.length ?? 0}, named ${JSON.stringify(out.info?.render?.named ?? {})}, logged ${logged}`);
    } catch (err) {
      threw++;
      console.log(`     ${p.slice(dir.length + 1)}: ${(err as Error).message}`);
    }
  }
  check(threw === 0, `public files: every file reads with the attribute reads (${read} read, ${threw} refused)`);
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all attribute checks passed");
