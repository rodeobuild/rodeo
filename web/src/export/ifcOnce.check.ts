// Checks that an IFC element the import split by colour is written once. The import gives each colour of an element's faces
// its own object, all with the element's "IFC" record (its GlobalId and class): here, a door of two colours (a frame and a
// glass) is two objects with one record, and the writer must give one IfcDoor with that GlobalId, whose body has one styled
// item for each colour (each of 12 triangles). A door set in a Rodeo wall and a Rodeo object with no record are written as
// they were: the door once with its opening and fill, the object once as a proxy. Built in code, in IFC4, IFC4X3 and IFC2X3.
// Run from web/:
//   npx tsx src/export/ifcOnce.check.ts
//   IFC_PYTHON=/path/to/python npx tsx src/export/ifcOnce.check.ts   (also runs ifcopenshell's validator)

import { buildFrom, defaultsOf, fieldsOf, getterOf, solidParts } from "../app/doorWindowDraw.ts";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { Mesh3D, VwxDocument } from "@rodeo.build/vwx/types";
import { exportIfc, ifcGuid, type IfcVersion } from "@rodeo.build/ifc/write";
import { validationResult } from "./ifcValidate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const VERSIONS: { version: IfcVersion; file: string }[] = [
  { version: "4", file: "ifc-once-4.ifc" },
  { version: "4x3", file: "ifc-once-4x3.ifc" },
  { version: "2x3", file: "ifc-once-2x3.ifc" },
];

const FIELDS = ["GlobalId", "Class", "Name", "Description", "ObjectType", "PredefinedType", "Tag", "LongName", "InteriorOrExteriorSpace", "ElevationWithFlooring", "ShapeType"];
/** the same box the kept-classes check uses: 12 triangles, 900 wide and 600 deep (its x0 and y0 given), 900 high */
const box = (x0: number, y0: number, x1: number, y1: number): Float32Array => {
  const c = (i: number, j: number, k: number) => [i ? x1 : x0, j ? y1 : y0, k ? 900 : 0];
  const quads: [number, number, number][][] = [
    [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]], [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]], [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]],
  ];
  const out: number[] = [];
  for (const [a, b, d, e] of quads) for (const t of [[a, b, d], [a, d, e]]) for (const p of t) out.push(...c(...p));
  return Float32Array.from(out);
};

// the drawing: a wall with a door set in it (as the Door tool makes it), a Rodeo box with no record, and an imported door of
// two colours at x 20 m, its frame and its glass each an object with the same "IFC" record
const s = openVwx(blankDrawing("mm"), "ifc-once.vwx");
const layer = s.doc.layers()[0].id;
const [wall] = s.addPlainWalls(layer, [{ start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, thickness: 200, bottom: 0, top: 2700 }]);
const built = buildFrom("Door", getterOf("Door", defaultsOf("Door")), 200);
const wallDoor = s.addWallInsert(wall, "Door", fieldsOf("Door"), {}, { x: 2000, y: 50 }, built.drawn.opening);
s.setPluginDrawing(wallDoor, s.addMeshes(layer, solidParts(built.drawn, 0).map((p) => p.faces), undefined, solidParts(built.drawn, 0).map(() => ({}))));

const [rodeoBox] = s.addObjects(layer, [{ kind: "rect" as const, x0: 8000, y0: 0, x1: 8900, y1: 600 }]);
s.setObjectName(rodeoBox, "Rodeo box");

const doorGuid = ifcGuid("5b0e2c4a-1f3d-4e6a-8c7b-90a1b2c3d4e5");
const [frame, glass] = s.addObjects(layer, [
  { kind: "rect" as const, x0: 20000, y0: 0, x1: 20900, y1: 600 },
  { kind: "rect" as const, x0: 20000, y0: 0, x1: 20900, y1: 600 },
]);
const format = s.createRecordFormat(
  "IFC",
  FIELDS.map((name) => ({ name, kind: "text" as const, value: "" })),
);
const doorFields: Record<string, string> = { GlobalId: doorGuid, Class: "IfcDoor", Name: "Door", Description: "", ObjectType: "", PredefinedType: "", Tag: "" };
// the objects are named as the drawing numbers a repeated name ("Door 3", "Door 4": the wall's door is "Door"), so the
// writer takes the element's Name from the record
for (const [id, name] of [[frame, "Door 3"], [glass, "Door 4"]] as const) {
  s.setObjectName(id, name);
  s.attachRecords([{ id, format, fields: Object.fromEntries(FIELDS.map((f) => [f, doorFields[f] ?? ""])) }]);
}
const mesh = (objectId: string, triangles: Float32Array, color: string): Mesh3D => ({
  objectId,
  layerId: layer,
  classIndex: 0,
  triangles,
  edges: new Float32Array(0),
  color,
  opacity: 1,
  texture: -1,
});
const extra: Mesh3D[] = [
  mesh(frame, box(20000, 0, 20900, 600), "#8a6a4a"),
  mesh(glass, box(20000, 0, 20900, 100), "#aaccee"),
  mesh(rodeoBox, box(8000, 0, 8900, 600), "#808080"),
];
const doc = new Proxy(s.doc, {
  get(target, key) {
    if (key === "model3d") return () => [...extra, ...target.model3d()];
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

/** the STEP lines of a text by id (#n), and the top-level attributes of a line */
function linesById(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = /^(#\d+)=(.*);$/.exec(line);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}
function argsOf(body: string): string[] {
  const open = body.indexOf("(");
  const inner = body.slice(open + 1, body.lastIndexOf(")"));
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (const ch of inner) {
    if (ch === "'") quote = !quote;
    if (!quote && ch === "(") depth++;
    if (!quote && ch === ")") depth--;
    if (!quote && depth === 0 && ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
const refsIn = (s: string): string[] => s.match(/#\d+/g) ?? [];

for (const v of VERSIONS) {
  const text = exportIfc(doc, new Set([layer]), v.file, undefined, v.version);
  const validated = validationResult(text, v.file);
  if (validated) check(validated.ok, `${v.version}: ${validated.what}`);
  const byId = linesById(text);
  const lines = text.split("\n");
  const entity = (name: string): string[] => lines.filter((l) => new RegExp(`^#\\d+=${name}\\(`).test(l));
  const v4 = `${v.version}:`;

  // one IfcDoor for the imported door (its GlobalId) and one for the door in the wall
  const doors = entity("IFCDOOR");
  const imported = doors.filter((l) => l.includes(`('${doorGuid}'`));
  check(doors.length === 2 && imported.length === 1, `${v4} two IfcDoor, one of them the imported door with its GlobalId (${doors.length}, ${imported.length})`);
  check(lines.filter((l) => l.includes(`'${doorGuid}'`)).length === 1, `${v4} the GlobalId is written once in the file`);

  // its shape: two items, one styled item for each, each 12 triangles
  // an IfcDoor's attributes: GlobalId, owner, Name, Description, ObjectType, placement, Representation (the 7th, index 6)
  const id = /^(#\d+)=/.exec(imported[0] ?? "")?.[1] ?? "";
  const shapeDefinition = refsIn(argsOf(byId.get(id) ?? "")[6] ?? "")[0] ?? "";
  // IfcProductDefinitionShape($, $, (representations)); each IfcShapeRepresentation's Items are its 4th attribute
  const reps = refsIn(argsOf(byId.get(shapeDefinition) ?? "")[2] ?? "");
  const items = reps.flatMap((r) => refsIn(argsOf(byId.get(r) ?? "")[3] ?? ""));
  check(items.length === 2, `${v4} the imported door's body has two items, one per colour (${items.length})`);
  const styled = lines.filter((l) => l.startsWith("#") && l.includes("=IFCSTYLEDITEM(") && items.some((it) => argsOf(l.slice(l.indexOf("=") + 1))[0] === it));
  const styles = new Set(styled.map((l) => argsOf(l.slice(l.indexOf("=") + 1))[1]));
  check(styled.length === 2 && styles.size === 2, `${v4} each item has its own styled item and style (${styled.length} styled, ${styles.size} styles)`);
  const reached = (root: string): Set<string> => {
    const seen = new Set<string>();
    const walk = (r: string): void => {
      if (seen.has(r)) return;
      seen.add(r);
      for (const n of refsIn(byId.get(r) ?? "")) walk(n);
    };
    walk(root);
    return seen;
  };
  // the triangles a body's faces make: a triangulated face set's rows; a polygonal face set's faces, each fanned from its first
  // corner (a face of n corners is n - 2 triangles, the planar triangles of a piece made back into polygons); IFC2X3's faces
  // are triangles, one polyloop each
  const trianglesOf = (item: string): number => {
    const body = byId.get(item) ?? "";
    if (body.startsWith("IFCTRIANGULATEDFACESET(")) return (body.match(/\(\d+,\d+,\d+\)/g) ?? []).length;
    if (body.startsWith("IFCPOLYGONALFACESET(")) {
      return refsIn(argsOf(body)[2] ?? "").reduce((n, f) => {
        const corners = (argsOf(byId.get(f) ?? "")[0] ?? "").match(/\d+/g)?.length ?? 0;
        return n + Math.max(0, corners - 2);
      }, 0);
    }
    return [...reached(item)].filter((r) => (byId.get(r) ?? "").startsWith("IFCPOLYLOOP(")).length;
  };
  const counts = items.map(trianglesOf);
  check(counts.length === 2 && counts.every((n) => n === 12), `${v4} each colour's piece has 12 triangles, fanned from its polygons (${counts.join(", ")})`);

  // the imported door is contained in its storey (not aggregated under a whole: it has none)
  // IfcRelContainedInSpatialStructure's RelatedElements is its 5th attribute (index 4)
  const contained = entity("IFCRELCONTAINEDINSPATIALSTRUCTURE").some((l) => refsIn(argsOf(l)[4] ?? "").includes(id));
  check(contained, `${v4} the imported door is contained in its storey`);

  // the door set in the wall and the Rodeo box are written as before: the wall's opening, its fill and the box as a proxy
  check(entity("IFCOPENINGELEMENT").length === 1 && entity("IFCRELVOIDSELEMENT").length === 1 && entity("IFCRELFILLSELEMENT").length === 1, `${v4} the wall's door has its opening, voiding and filling (one each)`);
  check(entity("IFCBUILDINGELEMENTPROXY").length === 1, `${v4} the Rodeo box is one proxy (${entity("IFCBUILDINGELEMENTPROXY").length})`);
  check(entity("IFCWALL").length + entity("IFCWALLSTANDARDCASE").length === 1, `${v4} the wall is one wall`);
}

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("all ok");
