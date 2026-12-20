// Tekla Structures models (.db1), the reading side (no DOM). readTekla reads an 8.95 model database: its
// container (tekla-container.ts), its parts (the `part` table: origin, direction and length of each member, and
// the attribute row for its profile, material and class) and each member's section (tekla-profile.ts), swept from
// its start along its length into triangles. Steel beams, columns, braces, angles, channels, tubes, bars and flat
// plates come in as 3D bodies; concrete parts, bolts, welds, rebar, contour plates and the other objects are not
// decoded yet and are counted in `skipped`.
//
// Field offsets and table order come from the generated 8.95 schema in tekla-schema.ts, which is ported from
// tekla-db1-sdk (SchoolerN1, AGPL-3.0) by its schema generator. The part frame follows its geometry.cpp
// (csys_x, csys_y, csys_z, csys_length on the part, xdir and ydir from its coordinate-system attribute row), and
// the profile string is the attribute's text with its string chain appended (ParameterStringId), as its
// semantic.cpp and geometry.cpp do. See web/public/licences/tekla-db1-sdk.txt for the licence and docs/formats/db1.md.
//
// The file's internal format string tells the Tekla release; only 8.95 is read. Other formats are refused with the
// version named, and the importer is told to take an IFC export instead.

import { readTeklaContainer, type TeklaContainer, type TeklaTable } from "./tekla-container.ts";
import { TEKLA_895_FIELDS, TEKLA_895_TABLES } from "./tekla-schema.ts";
import { teklaSection, earClip, plateThickness, contourOutline, type TeklaSection } from "./tekla-profile.ts";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { FacesBuilder, facesOf } from "@rodeo.build/format";

/**
 * The Tekla release each internal format was seen in: 7.82 from the install paths in two public models, 8.95 from
 * the TeklaStructuresModel.xml beside one.
 */
const RELEASE: Record<string, string> = {
  "7.82": "Tekla Structures 19",
  "8.95": "Tekla Structures 2020",
};

interface Field { name: string; type: "u32" | "f32" | "f64" | "text"; offset: number; size: number }

/** The part attribute tables in the SDK's order: the first one that a file populates is the one a model uses. */
const ATTR_TABLES = [
  "old_part_attr_911", "old_part_attr_866", "old_part_attr_801", "old_part_attr_787",
  "old_part_attr_784", "old_part_attr_742", "old_part_attr_650", "old_part_attr_644", "old_part_attr_622",
];

function refusal(format: string): Error {
  const release = RELEASE[format] ? ` (${RELEASE[format]})` : "";
  return new Error(
    `This Tekla model is internal format ${format}${release}. Rodeo reads Tekla Structures 2020 models (format 8.95) so far. ` +
      "Export IFC from Tekla Structures, then import that.",
  );
}

function schemaIndex(name: string): number {
  return TEKLA_895_TABLES.findIndex((row) => row[0] === name);
}

/** The file's table for a schema table name, or null when the file lacks it. Checks tuple size and descriptors, as the SDK does. */
function tableFor(c: TeklaContainer, name: string): { table: TeklaTable; fields: Field[] } | null {
  const i = schemaIndex(name);
  if (i < 0) return null;
  const table = c.tables[i];
  const [, tuple, desc] = TEKLA_895_TABLES[i];
  if (!table) return null;
  if (table.tuple !== tuple || table.desc.map((d) => (d ? "1" : "0")).join("") !== desc) {
    throw new Error(`the Tekla table ${name} does not match its 8.95 layout`);
  }
  const fields = TEKLA_895_FIELDS[name];
  if (!fields) throw new Error(`no 8.95 field list for ${name}`);
  return { table, fields };
}

function fieldOf(fields: Field[], name: string): Field {
  const f = fields.find((x) => x.name === name);
  if (!f) throw new Error(`the 8.95 field ${name} is missing`);
  return f;
}

function readValue(rec: Uint8Array, f: Field): number | string {
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  if (f.type === "u32") return dv.getUint32(f.offset, true);
  if (f.type === "f32") return dv.getFloat32(f.offset, true);
  if (f.type === "f64") return dv.getFloat64(f.offset, true);
  let s = "";
  for (let i = 0; i < f.size && f.offset + i < rec.length; i++) {
    const b = rec[f.offset + i];
    if (b === 0) break;
    s += String.fromCharCode(b);
  }
  return s.trim();
}

/** The string table as id -> (next id, text), so a profile written in several pieces can be joined. */
function stringSegments(c: TeklaContainer): Map<number, { next: number; text: string }> {
  const out = new Map<number, { next: number; text: string }>();
  const t = tableFor(c, "string");
  if (!t) return out;
  const id = fieldOf(t.fields, "id"), next = fieldOf(t.fields, "next_id"), text = fieldOf(t.fields, "string");
  for (const rec of t.table.records) {
    out.set(readValue(rec, id) as number, { next: readValue(rec, next) as number, text: readValue(rec, text) as string });
  }
  return out;
}

function joinedString(segments: Map<number, { next: number; text: string }>, id: number): string {
  let out = "";
  let at = id;
  for (let n = 0; at !== 0 && n <= segments.size; n++) {
    const seg = segments.get(at);
    if (!seg) break;
    out += seg.text;
    at = seg.next;
  }
  return out;
}

interface PartAttr { profile: string; material: string; cls: number; name: string }

/** Attribute rows by id: the first populated attribute table wins a shared id, as the SDK's first-found table does. */
function partAttributes(c: TeklaContainer, strings: Map<number, { next: number; text: string }>): Map<number, PartAttr> {
  const out = new Map<number, PartAttr>();
  for (const name of ATTR_TABLES) {
    const t = tableFor(c, name);
    if (!t) continue;
    const id = fieldOf(t.fields, "id");
    const profField = t.fields.find((f) => f.name === "Geometry") ?? t.fields.find((f) => f.name === "prof");
    const paramField = t.fields.find((f) => f.name === "ParameterStringId");
    const mat = fieldOf(t.fields, "mat"), cls = fieldOf(t.fields, "ryhma"), ben = fieldOf(t.fields, "ben");
    if (!profField) continue;
    for (const rec of t.table.records) {
      const key = readValue(rec, id) as number;
      if (out.has(key)) continue;
      let profile = readValue(rec, profField) as string;
      if (paramField) {
        const pid = readValue(rec, paramField) as number;
        if (pid) profile += joinedString(strings, pid);
      }
      out.set(key, {
        profile: profile.trim(),
        material: readValue(rec, mat) as string,
        cls: parseInt(String(readValue(rec, cls)), 10) || 0,
        name: readValue(rec, ben) as string,
      });
    }
  }
  return out;
}

type V3 = [number, number, number];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** The triangles that sweep a section from the member's start along its length: sides, and the caps (or the rings of a hollow). */
/** A profile swept along a member, one array a face (the flat form is sweepSectionFlat's, which the reader uses). */
export function sweepSection(origin: V3, xdir: V3, ydir: V3, length: number, s: TeklaSection): number[][] {
  return facesOf(sweepSectionFlat(origin, xdir, ydir, length, s).done());
}

/** A profile swept along a member, its faces flat. */
export function sweepSectionFlat(origin: V3, xdir: V3, ydir: V3, length: number, s: TeklaSection): FacesBuilder {
  const X = norm(xdir), Y = norm(ydir), Z = norm(cross(X, norm(ydir)));
  const at = (y: number, z: number, along: number): V3 => [
    origin[0] + X[0] * along + Y[0] * y + Z[0] * z,
    origin[1] + X[1] * along + Y[1] * y + Z[1] * z,
    origin[2] + X[2] * along + Y[2] * y + Z[2] * z,
  ];
  const faces = new FacesBuilder();
  const tri = (a: V3, b: V3, c: V3) => faces.add([...a, ...b, ...c]);
  const quad = (a: V3, b: V3, c: V3, d: V3) => { tri(a, b, c); tri(a, c, d); };
  const loop = s.outer;
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const [y0, z0] = loop[i], [y1, z1] = loop[(i + 1) % n];
    quad(at(y0, z0, 0), at(y1, z1, 0), at(y1, z1, length), at(y0, z0, length));
  }
  if (s.inner) {
    const inner = s.inner;
    for (let i = 0; i < n; i++) {
      const [y0, z0] = inner[i], [y1, z1] = inner[(i + 1) % n];
      quad(at(y0, z0, 0), at(y1, z1, 0), at(y1, z1, length), at(y0, z0, length));
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      quad(at(loop[i][0], loop[i][1], 0), at(loop[j][0], loop[j][1], 0), at(inner[j][0], inner[j][1], 0), at(inner[i][0], inner[i][1], 0));
      quad(at(loop[i][0], loop[i][1], length), at(inner[i][0], inner[i][1], length), at(inner[j][0], inner[j][1], length), at(loop[j][0], loop[j][1], length));
    }
  } else {
    for (const [a, b, c] of earClip(loop)) {
      tri(at(loop[a][0], loop[a][1], 0), at(loop[c][0], loop[c][1], 0), at(loop[b][0], loop[b][1], 0));
      tri(at(loop[a][0], loop[a][1], length), at(loop[b][0], loop[b][1], length), at(loop[c][0], loop[c][1], length));
    }
  }
  return faces;
}

/** A contour plate: its outline in the plate's own axes, extruded along the normal by its thickness. */
function plateFaces(origin: V3, xdir: V3, ydir: V3, outline: Array<[number, number]>, t: number): FacesBuilder {
  const X = norm(xdir), Y = norm(ydir), Z = norm(cross(X, Y));
  const at = (p: [number, number], h: number): V3 => [
    origin[0] + X[0] * p[0] + Y[0] * p[1] + Z[0] * h,
    origin[1] + X[1] * p[0] + Y[1] * p[1] + Z[1] * h,
    origin[2] + X[2] * p[0] + Y[2] * p[1] + Z[2] * h,
  ];
  const faces = new FacesBuilder();
  const tri = (a: V3, b: V3, c: V3) => faces.add([...a, ...b, ...c]);
  const n = outline.length;
  for (const [a, b, c] of earClip(outline)) {
    tri(at(outline[a], 0), at(outline[c], 0), at(outline[b], 0));
    tri(at(outline[a], t), at(outline[b], t), at(outline[c], t));
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tri(at(outline[i], 0), at(outline[j], 0), at(outline[j], t));
    tri(at(outline[i], 0), at(outline[j], t), at(outline[i], t));
  }
  return faces;
}

/** Reads a Tekla 8.95 model database into 3D members, in millimetres with z up. Throws for other internal formats. */
export function readTekla(bytes: Uint8Array, _name: string): MeshFile {
  const c = readTeklaContainer(bytes);
  if (c.format !== "8.95") throw refusal(c.format);
  const skipped: Record<string, number> = {};
  const count = (key: string, n = 1) => { skipped[key] = (skipped[key] ?? 0) + n; };

  // what the file holds that is not a member, counted
  for (const [table, key] of [["bolt", "bolt"], ["welding", "weld"], ["rebar", "reinforcement"]] as const) {
    const t = c.tables[schemaIndex(table)];
    if (t && t.visible) count(key, t.visible);
  }

  const strings = stringSegments(c);
  const attrs = partAttributes(c, strings);
  const csys = new Map<number, [V3, V3]>();
  const axes = tableFor(c, "coordsys_attr");
  if (axes) {
    const id = fieldOf(axes.fields, "id");
    const f = ["xdir_x", "xdir_y", "xdir_z", "ydir_x", "ydir_y", "ydir_z"].map((n) => fieldOf(axes.fields, n));
    for (const rec of axes.table.records) {
      const v = f.map((x) => readValue(rec, x) as number);
      csys.set(readValue(rec, id) as number, [[v[0], v[1], v[2]], [v[3], v[4], v[5]]]);
    }
  }

  // contour plate outlines: part → geometry_tree_node (Type 1 = contour) → old_partpolygon_898 (x1..x10, y1..y10)
  const nodes = new Map<number, { geometry: number; type: number }>();
  const tree = tableFor(c, "geometry_tree_node");
  if (tree) {
    const fid = fieldOf(tree.fields, "Id"), ftype = fieldOf(tree.fields, "Type"), fgeo = fieldOf(tree.fields, "GeometryId");
    for (const rec of tree.table.records) {
      nodes.set(readValue(rec, fid) as number, { geometry: readValue(rec, fgeo) as number, type: readValue(rec, ftype) as number });
    }
  }
  const polys = new Map<number, Array<[number, number]>>();
  const poly = tableFor(c, "old_partpolygon_898");
  if (poly) {
    const fid = fieldOf(poly.fields, "id");
    for (const rec of poly.table.records) {
      const pts: Array<[number, number]> = [];
      for (let i = 1; i <= 10; i++) {
        const x = readValue(rec, fieldOf(poly.fields, `x${i}`)) as number;
        const y = readValue(rec, fieldOf(poly.fields, `y${i}`)) as number;
        const type = readValue(rec, fieldOf(poly.fields, `types${i}`)) as number;
        if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
        if (type === 2147483647) break;
      }
      polys.set(readValue(rec, fid) as number, pts);
    }
  }

  const parts: MeshPart[] = [];
  const members = tableFor(c, "part");
  if (!members) throw new Error("the Tekla model has no part table");
  const F = (n: string) => fieldOf(members.fields, n);
  const fAttr = F("part_attr_id"), fCsys = F("csys_attr_id");
  const fx = F("csys_x"), fy = F("csys_y"), fz = F("csys_z"), fl = F("csys_length");
  const fGeo = F("GeometryTreeRootId");
  // the start and end offsets (positioning table), by PositioningAttrId; see the notes in tekla-profile.ts
  const offsets = new Map<number, number[]>();
  const pos = tableFor(c, "positioning");
  if (pos) {
    const pid = fieldOf(pos.fields, "id");
    const names = ["StartOffsetX", "StartOffsetY", "StartOffsetZ", "EndOffsetX", "EndOffsetY", "EndOffsetZ"].map((n) => fieldOf(pos.fields, n));
    for (const rec of pos.table.records) offsets.set(readValue(rec, pid) as number, names.map((f) => readValue(rec, f) as number));
  }
  const fPos = F("PositioningAttrId");
  // members whose section has no table and is drawn by rule, by profile, said in the import's warnings
  const approximate = new Map<string, number>();
  for (const rec of members.table.records) {
    const attr = attrs.get(readValue(rec, fAttr) as number);
    if (!attr) { count("member without attributes"); continue; }
    if (/^CONCRET/i.test(attr.material)) { count("concrete part"); continue; }
    const frame = csys.get(readValue(rec, fCsys) as number);
    const length = readValue(rec, fl) as number;
    if (!frame || !(length > 0)) { count("member without a frame"); continue; }
    let origin: V3 = [readValue(rec, fx) as number, readValue(rec, fy) as number, readValue(rec, fz) as number];
    if (/^CH\d/.test(attr.profile.trim().toUpperCase().replace(/\s+/g, ""))) {
      // a contour plate: its outline and thickness; chamfers are not applied
      const t = plateThickness(attr.profile);
      const node = nodes.get(readValue(rec, fGeo) as number);
      const outline = node && node.type === 1 ? polys.get(node.geometry) : undefined;
      const pts = outline ? contourOutline(outline) : null;
      if (!pts || !t || t > 1000) { count("unread contour plate"); continue; }
      parts.push({
        name: `${attr.name || "plate"} ${attr.profile}`.trim(),
        ...plateFaces(origin, frame[0], frame[1], pts, t).done(),
        tag: `Tekla class ${attr.cls}`,
      });
      continue;
    }
    const section = teklaSection(attr.profile);
    if (!section) { count("profile not read yet"); continue; }
    if (section.source === "rule") approximate.set(attr.profile, (approximate.get(attr.profile) ?? 0) + 1);
    let len = length;
    const off = offsets.get(readValue(rec, fPos) as number);
    if (off) {
      // start offset moves the start along X, Y and Z; the end offset moves the end along X only
      const X = norm(frame[0]), Y = norm(frame[1]), Z = norm(cross(X, Y));
      const [sx, sy, sz, ex] = off;
      origin = [0, 1, 2].map((k) => origin[k] + X[k] * sx + Y[k] * sy + Z[k] * sz) as V3;
      len = length - sx + ex;
    }
    const faces = sweepSectionFlat(origin, frame[0], frame[1], len, section);
    parts.push({
      name: `${attr.name || "member"} ${attr.profile}`.trim(),
      ...faces.done(),
      tag: `Tekla class ${attr.cls}`,
    });
  }
  const warnings = [...approximate].map(([profile, n]) =>
    `${n === 1 ? "1 member" : `${n} members`} of ${profile} drawn with an approximate section (no table for it yet)`);
  return { parts, skipped, frame: { mm: 1, yUp: false }, ...(warnings.length ? { warnings } : {}) };
}
