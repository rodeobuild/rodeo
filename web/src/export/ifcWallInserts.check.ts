// Checks that Export IFC writes the doors and windows set in walls: a wall with one door and one window
// (made as the Door and Window tools make them: plug-in objects inside the wall, their faces filed under
// the wall) goes out as one IFCWALL, one IFCDOOR and one IFCWINDOW, each with its size, its insertion point
// as its placement, an opening in the wall that it fills, and its own faces (the wall's keep their holes).
// Run from web/:
//   npx tsx src/export/ifcWallInserts.check.ts

import { buildFrom, defaultsOf, fieldsOf, getterOf, solidParts, type Kind } from "../app/doorWindowDraw.ts";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportIfc } from "@rodeo.build/ifc/write";
import { validationResult } from "./ifcValidate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "ifc-inserts.vwx");
const layer = s.doc.layers()[0].id;
const [wall] = s.addPlainWalls(layer, [{ start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, thickness: 200, bottom: 0, top: 2700 }]);
/** what the Door and Window tools do, less the plan drawing */
function put(kind: Kind, x: number, inWall = wall, y = 50): string {
  const built = buildFrom(kind, getterOf(kind, defaultsOf(kind)), 200);
  const id = s.addWallInsert(inWall, kind, fieldsOf(kind), {}, { x, y }, built.drawn.opening);
  const parts = solidParts(built.drawn, 0);
  s.setPluginDrawing(id, s.addMeshes(layer, parts.map((p) => p.faces), undefined, parts.map(() => ({}))));
  return id;
}
const door = put("Door", 2000);
const win = put("Window", 4500);

const text = exportIfc(s.doc, new Set([layer]), "inserts.ifc");
const validated = validationResult(text, "inserts.ifc");
if (validated) check(validated.ok, validated.what);
const lines = text.split("\n");
const of = (entity: string): string[] => lines.filter((l) => new RegExp(`^#\\d+=${entity}\\(`).test(l));
check(of("IFCWALL").length === 1, `one IFCWALL (${of("IFCWALL").length})`);
check(of("IFCDOOR").length === 1, `one IFCDOOR (${of("IFCDOOR").length})`);
check(of("IFCWINDOW").length === 1, `one IFCWINDOW (${of("IFCWINDOW").length})`);
check(of("IFCBUILDINGELEMENTPROXY").length === 0, "no proxy");
check(/,2100\.,900\.,\$,\$,\$\);$/.test(of("IFCDOOR")[0] ?? ""), `the door is 2100 high and 900 wide: ${of("IFCDOOR")[0]}`);
check(/,1200\.,1200\.,\$,\$,\$\);$/.test(of("IFCWINDOW")[0] ?? ""), `the window is 1200 high and 1200 wide: ${of("IFCWINDOW")[0]}`);
check(of("IFCOPENINGELEMENT").length === 2 && of("IFCRELVOIDSELEMENT").length === 2 && of("IFCRELFILLSELEMENT").length === 2, "two openings, each voiding the wall and filled by its door or window");
// the wall's quantities: its gross side area and volume (16.2 m², 3.24 m³), and the net ones with the door's and window's
// cut-outs taken out (16.2 - 2.1 x 0.9 - 1.2 x 1.2 = 12.87 m², and through the 200 mm thickness 2.574 m³)
{
  const value = (name: string): number | null => {
    const m = new RegExp(`'${name}',\\$,\\$,([-\\d.E+]+)`).exec(text);
    return m ? Number(m[1]) : null;
  };
  const close = (a: number | null, b: number): boolean => a !== null && Math.abs(a - b) < 1e-6;
  check(close(value("GrossSideArea"), 16.2) && close(value("GrossVolume"), 3.24), `the wall's gross side area and volume are 16.2 m² and 3.24 m³ (${value("GrossSideArea")}, ${value("GrossVolume")})`);
  check(close(value("NetSideArea"), 12.87), `its net side area is the gross less the door and window: 12.87 m² (${value("NetSideArea")})`);
  check(close(value("NetVolume"), 2.574), `its net volume is the net side area through the 200 mm thickness: 2.574 m³ (${value("NetVolume")})`);
}
// the door's placement is its insertion point
check(text.includes("IFCCARTESIANPOINT((2000.,0.,0.))") && text.includes("IFCCARTESIANPOINT((4500.,0.,0.))"), "each is placed at its insertion point");
// a door in a wall that runs along Y is turned with it: its placement's x axis runs along the wall, and its faces are given in that frame
{
  const t = openVwx(blankDrawing("mm"), "ifc-turned.vwx");
  const l2 = t.doc.layers()[0].id;
  const [up] = t.addPlainWalls(l2, [{ start: { x: 0, y: 0 }, end: { x: 0, y: 6000 }, thickness: 200, bottom: 0, top: 2700 }]);
  const built = buildFrom("Door", getterOf("Door", defaultsOf("Door")), 200);
  const id = t.addWallInsert(up, "Door", fieldsOf("Door"), {}, { x: 50, y: 2000 }, built.drawn.opening);
  const parts = solidParts(built.drawn, 0);
  t.setPluginDrawing(id, t.addMeshes(l2, parts.map((p) => p.faces), undefined, parts.map(() => ({}))));
  const turnedText = exportIfc(t.doc, new Set([l2]), "turned.ifc");
  const turnedValidated = validationResult(turnedText, "turned.ifc");
  if (turnedValidated) check(turnedValidated.ok, turnedValidated.what);
  const dir = /IFCDIRECTION\(\((-?[\d.E-]+),(-?[\d.E-]+),0\.\)\)/.exec(turnedText.split("\n").filter((l) => l.includes("IFCAXIS2PLACEMENT3D") || l.includes("IFCDIRECTION")).join("\n"));
  check(!!dir && Math.abs(Number(dir[1])) < 1e-9 && Math.abs(Math.abs(Number(dir[2])) - 1) < 1e-9, `the door in a wall along Y has its x axis along Y (${dir?.[0]})`);
  // its faces lie along its own x (the wall's length) however it is turned: about the door's width, and about the wall's thickness across
  const lists = [...turnedText.matchAll(/IFCCARTESIANPOINTLIST3D\(\(([^;]*)\)\)/g)].map((m) => [...m[1].matchAll(/\(([^()]*)\)/g)].map((q) => q[1].split(",").map(Number)));
  // the wall's pieces come first, then the door's
  const pts = lists.slice(t.doc.model3d().filter((m) => m.objectId === up && m.insertId === undefined).length).flat();
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  check(pts.length > 0 && Math.max(...xs) - Math.min(...xs) > Math.max(...ys) - Math.min(...ys), "and its faces run longer along that axis than across it");
}
// web-ifc reads it back: the door and window are there, with geometry of their own
const lib = await import("web-ifc");
const api = new lib.IfcAPI();
await api.Init();
const model = api.OpenModel(new TextEncoder().encode(text), { COORDINATE_TO_ORIGIN: false });
try {
  for (const [type, name] of [[lib.IFCDOOR, "door"], [lib.IFCWINDOW, "window"], [lib.IFCOPENINGELEMENT, "opening"]] as const) {
    check(api.GetLineIDsWithType(model, type).size() > 0, `web-ifc finds the ${name}`);
  }
  let faces = 0;
  for (const type of [lib.IFCDOOR, lib.IFCWINDOW]) {
    const ids = api.GetLineIDsWithType(model, type);
    for (let i = 0; i < ids.size(); i++) faces += api.GetFlatMesh(model, ids.get(i)).geometries.size();
  }
  check(faces > 0, `the door and window have geometry (${faces} pieces)`);
} finally {
  api.CloseModel(model);
}
check(s.doc.model3d().some((m) => m.insertId === door) && s.doc.model3d().some((m) => m.insertId === win), "the model's faces say which door or window they are");
check(s.doc.model3d().some((m) => m.objectId === wall && m.insertId === undefined), "the wall's own faces say none");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
