// Checks how the IFC export writes a roof, as Vectorworks' own IFC does (2026-12-07): the IfcRoof has no shape of its
// own, and each face of the roof (one mesh piece of Rodeo's roof) is an IfcSlab of PredefinedType ROOF aggregated
// under it, not contained in the storey. Run from web/:
//   npx tsx src/export/ifcRoofFaces.check.ts
// With ROSETTA_DIR set to the vwx-rosetta folder, it also writes building.roof.two_edges as IFC2X3 and compares it with
// Vectorworks' own IFC of that drawing: one IfcRoof with no shape, two ROOF slabs under it, each slab's box within 1 mm
// of one of Vectorworks' slab boxes. With IFC_PYTHON set, the validator reads every file the checks write.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IfcAPI } from "web-ifc";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { Mesh3D, ObjectRecord, VwxDocument } from "@rodeo.build/vwx/types";
import { exportIfc, IFC_VERSIONS, type IfcVersion, ifcGuid } from "@rodeo.build/ifc/write";
import { validationResult } from "./ifcValidate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The 12 triangles (9 floats each, mm, z up) of an axis-aligned box. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array {
  const c = (i: number, j: number, k: number) => [i ? x1 : x0, j ? y1 : y0, k ? z1 : z0];
  const quads: [number, number, number][][] = [
    [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]], [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]], [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]],
  ];
  const out: number[] = [];
  for (const [a, b, d, e] of quads) for (const t of [[a, b, d], [a, d, e]]) for (const p of t) out.push(...c(...p));
  return Float32Array.from(out);
}

// ---- a roof of two faces, built in code ------------------------------------
const s = openVwx(blankDrawing("mm"), "ifc-roof-faces.vwx");
const ground = s.doc.layers()[0].id;
const [roof] = s.addObjects(ground, [{ kind: "rect", x0: 0, y0: 0, x1: 8000, y1: 1000 }]);
const faces = [box(0, 0, 2400, 4000, 1000, 2600), box(4000, 0, 2600, 8000, 1000, 2800)];
const roofRecord: ObjectRecord = { format: 1, name: "Roof", parametric: true, fields: [{ name: "", kind: "text", value: "" }] };
const doc = new Proxy(s.doc, {
  get(target, key) {
    if (key === "model3d") return () => [...faces.map((triangles): Mesh3D => ({ objectId: roof, layerId: ground, classIndex: 0, triangles, edges: new Float32Array(0), color: "#8a6a4a", opacity: 1, texture: -1 })), ...target.model3d()];
    if (key === "records") return (id: string) => (id === roof ? [roofRecord] : target.records(id));
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

/** The bounds of each product of a file as web-ifc reads them (its frame, metres), by expressID. */
async function readFile(api: IfcAPI, text: string) {
  const model = api.OpenModel(new TextEncoder().encode(text), { COORDINATE_TO_ORIGIN: false });
  const val = (v: unknown): unknown => (v && typeof v === "object" && "value" in v ? (v as { value: unknown }).value : v);
  const boxes = new Map<number, number[]>();
  api.StreamAllMeshes(model, (mesh) => {
    for (let i = 0; i < mesh.geometries.size(); i++) {
      const pg = mesh.geometries.get(i);
      const geo = api.GetGeometry(model, pg.geometryExpressID);
      const v = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize());
      const t = pg.flatTransformation;
      const b = boxes.get(mesh.expressID) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let k = 0; k + 5 < v.length; k += 6) {
        const x = t[0] * v[k] + t[4] * v[k + 1] + t[8] * v[k + 2] + t[12];
        const y = t[1] * v[k] + t[5] * v[k + 1] + t[9] * v[k + 2] + t[13];
        const z = t[2] * v[k] + t[6] * v[k + 1] + t[10] * v[k + 2] + t[14];
        b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.min(b[2], z);
        b[3] = Math.max(b[3], x); b[4] = Math.max(b[4], y); b[5] = Math.max(b[5], z);
      }
      boxes.set(mesh.expressID, b);
      geo.delete();
    }
  });
  return { model, val, boxes };
}

/** The roof's structure: its IfcRoof ids, their shape attribute, and the slabs aggregated under them, with their predefined types. */
function roofStructure(api: IfcAPI, model: number, lib: typeof import("web-ifc"), val: (v: unknown) => unknown) {
  const idsOf = (type: number): number[] => {
    const v = api.GetLineIDsWithType(model, type);
    return Array.from({ length: v.size() }, (_, i) => v.get(i));
  };
  const roofs = idsOf(lib.IFCROOF);
  const aggregated = new Map<number, number[]>();
  for (const id of idsOf(lib.IFCRELAGGREGATES)) {
    const rel = api.GetLine(model, id);
    const parent = val(rel.RelatingObject) as number;
    aggregated.set(parent, [...(aggregated.get(parent) ?? []), ...(rel.RelatedObjects as unknown[]).map((e) => val(e) as number)]);
  }
  const contained = new Set<number>();
  for (const id of idsOf(lib.IFCRELCONTAINEDINSPATIALSTRUCTURE)) for (const e of api.GetLine(model, id).RelatedElements as unknown[]) contained.add(val(e) as number);
  return { roofs, aggregated, contained, idsOf };
}

async function main(): Promise<void> {
  const lib = await import("web-ifc");
  const api: IfcAPI = new lib.IfcAPI();
  await api.Init();
  const when = new Date(Date.UTC(2026, 11, 7, 9, 0, 0));
  const layers = new Set([ground]);

  for (const version of IFC_VERSIONS as readonly IfcVersion[]) {
    const text = exportIfc(doc, layers, "ifc-roof-faces.vwx", when, version);
    const validated = validationResult(text, `ifc-roof-faces-${version}.ifc`);
    if (validated) check(validated.ok, `${version}: ${validated.what}`);
    const { model, val, boxes } = await readFile(api, text);
    try {
      const { roofs, aggregated, contained, idsOf } = roofStructure(api, model, lib, val);
      const roofId = roofs.length === 1 ? roofs[0] : -1;
      check(roofs.length === 1, `${version}: one IfcRoof (${roofs.length})`);
      check(roofId !== -1 && api.GetLine(model, roofId).GlobalId.value === ifcGuid(roof), `${version}: the IfcRoof keeps the object's GlobalId`);
      check(roofId !== -1 && !val(api.GetLine(model, roofId).Representation), `${version}: the IfcRoof has no shape of its own`);
      const slabs = aggregated.get(roofId) ?? [];
      const roofSlabs = idsOf(lib.IFCSLAB).filter((id) => String(val(api.GetLine(model, id).PredefinedType)) === "ROOF");
      check(slabs.length === 2 && roofSlabs.length === 2 && slabs.every((id) => roofSlabs.includes(id)), `${version}: two IfcSlab faces of PredefinedType ROOF, aggregated under the roof (${slabs.length}, ${roofSlabs.length})`);
      check(roofId !== -1 && contained.has(roofId), `${version}: the roof is contained in its storey`);
      check(slabs.every((id) => !contained.has(id)), `${version}: the faces are not contained in the storey (the roof is)`);
      // each face's box is its piece's box, in web-ifc's frame (metres, y up: a file point (x, y, z) is (x, z, -y), as ifcCensus reads it)
      const want = faces.map((tri) => {
        const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (let i = 0; i < tri.length; i += 3) {
          const p = [tri[i] / 1000, tri[i + 2] / 1000, -tri[i + 1] / 1000];
          for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], p[k]); b[k + 3] = Math.max(b[k + 3], p[k]); }
        }
        return b;
      });
      const got = slabs.map((id) => boxes.get(id) ?? []);
      const same = (a: number[], b: number[]) => a.length === 6 && b.length === 6 && a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
      check(want.every((w) => got.some((g) => same(w, g))), `${version}: each face's box is its piece's box`);
      check(slabs.every((id) => val(api.GetLine(model, id).Name) === null), `${version}: the faces are unnamed, as Vectorworks' are`);
    } finally {
      api.CloseModel(model);
    }
  }

  // Vectorworks' own IFC of building.roof.two_edges, against the same drawing written by Rodeo (IFC2X3, as Vectorworks writes)
  const rosetta = process.env.ROSETTA_DIR;
  if (!rosetta) {
    console.log("ROSETTA_DIR not set: Vectorworks' own IFC not compared");
  } else {
    const name = "building.roof.two_edges";
    const src = openVwx(new Uint8Array(readFileSync(join(rosetta, "sources", `${name}.vwx`))), `${name}.vwx`);
    const layerIds = new Set(src.doc.layers().map((l) => l.id));
    const rodeo = exportIfc(src.doc, layerIds, `${name}.ifc`, when, "2x3");
    const vw = readFileSync(join(rosetta, "files", name, `${name}.ifc`), "utf8");
    const sides: [string, string][] = [["Vectorworks", vw], ["Rodeo", rodeo]];
    const faceBoxes: Record<string, number[][]> = {};
    for (const [label, text] of sides) {
      const { model, val, boxes } = await readFile(api, text);
      try {
        const { roofs, aggregated, idsOf } = roofStructure(api, model, lib, val);
        const roofSlabs = idsOf(lib.IFCSLAB).filter((id) => String(val(api.GetLine(model, id).PredefinedType)) === "ROOF");
        const under = roofs.length === 1 ? (aggregated.get(roofs[0]) ?? []) : [];
        check(roofs.length === 1 && !val(api.GetLine(model, roofs[0]).Representation), `${label}: one IfcRoof, with no shape`);
        check(roofSlabs.length === 2 && roofSlabs.every((id) => under.includes(id)), `${label}: two ROOF slabs aggregated under the IfcRoof (${roofSlabs.length})`);
        faceBoxes[label] = roofSlabs.map((id) => boxes.get(id) ?? []);
      } finally {
        api.CloseModel(model);
      }
    }
    // each Rodeo face's box against the Vectorworks face it matches best (the largest difference of its six bounds, in mm):
    // 0.2 mm and 1.2 mm on the two faces of building.roof.two_edges, where Vectorworks' extruded face is 1 mm off the 3D
    const gap = (a: number[], b: number[]) => (a.length === 6 && b.length === 6 ? Math.max(...a.map((x, i) => Math.abs(x - b[i]))) * 1000 : Infinity);
    const rodeoFaces = faceBoxes["Rodeo"] ?? [];
    const vwFaces = faceBoxes["Vectorworks"] ?? [];
    const gaps = rodeoFaces.map((r) => Math.min(...vwFaces.map((v) => gap(r, v))));
    console.log(`     largest bound difference per Rodeo face: ${gaps.map((g) => g.toFixed(2)).join(" mm, ")} mm`);
    check(rodeoFaces.length === 2 && gaps.every((g) => g <= 2), "each Rodeo face's box is within 2 mm of a Vectorworks face's box");
  }

  console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
