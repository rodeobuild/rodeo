// CityJSON (a .json or .city.json whose "type" is "CityJSON", and a .city.jsonl CityJSONSeq: a header line, then one
// CityJSONFeature a line), the JSON encoding of the CityGML city model, versions 1.0, 1.1 and 2.0. readCityJson reads
// a file into a MeshModel in metres, as @rodeo.build/citygml does, and the counts a check proves against cjio (city objects by
// type, surfaces by semantic kind, vertices, the bounding box after the transform). Each object's surfaces become one
// part per semantic kind (RoofSurface, WallSurface ...), coloured by the appearance's material when it has one, else
// as @rodeo.build/citygml colours them; a surface with no semantic kind is classed by its normal for a building and by its type
// otherwise. Only the highest LoD of each object is read. Geometry instances are placed by their transformation matrix
// and reference point. Textures are counted, not read. An object's attributes go in the part's Object Info set.
// The Rust port (../rust, built to ../cityjson.wasm) reads the same file to the bit. Where a value has the wrong type
// (a coordinate that is not a number, a list that is not a list, an object that is null), both readers take it as
// absent, or as NaN, as this file says, never as JavaScript's coercion or a crash.

import { treeTop, type MeshModel, type MeshLine, type MeshPart, FacesBuilder } from "@rodeo.build/format";
import { BUILDING_LIKE, classByNormal, cleanRing, COLOUR, newell, type Ring, triangulate, unit } from "@rodeo.build/citygml";
import { isCityJsonText } from "./info.ts";

type Rgb = { r: number; g: number; b: number };
type Vertex = number[];

/** A geometry object as the file gives it (boundaries, semantics and material are nested lists, read by depth). */
interface CjGeometry {
  type?: string;
  lod?: string | number;
  boundaries?: unknown;
  template?: number;
  transformationMatrix?: unknown;
  semantics?: { surfaces?: { type?: string }[]; values?: unknown };
  material?: Record<string, { values?: unknown; value?: unknown }>;
  texture?: Record<string, { values?: unknown; value?: unknown }>;
}

interface CjObject {
  type?: string;
  attributes?: Record<string, unknown>;
  parents?: string[];
  geometry?: CjGeometry[];
}

/** A CityJSON document, or a CityJSONSeq header or feature (the fields a reader uses; the rest is ignored). */
interface CjDoc {
  type?: string;
  version?: string;
  transform?: { scale?: number[]; translate?: number[] };
  metadata?: { referenceSystem?: string };
  vertices?: number[][];
  CityObjects?: Record<string, CjObject>;
  appearance?: { materials?: { diffuseColor?: number[] }[]; "default-theme-material"?: string };
  "geometry-templates"?: { templates?: CjGeometry[]; "vertices-templates"?: number[][] };
}

/** What a file holds, counted as cjio counts it (the highest LoD of each object, the surfaces it has by kind). */
export interface CityJsonStats {
  /** "1.0", "1.1", "2.0", or "unknown" when the header names none */
  version: string;
  /** true for a CityJSONSeq (.city.jsonl) file */
  seq: boolean;
  /** city objects by their type, each counted once */
  objectsByType: Record<string, number>;
  /** polygons read, by their kind: the semantic kind, or for a surface with none its class (a building's by its normal) */
  surfacesByKind: Record<string, number>;
  /** the polygons read that the file gives a semantic kind (surfaces.type), by that kind */
  semanticKinds: Record<string, number>;
  /** vertices in the file, all of them (templates' vertices excluded) */
  vertices: number;
  /** the bounding box of the vertices after the transform, [minX, minY, minZ, maxX, maxY, maxZ], or null with none */
  bbox: number[] | null;
  /** geometry instances placed */
  instances: number;
  /** extension types read (each with its "+" prefix) */
  extensions: string[];
  /** geometries not read at a lower LoD than their object's highest */
  lowerLod: number;
  /** geometries carrying a texture, not read */
  textures: number;
  /** triangles made */
  triangles: number;
}

export interface CityJsonRead {
  mesh: MeshModel;
  stats: CityJsonStats;
}

/** One Object Info property, as the importer reads a part's sets. */
interface Prop {
  name: string;
  kind: "text" | "number" | "boolean";
  value: string | number | boolean;
}

interface Bucket {
  name: string;
  group: string;
  tag: string;
  color?: Rgb;
  /** the triangles, built flat as they are added */
  faces: FacesBuilder;
  extras?: unknown;
}

const EARTH_RADIUS = 6378137;

/** The nesting depth of a geometry's surfaces: a MultiSurface's list is of surfaces, a Solid's of shells of surfaces. */
const SURFACE_DEPTH: Readonly<Record<string, number>> = Object.assign(Object.create(null), { MultiSurface: 1, CompositeSurface: 1, Solid: 2, MultiSolid: 3, CompositeSolid: 3 });

/** A JSON object (not an array, not null): the only thing whose fields the reader reads. */
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** A JSON list, or an empty one when the value is not a list. */
const arrOf = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
/** A coordinate of a list: its number, or NaN when it is not one. */
const numAt = (a: unknown, i: number): number => (Array.isArray(a) && typeof a[i] === "number" ? (a[i] as number) : NaN);
/** A transform's scale or translate: exactly three numbers, else the default. */
const triple = (v: unknown, d: number[]): number[] => (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number") ? (v as number[]) : d);
/** A key or a message's text from the file with its unpaired surrogates as U+FFFD: what the output can hold as text. */
const wellFormed = (s: string): string => s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "�");
/** Adds n to a count under a key from the file, in a null-prototype record (a key is never a property of Object.prototype). */
const countOf = (rec: Record<string, number>, key: string, n: number): void => {
  rec[key] = (rec[key] ?? 0) + n;
};

/** The highest LoD of a geometry as a number (a LoD is written as "2.1" or as 2); a geometry with none is -1. */
function lodOf(g: CjGeometry): number {
  const n = typeof g.lod === "number" ? g.lod : typeof g.lod === "string" ? Number.parseFloat(g.lod) : NaN;
  return Number.isFinite(n) ? n : -1;
}

/**
 * The leaves of a nested list at a depth: each leaf (a list of rings, or a surface's values) with the value its
 * position gives. A value that is one number (an appearance's "value") holds for every leaf under it.
 */
function leavesOf(b: unknown, v: unknown, depth: number, out: { at: unknown; value: unknown }[]): void {
  if (!Array.isArray(b)) return;
  if (depth === 0) {
    out.push({ at: b, value: v });
    return;
  }
  b.forEach((child, i) => leavesOf(child, Array.isArray(v) ? v[i] : v, depth - 1, out));
}

/** The theme of a geometry's material or texture to use: the appearance's default when the file names one that exists, else the first. */
function themeOf(map: unknown, preferred: unknown): unknown {
  if (!isObj(map)) return undefined;
  const names = Object.keys(map);
  const name = preferred !== undefined && names.includes(preferred as string) ? preferred : names[0];
  if (name === undefined) return undefined;
  const t = map[name as string];
  if (!isObj(t)) return undefined;
  return t.values ?? t.value;
}

/** A JSON value as Object Info properties: a number, boolean or string is one property; an object's keys are dotted names. */
function jsonProps(value: unknown, path: string, out: Prop[]): void {
  const name = path || "value";
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    const plain = value.every((v) => typeof v === "number" || typeof v === "string" || typeof v === "boolean");
    out.push({ name, kind: "text", value: plain ? value.map(String).join(", ") : JSON.stringify(value) });
    return;
  }
  if (typeof value === "object") {
    for (const [key, v] of Object.entries(value)) jsonProps(v, path ? `${path}.${key}` : key, out);
    return;
  }
  if (typeof value === "number") {
    if (Number.isFinite(value)) out.push({ name, kind: "number", value });
  } else if (typeof value === "boolean") out.push({ name, kind: "boolean", value });
  else if (typeof value === "string") out.push({ name, kind: "text", value });
}

/** The root object of an object's parents chain (its own id when it has no parent in the file). */
function rootOf(id: string, objects: Map<string, CjObject>): string {
  let cur = id;
  for (let depth = 0; depth < 32; depth++) {
    const parents = objects.get(cur)?.parents;
    const p = Array.isArray(parents) && typeof parents[0] === "string" ? parents[0] : undefined;
    if (p === undefined || !objects.has(p)) return cur;
    cur = p;
  }
  return cur;
}

/** The name a city object gives itself (its attributes' name), else its id. */
function nameOf(id: string, obj: CjObject): string {
  const n = obj.attributes?.name;
  return typeof n === "string" && n.trim() !== "" ? n.trim() : id;
}

/** The city objects of a document, as [id, object] pairs in the file's order: none when CityObjects is not an object, and a null object is an empty one. */
function cityObjectsOf(d: CjDoc): [string, CjObject][] {
  const co: unknown = d.CityObjects;
  if (!isObj(co)) return [];
  return Object.entries(co).map(([id, o]) => [id, (isObj(o) ? o : {}) as CjObject]);
}

/** The file's documents: one CityJSON document, or a CityJSONSeq's header and its features, each read with the header's transform. */
function documentsOf(text: string): { docs: CjDoc[]; seq: boolean } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length >= 2) {
    let head: unknown;
    let second: unknown;
    try {
      head = JSON.parse(lines[0]);
      second = JSON.parse(lines[1]);
    } catch {
      head = undefined;
    }
    const h = head as CjDoc | undefined;
    const s = second as CjDoc | undefined;
    if (h && typeof h === "object" && h.type === "CityJSON" && s && typeof s === "object" && s.type === "CityJSONFeature") {
      const docs: CjDoc[] = [h];
      for (const l of lines.slice(1)) {
        let f: unknown;
        try {
          f = JSON.parse(l);
        } catch {
          throw new Error("it isn't CityJSON: a CityJSONSeq line isn't JSON");
        }
        const t = isObj(f) ? f.type : undefined;
        if (t !== "CityJSONFeature") throw new Error(`a CityJSONSeq line has type ${typeof t === "string" ? `"${wellFormed(t)}"` : "missing"}, not CityJSONFeature`);
        docs.push(f as CjDoc);
      }
      return { docs, seq: true };
    }
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("it isn't CityJSON: its text isn't JSON");
  }
  if (!isObj(doc)) throw new Error("it isn't CityJSON: the file is not a JSON object");
  if (doc.type !== "CityJSON") throw new Error(`it isn't CityJSON: its type is ${typeof doc.type === "string" ? `"${wellFormed(doc.type)}"` : "missing"}`);
  return { docs: [doc as CjDoc], seq: false };
}

/** The version a CityJSON header names, "unknown" when none (a version that is not text is none). */
function versionOf(v: unknown): string {
  return typeof v === "string" ? v : "unknown";
}

/**
 * Reads a CityJSON file (or a CityJSONSeq) into a MeshModel and its counts. Throws an Error with a clear message for a
 * file that is not CityJSON. The coordinates are metres (or the CRS's units), as the file gives them.
 */
export function readCityJson(text: string): CityJsonRead {
  const { docs, seq } = documentsOf(text);
  const header = docs[0];
  const version = versionOf(header.version);
  const warnings: string[] = [seq ? `CityJSON ${version} (CityJSONSeq, ${docs.length - 1} feature(s))` : version === "unknown" ? "CityJSON (no version named)" : `CityJSON ${version}`];

  // The CRS: a geographic one (EPSG 4000 to 4999, 6697 or 4979) is in degrees and converted to metres about the first vertex.
  const rs: unknown = header.metadata?.referenceSystem;
  const crs = typeof rs === "string" ? rs : "";
  const epsg = /EPSG[:/]+(?:\d+[:/]+)?(\d{4,5})/i.exec(crs)?.[1];
  const code = epsg !== undefined ? Number(epsg) : undefined;
  const geographic = code !== undefined && ((code >= 4000 && code < 5000) || code === 6697 || code === 4979);
  const tr = isObj(header.transform) ? header.transform : undefined;
  const scale = triple(tr?.scale, [1, 1, 1]);
  const translate = triple(tr?.translate, [0, 0, 0]);

  // Every vertex after the transform (the raw coordinates as CRS units), the first of them the origin of a geographic CRS.
  const allRaw: Vertex[] = [];
  const featureVerts: Vertex[][] = [];
  for (const d of docs) {
    const raw = arrOf(d.vertices).map((v) => [numAt(v, 0) * scale[0] + translate[0], numAt(v, 1) * scale[1] + translate[1], numAt(v, 2) * scale[2] + translate[2]]);
    featureVerts.push(raw);
    for (const v of raw) allRaw.push(v);
  }
  const origin = allRaw[0] ?? [0, 0, 0];
  const rad = Math.PI / 180;
  const conv = (raw: number[]): Vertex => {
    if (!geographic) return [raw[0] ?? 0, raw[1] ?? 0, raw[2] ?? 0];
    const lat = raw[0] ?? 0;
    const lon = raw[1] ?? 0;
    return [EARTH_RADIUS * (lon - origin[1]) * rad * Math.cos(origin[0] * rad), EARTH_RADIUS * (lat - origin[0]) * rad, raw[2] ?? 0];
  };

  if (!crs) warnings.push("no referenceSystem: coordinates read as metres, projected");
  else if (geographic) warnings.push(`CRS ${crs} is geographic (degrees): converted to metres about the first vertex, an equirectangular approximation good to a few kilometres`);
  else warnings.push(`CRS ${crs}: read as easting then northing, in metres`);
  if (tr) warnings.push(`transform: scale ${scale.join(", ")}, translate ${translate.join(", ")}`);
  else warnings.push("no transform: the vertices are read as they are");

  // The objects of every document, by id, for the parents chains.
  const objects = new Map<string, CjObject>();
  for (const d of docs) for (const [id, o] of cityObjectsOf(d)) objects.set(id, o);

  const stats: CityJsonStats = {
    version,
    seq,
    objectsByType: Object.create(null),
    surfacesByKind: Object.create(null),
    semanticKinds: Object.create(null),
    vertices: allRaw.length,
    bbox: null,
    instances: 0,
    extensions: [],
    lowerLod: 0,
    textures: 0,
    triangles: 0,
  };
  if (allRaw.length) {
    const bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const v of allRaw)
      for (let k = 0; k < 3; k++) {
        bb[k] = Math.min(bb[k], v[k]);
        bb[k + 3] = Math.max(bb[k + 3], v[k]);
      }
    stats.bbox = bb;
  }
  const extensions = new Set<string>();
  const skipped: Record<string, number> = Object.create(null);
  const skip = (kind: string, n = 1): void => countOf(skipped, wellFormed(kind), n);

  const buckets = new Map<string, Bucket>();
  const points: { at: number[]; tag?: string }[] = [];
  const lines: MeshLine[] = [];

  /** Emits one geometry's surfaces, points or lines for an object; `at` maps a boundary index to its converted vertex. */
  const emit = (
    g: CjGeometry,
    at: (i: number) => Vertex | undefined,
    obj: { cls: string; own: string; top: string; extras: unknown },
    templateSemantics: CjGeometry["semantics"],
    materialSource: CjGeometry,
    materials: Rgb[],
    defaultTheme: unknown,
  ): void => {
    const type = typeof g.type === "string" ? g.type : "";
    const sem = templateSemantics ?? g.semantics;
    const semanticSurfaces = arrOf(sem?.surfaces);
    if (type === "MultiPoint") {
      const idx: unknown[] = Array.isArray(g.boundaries) ? g.boundaries : [];
      for (const i of idx) {
        const p = typeof i === "number" ? at(i) : undefined;
        if (p) points.push({ at: p, tag: obj.cls });
      }
      return;
    }
    if (type === "MultiLineString") {
      for (const l of Array.isArray(g.boundaries) ? g.boundaries : []) {
        const flat: number[] = [];
        for (const i of Array.isArray(l) ? l : []) {
          const p = typeof i === "number" ? at(i) : undefined;
          if (p) flat.push(...p);
        }
        if (flat.length >= 6) lines.push({ points: flat, closed: false, tag: obj.cls });
      }
      return;
    }
    const depth = SURFACE_DEPTH[type];
    if (depth === undefined) {
      skip(`geometry of type ${type || "missing"} not read`);
      return;
    }
    const leaves: { at: unknown; value: unknown }[] = [];
    leavesOf(g.boundaries, sem?.values, depth, leaves);
    const matTheme = themeOf(materialSource.material, defaultTheme);
    const matLeaves: { at: unknown; value: unknown }[] = [];
    leavesOf(g.boundaries, matTheme, depth, matLeaves);
    leaves.forEach((leaf, n) => {
      const rings = Array.isArray(leaf.at) ? (leaf.at as unknown[]) : [];
      const toRing = (r: unknown): Vertex[] => (Array.isArray(r) ? r.map((i) => (typeof i === "number" ? at(i) : undefined)).filter((p): p is Vertex => p !== undefined) : []);
      const outer = cleanRing(toRing(rings[0]));
      if (!outer) {
        skip("polygon with no exterior");
        return;
      }
      const holes: Vertex[][] = [];
      for (const r of rings.slice(1)) {
        const h = cleanRing(toRing(r));
        if (h) holes.push(h);
      }
      const faces = triangulate({ outer, holes } as Ring, false);
      if (faces.length === 0) {
        skip("degenerate polygon");
        return;
      }
      const semIndex = typeof leaf.value === "number" ? leaf.value : null;
      const semRaw = semIndex !== null ? semanticSurfaces[semIndex] : undefined;
      const semType = isObj(semRaw) && typeof semRaw.type === "string" ? semRaw.type : undefined;
      const kind = semType ?? (BUILDING_LIKE.has(obj.cls) ? classByNormal(unit(newell(outer))[2]) : obj.cls);
      const matIndex = matLeaves[n] && typeof matLeaves[n].value === "number" ? (matLeaves[n].value as number) : null;
      const color = (matIndex !== null ? materials[matIndex] : undefined) ?? COLOUR[kind];
      countOf(stats.surfacesByKind, wellFormed(kind), 1);
      if (semType !== undefined) countOf(stats.semanticKinds, wellFormed(semType), 1);
      stats.triangles += faces.length;
      const key = `${obj.top}\u0001${obj.own}\u0001${kind}\u0001${color ? `${color.r},${color.g},${color.b}` : ""}`;
      const bucket = buckets.get(key) ?? { name: `${obj.own} ${kind}`, group: obj.top, tag: kind, ...(color ? { color } : {}), ...(obj.extras !== undefined ? { extras: obj.extras } : {}), faces: new FacesBuilder() };
      for (const f of faces) bucket.faces.add(f);
      buckets.set(key, bucket);
    });
  };

  // Every object of every document: its highest LoD's geometries, read into its group (its root's name).
  for (let di = 0; di < docs.length; di++) {
    const d = docs[di];
    const dv = featureVerts[di] ?? [];
    const templates = arrOf(d["geometry-templates"]?.templates ?? header["geometry-templates"]?.templates);
    const templateVerts = arrOf((d["geometry-templates"] ?? header["geometry-templates"])?.["vertices-templates"]);
    const materials: Rgb[] = arrOf(header.appearance?.materials).map((m) => {
      const c = arrOf(isObj(m) ? m.diffuseColor : undefined);
      const part = (x: unknown): number => (typeof x === "number" ? x : 0.8);
      return { r: part(c[0]), g: part(c[1]), b: part(c[2]) };
    });
    const defaultTheme = header.appearance?.["default-theme-material"];
    for (const [id, obj] of cityObjectsOf(d)) {
      const cls = typeof obj.type === "string" ? obj.type : "";
      countOf(stats.objectsByType, wellFormed(cls), 1);
      if (cls.startsWith("+") && !extensions.has(cls)) extensions.add(cls);
      const own = nameOf(id, obj);
      const root = rootOf(id, objects);
      const top = nameOf(root, objects.get(root) ?? obj);
      const props: Prop[] = [];
      jsonProps(obj.attributes ?? {}, "", props);
      const extras = props.length ? { ifc: { psets: { "CityJSON attributes": props } } } : undefined;
      const geoms = arrOf(obj.geometry).map((g) => (isObj(g) ? (g as CjGeometry) : ({} as CjGeometry)));
      let top1 = geoms.length ? lodOf(geoms[0]) : -1;
      for (const g of geoms) top1 = Math.max(top1, lodOf(g));
      for (const g of geoms) {
        if (lodOf(g) !== top1) {
          stats.lowerLod++;
          continue;
        }
        if (g.texture) stats.textures++;
        const info = { cls, own, top, extras };
        if (g.type === "GeometryInstance") {
          const tmplRaw = templates[typeof g.template === "number" ? g.template : -1];
          const ref = Array.isArray(g.boundaries) && typeof g.boundaries[0] === "number" ? dv[g.boundaries[0]] : undefined;
          if (!tmplRaw || !ref) {
            skip("geometry instance with no template or reference point");
            continue;
          }
          const tmpl = (isObj(tmplRaw) ? tmplRaw : {}) as CjGeometry;
          const m = Array.isArray(g.transformationMatrix) ? g.transformationMatrix.map((x) => (typeof x === "number" ? x : NaN)) : [];
          const M = m.length === 16 ? m : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
          const placed = (i: number): Vertex | undefined => {
            const t = templateVerts[i];
            if (!t) return undefined;
            const x = M[0] * numAt(t, 0) + M[1] * numAt(t, 1) + M[2] * numAt(t, 2) + M[3];
            const y = M[4] * numAt(t, 0) + M[5] * numAt(t, 1) + M[6] * numAt(t, 2) + M[7];
            const z = M[8] * numAt(t, 0) + M[9] * numAt(t, 1) + M[10] * numAt(t, 2) + M[11];
            return conv([x + ref[0], y + ref[1], z + ref[2]]);
          };
          stats.instances++;
          emit(tmpl, placed, info, tmpl.semantics, g, materials, defaultTheme);
          continue;
        }
        emit(g, (i) => (dv[i] ? conv(dv[i]) : undefined), info, undefined, g, materials, defaultTheme);
      }
    }
  }
  stats.extensions = [...extensions].sort();

  const parts: MeshPart[] = [...buckets.values()].map((b) => ({
    name: b.name,
    ...b.faces.done(),
    tag: b.tag,
    group: b.group,
    ...(b.color ? { color: b.color } : {}),
    ...(b.extras !== undefined ? { extras: b.extras } : {}),
  }));
  const objectCount = Object.values(stats.objectsByType).reduce((n, c) => n + c, 0);
  warnings.push(`read: ${objectCount.toLocaleString("en")} city object(s): ${Object.entries(stats.objectsByType).map(([k, n]) => `${n.toLocaleString("en")} ${k}`).join(", ") || "none"}`);
  const kinds = Object.entries(stats.surfacesByKind);
  if (kinds.length) warnings.push(`surfaces by kind: ${kinds.map(([k, n]) => `${n.toLocaleString("en")} ${k}`).join(", ")}`);
  if (stats.instances) warnings.push(`${stats.instances} geometry instance(s) placed by their transformation matrix and reference point`);
  if (stats.extensions.length) warnings.push(`extensions read by their geometry, their attributes kept in Object Info: ${stats.extensions.join(", ")}`);
  if (stats.lowerLod) warnings.push(`${stats.lowerLod.toLocaleString("en")} geometr${stats.lowerLod === 1 ? "y" : "ies"} at a lower LoD than their object's highest not read`);
  if (stats.textures) warnings.push(`${stats.textures} textured geometr${stats.textures === 1 ? "y" : "ies"} not read: the surfaces take their material colour`);
  for (const [k, n] of Object.entries(skipped)) warnings.push(`${n.toLocaleString("en")} not read: ${k}`);
  warnings.push(`${stats.triangles.toLocaleString("en")} triangle(s) in ${parts.length} part(s)`);

  // Where the model lies: the extent in metres and the lower-left corner, as @rodeo.build/citygml names it.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const see = (x: number, y: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const p of parts) for (let i = 0; i + 2 < p.xyz.length; i += 3) see(p.xyz[i], p.xyz[i + 1]);
  for (const l of lines) for (let i = 0; i + 2 < l.points.length; i += 3) see(l.points[i], l.points[i + 1]);
  for (const p of points) see(p.at[0], p.at[1]);
  if (minX !== Infinity) {
    warnings.push(
      `extent ${(maxX - minX).toLocaleString("en", { maximumFractionDigits: 1 })} m east by ${(maxY - minY).toLocaleString("en", { maximumFractionDigits: 1 })} m north; lower-left corner at E ${minX.toLocaleString("en", { maximumFractionDigits: 3 })} m, N ${minY.toLocaleString("en", { maximumFractionDigits: 3 })} m`,
    );
    if (Math.abs(minX) >= 10000 || Math.abs(minY) >= 10000) {
      warnings.push(
        `city coordinates are large: the file's own origin is far from zero. The reader keeps them; the import moves the model's middle to the origin (nearOrigin in mesh.ts). The lower-left corner alone would shift by E ${(-minX).toLocaleString("en", { maximumFractionDigits: 3 })} m and N ${(-minY).toLocaleString("en", { maximumFractionDigits: 3 })} m`,
      );
    }
  }

  const mesh: MeshModel = { parts: [], skipped: { ...skipped }, frame: { mm: 1000, yUp: false }, warnings };
  if (lines.length || points.length) {
    const top = treeTop(parts, []);
    mesh.tree = { symbols: [], top: { ...top, ...(lines.length ? { lines } : {}), ...(points.length ? { points } : {}) } };
  } else {
    mesh.parts = parts;
  }
  stats.objectsByType = { ...stats.objectsByType };
  stats.surfacesByKind = { ...stats.surfacesByKind };
  stats.semanticKinds = { ...stats.semanticKinds };
  return { mesh, stats };
}

/** The MeshModel of a CityJSON file (see readCityJson), for the importer. */
export function parseCityJson(text: string): MeshModel {
  return readCityJson(text).mesh;
}

/** Whether a file's text is CityJSON: a JSON object whose type is "CityJSON", or a CityJSONSeq whose first line is one. */
export function isCityJson(head: string): boolean {
  return isCityJsonText(head);
}
