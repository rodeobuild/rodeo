// GDTF, the General Device Type Format: one lighting fixture's description.xml (its DMX modes, geometry tree,
// emitters, wheels and models) read from the .gdtf zip, with the media files its models name. parseGdtf gives
// the description and the fixture's 3D look as a MeshFile in metres, z up: each Geometry node's model is placed
// by its Position matrix, composed down the tree (row-major, the translation in the fourth column). A model
// with no file is built from its PrimitiveType as a box, or a cylinder for Cylinder. glTF models are y up in
// their file and are turned to z up here. Pure: the zip is read with unzip and the XML with the small tag
// reader below (no DOM), so Node runs it in the check. Left out: 2D (SVG) models, the attribute table's
// details, relations, macros, presets, revisions, protocols and the pictures of wheels. Textures are dropped.

import { parse3ds } from "@rodeo.build/3ds";
import { parseGltf } from "@rodeo.build/gltf";
import { type MeshFile } from "@rodeo.build/vwx/meshFile";
import { type FlatFaces, type MeshPart, faceAt, faceCount, flatFaces } from "@rodeo.build/format";
import { unzip } from "@rodeo.build/codecs";

/** An element of a parsed XML document: its name, attributes, child elements and the text directly in it. */
export interface XmlElement {
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: XmlElement[];
  text: string;
}

// a tag ends at a ">" outside its quoted attribute values, so `name="a > b"` stays in its tag
const TAG = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
const ATTR = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** XML text with its entities read: &amp; and the rest, and character references. */
export function unescapeXml(text: string): string {
  return text.replace(/&(#x[\da-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (all: string, body: string) => {
    if (body[0] !== "#") return ENTITIES[body] ?? all;
    const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : Number(body.slice(1));
    return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/**
 * The element tree of an XML document, under a root named "" that holds the document's top elements. Declarations,
 * comments and doctypes are left out. A close tag with no open tag before it is ignored, and tags left open at the
 * end are closed, so a damaged file still gives its readable part.
 */
export function parseXml(xml: string): XmlElement {
  const root: XmlElement = { name: "", attrs: {}, children: [], text: "" };
  const stack: XmlElement[] = [root];
  for (const m of xml.matchAll(TAG)) {
    const [, close, name, rest, selfClosing, text] = m;
    if (text !== undefined) {
      stack[stack.length - 1].text += unescapeXml(text);
      continue;
    }
    if (name === undefined) continue;
    if (close) {
      let at = stack.length - 1;
      while (at > 0 && stack[at].name !== name) at--;
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of rest.matchAll(ATTR)) attrs[a[1]] = unescapeXml(a[2] ?? a[3] ?? "");
    const el: XmlElement = { name, attrs, children: [], text: "" };
    stack[stack.length - 1].children.push(el);
    if (!selfClosing) stack.push(el);
  }
  return root;
}

/** A colour as GDTF writes it: CIE xyY, x and y as chromaticities and Y in per cent. */
export interface GdtfColor {
  readonly x: number;
  readonly y: number;
  readonly luminance: number;
}

export interface GdtfEmitter {
  readonly name: string;
  readonly color?: GdtfColor;
}

export interface GdtfSlot {
  readonly name: string;
  readonly color?: GdtfColor;
  /** the picture file of a gobo slot, as the archive names it ("" for a slot with none) */
  readonly mediaFileName: string;
}

export interface GdtfWheel {
  readonly name: string;
  readonly slots: readonly GdtfSlot[];
}

/** A Model: a file in the archive, or, with none, a primitive of its length, width and height (metres). */
export interface GdtfModel {
  readonly name: string;
  readonly file: string;
  readonly primitive: string;
  readonly length: number;
  readonly width: number;
  readonly height: number;
}

export interface GdtfBeam {
  readonly lampType: string;
  readonly beamType: string;
  readonly beamAngle: number;
  readonly fieldAngle: number;
  readonly beamRadius: number;
  readonly luminousFlux: number;
  readonly colorTemperature: number;
  readonly colorRenderingIndex: number;
  /** watts */
  readonly powerW: number;
}

/** One node of the geometry tree: its kind (the element's name), its model's name, its matrix and its children. */
export interface GdtfGeometry {
  readonly kind: string;
  readonly name: string;
  readonly model: string;
  /** the Geometry a GeometryReference names, "" for every other kind */
  readonly reference: string;
  /** 16 numbers, row-major, metres; the translation is the fourth column of the first three rows */
  readonly matrix: readonly number[];
  readonly beam?: GdtfBeam;
  readonly children: readonly GdtfGeometry[];
}

export interface GdtfChannel {
  /** the geometry the channel drives */
  readonly geometry: string;
  /** the DMX break the channel's addresses are on (1 is the first) */
  readonly break: number;
  /** the DMX offsets the channel takes: one for an 8-bit channel, two for 16-bit; empty for "None" or none given */
  readonly offsets: readonly number[];
  /** the attribute of its logical channel (Dimmer, Pan, ColorAdd_R ...) */
  readonly attribute: string;
  readonly initialFunction: string;
}

export interface GdtfMode {
  readonly name: string;
  readonly geometry: string;
  readonly channels: readonly GdtfChannel[];
  /** the highest DMX offset the mode's first break uses: the addresses a fixture in this mode takes from its start */
  readonly footprint: number;
  /** how many different DMX offsets the first break uses (less than footprint when offsets are skipped) */
  readonly addresses: number;
  /** the DMX breaks the mode's channels are on, in order (1 and up) */
  readonly breaks: readonly number[];
}

export interface GdtfFixture {
  /** the root's DataVersion ("1.2", "1.1", "1.0", "0.88" ...), "" when the file gives none */
  readonly dataVersion: string;
  readonly name: string;
  readonly shortName: string;
  readonly longName: string;
  readonly manufacturer: string;
  readonly description: string;
  readonly fixtureTypeId: string;
  readonly refFt: string;
  readonly thumbnail: string;
  readonly colorSpace: string;
  readonly emitters: readonly GdtfEmitter[];
  readonly wheels: readonly GdtfWheel[];
  readonly models: readonly GdtfModel[];
  /** the top geometries, as the Geometries element holds them */
  readonly geometries: readonly GdtfGeometry[];
  readonly modes: readonly GdtfMode[];
  /** kilograms, from Properties/Weight */
  readonly weightKg?: number;
  /** watts: Properties/PowerConsumption when given, else the sum of the beams' PowerConsumption */
  readonly powerW?: number;
  /** the fixture's 3D look: each geometry's model in its place, in metres, z up, with the beams tagged "Beam" */
  readonly mesh: MeshFile;
  /** what the reader could not read or is unsure of, as it gives it */
  readonly warnings: string[];
}

/** The geometry kinds a Geometries element holds (the spec's list; a MediaServer* kind is any name starting so). */
const GEOMETRY_KINDS = new Set([
  "Geometry",
  "Axis",
  "Beam",
  "FilterBeam",
  "FilterColor",
  "FilterGobo",
  "FilterShaper",
  "Inventory",
  "Laser",
  "WiringObject",
  "Support",
  "Structure",
  "Magnet",
  "Display",
  "GeometryReference",
]);

const IDENTITY: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const MAX_DEPTH = 48;

function isGeometryKind(name: string): boolean {
  return GEOMETRY_KINDS.has(name) || name.startsWith("MediaServer");
}

const NONE: XmlElement = { name: "", attrs: {}, children: [], text: "" };
const child = (el: XmlElement, name: string): XmlElement | undefined => el.children.find((c) => c.name === name);
const children = (el: XmlElement, name: string): XmlElement[] => el.children.filter((c) => c.name === name);

/** A number from an attribute, else the fallback. */
function num(text: string | undefined, fallback = 0): number {
  if (text === undefined || text.trim() === "") return fallback;
  const v = Number(text);
  return Number.isFinite(v) ? v : fallback;
}

/** A colour from "x,y,Y", else undefined. */
function colorOf(text: string | undefined): GdtfColor | undefined {
  const v = (text ?? "").split(",").map((s) => s.trim());
  if (v.length !== 3 || v.some((s) => s === "" || !Number.isFinite(Number(s)))) return undefined;
  return { x: Number(v[0]), y: Number(v[1]), luminance: Number(v[2]) };
}

/** The DMX offsets of a channel: "1,2" is two bytes; "None", "" or a missing attribute is none. */
function offsetsOf(text: string | undefined): number[] {
  return (text ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

/**
 * A Position as sixteen row-major numbers. It is four groups of four, "{a,b,c,d}{...}{...}{...}", the translation in the
 * fourth column of the first three groups. Anything else is the identity, and says so.
 */
function matrixOf(text: string | undefined, warnings: string[], what: string): number[] {
  if (text === undefined || text.trim() === "") {
    warnings.push(`${what} has no Position, so it is placed at its parent's origin`);
    return [...IDENTITY];
  }
  const groups = [...text.matchAll(/\{([^}]*)\}/g)].map((m) => m[1].split(",").map((s) => Number(s.trim())));
  if (groups.length !== 4 || groups.some((g) => g.length !== 4 || g.some((v) => !Number.isFinite(v)))) {
    warnings.push(`${what} has a Position that is not four rows of four numbers, so it is placed at its parent's origin`);
    return [...IDENTITY];
  }
  return groups.flat();
}

/** Row-major 4x4 product a·b. */
function mul(a: readonly number[], b: readonly number[]): number[] {
  const r = new Array<number>(16).fill(0);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
  return r;
}

/** Faces (flat runs of x, y, z triples) with every point taken through a row-major matrix, as new flat faces. */
function transformFaces(m: readonly number[], faces: FlatFaces): FlatFaces {
  const xyz = new Float64Array(faces.xyz.length);
  for (let w = 0; w < faceCount(faces); w++) {
    const end = faces.starts[w + 1];
    for (let i = faces.starts[w]; i + 2 < end; i += 3) {
      const x = faces.xyz[i];
      const y = faces.xyz[i + 1];
      const z = faces.xyz[i + 2];
      xyz[i] = m[0] * x + m[1] * y + m[2] * z + m[3];
      xyz[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
      xyz[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
    }
  }
  return { xyz, starts: faces.starts.slice() };
}

/** A geometry element and the children it holds, as the tree. */
function geometryOf(el: XmlElement, warnings: string[], skipped: Record<string, number>, depth: number): GdtfGeometry {
  const name = el.attrs.Name ?? "";
  const beam =
    el.name === "Beam"
      ? {
          lampType: el.attrs.LampType ?? "",
          beamType: el.attrs.BeamType ?? "",
          beamAngle: num(el.attrs.BeamAngle),
          fieldAngle: num(el.attrs.FieldAngle),
          beamRadius: num(el.attrs.BeamRadius),
          luminousFlux: num(el.attrs.LuminousFlux),
          colorTemperature: num(el.attrs.ColorTemperature),
          colorRenderingIndex: num(el.attrs.ColorRenderingIndex),
          powerW: num(el.attrs.PowerConsumption),
        }
      : undefined;
  const kids: GdtfGeometry[] = [];
  if (depth < MAX_DEPTH) {
    for (const c of el.children) {
      if (isGeometryKind(c.name)) kids.push(geometryOf(c, warnings, skipped, depth + 1));
      else skipped[`geometry ${c.name}`] = (skipped[`geometry ${c.name}`] ?? 0) + 1;
    }
  } else warnings.push(`the geometry ${name} is nested deeper than ${MAX_DEPTH} levels, so its children are left out`);
  return {
    kind: el.name,
    name,
    model: el.attrs.Model ?? "",
    reference: el.name === "GeometryReference" ? (el.attrs.Geometry ?? "") : "",
    matrix: matrixOf(el.attrs.Position, warnings, `${el.name} ${name || "(unnamed)"}`),
    ...(beam ? { beam } : {}),
    children: kids,
  };
}

/** A DMX mode: its channels, its footprint and its breaks. */
function modeOf(el: XmlElement): GdtfMode {
  const channels: GdtfChannel[] = (child(el, "DMXChannels")?.children ?? [])
    .filter((c) => c.name === "DMXChannel")
    .map((c) => ({
      geometry: c.attrs.Geometry ?? "",
      break: num(c.attrs.DMXBreak, 1),
      offsets: offsetsOf(c.attrs.Offset),
      attribute: child(c, "LogicalChannel")?.attrs.Attribute ?? "",
      initialFunction: c.attrs.InitialFunction ?? "",
    }));
  const first = channels.filter((c) => c.break === 1);
  const used = new Set(first.flatMap((c) => c.offsets));
  const breaks = [...new Set(channels.map((c) => c.break))].sort((a, b) => a - b);
  return {
    name: el.attrs.Name ?? "",
    geometry: el.attrs.Geometry ?? "",
    channels,
    footprint: Math.max(0, ...first.flatMap((c) => c.offsets)),
    addresses: used.size,
    breaks,
  };
}

/** Whether a faces list has no points (a model with no geometry in it). */
function empty(faces: FlatFaces): boolean {
  return faces.xyz.length === 0;
}

/**
 * The one scale of a model whose Width and Height are both its diagonal, or null for any other: its Length already is the
 * mesh's (in metres, or in millimetres where the mesh is 1000 times the size), and its Width and Height are the same number,
 * neither less than the mesh's, one of them more.
 */
function diagonalScale(declared: readonly number[], ratio: readonly number[]): number | null {
  const [length, width, height] = ratio;
  if (!(Math.abs(length - 1) < 1e-3 || Math.abs(length - 1e-3) < 1e-6)) return null;
  if (Math.abs(declared[1] / declared[2] - 1) > 1e-3) return null;
  const [w, h] = [width / length, height / length];
  return w > 1 - 1e-3 && h > 1 - 1e-3 && Math.max(w, h) > 1 + 1e-3 ? length : null;
}

/**
 * A file's model scaled to the size its description gives it: "the dimension XML attributes of model are always used,
 * no matter the scaling and ratio of the mesh file. The mesh is explicitly scaled to this dimension" (the spec, under
 * Model), its Length along x, Width along y and Height along z. Each axis is scaled about the model's own origin, which
 * is where its geometry turns. An axis the description gives no size (0) takes the mean scale of the others; a model
 * with none given, or a file with no extent, keeps the file's size. Vectorworks' own Custom GDTFs give Width and Height the
 * model's diagonal, both, with only Length right: such a model takes its Length's scale on every axis (diagonalScale). The
 * parts are scaled together, their faces read and scaled in the order they stand; the faces are scaled in place (each number by its place in its own face).
 */
function fitSize(model: GdtfModel, parts: readonly FlatFaces[]): void {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let w = 0; w < faceCount(p); w++) {
    const face = faceAt(p, w);
    for (let i = 0; i + 2 < face.length; i += 3) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], face[i + k]);
      hi[k] = Math.max(hi[k], face[i + k]);
    }
  }
  const extent = hi.map((h, k) => (Number.isFinite(h - lo[k]) ? h - lo[k] : 0));
  const declared = [model.length, model.width, model.height];
  const given = [0, 1, 2].filter((k) => declared[k] > 0 && extent[k] > 1e-12);
  if (!given.length) return;
  const ratio = given.map((k) => declared[k] / extent[k]);
  const matched = given.length === 3 ? diagonalScale(declared, ratio) : null;
  if (matched !== null) {
    for (const p of parts) for (let w = 0; w < faceCount(p); w++) {
      const face = faceAt(p, w);
      for (let i = 0; i < face.length; i++) face[i] = face[i] * matched;
    }
    return;
  }
  const mean = ratio.reduce((n, r) => n + r, 0) / ratio.length;
  const scale = [0, 1, 2].map((k) => (given.includes(k) ? declared[k] / extent[k] : mean));
  for (const p of parts) for (let w = 0; w < faceCount(p); w++) {
    const face = faceAt(p, w);
    for (let i = 0; i < face.length; i++) face[i] = face[i] * scale[i % 3];
  }
}

/** The faces of a box from 0 to height up, centred in plan, with its length along x and its width along y. */
function boxFaces(length: number, width: number, height: number): number[][] {
  const x0 = -length / 2;
  const x1 = length / 2;
  const y0 = -width / 2;
  const y1 = width / 2;
  const z0 = 0;
  const z1 = height;
  return [
    [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0],
    [x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1],
    [x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1],
    [x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1],
    [x0, y0, z0, x0, y1, z0, x0, y1, z1, x0, y0, z1],
    [x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z1],
  ];
}

/** The faces of a cylinder standing on z = 0, its radii half the length and half the width, in 24 sides. */
function cylinderFaces(length: number, width: number, height: number): number[][] {
  const rx = (length || width) / 2;
  const ry = (width || length) / 2;
  const n = 24;
  const at = (i: number, z: number): number[] => {
    const a = (2 * Math.PI * i) / n;
    return [rx * Math.cos(a), ry * Math.sin(a), z];
  };
  const faces: number[][] = [];
  const bottom: number[] = [];
  const top: number[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = at(i, 0);
    const p1 = at((i + 1) % n, 0);
    const q0 = at(i, height);
    const q1 = at((i + 1) % n, height);
    faces.push([...p0, ...p1, ...q1, ...q0]);
    bottom.push(...p0);
    top.push(...q0);
  }
  faces.push(bottom, top);
  return faces;
}

/** The faces a model with no file takes from its primitive type: a cylinder for Cylinder, a box for the rest. */
function primitiveFaces(model: GdtfModel, warnings: string[]): number[][] {
  if (model.length <= 0 && model.width <= 0) return [];
  if (model.height <= 0) {
    warnings.push(`model ${model.name} has no height, so it is left out`);
    return [];
  }
  if (model.primitive === "Cylinder") return cylinderFaces(model.length, model.width, model.height);
  if (model.length <= 0 || model.width <= 0) {
    warnings.push(`model ${model.name} (${model.primitive || "no primitive"}) has no length or width, so it is left out`);
    return [];
  }
  return boxFaces(model.length, model.width, model.height);
}

/**
 * The geometry tree's models loaded from the archive: each model's faces in metres, z up, one part per part the file
 * gives, with its colour where it gives one. A file this reader can't read falls back to the model's primitive.
 */
function loadModel(
  model: GdtfModel,
  files: ReadonlyMap<string, () => Uint8Array>,
  lower: ReadonlyMap<string, string>,
  warnings: string[],
  skipped: Record<string, number>,
): { faces: FlatFaces; color?: MeshPart["color"] }[] {
  const fallback = (): { faces: FlatFaces }[] => {
    const rows = primitiveFaces(model, warnings);
    if (rows.length === 0 && !model.primitive) skipped["model without a file or primitive"] = (skipped["model without a file or primitive"] ?? 0) + 1;
    return rows.length === 0 ? [] : [{ faces: flatFaces(rows) }];
  };
  if (!model.file) return fallback();
  const stem = model.file.toLowerCase();
  const candidates = [`models/3ds/${stem}.3ds`, `models/gltf/${stem}.glb`, `models/glb/${stem}.glb`, `models/gltf/${stem}.gltf`];
  const found = candidates.map((c) => lower.get(c)).find((c) => c !== undefined);
  if (found === undefined) {
    if (model.file.toLowerCase().endsWith(".svg") || /^models\/svg\//i.test(model.file)) {
      skipped["2D (SVG) model"] = (skipped["2D (SVG) model"] ?? 0) + 1;
      return [];
    }
    warnings.push(`model ${model.name} names ${model.file}, which the archive does not hold; its primitive is used`);
    return fallback();
  }
  const read = files.get(found);
  try {
    const bytes = read ? read() : new Uint8Array();
    let parts: { faces: FlatFaces; color?: MeshPart["color"] }[];
    if (/\.3ds$/i.test(found)) {
      // the pictures a material maps, by their file names (macOS's resource-fork copies left out)
      const pictures = new Map<string, Uint8Array>();
      for (const [path, get] of files) if (!path.endsWith("/") && !path.startsWith("__MACOSX/")) pictures.set(path.split(/[\\/]/).pop() ?? path, get());
      parts = parse3ds(bytes, pictures).parts.map((p) => ({ faces: { xyz: p.xyz, starts: p.starts }, color: p.color }));
    } else {
      // glTF is y up, metres; GDTF is z up
      parts = parseGltf(bytes, undefined, true).parts.map((p) => {
        zUpFaces({ xyz: p.xyz, starts: p.starts });
        return { faces: { xyz: p.xyz, starts: p.starts }, color: p.color };
      });
    }
    return fitParts(model, parts);
  } catch (err) {
    warnings.push(`model ${model.name} (${found}) could not be read (${err instanceof Error ? err.message : String(err)}); its primitive is used`);
    return fallback();
  }
}

/** A model's parts scaled together to its description's size (fitSize over all of them, so they keep their places to each other). */
function fitParts(model: GdtfModel, parts: { faces: FlatFaces; color?: MeshPart["color"] }[]): { faces: FlatFaces; color?: MeshPart["color"] }[] {
  fitSize(model, parts.map((p) => p.faces));
  return parts;
}

/** Every face of a part with the y-up axes turned to z up, in place: (x, y, z) to (x, -z, y). */
function zUpFaces(faces: FlatFaces): void {
  for (let w = 0; w < faceCount(faces); w++) {
    const face = faceAt(faces, w);
    for (let i = 0; i + 2 < face.length; i += 3) {
      const y = face[i + 1];
      face[i + 1] = -face[i + 2];
      face[i + 2] = y;
    }
  }
}

/** The archive's description.xml, found at its root (or, failing that, any folder in the archive, by name in any case). */
function descriptionOf(files: ReadonlyMap<string, () => Uint8Array>): (() => Uint8Array) | undefined {
  const exact = files.get("description.xml");
  if (exact) return exact;
  for (const [path, read] of files) if (/(^|[\\/])description\.xml$/i.test(path)) return read;
  return undefined;
}

/**
 * A .gdtf file read: the fixture's description, its modes, its geometry and its 3D look (see the header). Refuses with
 * an Error when the file is not a zip, holds no description.xml or its description isn't a GDTF document; anything
 * else it can't read is left out and said in `warnings`.
 */
export function parseGdtf(bytes: Uint8Array): GdtfFixture {
  const files = unzip(bytes);
  const read = descriptionOf(files);
  if (!read) throw new Error("the GDTF file holds no description.xml");
  const xml = parseXml(new TextDecoder().decode(read()));
  const root = child(xml, "GDTF");
  if (!root) throw new Error("the description.xml is not a GDTF document");
  const ft = child(root, "FixtureType");
  if (!ft) throw new Error("the GDTF document has no FixtureType");

  const warnings: string[] = [];
  const skipped: Record<string, number> = {};
  const dataVersion = root.attrs.DataVersion ?? "";
  if (!dataVersion) warnings.push("the GDTF document gives no DataVersion");

  const physical = child(ft, "PhysicalDescriptions") ?? NONE;
  const properties = child(physical, "Properties") ?? NONE;
  const emitters: GdtfEmitter[] = children(child(physical, "Emitters") ?? NONE, "Emitter").map((e) => ({
    name: e.attrs.Name ?? "",
    color: colorOf(e.attrs.Color),
  }));
  const wheels: GdtfWheel[] = children(child(ft, "Wheels") ?? NONE, "Wheel").map((w) => ({
    name: w.attrs.Name ?? "",
    slots: children(w, "Slot").map((s) => ({
      name: s.attrs.Name ?? "",
      color: colorOf(s.attrs.Color),
      mediaFileName: s.attrs.MediaFileName ?? "",
    })),
  }));
  const models: GdtfModel[] = children(child(ft, "Models") ?? NONE, "Model").map((m) => ({
    name: m.attrs.Name ?? "",
    file: m.attrs.File ?? "",
    primitive: m.attrs.PrimitiveType ?? "",
    length: num(m.attrs.Length),
    width: num(m.attrs.Width),
    height: num(m.attrs.Height),
  }));
  const geometries: GdtfGeometry[] = (child(ft, "Geometries")?.children ?? [])
    .filter((c) => isGeometryKind(c.name))
    .map((c) => geometryOf(c, warnings, skipped, 0));
  const modes = children(child(ft, "DMXModes") ?? NONE, "DMXMode").map(modeOf);

  const weightText = child(properties, "Weight")?.attrs.Value;
  const propertyPower = child(properties, "PowerConsumption")?.attrs.Value;
  const beams: GdtfBeam[] = [];
  const collectBeams = (g: GdtfGeometry): void => {
    if (g.beam) beams.push(g.beam);
    g.children.forEach(collectBeams);
  };
  geometries.forEach(collectBeams);
  const beamPower = beams.reduce((sum, b) => sum + b.powerW, 0);
  const powerW = propertyPower !== undefined && propertyPower !== "" ? num(propertyPower) : beams.length ? beamPower : undefined;

  const mesh = buildMesh(ft.attrs.Name ?? "", geometries, models, files, warnings, skipped);

  return {
    dataVersion,
    name: ft.attrs.Name ?? "",
    shortName: ft.attrs.ShortName ?? "",
    longName: ft.attrs.LongName ?? "",
    manufacturer: ft.attrs.Manufacturer ?? "",
    description: ft.attrs.Description ?? "",
    fixtureTypeId: ft.attrs.FixtureTypeID ?? "",
    refFt: ft.attrs.RefFT ?? "",
    thumbnail: ft.attrs.Thumbnail ?? "",
    colorSpace: child(physical, "ColorSpace")?.attrs.Mode ?? "",
    emitters,
    wheels,
    models,
    geometries,
    modes,
    ...(weightText !== undefined && weightText !== "" ? { weightKg: num(weightText) } : {}),
    ...(powerW !== undefined ? { powerW } : {}),
    mesh,
    warnings,
  };
}

/** The geometry tree placed: every geometry's model at its composed matrix, named by its geometry and beams tagged. */
function buildMesh(
  title: string,
  geometries: readonly GdtfGeometry[],
  models: readonly GdtfModel[],
  files: ReadonlyMap<string, () => Uint8Array>,
  warnings: string[],
  skipped: Record<string, number>,
): MeshFile {
  const lower = new Map<string, string>();
  for (const path of files.keys()) lower.set(path.toLowerCase(), path);
  const byName = new Map(models.map((m) => [m.name, m] as const));
  const loaded = new Map<string, { faces: FlatFaces; color?: MeshPart["color"] }[]>();
  const modelFaces = (name: string): { faces: FlatFaces; color?: MeshPart["color"] }[] | undefined => {
    const hit = loaded.get(name);
    if (hit) return hit;
    const model = byName.get(name);
    if (!model) return undefined;
    const faces = loadModel(model, files, lower, warnings, skipped);
    loaded.set(name, faces);
    return faces;
  };

  // reference lookup: a Geometry by its name, and by its dotted path ("Parent.Child") as GeometryReference names it
  const index = new Map<string, GdtfGeometry>();
  const indexGeometry = (g: GdtfGeometry, path: string): void => {
    if (!index.has(g.name)) index.set(g.name, g);
    if (!index.has(path)) index.set(path, g);
    for (const c of g.children) indexGeometry(c, `${path}.${c.name}`);
  };
  for (const g of geometries) indexGeometry(g, g.name);

  const parts: MeshPart[] = [];
  const skippedMissing = new Set<string>();
  const place = (g: GdtfGeometry, parent: readonly number[], depth: number, stack: ReadonlySet<GdtfGeometry>): void => {
    const m = mul(parent, g.matrix);
    if (g.reference) {
      const target = index.get(g.reference) ?? index.get(g.reference.split(".").pop() ?? "");
      if (!target) {
        warnings.push(`GeometryReference ${g.name} names ${g.reference}, which the description does not hold`);
      } else if (stack.has(target) || depth > MAX_DEPTH) {
        warnings.push(`GeometryReference ${g.name} makes a loop back to ${g.reference}, so it is left out`);
      } else {
        place(target, m, depth + 1, new Set([...stack, target]));
      }
    }
    if (g.model) {
      const faces = modelFaces(g.model);
      if (faces === undefined) {
        if (!skippedMissing.has(g.model)) warnings.push(`geometry ${g.name} names model ${g.model}, which the description does not give`);
        skippedMissing.add(g.model);
      } else {
        for (const p of faces) {
          if (empty(p.faces)) continue;
          parts.push({
            name: g.name || g.model,
            ...transformFaces(m, p.faces),
            ...(p.color ? { color: p.color } : {}),
            ...(g.kind === "Beam" ? { tag: "Beam" } : {}),
          });
        }
      }
    }
    if (depth < MAX_DEPTH) for (const c of g.children) place(c, m, depth + 1, stack);
  };
  for (const g of geometries) place(g, IDENTITY, 0, new Set([g]));
  return { parts, skipped, frame: { mm: 1000, yUp: false }, title, warnings };
}
