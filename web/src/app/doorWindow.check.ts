// Checks the doors and windows drawn from their parameters (doorWindowDraw.ts), with no session. Every door and window
// configuration at its defaults and with its options on: the plan shapes and faces are finite, every 3D part is a closed
// prism (each edge shared by exactly two faces), the opening is what the parameters say, a head-set window's sill is its
// Elevation less its height, the Object Info rows are all in the parameter tables, and a layer's elevation lifts the 3D.
// Run from web/:
//   npx tsx src/app/doorWindow.check.ts

import {
  buildFrom,
  DOOR,
  DOOR_LAYOUT_FIELDS,
  freeWallThicknessOf,
  getterOf,
  jambDepthOf,
  LABELS,
  layoutRowsOf,
  nextMark,
  materialColourOf,
  numberingOf,
  partMaterialsOf,
  planShapesOf,
  prismFaces,
  solidParts,
  suggestionsOf,
  tagAngleOf,
  tagShapesOf,
  tagTextOf,
  WINDOW,
  WINDOW_LAYOUT_FIELDS,
  type Kind,
  type PartShape,
} from "./doorWindowDraw.ts";
import { DOOR_FIELDS, WINDOW_FIELDS } from "@rodeo.build/building/doorWindowFields";
import { DOOR_CONFIGS, WINDOW_CONFIGS } from "@rodeo.build/building/doorWindowShapes";
import type { NewShape } from "@rodeo.build/vwx";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, slack = 0.01): boolean => Math.abs(a - b) <= slack;
const WALL = 200;

/** every edge of every face is shared by exactly two faces: the part is a closed solid */
function closed(faces: number[][]): boolean {
  const key = (x: number, y: number, z: number): string => `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`;
  const count = new Map<string, number>();
  for (const f of faces) {
    const n = f.length / 3;
    if (n < 3) return false;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = key(f[3 * i], f[3 * i + 1], f[3 * i + 2]);
      const b = key(f[3 * j], f[3 * j + 1], f[3 * j + 2]);
      const e = a < b ? `${a}|${b}` : `${b}|${a}`;
      count.set(e, (count.get(e) ?? 0) + 1);
    }
  }
  return [...count.values()].every((c) => c === 2);
}

const finite = (xs: readonly number[]): boolean => xs.every((x) => Number.isFinite(x));

/** the whole of one door or window's drawing: its shapes, parts and faces are checked; returns the counts for the report */
function drawingOk(kind: Kind, values: Record<string, unknown>, label: string): { plan: number; parts: number } | null {
  const built = buildFrom(kind, getterOf(kind, values), WALL);
  const d = built.drawn;
  let ok = finite([d.opening.x0, d.opening.x1, d.opening.z0, d.opening.z1]);
  for (const p of d.plan) {
    ok = ok && finite(p.points.flatMap((q) => [q.x, q.y]));
    if (p.arc) ok = ok && finite([p.arc.centre.x, p.arc.centre.y, p.arc.radius, p.arc.start, p.arc.sweep]) && p.arc.radius > 0;
    if (p.kind === "polygon" && p.closed) ok = ok && p.points.length >= 3;
  }
  for (const s of d.solids) ok = ok && finite([...s.outline.flatMap((q) => [q.x, q.y]), s.z0, s.z1]);
  const parts = solidParts(d, 0);
  for (const part of parts) ok = ok && closed(part.faces) && finite(part.faces.flat());
  // the shapes as the session takes them: every one has its kind and points
  const shapes = planShapesOf(d);
  ok = ok && shapes.length === d.plan.length && shapes.every((p) => p.shape.kind !== "text");
  check(ok, `${label}: finite, ${shapes.length} plan shapes, ${parts.length} closed parts`);
  return ok ? { plan: shapes.length, parts: parts.length } : null;
}

// every door configuration at its defaults, and with every option on
const doorTotals = { plan: 0, parts: 0 };
for (const c of DOOR_CONFIGS) {
  const r = drawingOk(DOOR, { Config: c }, `door ${c}`);
  if (r) {
    doorTotals.plan += r.plan;
    doorTotals.parts += r.parts;
  }
}
const doorOptions = { Transom: true, TopPanelHeight: 300, SideLights: true, LeftLiteWidth: 300, RightLiteWidth: 300, IntTrim: true, IntTrimWidth: 60, ExtTrim: true, ExtTrimWidth: 60, Threshold: true };
for (const c of DOOR_CONFIGS) drawingOk(DOOR, { Config: c, ...doorOptions, LeafType: "Glass" }, `door ${c} with transom, sidelights, trim, threshold, glass leaves`);

// every window configuration at its defaults, and with columns, rows, a sill and trim
const windowTotals = { plan: 0, parts: 0 };
for (const c of WINDOW_CONFIGS) {
  const r = drawingOk(WINDOW, { SashOperation: c }, `window ${c}`);
  if (r) {
    windowTotals.plan += r.plan;
    windowTotals.parts += r.parts;
  }
}
for (const c of WINDOW_CONFIGS) drawingOk(WINDOW, { SashOperation: c, Cols: 2, Rows: 2, IncludeSill: true, SillDepth: 50, IntTrim: true, IntTrimWidth: 40, ExtTrim: true, ExtTrimWidth: 40 }, `window ${c} in two columns and rows, with a sill and trim`);

// the openings the parameters say
const d0 = buildFrom(DOOR, getterOf(DOOR, {}), WALL).drawn.opening;
check(d0.x0 === -500 && d0.x1 === 500 && d0.z0 === 0 && d0.z1 === 2150, `default door opening -500..500 x 0..2150 (frame outside, head jamb above 2100): ${d0.x0}..${d0.x1} x ${d0.z0}..${d0.z1}`);
const d1 = buildFrom(DOOR, getterOf(DOOR, { DoorWidth: 1000, DoorHeight: 2200 }), WALL).drawn.opening;
check(near(d1.x1 - d1.x0, 1100) && near(d1.z1, 2250), `door 1000 x 2200 opens 1100 wide and 2250 high: ${d1.x1 - d1.x0} x ${d1.z1}`);
const w0 = buildFrom(WINDOW, getterOf(WINDOW, {}), WALL).drawn.opening;
check(w0.x0 === -600 && w0.x1 === 600 && w0.z0 === 900 && w0.z1 === 2100, `default window 1200 x 1200 with its sill at 900: ${w0.x0}..${w0.x1} x ${w0.z0}..${w0.z1}`);
const wHead = buildFrom(WINDOW, getterOf(WINDOW, { Width: 1000, Height: 1000, Elevation: 2000, ElevationSetAt: "Head of Window" }), WALL).drawn.opening;
check(near(wHead.z0, 1000) && near(wHead.z1, 2000), `window with its head at 2000 and height 1000 has its sill at 1000: ${wHead.z0} to ${wHead.z1}`);
const wSill = buildFrom(WINDOW, getterOf(WINDOW, { Width: 1000, Height: 1000, Elevation: 900, ElevationSetAt: "Sill of Window" }), WALL).drawn.opening;
check(near(wSill.z0, 900), `window with its sill set at 900 has its sill at 900: ${wSill.z0}`);

// the wall thickness a door in no wall is given (its jamb depth) is what the repair leaves alone
const built = buildFrom(DOOR, getterOf(DOOR, { JambDepth: 150 }), 150);
check(near((built.params as { jambDepth: number }).jambDepth, 150), "a door's jamb depth comes through unchanged");

// a layer's elevation lifts the 3D: faces are given above the layer, so z moves by -elevation
const dd = buildFrom(DOOR, getterOf(DOOR, {}), WALL).drawn;
const flat = solidParts(dd, 0);
const lifted = solidParts(dd, -300);
const minZ = (faces: number[][]): number => Math.min(...faces.flatMap((f) => f.filter((_, i) => i % 3 === 2)));
check(flat.length > 0 && near(minZ(lifted[0].faces), minZ(flat[0].faces) - 300), `the layer's elevation lifts faces: ${minZ(flat[0].faces)} becomes ${minZ(lifted[0].faces)}`);

// a prism's faces: 2 + one per side, with the outline's corners
const box = prismFaces({ role: "frame", outline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }], z0: 0, z1: 20 });
check(box.length === 6 && closed(box), "a box is six faces, closed");

// the Object Info rows are all in the parameter tables, and each has a friendly name
const names = (t: readonly { name: string }[]): Set<string> => new Set(t.map((f) => f.name));
const doorNames = names(DOOR_FIELDS);
const windowNames = names(WINDOW_FIELDS);
const missingDoor = DOOR_LAYOUT_FIELDS.filter((f) => !doorNames.has(f));
const missingWindow = WINDOW_LAYOUT_FIELDS.filter((f) => !windowNames.has(f));
check(missingDoor.length === 0, `every door row is in the door table${missingDoor.length ? `: missing ${missingDoor.join(", ")}` : ""}`);
check(missingWindow.length === 0, `every window row is in the window table${missingWindow.length ? `: missing ${missingWindow.join(", ")}` : ""}`);
check([...DOOR_LAYOUT_FIELDS, ...WINDOW_LAYOUT_FIELDS].every((f) => LABELS[f] !== undefined), "every row has a friendly name");

// a new door or window's mark follows the highest number in use
check(nextMark([]) === "1" && nextMark(["1", "2"]) === "3" && nextMark(["D7", "D2", "front"]) === "8" && nextMark(["front"]) === "1", "the next mark follows the highest number in use");
check(DOOR_LAYOUT_FIELDS.includes("IDLabel") && WINDOW_LAYOUT_FIELDS.includes("IDLabel") && LABELS.IDLabel === "Mark", "doors and windows show their Mark in Object Info");

// the Object Info layout: the sections under their dividers, each parameter in the table with its name, ids unique
const dRows = layoutRowsOf(DOOR);
const wRows = layoutRowsOf(WINDOW);
const dividersOf = (rows: readonly { kind: string; label: string }[]): string => rows.filter((r) => r.kind === "divider").map((r) => r.label).join("|");
const paramsOf = (rows: readonly { kind: string; field?: string }[]): string[] => rows.flatMap((r) => (r.kind === "param" && r.field ? [r.field] : []));
check(dividersOf(dRows) === "Identity|Materials|Hardware|Specification", `door sections: ${dividersOf(dRows)}`);
check(dividersOf(wRows) === "Identity|Materials|Specification", `window sections: ${dividersOf(wRows)}`);
const doorDetail = ["IDLabel", "IDPrefix", "IDSuffix", "ShowTagin2D", "DoorMaterial", "DoorFinish", "FrameMaterial", "FrameFinish", "HWType", "HWLockType", "HWCloserType", "HWStopType", "HWNotes", "FrameFR", "Manuf", "Model", "Notes"];
const windowDetail = ["IDLabel", "IDPrefix", "IDSuffix", "ShowTagin2D", "WindowMaterial", "WindowFinish", "FrameMaterial", "FrameFinish", "Glazing", "ManufSupplier", "Model"];
const missingRows = (want: string[], rows: string[]): string[] => want.filter((f) => !rows.includes(f));
check(missingRows(doorDetail, paramsOf(dRows)).length === 0, `every door detail row is in the layout${missingRows(doorDetail, paramsOf(dRows)).length ? `: missing ${missingRows(doorDetail, paramsOf(dRows)).join(", ")}` : ""}`);
check(missingRows(windowDetail, paramsOf(wRows)).length === 0, `every window detail row is in the layout${missingRows(windowDetail, paramsOf(wRows)).length ? `: missing ${missingRows(windowDetail, paramsOf(wRows)).join(", ")}` : ""}`);
check([...doorDetail].every((f) => doorNames.has(f)) && [...windowDetail].every((f) => windowNames.has(f)), "every detail row is in its parameter table");
check(dRows.every((r) => r.kind !== "param" || r.label.length > 0) && wRows.every((r) => r.kind !== "param" || r.label.length > 0), "every layout row has a label");
check(new Set(dRows.map((r) => r.id)).size === dRows.length && new Set(wRows.map((r) => r.id)).size === wRows.length, "layout ids are unique");
check(dRows.find((r) => r.field === "IDLabel")?.label === "Mark" && dRows.find((r) => r.field === "DoorMaterial")?.label === "Leaf Material", "numbers and materials have their names");

// the suggestions: the common values for the materials, finishes, hardware, fire rating and glazing; none for free text
check(suggestionsOf("HWType")?.includes("Passage") === true && suggestionsOf("HWLockType")?.includes("Privacy Bolt") === true, "hardware sets and locks are offered");
check(suggestionsOf("FrameMaterial")?.includes("Timber") === true && suggestionsOf("WindowMaterial")?.includes("uPVC") === true, "materials are offered");
check(suggestionsOf("FrameFinish")?.includes("Powder Coated") === true && suggestionsOf("FrameFR")?.includes("FD30") === true, "finishes and fire ratings are offered");
check(suggestionsOf("Glazing")?.includes("Obscure") === true && suggestionsOf("HWCloserType")?.includes("Floor Spring") === true, "glazing and closers are offered");
check(suggestionsOf("Width") === undefined && suggestionsOf("IDLabel") === undefined && suggestionsOf("Manuf") === undefined, "numbers and free text offer nothing");

// materials: the names Object Info offers and the table's own names, in any case; empty or unknown is white
check(materialColourOf("Timber") === "#b98b56", "Timber is Oak's colour");
check(materialColourOf("Aluminium") === "#b8bcc0" && materialColourOf("Steel") === "#8d9399", "Aluminium and Steel are their own");
check(materialColourOf("Composite") === "#5c5f63" && materialColourOf("uPVC") === "#f5f5f3", "Composite and uPVC are their colours");
check(materialColourOf(" timber ") === "#b98b56" && materialColourOf("Brick Red") === "#a4553f", "any case; a table name is its colour");
check(materialColourOf("") === null && materialColourOf(undefined) === null && materialColourOf("Unobtanium") === null, "empty or unknown is white");

// material colours on the right parts: a door's leaf and frame, a window's sash and frame; the rest stays white
const timberAlu = solidParts(dd, 0, partMaterialsOf(DOOR, { DoorMaterial: "Timber", FrameMaterial: "Aluminium" }));
const leaves = timberAlu.filter((p) => p.role === "leaf");
const doorFrames = timberAlu.filter((p) => p.role === "frame");
check(leaves.length > 0 && leaves.every((p) => p.colour === "#b98b56"), "a door's leaf is coloured by its leaf material");
check(doorFrames.length > 0 && doorFrames.every((p) => p.colour === "#b8bcc0"), "a door's frame is coloured by its frame material");
check(timberAlu.filter((p) => p.role !== "leaf" && p.role !== "frame").every((p) => p.colour === null), "other door parts stay white");
check(solidParts(dd, 0).every((p) => p.colour === null), "no material set: every door part is white");
const wd = buildFrom(WINDOW, getterOf(WINDOW, {}), WALL).drawn;
const windowParts = solidParts(wd, 0, partMaterialsOf(WINDOW, { WindowMaterial: "Steel", FrameMaterial: "Timber" }));
const sashes = windowParts.filter((p) => p.role === "sash");
const windowFrames = windowParts.filter((p) => p.role === "frame");
check(sashes.length > 0 && sashes.every((p) => p.colour === "#8d9399"), "a window's sash is coloured by its sash material");
check(windowFrames.length > 0 && windowFrames.every((p) => p.colour === "#b98b56"), "a window's frame is coloured by its frame material");
check(windowParts.filter((p) => p.role === "glass").every((p) => p.colour === null), "glass keeps its own look, not a material colour");

// numbering in the tag: prefix, number and suffix; only a number the user ticked to show is tagged
check(numberingOf({ IDPrefix: "D", IDLabel: "07", IDSuffix: "A", ShowTagin2D: true }).show === true, "a ticked door is tagged");
check(numberingOf({ ShowTagin2D: "yes" }).show === false, "only a true Show Tag tags");
check(tagTextOf({ prefix: "D", label: "01", suffix: "A", show: true }) === "D01A" && tagTextOf({ prefix: "W", label: "12", suffix: "", show: true }) === "W12", "the tag is prefix, number, suffix");

// the tag in plan: a circle for a door, on the side it swings to; the text in its centre, 2.5 mm, centred on the opening
const textOf = (ps: readonly PartShape[]): Extract<NewShape, { kind: "text" }> | undefined =>
  ps.map((p) => p.shape).find((s): s is Extract<NewShape, { kind: "text" }> => s.kind === "text");
const doorTag = { prefix: "D", label: "01", suffix: "", show: true };
const tagD = tagShapesOf(DOOR, dd, doorTag, 1, 0);
const circleD = tagD[0]?.shape;
check(tagD.length === 2 && circleD?.kind === "arc" && circleD.radius === 4, "a tagged door has a 4 mm circle and its text");
check(circleD?.kind === "arc" && Math.abs(circleD.center.x) < 0.01 && circleD.center.y > 50 && circleD.center.y < 70, `the door's tag sits beside its frame on the swing side: y ${circleD?.kind === "arc" ? circleD.center.y.toFixed(1) : "?"}`);
const textD = textOf(tagD);
check(textD?.text === "D01" && textD.height === 2.5 && textD.hAlign === 2 && textD.vAlign === 3 && textD.angle === 0, "the door's tag reads D01 at 2.5 mm, centred, upright");
check(textD !== undefined && circleD?.kind === "arc" && Math.abs(textD.at.x - circleD.center.x) < 0.01 && Math.abs(textD.at.y - circleD.center.y) < 0.01, "the text is in the circle's centre");
const tagD100 = tagShapesOf(DOOR, dd, doorTag, 100, 0);
const circle100 = tagD100[0]?.shape;
check(circle100?.kind === "arc" && circle100.radius === 400 && textOf(tagD100)?.height === 250, "a 1:100 layer draws the tag 100 times its paper size");
// a window's tag: a hexagon on the outside (below the wall's centre line), centred on its width
const tagW = tagShapesOf(WINDOW, wd, { prefix: "W", label: "03", suffix: "", show: true }, 1, 0);
const hex = tagW[0]?.shape;
check(hex?.kind === "polygon" && hex.points.length === 6 && hex.closed, "a window's tag is a hexagon");
check(hex?.kind === "polygon" && hex.points.every((p) => p.y < 0) && Math.abs(hex.points.reduce((a, p) => a + p.x, 0) / 6) < 0.01, "a window's tag is on its outside, centred on its width");
check(textOf(tagW)?.text === "W03", "the window's tag reads W03");
// not shown, or nothing to show: no tag
check(tagShapesOf(DOOR, dd, { ...doorTag, show: false }, 1, 0).length === 0, "an untagged door has no tag");
check(tagShapesOf(DOOR, dd, { prefix: "", label: "", suffix: "", show: true }, 1, 0).length === 0, "a tag with no number has no tag");
// the text turns with the wall and stays the right way up: its world angle (turned + its own) is never upside down
const upright = (turned: number): boolean => {
  const a = tagAngleOf(turned);
  const world = (((turned + a) % 360) + 360) % 360;
  return (world <= 90 || world >= 270) && Math.abs(a % 180) < 1e-9;
};
check([0, 30, 90, 135, 180, 225, 270, 315, -45].every(upright), "a tag's text reads the right way up at every turn");
check(textOf(tagShapesOf(DOOR, dd, doorTag, 1, 180))?.angle === tagAngleOf(180) && tagAngleOf(180) === -180, "a door turned 180 degrees gets its text turned back");

// a door or window standing in no wall: its Jamb Depth is drawn as typed, a typed 0 included (no jamb), through the same
// function the Object Info field and the tool's placing call
for (const kind of [DOOR, WINDOW] as const) {
  const typed = (JambDepth: unknown): ReturnType<typeof buildFrom> => buildFrom(kind, getterOf(kind, { JambDepth }), freeWallThicknessOf({ JambDepth }));
  check((typed(0).params as { jambDepth: number }).jambDepth === 0, `a ${kind.toLowerCase()} typed 0 jamb depth is drawn with 0 jamb`);
  check(!typed(0).notes.some((n: string) => /jamb depth/.test(n)), `a ${kind.toLowerCase()} typed 0 jamb depth gives no note`);
  check((typed(60).params as { jambDepth: number }).jambDepth === 60, `a ${kind.toLowerCase()} jamb depth of 60 is drawn at 60`);
}
for (const kind of [DOOR, WINDOW] as const) {
  const none = buildFrom(kind, getterOf(kind, { JambDepth: 0 }), 100).drawn;
  const flat = (ring: readonly { y: number }[]): boolean => ring.every((q) => q.y === ring[0].y);
  check(none.solids.length > 0 && !none.solids.some((s) => flat(s.outline)), `a ${kind.toLowerCase()} with no jamb has no solid without depth`);
  check(!none.plan.some((s) => s.closed && flat(s.points)), `a ${kind.toLowerCase()} with no jamb has no flat outline in plan`);
}
check(freeWallThicknessOf({ JambDepth: 0 }) === 100 && freeWallThicknessOf({ JambDepth: 60 }) === 60, "a free door's stand-in wall is its jamb depth, or 100 when that is 0");
check(jambDepthOf({ JambDepth: 0 }) === 0 && jambDepthOf({}) === 100 && jambDepthOf({ JambDepth: "0" }) === 0, "a typed 0 jamb depth reads as 0, a missing one as 100");

console.log(`\ndoors: ${DOOR_CONFIGS.length} configurations, ${doorTotals.plan} plan shapes and ${doorTotals.parts} closed parts at defaults`);
console.log(`windows: ${WINDOW_CONFIGS.length} configurations, ${windowTotals.plan} plan shapes and ${windowTotals.parts} closed parts at defaults`);
console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exitCode = 1;
