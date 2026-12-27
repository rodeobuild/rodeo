// Checks the IFC export under Node. Run from web/:
//   npx tsx src/export/ifc.check.ts
// A drawing with a design layer at 0 and a second at 3 m, with objects of each class the writer
// names by plug-in (a wall, curtain wall, roof, stair, column, beam, railing, window and door), a
// panel with a data record and a slab with none, is exported in each version (IFC2X3, IFC4 and
// IFC4X3_ADD2) and checked three ways:
//   - the text: the schema marker, every entity's attribute count against the schema's own
//     (ifcopenshell's schema API, per version: see ATTRIBUTES), every #id referenced is defined, and
//     the parentheses balance;
//   - read back with web-ifc: the storeys' elevations, each property set's name, values and IFC
//     types, the link from each set to its element, the storey each element sits in, each element's
//     class, and the height of each element's geometry;
//   - read back with Rodeo's own IFC reader (parseIfc): the parts, their faces and their colour.
// Two rooms (Space objects) too: one with its volume shown, its meshes from the 3D view, and one with
// its volume off, a prism of its boundary. Each is an IfcSpace aggregated under its storey, with its
// quantities, planned area and coverings as property sets.
// The session builds the layers, their elevations and the objects. A blank drawing has no mesh or
// record format to copy settings from, so the 3D faces and the records are supplied to exportIfc
// by a document that delegates everything else to the session.
// ifcReader() loads web-ifc's WebAssembly through a browser fetch, which Node lacks, so this check
// initialises web-ifc the way it does under Node (as its own API) and hands that to parseIfc.

import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IfcAPI } from "web-ifc";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { Mesh3D, ObjectRecord, VwxDocument } from "@rodeo.build/vwx/types";
import { addSpace } from "../app/space/make.ts";
import { F } from "@rodeo.build/vwx/space";
import { parseIfc } from "@rodeo.build/ifc/read";
import { encodePng } from "@rodeo.build/codecs";
import { exportIfc, IFC_DEFAULT, IFC_VERSIONS, type IfcVersion, ifcGuid } from "@rodeo.build/ifc/write";
import { validationResult } from "./ifcValidate.ts";
import { faceCount, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// the schema name each version's file header carries, and the name web-ifc reports for it
const MARKER: Record<IfcVersion, string> = { "2x3": "IFC2X3", "4": "IFC4", "4x3": "IFC4X3_ADD2" };

/**
 * Each entity the writer emits, with its attribute count in IFC2X3, IFC4 and IFC4X3_ADD2, in that
 * order, from the schemas' own definitions (ifcopenshell's schema API, all_attributes()). 0 means the
 * entity is not in that schema, so it must not be written for it.
 */
const ATTRIBUTES: Record<string, readonly [number, number, number]> = {
  IFCCARTESIANPOINT: [1, 1, 1],
  IFCCARTESIANPOINTLIST3D: [0, 1, 2],
  IFCAXIS2PLACEMENT3D: [3, 3, 3],
  IFCGEOMETRICREPRESENTATIONCONTEXT: [6, 6, 6],
  IFCGEOMETRICREPRESENTATIONSUBCONTEXT: [10, 10, 10],
  IFCSIUNIT: [4, 4, 4],
  IFCUNITASSIGNMENT: [1, 1, 1],
  IFCPROJECT: [9, 9, 9],
  IFCLOCALPLACEMENT: [2, 2, 2],
  IFCSITE: [14, 14, 14],
  IFCBUILDING: [12, 12, 12],
  IFCBUILDINGSTOREY: [10, 10, 10],
  IFCSPACE: [11, 11, 11],
  IFCRELAGGREGATES: [6, 6, 6],
  IFCRELCONTAINEDINSPATIALSTRUCTURE: [6, 6, 6],
  IFCRELDEFINESBYPROPERTIES: [6, 6, 6],
  IFCCOLOURRGB: [4, 4, 4],
  IFCSURFACESTYLE: [3, 3, 3],
  IFCSURFACESTYLESHADING: [0, 2, 2],
  IFCBLOBTEXTURE: [0, 7, 7],
  IFCSURFACESTYLEWITHTEXTURES: [0, 1, 1],
  IFCTEXTUREVERTEXLIST: [0, 1, 1],
  IFCINDEXEDTRIANGLETEXTUREMAP: [0, 4, 4],
  IFCSURFACESTYLERENDERING: [9, 0, 0],
  IFCPRESENTATIONSTYLEASSIGNMENT: [1, 0, 0],
  IFCSTYLEDITEM: [3, 3, 3],
  IFCTRIANGULATEDFACESET: [0, 5, 5],
  IFCPOLYGONALFACESET: [0, 4, 4],
  IFCINDEXEDPOLYGONALFACE: [0, 1, 1],
  IFCMATERIAL: [1, 3, 3],
  IFCMATERIALLAYER: [3, 7, 7],
  IFCMATERIALLAYERSET: [2, 3, 3],
  IFCMATERIALLAYERSETUSAGE: [4, 5, 5],
  IFCRELASSOCIATESMATERIAL: [6, 6, 6],
  IFCWALLSTANDARDCASE: [8, 9, 9],
  IFCFACEBASEDSURFACEMODEL: [1, 0, 0],
  IFCOPENSHELL: [1, 0, 0],
  IFCFACE: [1, 0, 0],
  IFCFACEOUTERBOUND: [2, 0, 0],
  IFCPOLYLOOP: [1, 0, 0],
  IFCSHAPEREPRESENTATION: [4, 4, 4],
  IFCPRODUCTDEFINITIONSHAPE: [3, 3, 3],
  IFCPROPERTYSINGLEVALUE: [4, 4, 4],
  IFCPROPERTYSET: [5, 5, 5],
  IFCELEMENTQUANTITY: [6, 6, 6],
  IFCQUANTITYAREA: [4, 5, 5],
  IFCQUANTITYLENGTH: [4, 5, 5],
  IFCQUANTITYVOLUME: [4, 5, 5],
  IFCOWNERHISTORY: [8, 0, 0],
  IFCPERSON: [8, 0, 0],
  IFCORGANIZATION: [5, 0, 0],
  IFCPERSONANDORGANIZATION: [3, 0, 0],
  IFCAPPLICATION: [4, 0, 0],
  IFCWALL: [8, 9, 9],
  IFCCURTAINWALL: [8, 9, 9],
  IFCSLAB: [9, 9, 9],
  IFCROOF: [9, 9, 9],
  IFCDOOR: [10, 13, 13],
  IFCWINDOW: [10, 13, 13],
  IFCSTAIR: [9, 9, 9],
  IFCCOLUMN: [8, 9, 9],
  IFCBEAM: [8, 9, 9],
  IFCRAILING: [9, 9, 9],
  IFCBUILDINGELEMENTPROXY: [9, 9, 9],
  IFCWALLTYPE: [10, 10, 10],
  IFCSLABTYPE: [10, 10, 10],
  IFCCOLUMNTYPE: [10, 10, 10],
  IFCBEAMTYPE: [10, 10, 10],
  IFCDOORTYPE: [0, 13, 13],
  IFCWINDOWTYPE: [0, 13, 13],
  IFCDOORSTYLE: [12, 0, 0],
  IFCWINDOWSTYLE: [12, 0, 0],
  IFCRELDEFINESBYTYPE: [6, 6, 6],
  IFCDOORLININGPROPERTIES: [15, 17, 17],
};

// ---- the drawing ----------------------------------------------------------

const s = openVwx(blankDrawing("mm"), "ifc-check.vwx");
const ground = s.doc.layers()[0].id;
const upper = s.createLayer("Upper", "design", 50);
s.setLayerElevation(upper, 3000);
const [door, panel, opening, beam] = s.addObjects(upper, [
  { kind: "rect", x0: 0, y0: 0, x1: 900, y1: 100 },
  { kind: "rect", x0: 1000, y0: 0, x1: 2000, y1: 100 },
  { kind: "rect", x0: 7000, y0: 0, x1: 7900, y1: 100 },
  { kind: "rect", x0: 7000, y0: 200, x1: 8000, y1: 300 },
]);
const [slab, wall, curtain, roof, stair, column, railing] = s.addObjects(ground, [
  { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 },
  { kind: "rect", x0: 7000, y0: 0, x1: 8000, y1: 100 },
  { kind: "rect", x0: 7000, y0: 200, x1: 8000, y1: 300 },
  { kind: "rect", x0: 7000, y0: 400, x1: 8000, y1: 500 },
  { kind: "rect", x0: 7000, y0: 600, x1: 7500, y1: 700 },
  { kind: "rect", x0: 7000, y0: 800, x1: 7100, y1: 900 },
  { kind: "rect", x0: 7000, y0: 1000, x1: 8000, y1: 1100 },
]);
// a kitchen, 12 m² and 2.4 m high, with its volume shown, its floor 100 mm above its layer, and finishes; a hall, 2 m², up on the upper layer with its volume off
s.batch(() =>
  addSpace(s, {
    ring: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }],
    layerId: ground,
    values: {
      [F.name]: "Kitchen",
      [F.number]: "101",
      [F.height]: 2400,
      [F.floorElevation]: 100,
      [F.show3d]: true,
      [F.showLabel]: true,
      [F.proposedArea]: 11, // a plain number in a metric drawing: square metres
      [F.floorFinish]: "Oak",
      [F.northFinish]: "Paint",
      [F.eastFinish]: "Paint",
      [F.southFinish]: "Tile",
      [F.westFinish]: "Paint",
      [F.ceilingFinish]: "Plaster",
      [F.baseFinish]: "Timber",
    },
  }),
);
s.batch(() =>
  addSpace(s, {
    ring: [{ x: 4500, y: 0 }, { x: 6500, y: 0 }, { x: 6500, y: 1000 }, { x: 4500, y: 1000 }],
    layerId: upper,
    values: { [F.name]: "Hall", [F.number]: "", [F.height]: 2000, [F.show3d]: false, [F.showLabel]: false },
  }),
);

/** A box's 12 triangles (9 floats each), from its min and max corners, mm. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array {
  const c = (i: number, j: number, k: number) => [i ? x1 : x0, j ? y1 : y0, k ? z1 : z0];
  const quads: [number, number, number][][] = [
    [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]],
    [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]],
    [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]],
  ];
  const out: number[] = [];
  for (const [a, b, d, e] of quads) {
    for (const t of [[a, b, d], [a, d, e]]) for (const p of t) out.push(...c(...p));
  }
  return Float32Array.from(out);
}

/** A design layer's mesh of one object, z in mm above the drawing's origin (its layer's elevation included). */
const mesh = (layerId: string, objectId: string, triangles: Float32Array): Mesh3D => ({
  objectId,
  layerId,
  classIndex: 0,
  triangles,
  edges: new Float32Array(0),
  color: "#8a6a4a",
  opacity: 1,
  texture: -1,
});
const meshes: Mesh3D[] = [
  mesh(upper, door, box(0, 0, 3000, 900, 100, 3300)),
  mesh(upper, panel, box(1000, 0, 3000, 2000, 100, 3050)),
  mesh(upper, opening, box(7000, 0, 3000, 7900, 100, 3300)),
  mesh(upper, beam, box(7000, 200, 3000, 8000, 300, 3400)),
  mesh(ground, slab, box(0, 0, 0, 4000, 3000, 200)),
  mesh(ground, wall, box(7000, 0, 0, 8000, 100, 2400)),
  mesh(ground, curtain, box(7000, 200, 0, 8000, 300, 2400)),
  mesh(ground, roof, box(7000, 400, 2400, 8000, 500, 2600)),
  mesh(ground, stair, box(7000, 600, 0, 7500, 700, 2400)),
  mesh(ground, column, box(7000, 800, 0, 7100, 900, 2400)),
  mesh(ground, railing, box(7000, 1000, 0, 8000, 1100, 1200)),
];

const doorParameters: ObjectRecord = {
  format: 1,
  name: "Door",
  parametric: true,
  fields: [
    { name: "Width", kind: "dimension", value: 900 },
    { name: "Style", kind: "choice", value: "Hinged" },
    { name: "Fire rated", kind: "boolean", value: true },
    { name: "Hidden", kind: "other", value: "" },
    { name: "", kind: "text", value: "not named, so not carried" },
    { name: "Offset", kind: "number", value: -250.5 },
    { name: "DoorHeight", kind: "dimension", value: 2100 },
    { name: "JambDepth", kind: "dimension", value: 100 },
    { name: "JambWidth", kind: "dimension", value: 50 },
    { name: "FireRating", kind: "text", value: "FD30" },
    { name: "IsExternal", kind: "boolean", value: false },
  ],
};
const finish: ObjectRecord = {
  format: 2,
  name: "Finish",
  parametric: false,
  fields: [
    { name: "Colour", kind: "text", value: "Oak's café" },
    { name: "Coats", kind: "number", value: 2.5 },
    { name: "Sealed", kind: "boolean", value: false },
    { name: "Capacity", kind: "number", value: 1.5e21 },
  ],
};
/** A plug-in's record with no named field: it names the class and carries no property set. */
const plugin = (name: string): ObjectRecord => ({ format: 1, name, parametric: true, fields: [{ name: "", kind: "text", value: "" }] });
/** The class each plug-in-named object is expected to be, by its plug-in's name. */
const classes: [string, string, string, string][] = [
  [wall, "Wall", "IFCWALL", "Design Layer-1"],
  [curtain, "Curtain Wall", "IFCCURTAINWALL", "Design Layer-1"],
  [roof, "Roof", "IFCROOF", "Design Layer-1"],
  [stair, "Stair", "IFCSTAIR", "Design Layer-1"],
  [column, "Column", "IFCCOLUMN", "Design Layer-1"],
  [railing, "Railing", "IFCRAILING", "Design Layer-1"],
  [opening, "Window", "IFCWINDOW", "Upper"],
  [beam, "Beam", "IFCBEAM", "Upper"],
];
const recordsOf = new Map<string, ObjectRecord[]>([
  [door, [doorParameters]],
  [panel, [finish]],
  ...classes.map(([id, name]) => [id, [plugin(name)]] as [string, ObjectRecord[]]),
]);

// the session's own answers, except for the meshes and records it can't make on a blank drawing
// a picture texture on a box: a 2 × 2 PNG the drawing keeps as a texture resource (its index 9001, a number no resource has)
const picture = encodePng(2, 2, 3, new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]));
const pictureIndex = 9001;
const texturedBox = box(0, 2000, 0, 1000, 2100, 1000);
const texturedUvs = Float32Array.from({ length: (texturedBox.length / 9) * 6 }, (_, i) => [0, 0, 1, 0, 0, 1][i % 6]);
meshes.push({ ...mesh(ground, "textured-panel", texturedBox), color: "#8a6a4a", texture: pictureIndex, uvs: texturedUvs });

const doc = new Proxy(s.doc, {
  get(target, key) {
    // the 3D view's meshes of the rooms (made by the session) with the objects' own
    if (key === "model3d") return () => [...meshes, ...target.model3d()];
    if (key === "records") return (id: string) => recordsOf.get(id) ?? target.records(id);
    if (key === "resources") return () => [...target.resources(), { index: pictureIndex, kind: "texture", name: "Picture", folder: "", preview: null, previewMime: "", image: picture, imageMime: "image/png" }];
    // the slab is a slab of 200 mm in a style of its own, so it has a build-up for its type and a layer set
    if (key === "slab") return (id: string) => (id === slab ? { thickness: 200, style: "Floor 200" } : target.slab(id));
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

const when = new Date(Date.UTC(2026, 10, 1, 9, 0, 0));
const dir = join(tmpdir(), "rodeo-ifc-check");
mkdirSync(dir, { recursive: true });

// ---- the file as text ------------------------------------------------------

/** The top-level attributes of one STEP entity line (strings and nested lists skipped). */
function attributeCount(line: string): number {
  const body = line.slice(line.indexOf("(") + 1, line.lastIndexOf(")"));
  let depth = 0;
  let n = 1;
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === "'") {
        if (body[i + 1] === "'") i++;
        else quoted = false;
      }
    } else if (ch === "'") quoted = true;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === ",") {
      if (depth === 0) n++;
    }
  }
  return n;
}

/** Every entity's name and attribute count in the file must be the schema's; every #id used must be defined. */
function structure(text: string, index: number): void {
  const defined = new Set<string>();
  const entities = text.split("\n").filter((l) => /^#\d+=/.test(l));
  for (const l of entities) defined.add(l.slice(0, l.indexOf("=")));
  const seen = new Map<string, number[]>();
  let balanced = true;
  let refsDefined = true;
  for (const l of entities) {
    const name = l.slice(l.indexOf("=") + 1, l.indexOf("("));
    const counts = seen.get(name) ?? [];
    counts.push(attributeCount(l));
    seen.set(name, counts);
    if ([...l].filter((c) => c === "(").length !== [...l].filter((c) => c === ")").length) balanced = false;
    for (const ref of l.matchAll(/#\d+/g)) if (!defined.has(ref[0])) refsDefined = false;
  }
  check(balanced, `every entity's parentheses balance (${entities.length} entities)`);
  check(refsDefined, "every #id an entity refers to is defined in the file");
  const wrong: string[] = [];
  for (const [name, counts] of seen) {
    const want = ATTRIBUTES[name]?.[index];
    if (want === undefined || want === 0) wrong.push(`${name} is not in this schema`);
    else if (counts.some((c) => c !== want)) wrong.push(`${name} has ${counts.join("/")} attributes, want ${want}`);
  }
  check(wrong.length === 0, `each entity has its schema's attribute count (${[...seen.keys()].length} kinds${wrong.length ? `: ${wrong.join("; ")}` : ""})`);
}

const versionsIndex = (v: IfcVersion): number => IFC_VERSIONS.indexOf(v);

let thrown = "";
try {
  exportIfc(doc, new Set([ground, upper]), "ifc-check.vwx", when, "5" as IfcVersion);
} catch (e) {
  thrown = String((e as Error).message);
}
check(thrown === "Rodeo doesn't write IFC 5 (it writes 2x3, 4, 4x3)", "an unknown version id is refused with the list of ids it writes");

for (const version of IFC_VERSIONS) {
  console.log(`IFC ${version}${version === IFC_DEFAULT ? " (the default)" : ""}`);
  const text = exportIfc(doc, new Set([ground, upper]), "ifc-check.vwx", when, version);
  writeFileSync(join(dir, `ifc-check-${version}.ifc`), text);
  const validated = validationResult(text, `ifc-check-${version}.ifc`);
  if (validated) check(validated.ok, validated.what);
  const lines = text.split("\n");

  check(lines.includes(`FILE_SCHEMA(('${MARKER[version]}'));`), `the file header names ${MARKER[version]}`);
  if (version === IFC_DEFAULT) {
    // GlobalIds are random per export, so they are masked; everything else must match
    const masked = (t: string): string => t.replace(/'[0-9A-Za-z_$]{22}'/g, "'G'");
    check(masked(exportIfc(doc, new Set([ground, upper]), "ifc-check.vwx", when)) === masked(text), "leaving the version out writes the default (IFC4), GlobalIds aside");
  }
  structure(text, versionsIndex(version));

  // ---- the file as text: the old per-entity counts, kept for the IFC4 drawing ----
  const expected: Record<string, number> = { IFCBUILDINGSTOREY: 10, IFCPROPERTYSET: 5, IFCPROPERTYSINGLEVALUE: 4, IFCRELDEFINESBYPROPERTIES: 6 };
  for (const [entity, count] of Object.entries(expected)) {
    const found = lines.filter((l) => new RegExp(`^#\\d+=${entity}\\(`).test(l));
    check(found.length > 0 && found.every((l) => attributeCount(l) === count), `${entity}: ${found.length} written, each with ${count} attributes`);
  }

  // ---- read back with web-ifc -------------------------------------------
  const lib = await import("web-ifc");
  const api: IfcAPI = new lib.IfcAPI();
  await api.Init();
  const model = api.OpenModel(new TextEncoder().encode(text), { COORDINATE_TO_ORIGIN: false });
  try {
    const idsOf = (type: number): number[] => {
      const v = api.GetLineIDsWithType(model, type);
      const out: number[] = [];
      for (let i = 0; i < v.size(); i++) out.push(v.get(i));
      return out;
    };
    // a STEP value's payload: a reference's id, a typed value's value (web-ifc keeps a real's number
    // apart from its text), or a plain value
    const val = (v: unknown): unknown => {
      if (!v || typeof v !== "object") return v;
      if ("_representationValue" in v) return (v as { _representationValue: unknown })._representationValue;
      return "value" in v ? (v as { value: unknown }).value : v;
    };
    // a typed value's STEP type, e.g. IFCREAL
    const typeName = (v: unknown): string | null => (v && typeof v === "object" && "name" in v ? String((v as { name: unknown }).name) : null);
    // an entity's STEP name, e.g. IFCDOOR (web-ifc names it IfcDoor)
    const entityOf = (id: number): string => api.GetNameFromTypeCode(api.GetLineType(model, id)).toUpperCase();

    check(api.GetModelSchema(model)?.toUpperCase().startsWith(MARKER[version].replace("_ADD2", "")), `web-ifc opens the file as ${MARKER[version]}, without a throw (it says ${api.GetModelSchema(model)})`);
    check(idsOf(lib.IFCPROJECT).length === 1 && idsOf(lib.IFCBUILDING).length === 1, "one project and one building");

    // storeys: each design layer's name and elevation (mm)
    const storeys = new Map(idsOf(lib.IFCBUILDINGSTOREY).map((id) => {
      const l = api.GetLine(model, id);
      return [String(val(l.Name)), val(l.Elevation)] as const;
    }));
    check(storeys.size === 2 && storeys.get("Design Layer-1") === 0, "storey Design Layer-1 at elevation 0");
    check(storeys.get("Upper") === 3000, "storey Upper at elevation 3000 (mm)");

    // each element's storey, from the containment relations
    const storeyOf = new Map<number, string>();
    for (const id of idsOf(lib.IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
      const rel = api.GetLine(model, id);
      const at = val(rel.RelatingStructure) as number;
      for (const e of rel.RelatedElements) storeyOf.set(val(e) as number, String(val(api.GetLine(model, at).Name)));
    }

    // property sets: each one's name and its single values
    const sets = new Map<number, { name: string; props: { name: string; ifc: string | null; value: unknown }[] }>();
    for (const id of idsOf(lib.IFCPROPERTYSET)) {
      const set = api.GetLine(model, id);
      const props = (set.HasProperties as unknown[]).map((p) => {
        const single = api.GetLine(model, val(p) as number);
        const nominal = single.NominalValue as unknown;
        return { name: String(val(single.Name)), ifc: nominal ? typeName(nominal) : null, value: nominal ? val(nominal) : null };
      });
      sets.set(id, { name: String(val(set.Name)), props });
    }
    check(sets.size === 8, `${sets.size} property sets: one per record with a named field (2), the door's Pset_DoorCommon (1), each room's Space record (2), the kitchen's Pset_SpaceCommon (1; the hall has no number or planned area, so no such set), its covering set (1), the slab's Pset_SlabCommon with its style as Reference (1)`);
    const slabSet = [...sets.values()].find((x) => x.name === "Pset_SlabCommon");
    check(!!slabSet && slabSet.props.length === 1 && slabSet.props[0].name === "Reference" && slabSet.props[0].value === "Floor 200", "the slab's Pset_SlabCommon names its style, Floor 200, as its Reference");

    // links: each set to its element
    const rels = idsOf(lib.IFCRELDEFINESBYPROPERTIES);
    // one per set, one for each room's quantities, one for each quantity set of the slab, column, beam and door
    check(rels.length === sets.size + 2 + 4, `one IFCRELDEFINESBYPROPERTIES per set, and one for each room's quantities and the slab's, column's, beam's and door's quantities (${rels.length})`);
    const linked = new Map<string, number>();
    for (const id of rels) {
      const rel = api.GetLine(model, id);
      const elements = (rel.RelatedObjects as unknown[]).map((e) => val(e) as number);
      const set = val(rel.RelatingPropertyDefinition) as number;
      check(elements.length === 1 && (sets.has(set) || entityOf(set) === "IFCELEMENTQUANTITY" || entityOf(set) === "IFCDOORLININGPROPERTIES"), `relation #${id} links one element to a property set`);
      linked.set(sets.get(set)?.name ?? "?", elements[0]);
    }

    const door9 = linked.get("Door")!;
    const finish9 = linked.get("Finish")!;
    check(door9 !== undefined && api.GetLine(model, door9).GlobalId.value === ifcGuid(door), "Door set links to the door element (GlobalId of the door object)");
    check(finish9 !== undefined && api.GetLine(model, finish9).GlobalId.value === ifcGuid(panel), "Finish set links to the panel element");
    check(entityOf(door9) === "IFCDOOR", "the door element is an IfcDoor (its plug-in's class)");
    check(entityOf(finish9) === "IFCBUILDINGELEMENTPROXY", "the panel element is a building element proxy");
    check(storeyOf.get(door9) === "Upper" && storeyOf.get(finish9) === "Upper", "the door and the panel sit in storey Upper");

    // each plug-in-named object is its class, in the storey it was drawn on
    const byGuid = new Map<string, number>();
    for (let i = 0; i < api.GetAllLines(model).size(); i++) {
      const id = api.GetAllLines(model).get(i);
      const guid = (api.GetLine(model, id) as { GlobalId?: { value?: unknown } }).GlobalId?.value;
      if (typeof guid === "string") byGuid.set(guid, id);
    }
    for (const [objectId, plugin, want, layer] of classes) {
      const id = byGuid.get(ifcGuid(objectId));
      const got = id === undefined ? "missing" : entityOf(id);
      check(got === want && storeyOf.get(id ?? -1) === layer, `${plugin}: ${want} in ${layer} (${got})`);
    }

    // values and types
    const expectDoor = [
      ["Width", "IFCREAL", 900],
      ["Style", "IFCLABEL", "Hinged"],
      ["Fire rated", "IFCBOOLEAN", true],
      ["Hidden", null, null],
      ["Offset", "IFCREAL", -250.5],
      ["DoorHeight", "IFCREAL", 2100],
      ["JambDepth", "IFCREAL", 100],
      ["JambWidth", "IFCREAL", 50],
      ["FireRating", "IFCLABEL", "FD30"],
      ["IsExternal", "IFCBOOLEAN", false],
    ] as const;
    const expectFinish = [
      ["Colour", "IFCLABEL", "Oak's café"],
      ["Coats", "IFCREAL", 2.5],
      ["Sealed", "IFCBOOLEAN", false],
      ["Capacity", "IFCREAL", 1.5e21],
    ] as const;
    const door2 = [...sets.values()].find((x) => x.name === "Door");
    const finish2 = [...sets.values()].find((x) => x.name === "Finish");
    const same = (got: { name: string; ifc: string | null; value: unknown }[] | undefined, want: readonly (readonly [string, string | null, unknown])[]): boolean =>
      !!got && got.length === want.length && want.every(([n, t, v], i) => got[i].name === n && got[i].ifc === t && (typeof v === "number" ? Math.abs((got[i].value as number) - v) <= 1e-9 * Math.max(1, Math.abs(v)) : got[i].value === v));
    check(door2?.name === "Door" && same(door2.props, expectDoor), "Door: Width, Style, Fire rated, Hidden (no value) and Offset with their types and values; the unnamed field left out");
    check(finish2?.name === "Finish" && same(finish2.props, expectFinish), "Finish: text with an apostrophe and accent, number, boolean and a number of 1E21");

    // geometry: each element's height as web-ifc reads it (metres, y up), which must not move with the storey
    const heights = new Map<number, [number, number]>();
    api.StreamAllMeshes(model, (m) => {
      for (let i = 0; i < m.geometries.size(); i++) {
        const pg = m.geometries.get(i);
        const geo = api.GetGeometry(model, pg.geometryExpressID);
        const v = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize());
        const t = pg.flatTransformation;
        for (let k = 0; k < v.length; k += 6) {
          const y = t[1] * v[k] + t[5] * v[k + 1] + t[9] * v[k + 2] + t[13];
          const [lo, hi] = heights.get(m.expressID) ?? [Infinity, -Infinity];
          heights.set(m.expressID, [Math.min(lo, y), Math.max(hi, y)]);
        }
        geo.delete();
      }
    });
    const near = (a: number | undefined, b: number, eps = 1e-3): boolean => a !== undefined && Math.abs(a - b) < eps;
    const doorH = heights.get(door9);
    const finishH = heights.get(finish9);
    check(!!doorH && near(doorH[0], 3.0) && near(doorH[1], 3.3), `door's geometry from 3.0 m to 3.3 m (${doorH?.map((h) => h.toFixed(3)).join(" to ")})`);
    check(!!finishH && near(finishH[0], 3.0) && near(finishH[1], 3.05), `panel's geometry from 3.0 m to 3.05 m (${finishH?.map((h) => h.toFixed(3)).join(" to ")})`);
    const slabH = heights.get(byGuid.get(ifcGuid(slab)) ?? -1);
    check(!!slabH && near(slabH[0], 0) && near(slabH[1], 0.2), `slab on the ground storey from 0 to 0.2 m (${slabH?.map((h) => h.toFixed(3)).join(" to ")})`);
    // IFC2X3 makes a roof's and a stair's shape type mandatory: the writer gives it NOTDEFINED
    if (version === "2x3") {
      const shape = (objectId: string): string => String(val(api.GetLine(model, byGuid.get(ifcGuid(objectId)) ?? -1).ShapeType));
      check(shape(roof) === "NOTDEFINED" && shape(stair) === "NOTDEFINED", `IFC2X3's roof and stair give their shape type as NOTDEFINED (${shape(roof)}, ${shape(stair)})`);
    }
    // a roof is an IfcRoof with no shape of its own (2026-12-07): its geometry is its faces, the IfcSlabs of PredefinedType
    // ROOF aggregated under it, so the roof's height is the faces' span
    const roofFaces = idsOf(lib.IFCSLAB).filter((id) => String(val(api.GetLine(model, id).PredefinedType)) === "ROOF");
    const roofH = roofFaces.reduce<[number, number] | undefined>((span, id) => {
      const h = heights.get(id);
      if (!h) return span;
      return span ? [Math.min(span[0], h[0]), Math.max(span[1], h[1])] : h;
    }, undefined);
    check(!!roofH && near(roofH[0], 2.4) && near(roofH[1], 2.6), `the roof's faces from 2.4 m to 2.6 m (${roofH?.map((h) => h.toFixed(3)).join(" to ")})`);
    check(!val(api.GetLine(model, byGuid.get(ifcGuid(roof)) ?? -1).Representation), "the roof itself has no shape: its faces are its slabs");

    // rooms: each an IfcSpace, aggregated under its storey and not contained in it
    const spaceIds = idsOf(lib.IFCSPACE);
    check(spaceIds.length === 2, `two IFCSPACE entities (${spaceIds.length})`);
    const storeyOfSpace = new Map<number, string>();
    for (const id of idsOf(lib.IFCRELAGGREGATES)) {
      const rel = api.GetLine(model, id);
      const parent = val(rel.RelatingObject) as number;
      if (entityOf(parent) !== "IFCBUILDINGSTOREY") continue;
      for (const e of rel.RelatedObjects as unknown[]) storeyOfSpace.set(val(e) as number, String(val(api.GetLine(model, parent).Name)));
    }
    const contained = new Set<number>();
    for (const id of idsOf(lib.IFCRELCONTAINEDINSPATIALSTRUCTURE)) for (const e of api.GetLine(model, id).RelatedElements as unknown[]) contained.add(val(e) as number);
    check(spaceIds.every((id) => storeyOfSpace.has(id) && !contained.has(id)), "each space is aggregated under its storey, not contained in it");
    const kid = spaceIds.find((id) => String(val(api.GetLine(model, id).LongName)) === "Kitchen");
    const hid = spaceIds.find((id) => String(val(api.GetLine(model, id).LongName)) === "Hall");
    check(kid !== undefined && hid !== undefined, "a Kitchen and a Hall");
    if (kid === undefined || hid === undefined) throw new Error("no spaces to check");
    const kl = api.GetLine(model, kid);
    const hl = api.GetLine(model, hid);
    check(String(val(kl.Name)) === "101" && String(val(kl.LongName)) === "Kitchen", `the kitchen's Name is its number, its LongName its name (${String(val(kl.Name))}, ${String(val(kl.LongName))})`);
    check(String(val(hl.Name)) === "Hall" && String(val(hl.LongName)) === "Hall", "the hall, with no number, is named by its name");
    // the space's kind: IFC4 and IFC4X3 give a space type (PredefinedType), IFC2X3 an interior-or-exterior value
    const kind = version === "2x3" ? ["InteriorOrExteriorSpace", "INTERNAL"] : ["PredefinedType", "SPACE"];
    check(String(val(kl.CompositionType)) === "ELEMENT" && String(val(kl[kind[0]])) === kind[1] && near(val(kl.ElevationWithFlooring) as number, 100, 1e-3), `element, a space (${kind[1]}), its floor at 100 mm (${String(val(kl.CompositionType))}, ${String(val(kl[kind[0]]))}, ${String(val(kl.ElevationWithFlooring))})`);
    check(storeyOfSpace.get(kid) === "Design Layer-1" && storeyOfSpace.get(hid) === "Upper", "the kitchen under Design Layer-1, the hall under Upper");

    // each element's property sets and quantities by name, from the relations that define them
    const propsOf = (id: number): Record<string, Record<string, unknown>> => {
      const out: Record<string, Record<string, unknown>> = {};
      for (const rid of idsOf(lib.IFCRELDEFINESBYPROPERTIES)) {
        const rel = api.GetLine(model, rid);
        if (!(rel.RelatedObjects as unknown[]).some((e) => val(e) === id)) continue;
        const def = api.GetLine(model, val(rel.RelatingPropertyDefinition) as number);
        const name = String(val(def.Name));
        const values: Record<string, unknown> = {};
        if (entityOf(def.expressID) === "IFCDOORLININGPROPERTIES") {
          values.LiningDepth = val(def.LiningDepth);
          values.LiningThickness = val(def.LiningThickness);
        } else if (entityOf(def.expressID) === "IFCELEMENTQUANTITY") {
          for (const q of def.Quantities as unknown[]) {
            const quantity = api.GetLine(model, val(q) as number);
            values[String(val(quantity.Name))] = val(quantity.AreaValue ?? quantity.LengthValue ?? quantity.VolumeValue);
          }
        } else {
          for (const p of def.HasProperties as unknown[]) {
            const single = api.GetLine(model, val(p) as number);
            values[String(val(single.Name))] = val(single.NominalValue);
          }
        }
        out[name] = values;
      }
      return out;
    };
    const kp = propsOf(kid);
    const hp = propsOf(hid);
    const kq = (kp.Qto_SpaceBaseQuantities ?? {}) as Record<string, number>;
    const hq = (hp.Qto_SpaceBaseQuantities ?? {}) as Record<string, number>;
    const common = kp.Pset_SpaceCommon ?? {};
    check(common.Reference === "101" && common.IsExternal === undefined && near(common.NetPlannedArea as number, 11, 1e-6), `Pset_SpaceCommon: its reference, no IsExternal (not known), its planned net area 11 m² (${JSON.stringify(common)})`);
    check(near(kq.NetFloorArea, 12, 1e-6) && near(kq.GrossFloorArea, 12, 1e-6) && near(kq.NetPerimeter, 14000) && near(kq.GrossPerimeter, 14000), `quantities: 12 m² net and gross, 14 m of perimeter (${JSON.stringify(kq)})`);
    check(near(kq.NetVolume, 28.8, 1e-6) && near(kq.GrossVolume, 0) && near(kq.Height, 2400), `quantities: 28.8 m³ net, no gross volume, 2400 mm high (${kq.NetVolume}, ${kq.GrossVolume}, ${kq.Height})`);
    const covering = kp.Pset_SpaceCoveringRequirements ?? {};
    check(covering.FloorCovering === "Oak" && covering.WallCovering === "Paint, Tile" && covering.CeilingCovering === "Plaster" && covering.SkirtingBoardCovering === "Timber", `coverings: the floor, the wall finishes where they differ, the ceiling and the base (${JSON.stringify(covering)})`);
    check(near(hq.NetFloorArea, 2, 1e-6) && near(hq.Height, 2000) && !hp.Pset_SpaceCoveringRequirements && !hp.Pset_SpaceCommon, "the hall: 2 m² and 2000 mm high, with no coverings, and no Pset_SpaceCommon as it would be empty");
    check(kp.Space?.Name === "Kitchen" && kp.Space?.Number === "101", "a Space's own parameters are its property set too");

    // types: each slab, column, beam, door and window is related to a type of its own kind, and the slab's build-up is its
    // type's layer set (a 200 mm layer) with the slab's usage on the slab itself
    const typeIdOf = (objectId: string): number | undefined => {
      const element = byGuid.get(ifcGuid(objectId));
      for (const rid of idsOf(lib.IFCRELDEFINESBYTYPE)) {
        const rel = api.GetLine(model, rid);
        if ((rel.RelatedObjects as unknown[]).some((e) => val(e) === element)) return val(rel.RelatingType) as number;
      }
      return undefined;
    };
    const typeWant: [string, string, string][] = [
      ["slab", slab, "IFCSLABTYPE"],
      ["column", column, "IFCCOLUMNTYPE"],
      ["beam", beam, "IFCBEAMTYPE"],
      ["door", door, version === "2x3" ? "IFCDOORSTYLE" : "IFCDOORTYPE"],
      ["window", opening, version === "2x3" ? "IFCWINDOWSTYLE" : "IFCWINDOWTYPE"],
    ];
    for (const [label, objectId, want] of typeWant) {
      const tid = typeIdOf(objectId);
      check(tid !== undefined && entityOf(tid) === want, `the ${label}'s type is ${want} (${tid === undefined ? "none" : entityOf(tid)})`);
    }
    const slabType = typeIdOf(slab);
    const slabAssoc = idsOf(lib.IFCRELASSOCIATESMATERIAL).map((id) => api.GetLine(model, id)).find((r) => slabType !== undefined && (r.RelatedObjects as unknown[]).some((e) => val(e) === slabType));
    const layerSet = slabAssoc ? api.GetLine(model, val((slabAssoc as Record<string, unknown>).RelatingMaterial) as number) : null;
    const layerThickness = layerSet ? val(api.GetLine(model, val((layerSet.MaterialLayers as unknown[])[0]) as number).LayerThickness) : null;
    check(!!layerSet && String(val(layerSet.LayerSetName)) === "Floor 200" && near(layerThickness as number, 200, 1e-6), `the slab's type takes the layer set Floor 200 (${String(layerSet ? val(layerSet.LayerSetName) : "none")}, ${String(layerThickness)} mm)`);
    const slabUsage = idsOf(lib.IFCRELASSOCIATESMATERIAL).map((id) => api.GetLine(model, id)).find((r) => (r.RelatedObjects as unknown[]).some((e) => val(e) === byGuid.get(ifcGuid(slab))));
    check(!!slabUsage && entityOf(val(slabUsage.RelatingMaterial) as number) === "IFCMATERIALLAYERSETUSAGE", "the slab itself carries its layer set usage");

    // quantities: a slab's, a column's, a beam's and a door's, measured from the boxes (or the door's parameters)
    const qto = (objectId: string, set: string): Record<string, number> => ((propsOf(byGuid.get(ifcGuid(objectId)) ?? -1)[set] ?? {}) as Record<string, number>);
    const sq = qto(slab, "Qto_SlabBaseQuantities");
    check(near(sq.Width, 200) && near(sq.Length, 4000) && near(sq.Depth, 3000) && near(sq.Perimeter, 14000) && near(sq.GrossArea, 12, 1e-6) && near(sq.NetArea, 12, 1e-6) && near(sq.GrossVolume, 2.4, 1e-6) && near(sq.NetVolume, 2.4, 1e-6), `the slab's Qto_SlabBaseQuantities: 200 mm thick (Width), 4000 by 3000 mm (Length, Depth), a 14 m perimeter, 12 m² and 2.4 m³ (${JSON.stringify(sq)})`);
    const cq = qto(column, "Qto_ColumnBaseQuantities");
    check(near(cq.Length, 2400) && near(cq.GrossSurfaceArea, 0.98, 1e-6) && near(cq.GrossVolume, 0.024, 1e-6) && near(cq.NetVolume, 0.024, 1e-6), `the column's Qto_ColumnBaseQuantities: 2400 mm long, 0.98 m² of surface and 0.024 m³ (${JSON.stringify(cq)})`);
    const bq = qto(beam, "Qto_BeamBaseQuantities");
    check(near(bq.Length, 1000) && near(bq.GrossSurfaceArea, 1.08, 1e-6) && near(bq.GrossVolume, 0.04, 1e-6), `the beam's Qto_BeamBaseQuantities: 1000 mm long, 1.08 m² and 0.04 m³ (${JSON.stringify(bq)})`);
    const dq = qto(door, "Qto_DoorBaseQuantities");
    check(near(dq.Width, 900) && near(dq.Height, 2100) && near(dq.Perimeter, 6000) && near(dq.Area, 1.89, 1e-6), `the door's Qto_DoorBaseQuantities: 900 by 2100 mm, a 6000 mm perimeter, 1.89 m² (${JSON.stringify(dq)})`);
    check(Object.keys(qto(opening, "Qto_WindowBaseQuantities")).length === 0, "the window has no size, so no Qto_WindowBaseQuantities");

    // door properties: Pset_DoorCommon from the door's own FireRating and IsExternal, and its type's lining from the jamb parameters
    const dc = propsOf(door9).Pset_DoorCommon ?? {};
    check(dc.FireRating === "FD30" && dc.IsExternal === false, `Pset_DoorCommon: FireRating FD30 and IsExternal no (${JSON.stringify(dc)})`);
    // the lining is the door type's own property set (its HasPropertySets), not a relation on the door
    const doorType = typeIdOf(door);
    const liningLine = doorType === undefined ? undefined : (api.GetLine(model, doorType).HasPropertySets as unknown[] | undefined)?.map((p) => api.GetLine(model, val(p) as number)).find((d) => entityOf(d.expressID) === "IFCDOORLININGPROPERTIES");
    const lining = liningLine ? { LiningDepth: val(liningLine.LiningDepth), LiningThickness: val(liningLine.LiningThickness) } : {};
    check(near(lining.LiningDepth as number, 100) && near(lining.LiningThickness as number, 50), `the door's lining: depth 100 mm, thickness 50 mm (${JSON.stringify(lining)})`);

    // geometry: the kitchen's volume from its meshes at 0.1 to 2.5 m; the hall's prism from 3.0 to 5.0 m
    // a space is not among the meshes web-ifc streams, so its geometry is read element by element
    const flatHeights = (id: number): [number, number] | undefined => {
      const fm = api.GetFlatMesh(model, id);
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < fm.geometries.size(); i++) {
        const pg = fm.geometries.get(i);
        const geo = api.GetGeometry(model, pg.geometryExpressID);
        const v = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize());
        const t = pg.flatTransformation;
        for (let k = 0; k < v.length; k += 6) {
          const y = t[1] * v[k] + t[5] * v[k + 1] + t[9] * v[k + 2] + t[13];
          lo = Math.min(lo, y);
          hi = Math.max(hi, y);
        }
        geo.delete();
      }
      return lo <= hi ? [lo, hi] : undefined;
    };
    const kh = flatHeights(kid);
    const hh = flatHeights(hid);
    check(!!kh && near(kh[0], 0.1) && near(kh[1], 2.5), `the kitchen's volume, from its floor to its ceiling (${kh?.map((h) => h.toFixed(3)).join(" to ")})`);
    check(!!hh && near(hh[0], 3.0) && near(hh[1], 5.0), `the hall's prism, from its storey's floor to 2 m up (${hh?.map((h) => h.toFixed(3)).join(" to ")})`);
  } finally {
    api.CloseModel(model);
  }

  // ---- read back with Rodeo's own reader ---------------------------------
  // the parts: one per element (each drawn in one colour), with 12 triangles per box and the colour
  // of the 3D view; the spaces come in as parts of their own, on the IfcSpace class, which is hidden
  const mf = parseIfc(new TextEncoder().encode(text), { lib, api });
  const spaces = mf.parts.filter((p) => p.tag === "IfcSpace");
  check(spaces.length > 0 && (mf.hiddenTags ?? []).includes("IfcSpace"), `the spaces read back on a hidden IfcSpace class (${spaces.length} parts; hidden ${(mf.hiddenTags ?? []).join(", ") || "none"})`);
  const parts = mf.parts.filter((p) => p.tag !== "IfcSpace");
  const faces = parts.reduce((n, p) => n + faceCount(p), 0);
  // the textured box (12 triangles) is a part of its own, with the picture as a texture: IFC4 and IFC4X3 only
  const textured = parts.filter((p) => p.texture !== undefined);
  const tp = textured[0];
  if (version === "2x3") {
    check(textured.length === 0, "IFC2X3 writes the textured box in its colour (it has no texture map)");
  } else {
    const uv = uvsOfPart(tp)?.[0] ?? [];
    check(textured.length === 1 && facesOfMaybe(tp).length === 12 && uvsOfPart(tp)?.length === 12 && mf.textures?.length === 1 && mf.textures[0].mime === "image/png", `${version}: the textured box reads back as one part of 12 faces with its picture (${textured.length} textured, ${facesOfMaybe(tp).length} faces, ${mf.textures?.[0]?.mime})`);
    check(!!mf.textures?.[0] && mf.textures[0].image.length === picture.length && mf.textures[0].image.every((b, i) => b === picture[i]), `${version}: the picture's PNG bytes are written as the blob's, unchanged`);
    check(uv.length === 6 && [0, 0, 1, 0, 0, 1].every((x, i) => Math.abs(uv[i] - x) < 1e-3), `${version}: each face's (u, v) at its corners read back as written (${uv.join(",")})`);
  }
  const tinted = parts.every((p) => !!p.color && Math.abs(p.color.r - 0x8a / 255) < 1e-3 && Math.abs(p.color.g - 0x6a / 255) < 1e-3 && Math.abs(p.color.b - 0x4a / 255) < 1e-3);
  const onUpper = parts.filter((p) => p.group === "Upper").length;
  check(parts.length === 12 && faces === 12 * 12, `Rodeo reads ${parts.length} parts with ${faces} triangles (11 boxes and the textured one, 12 each)`);
  check(tinted, "every part keeps the 3D view's colour (#8a6a4a)");
  check(onUpper === 4 && parts.length - onUpper === 8, `parts by storey: 4 on Upper (door, panel, window, beam), 8 on Design Layer-1 (${onUpper} on Upper)`);
}

// ---- an imported IFC element's GlobalId (its "IFC" record) is written back ----
{
  console.log("kept GlobalIds");
  const kept = "2O2Fr$t4X7Zf8NOew3FLOH";
  const identity = (guid: string): ObjectRecord => ({ format: 3, name: "IFC", parametric: false, fields: [{ name: "GlobalId", kind: "text", value: guid }, { name: "Class", kind: "text", value: "IfcWall" }] });
  const imported = new Map<string, ObjectRecord[]>([
    [wall, [plugin("Wall"), identity(kept)]],
    // a copy of it holds the same id, which may name one element only
    [column, [plugin("Column"), identity(kept)]],
    // not an IFC GlobalId: a new one is made
    [railing, [plugin("Railing"), identity("not a guid")]],
  ]);
  // a model brought in from a file: one plain group whose parts are a slab and a beam, each with its "IFC" record
  const slabGuid = "1hOSvn6df7F8_7GcBWlRGQ";
  const beamGuid = "3Kl0$RRKH4M9e0BQVPnmXe";
  imported.set("imported-slab", [{ ...identity(slabGuid), fields: [{ name: "GlobalId", kind: "text", value: slabGuid }, { name: "Class", kind: "text", value: "IfcSlabStandardCase" }] }]);
  imported.set("imported-beam", [{ ...identity(beamGuid), fields: [{ name: "GlobalId", kind: "text", value: beamGuid }, { name: "Class", kind: "text", value: "IfcBeam" }] }]);
  const groupMeshes: Mesh3D[] = [
    { ...mesh(ground, "imported-group", box(0, 5000, 0, 4000, 6000, 200)), partId: "imported-slab" },
    { ...mesh(ground, "imported-group", box(0, 5000, 200, 4000, 5100, 400)), partId: "imported-beam" },
    // the slab's second colour: the import made it a part of its own, holding the same GlobalId
    { ...mesh(ground, "imported-group", box(0, 6000, 0, 4000, 6100, 200)), partId: "imported-slab-2", color: "#335577" },
  ];
  imported.set("imported-slab-2", imported.get("imported-slab")!);
  const keptDoc = new Proxy(doc, {
    get(target, key) {
      if (key === "model3d") return () => [...target.model3d(), ...groupMeshes];
      if (key === "records") return (id: string) => imported.get(id) ?? target.records(id);
      const v = Reflect.get(target, key, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as VwxDocument;
  const text = exportIfc(keptDoc, new Set([ground, upper]), "ifc-check.vwx", when, "4");
  const keptValidated = validationResult(text, "ifc-check-kept-4.ifc");
  if (keptValidated) check(keptValidated.ok, keptValidated.what);
  const guidOn = (entity: string): string | undefined => text.match(new RegExp(`=${entity}\\('([^']{22})'`))?.[1];
  check(guidOn("IFCWALL") === kept, `a wall imported from an IFC is written with its own GlobalId (${guidOn("IFCWALL")})`);
  check(text.split(`'${kept}'`).length === 2, "a copy holding the same GlobalId is written with an id of its own");
  check(guidOn("IFCCOLUMN") === ifcGuid(column) && guidOn("IFCRAILING") === ifcGuid(railing), "the copy and an object whose id isn't a GlobalId take the id made from their object");
  check(!/IFCPROPERTYSET\([^)]*'IFC',/.test(text), "the IFC identity record is not written as a property set");
  check(new RegExp(`=IFCSLAB\\('${slabGuid.replace(/\$/g, "\\$")}'`).test(text) && new RegExp(`=IFCBEAM\\('${beamGuid.replace(/\$/g, "\\$")}'`).test(text), "a group's parts brought in from an IFC are an element each, of the class they kept (a standard case as its plain class), with their GlobalIds");
  check(!text.includes(`'${ifcGuid("imported-group")}'`), "the group holding them is not written as an element of its own");
  // the roof's faces are IfcSlabs of PredefinedType ROOF (2026-12-07), so the slabs counted are the ones that are not roof faces
  check(!text.includes(`'${ifcGuid("imported-slab-2")}'`) && (text.match(/^#\d+=IFCSLAB\(.*(?<!\.ROOF\.)\);$/gm) ?? []).length === 2,"the parts of one group keeping one GlobalId (an element the import split by colour) are one element again (the drawing's own slab and this one)");
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
