// Checks the rigging objects on a blank drawing, with no browser. Run from web/:
//   npx tsx src/features/theatre/rigging/rigging.check.ts
// Each kind is placed with its record, read back by rigging() (members, hoists and loads), moved and turned,
// saved to .vwx bytes and opened again, and the data compared. A Vectorworks Lighting Pipe is made as the
// plug-in format names it, with its drawn path, and read as a member only where its path matches its TotalLength.

import { readFileSync } from "node:fs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession, type Pt, type RecordValue } from "@rodeo.build/vwx";
import { fieldsOf, F, isDefaultPipeWeight, parsePerLength, perLengthText, VW_PIPE, encodePath, type RigKind } from "./fields.ts";
import { drawRig, placeRig, setRigHost } from "./draw.ts";
import { riggingIn } from "./rigging.ts";

// the editor supplies these (host.ts); the check draws no plan parts, so its stub gives none
setRigHost({ markerParts: () => [], colour: () => 0, dashed: () => undefined, metal: () => ({}), addPart: (s, layer, part) => s.addObject(layer, "shape" in part ? part.shape : { kind: "line", a: { x: 0, y: 0 }, b: { x: 1, y: 0 } }), warm: () => {}, activeClass: () => undefined });

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 0.5): boolean => Math.abs(a - b) <= tol;

/** the record values of a kind: its defaults with `over` set */
function valuesOf(kind: RigKind, over: Record<string, RecordValue>): Record<string, RecordValue> {
  return { ...Object.fromEntries(fieldsOf(kind).map((f) => [f.name, f.value as RecordValue])), ...over };
}

const s: EditSession = openVwx(blankDrawing("mm"));
const layer = s.createLayer("Rigging", "design", 100);

// a truss 4000 mm along +x from (1000, 0), an underside at 6000
const truss = placeRig(s, layer, "truss", { x: 1000, y: 0 }, 0, valuesOf("truss", { [F.name]: "Truss A", [F.path]: encodePath([{ x: 0, y: 0 }, { x: 4000, y: 0 }]), [F.height]: 6000, [F.weightPerM]: "8", [F.maxPoint]: "50", [F.maxSpread]: "20" }));
// a curved truss, its arc's middle up the screen
const curved = placeRig(s, layer, "curved", { x: 0, y: 8000 }, 0, valuesOf("curved", { [F.name]: "Arc", [F.path]: encodePath([{ x: 0, y: 3000 }, { x: 3000, y: 0 }, { x: 0, y: -3000 }]), [F.height]: 5000, [F.weightPerM]: "6" }));
// a pipe along two corners, a single line 3 kg/m
const pipe = placeRig(s, layer, "pipe", { x: 0, y: 0 }, 0, valuesOf("pipe", { [F.name]: "Pipe", [F.path]: encodePath([{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 1000 }]), [F.height]: 6000, [F.weightPerM]: "3", [F.diameter]: 48 }));
// a hoist and a rigging point, the hoist's capacity 500 kg with a weight of 12 kg
const hoist = placeRig(s, layer, "hoist", { x: 1000, y: 0 }, 0, valuesOf("hoist", { [F.hoistId]: "H7", [F.capacity]: "500", [F.hoistWeight]: "12" }));
const point = placeRig(s, layer, "point", { x: 3000, y: 0 }, 0, valuesOf("point", { [F.name]: "P1", [F.hoistId]: "RP2", [F.capacity]: "1000", [F.hoistWeight]: "20" }));
// a point load of 50 kg, and a distributed load of 20 kg/m along 3 m
const load = placeRig(s, layer, "load", { x: 2000, y: 0 }, 0, valuesOf("load", { [F.name]: "Speaker", [F.loadId]: "L1", [F.loadWeight]: "50" }));
const spread = placeRig(s, layer, "load", { x: 0, y: 0 }, 0, valuesOf("load", { [F.name]: "Bar", [F.loadKind]: "distributed", [F.loadWeight]: "20", [F.path]: encodePath([{ x: 0, y: 0 }, { x: 3000, y: 0 }]), [F.weightMode]: "distributed" }));

const r0 = riggingIn(s);
check(r0.members.length === 3, `three members read (${r0.members.length})`);
check(r0.hoists.length === 2, `two hoists or points read (${r0.hoists.length})`);
check(r0.loads.length === 2, `two loads read (${r0.loads.length})`);
const m = r0.members.find((x) => x.id === truss);
check(!!m && m.straight && near(m.lengthMm, 4000) && near(m.widthMm, 290) && near(m.heightMm, 6000), `straight truss: 4000 mm long, 290 wide, underside 6000 (${m?.lengthMm}, ${m?.widthMm}, ${m?.heightMm})`);
check(!!m && near(m.kgPerM, 8, 0.01) && near(m.maxPointKg, 50, 0.01) && near(m.maxSpreadKgPerM, 20, 0.01), "its weight and maximum loads read back");
check(!!m && near(m.path[0].x, 1000) && near(m.path[1].x, 5000), "its path runs from its insertion point");
const c = r0.members.find((x) => x.id === curved);
check(!!c && !c.straight && c.path.length === 3, "curved truss: not straight, its arc's points kept");
const p = r0.members.find((x) => x.id === pipe);
check(!!p && !p.straight && near(p.lengthMm, 3000) && near(p.widthMm, 48), `pipe: 3000 mm along its corners, 48 mm (${p?.lengthMm})`);
const h = r0.hoists.find((x) => x.id === hoist);
check(!!h && h.hoistId === "H7" && near(h.capacityKg, 500, 0.01) && near(h.ownKg, 12, 0.01) && near(h.at.x, 1000), "hoist: ID, capacity, weight and place");
const pt = r0.hoists.find((x) => x.id === point);
check(!!pt && pt.hoistId === "RP2" && near(pt.capacityKg, 1000, 0.01), "rigging point: ID and capacity");
const pl = r0.loads.find((x) => x.id === load);
check(!!pl && near(pl.kg, 50, 0.01) && pl.loadId === "L1" && pl.name === "Speaker" && pl.path.length === 1, "point load: its weight, ID and point");
const dl = r0.loads.find((x) => x.id === spread);
check(!!dl && near(dl.kg, 60, 0.01) && dl.path.length === 2, `distributed load: 20 kg/m over 3 m is 60 kg (${dl?.kg})`);

// move and turn the truss: the path follows it
s.transformObjects([truss], { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 });
const r1 = riggingIn(s);
const m1 = r1.members.find((x) => x.id === truss);
check(!!m1 && near(m1.path[0].x, 0, 1) && near(m1.path[0].y, 1000, 1), `turned 90 degrees, its start goes to (0, 1000) (${m1?.path[0].x.toFixed(1)}, ${m1?.path[0].y.toFixed(1)})`);
check(!!m1 && near(m1.lengthMm, 4000), "turning doesn't change its length");

// mirror across the drawing's y axis: a corner pipe and an off-centre distributed load come out reflected
const mirPipe = placeRig(s, layer, "pipe", { x: 0, y: 4000 }, 0, valuesOf("pipe", { [F.name]: "Corner", [F.path]: encodePath([{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 1000 }]), [F.height]: 6000, [F.weightPerM]: "3", [F.diameter]: 48 }));
const mirLoad = placeRig(s, layer, "load", { x: 0, y: 6000 }, 0, valuesOf("load", { [F.name]: "Off", [F.loadKind]: "distributed", [F.loadWeight]: "20", [F.path]: encodePath([{ x: 1000, y: 500 }, { x: 4000, y: 500 }]), [F.weightMode]: "distributed" }));
const mirTruss = placeRig(s, layer, "truss", { x: 0, y: 9000 }, 0, valuesOf("truss", { [F.name]: "Mirror truss", [F.path]: encodePath([{ x: 0, y: 0 }, { x: 3000, y: 0 }]), [F.height]: 6000 }));
const mb = riggingIn(s);
const pb = mb.members.find((x) => x.id === mirPipe)!.path;
const lb = mb.loads.find((x) => x.id === mirLoad)!.path;
s.transformObjects([mirPipe, mirLoad, mirTruss], { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 });
const tb = mb.members.find((x) => x.id === mirTruss)!.path;
const ma = riggingIn(s);
const pa = ma.members.find((x) => x.id === mirPipe)!.path;
const ta = ma.members.find((x) => x.id === mirTruss)!.path;
const la = ma.loads.find((x) => x.id === mirLoad)!.path;
const reflected = (before: readonly Pt[], after: readonly Pt[]): boolean => before.length === after.length && before.every((p, i) => near(-p.x, after[i]!.x, 0.5) && near(p.y, after[i]!.y, 0.5));
check(pb.length === 3 && reflected(pb, pa), `a mirrored pipe with a corner: its path is reflected (${pa.map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`).join(" ")})`);
check(lb.length === 2 && reflected(lb, la), `a mirrored off-centre load: its path is reflected (${la.map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`).join(" ")})`);
check(near(ma.loads.find((x) => x.id === mirLoad)!.kg, 20 * 3, 0.01), "the mirrored load keeps its weight (60 kg)");
check(tb.length === 2 && reflected(tb, ta), `a mirrored straight truss: its path is reflected (${ta.map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`).join(" ")})`);

// save to .vwx and open it again: the records and the rigging read the same
const bytes = s.doc.toBytes();
const again = openVwx(bytes, "rigging.vwx");
const r2 = riggingIn(again);
const now = riggingIn(s);
check(r2.members.length === now.members.length && r2.hoists.length === now.hoists.length && r2.loads.length === now.loads.length, "the same counts after saving and opening");
const m2 = r2.members.find((x) => x.name === "Truss A");
check(!!m2 && near(m2.lengthMm, m1!.lengthMm) && near(m2.kgPerM, 8, 0.01) && near(m2.path[0].y, 1000, 1), "the truss reads the same after saving and opening");
const h2 = r2.hoists.find((x) => x.hoistId === "H7");
check(!!h2 && near(h2.capacityKg, 500, 0.01), "the hoist reads the same after saving and opening");

// Vectorworks' Lighting Pipe: a member where its drawn path agrees with TotalLength, left out where it doesn't
const vw = openVwx(blankDrawing("mm"));
const vwLayer = vw.createLayer("Pipes", "design", 100);
const pipeFields = [
  { name: "Name", type: 4, value: "VW pipe" },
  { name: "TotalLength", type: 7, value: 7000 },
  { name: "pipeW", type: 7, value: 50 },
  { name: "Weight", type: 3, value: 30380.19 },
];
const good = vw.addPluginObject(vwLayer, VW_PIPE, pipeFields, { Name: "VW pipe", TotalLength: 7000, pipeW: 50, Weight: 30380.19 }, { x: 0, y: 0 }, 0);
const line = vw.addObject(vwLayer, { kind: "polyline", points: [{ x: 0, y: 0 }, { x: 7000, y: 0 }], closed: false });
vw.setPluginDrawing(good, [line]);
const bad = vw.addPluginObject(vwLayer, VW_PIPE, pipeFields, { Name: "short", TotalLength: 9000, pipeW: 50, Weight: 1 }, { x: 0, y: 5000 }, 0);
const line2 = vw.addObject(vwLayer, { kind: "polyline", points: [{ x: 0, y: 5000 }, { x: 7000, y: 5000 }], closed: false });
vw.setPluginDrawing(bad, [line2]);
const rv = riggingIn(vw);
const vwGood = rv.members.find((x) => x.name === "VW pipe");
check(!!vwGood && near(vwGood.lengthMm, 7000) && near(vwGood.kgPerM, 30380.19 / 7000, 0.001) && near(vwGood.widthMm, 50), `Lighting Pipe read: 7000 mm, ${(30380.19 / 7000).toFixed(2)} kg/m (${vwGood?.kgPerM})`);
check(!rv.members.some((x) => x.name === "short"), "a Lighting Pipe whose path doesn't agree with TotalLength is left out");

// a public drawing with 17 Lighting Pipes (PIPES_VWX, a path to a copy of it)
const pipesFile = process.env.PIPES_VWX;
if (pipesFile) {
  const b = openVwx(new Uint8Array(readFileSync(pipesFile)), "pipes.vwx");
  const rb = riggingIn(b);
  const vwPipes = rb.members.filter((x) => x.name !== "" && x.kind === "pipe" && x.lengthMm > 0);
  const totalKg = vwPipes.reduce((sum, x) => sum + x.kgPerM * x.lengthMm / 1000, 0);
  const meshes = b.doc.model3d();
  const lowest = new Map<string, number>();
  for (const mesh of meshes) for (let i = 2; i < mesh.triangles.length; i += 3) lowest.set(mesh.objectId, Math.min(lowest.get(mesh.objectId) ?? Infinity, mesh.triangles[i]!));
  const heightsAgree = vwPipes.every((x) => near(lowest.get(x.id) ?? NaN, x.heightMm, 0.5));
  console.log(`the public drawing: ${vwPipes.length} of 17 Lighting Pipes read, total weight ${totalKg.toFixed(2)} kg`);
  check(vwPipes.length === 17, "all 17 of its Lighting Pipes are read");
  check(near(totalKg, 422.72, 0.01), "their total weight is 422.72 kg");
  check(heightsAgree, "each pipe's height is its lowest 3D point (origin z less a radius)");
}

// weights along a member: per metre in kg, per foot in lb, a bare number by the drawing's units
const per = (t: string, imperial: boolean, want: number): void => check(near(parsePerLength(t, imperial) ?? NaN, want, 0.01), `"${t}" in ${imperial ? "an imperial" : "a metric"} drawing is ${want} kg/m`);
per("8", false, 8);
per("8 kg/m", true, 8);
per("8 kg", true, 8);
per("5", true, 7.44);
per("5 lb/ft", false, 7.44);
per("5 lb", false, 7.44);
check(parsePerLength("heavy", false) === null && parsePerLength("", false) === null, "words and blanks aren't weights");
check(perLengthText(8, true) === "5.38 lb/ft" && perLengthText(8, false) === "8 kg/m", "written back in the drawing's units");
check(isDefaultPipeWeight("3 kg/m", 48) && isDefaultPipeWeight(perLengthText(3, true), 48) && !isDefaultPipeWeight("4 kg/m", 48), "a pipe's default weight is known in either unit");

// a load's level label stays level, and a hoist's label the right way up, whatever the object's turn
for (const deg of [0, 30, 135, 200, 300]) {
  const rig = (deg * Math.PI) / 180;
  const turned: number[] = [];
  setRigHost({ markerParts: (d) => (turned.push(...d.texts.map((t) => (t.angle ?? 0) + deg)), []), colour: () => 0, dashed: () => undefined, metal: () => ({}), addPart: () => "", warm: () => {}, activeClass: () => undefined });
  drawRig(s, layer, "load", valuesOf("load", { [F.name]: "PA", [F.loadWeight]: "50 kg" }), rig);
  check(turned.length > 0 && turned.every((a) => near(((a % 360) + 360) % 360 > 180 ? (((a % 360) + 360) % 360) - 360 : ((a % 360) + 360) % 360, 0, 0.01)), `a level load label on rigging at ${deg} degrees reads level`);
  turned.length = 0;
  drawRig(s, layer, "hoist", valuesOf("hoist", {}), rig);
  check(turned.length > 0 && turned.every((a) => { const w = ((a % 360) + 360) % 360; return w <= 90.01 || w > 270; }), `a hoist's label turned ${deg} degrees reads the right way up`);
}

console.log(failures === 0 ? "all rigging checks pass" : `${failures} rigging check(s) failed`);
if (failures) process.exit(1);
