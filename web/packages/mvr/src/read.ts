// MVR, the lighting rig scene: GeneralSceneDescription.xml read from the .mvr zip, with the GDTF fixture files and the
// 3DS and glTF meshes it names. readMvr gives the scene's layers in order, each with its objects (fixtures, trusses,
// supports, scene objects, video screens, projectors, groups, focus points), every object's placement in the scene
// (its parents, groups and the layer's Matrix multiplied in) and its triangles in millimetres, z up.
//
// Matrix (mvr-spec.md, "Node Definition: Matrix"): three groups and an origin, u, v, w, o. The groups are the images of
// the local X, Y and Z axes, so a local point q is at origin + q.x·u + q.y·v + q.z·w. That is the reading the public
// files settle: with it a truss's ends meet and 58 of 76 fixtures of py_capture_demo_show.mvr sit within 300 mm of a
// truss (the transpose gives 16). Units: 1 distance unit = 1 mm, Z up; 3DS is 1 mm per unit; glTF is metres, y up,
// and is turned to z up here.
//
// Pure: the zip is read with unzip, the XML with the small tag reader in @rodeo.build/gdtf, the meshes with the 3DS and
// glTF readers. A bad member gives a warning, never a refusal: a missing or unreadable mesh is left out and said.
// Left out: the Layer's and objects' names beyond their own, FocusPoints' geometry (none), the Address forms beyond
// a number and "universe.address" or "universe-address", and everything in UserData.

import { unzip } from "@rodeo.build/codecs";
import { parse3ds } from "@rodeo.build/3ds";
import { parseGltf } from "@rodeo.build/gltf";
import { parseGdtf, unescapeXml, type GdtfFixture, type XmlElement } from "@rodeo.build/gdtf";
import type { FlatFaces, MeshPart } from "@rodeo.build/format";

export type Vec3 = readonly [number, number, number];

/**
 * Where a thing is: its origin, and the images of the local X, Y and Z axes (the three Matrix groups), all in the
 * enclosing frame. A point q of the thing is at origin + q[0]·axes[0] + q[1]·axes[1] + q[2]·axes[2].
 */
export interface Placement {
  readonly origin: Vec3;
  readonly axes: readonly [Vec3, Vec3, Vec3];
}

export const IDENTITY: Placement = { origin: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };

/** The point q of a thing placed by `p`, in the frame `p` is in. */
export function pointOf(p: Placement, q: Vec3): Vec3 {
  return [0, 1, 2].map((i) => p.origin[i] + q[0] * p.axes[0][i] + q[1] * p.axes[1][i] + q[2] * p.axes[2][i]) as unknown as Vec3;
}

/** A child placed in its parent's frame, as the parent's frame's placement (the child's axes and origin through the parent's). */
export function within(parent: Placement, child: Placement): Placement {
  const linear = (q: Vec3): Vec3 => [0, 1, 2].map((i) => q[0] * parent.axes[0][i] + q[1] * parent.axes[1][i] + q[2] * parent.axes[2][i]) as unknown as Vec3;
  return { origin: pointOf(parent, child.origin), axes: [linear(child.axes[0]), linear(child.axes[1]), linear(child.axes[2])] };
}

/** One object's DMX address, as the file gives it: the absolute address (0 when none), its unit and its other breaks. */
export interface MvrAddress {
  readonly address: number;
  readonly break: number;
}

/** A fixture: the GDTF it names (read when the archive holds it), its mode, unit and DMX addresses, and its colour as the file writes it. */
export interface MvrFixtureData {
  readonly spec: string;
  readonly mode: string;
  readonly unit: string;
  /** the absolute DMX address of break 0 (universe 1 address 1 is 1), 0 when the fixture has none */
  readonly address: number;
  /** the Addresses of breaks 1 and up */
  readonly breaks: readonly MvrAddress[];
  /** the FixtureTypeId and CustomId the file gives (0 when it gives none) */
  readonly fixtureTypeId: number;
  readonly customId: number;
  /** the Color element's text as written, "x,y,Y" in CIE xyY, "" when none */
  readonly colour: string;
  /** the GDTF the spec names, when the archive holds one that reads */
  readonly gdtf: GdtfFixture | undefined;
}

export type MvrKind = "fixture" | "truss" | "support" | "sceneObject" | "videoScreen" | "projector" | "group" | "focusPoint";

/** A scene object: where it is, what it is, its names up the groups it sits in, and its triangles in the scene (mm, z up). */
export interface MvrObject {
  readonly kind: MvrKind;
  readonly name: string;
  readonly uuid: string;
  /** the names of the groups it sits in, outermost first (empty when it is not in a group) */
  readonly groups: readonly string[];
  /** where it is in the scene (the layer's Matrix and its groups' multiplied in) */
  readonly placement: Placement;
  /** the object's triangles in the scene's frame: its geometry's parts, one per mesh part, in millimetres, z up */
  readonly parts: readonly MeshPart[];
  /** a fixture's own data; undefined for every other kind */
  readonly fixture?: MvrFixtureData;
}

export interface MvrLayer {
  readonly name: string;
  readonly uuid: string;
  /** the layer's Matrix (elevation only, per the spec), as a placement in the scene (identity when none) */
  readonly placement: Placement;
  readonly objects: readonly MvrObject[];
}

export interface MvrScene {
  /** the root's verMajor.verMinor ("1.5"), "" when the file gives none */
  readonly version: string;
  /** the root's provider attribute, "" when none */
  readonly provider: string;
  readonly layers: readonly MvrLayer[];
  /** the GDTF files the archive holds that read, by their file name in lower case */
  readonly gdtfs: ReadonlyMap<string, GdtfFixture>;
  /** what the reader could not read or is unsure of, as it gives it: logged, not refused */
  readonly warnings: readonly string[];
}

/** An object's parts as a flat run of triangles per part, in millimetres, z up, before placement. */
interface Local {
  readonly name: string;
  readonly xyz: Float64Array;
  readonly starts: Uint32Array;
  readonly color?: MeshPart["color"];
}

/** The object elements a layer or a group holds, by the spec's names. */
const OBJECT_KINDS: Readonly<Record<string, MvrKind>> = {
  Fixture: "fixture",
  Truss: "truss",
  Support: "support",
  SceneObject: "sceneObject",
  VideoScreen: "videoScreen",
  Projector: "projector",
  GroupObject: "group",
  FocusPoint: "focusPoint",
};

const MAX_DEPTH = 32;

/** The archive's files as read: a member's name, and a function giving its bytes. */
type Files = ReadonlyMap<string, () => Uint8Array>;

// The XML tag reader. It is the gdtf package's, with one change: a tag's attributes may hold a ">" inside quotes (the
// public files name a Symdef "32ACEE->6 Schuku"), which the gdtf reader's tag pattern ends the tag at.
const TAG = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
const ATTR = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The element tree of an XML document under a root named "" (see the gdtf package's parseXml; this one reads ">" in quoted attributes). */
export function parseMvrXml(xml: string): XmlElement {
  const root: XmlElement = { name: "", attrs: {}, children: [], text: "" };
  const stack: XmlElement[] = [root];
  for (const m of xml.matchAll(TAG)) {
    const [, close, name, rest, selfClosing, textRun] = m;
    if (textRun !== undefined) {
      stack[stack.length - 1].text += unescapeXml(textRun);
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

function child(el: XmlElement, name: string): XmlElement | undefined {
  return el.children.find((c) => c.name === name);
}

function childrenNamed(el: XmlElement, name: string): XmlElement[] {
  return el.children.filter((c) => c.name === name);
}

function text(el: XmlElement | undefined, name: string): string {
  return (child(el ?? { name: "", attrs: {}, children: [], text: "" }, name)?.text ?? "").trim();
}

function numberOf(v: string): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * The Matrix element as a placement: three groups (the axes) and the origin, numbers as the file writes them. Absent, the
 * identity. A Matrix that is not four groups of three finite numbers is said and gives null: the object it places is left
 * out, since a guessed place would put it somewhere the file doesn't.
 */
export function placementOf(el: XmlElement | undefined, warnings: string[], what: string): Placement | null {
  const matrix = el ? child(el, "Matrix") : undefined;
  if (!matrix) return IDENTITY;
  const groups = [...matrix.text.matchAll(/\{([^}]*)\}/g)].map((g) => g[1].split(",").map((x) => Number(x)));
  if (groups.length !== 4 || groups.some((g) => g.length !== 3 || g.some((n) => !Number.isFinite(n)))) {
    warnings.push(`${what}: its Matrix is not four groups of three numbers, so it is left out`);
    return null;
  }
  const [u, v, w, o] = groups as unknown as [Vec3, Vec3, Vec3, Vec3];
  return { origin: o, axes: [u, v, w] };
}

/**
 * A DMX Address as the file gives it: an absolute number, or the spec's string form "universe.address" (or
 * "universe-address", which some files write), universe from 1 and address from 1 to 512, as an absolute address.
 * Anything else is 0 and said.
 */
export function addressOf(raw: string, warnings: string[], what: string): number {
  const t = raw.trim();
  if (/^\d+$/.test(t)) return Number(t);
  const m = /^(\d+)\s*[.\-]\s*(\d+)$/.exec(t);
  if (m) {
    const universe = Number(m[1]);
    const address = Number(m[2]);
    if (universe >= 1 && address >= 1 && address <= 512) return (universe - 1) * 512 + address;
    warnings.push(`${what}: the Address ${t} is outside universe 1 up and address 1 to 512, so it is taken as 0`);
    return 0;
  }
  if (t !== "") warnings.push(`${what}: the Address "${t}" is neither a number nor universe.address, so it is taken as 0`);
  return 0;
}

/** A fixture's unit: its FixtureID, else its UnitNumber when that is above 0. */
function unitOf(el: XmlElement): string {
  const id = text(el, "FixtureID");
  if (id !== "") return id;
  const n = numberOf(text(el, "UnitNumber"));
  return n > 0 ? String(n) : "";
}

/** The Addresses of an object: break 0 (or the first given) as the absolute address, and breaks 1 and up. */
function addressesOf(el: XmlElement, warnings: string[], what: string): { address: number; breaks: MvrAddress[] } {
  const list = childrenNamed(child(el, "Addresses") ?? { name: "", attrs: {}, children: [], text: "" }, "Address");
  const brk = (c: XmlElement): number => numberOf(c.attrs.break ?? "0");
  const first = list.find((c) => brk(c) === 0) ?? list[0];
  if (!first) warnings.push(`${what}: it has no DMX address, so it is placed without one`);
  const address = first ? addressOf(first.text, warnings, what) : 0;
  const breaks = list
    .filter((c) => brk(c) > 0)
    .map((c) => ({ break: brk(c), address: addressOf(c.text, warnings, what) }));
  return { address, breaks };
}

/** The GDTF files of the archive by their lower-case file name; one that won't read is warned about, not kept. */
export function gdtfsOf(files: Files, warnings: string[]): Map<string, GdtfFixture> {
  const out = new Map<string, GdtfFixture>();
  for (const [path, read] of files) {
    if (path.endsWith("/") || !/\.gdtf$/i.test(path)) continue;
    const name = (path.split(/[\\/]/).pop() ?? path).toLowerCase();
    try {
      out.set(name, parseGdtf(read()));
    } catch (err) {
      warnings.push(`${path} is not a readable GDTF file (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  return out;
}

/** The GDTF a GDTFSpec names: by its file name in any case, with the ".gdtf" extension or without it (some files leave it out). */
export function gdtfNamed(spec: string, gdtfs: ReadonlyMap<string, GdtfFixture>): GdtfFixture | undefined {
  const name = (spec.split(/[\\/]/).pop() ?? spec).trim().toLowerCase();
  if (name === "") return undefined;
  return gdtfs.get(name) ?? (name.endsWith(".gdtf") ? undefined : gdtfs.get(`${name}.gdtf`));
}

/** Finds a member by its path, else by its file name in any case. */
function memberOf(files: Files, name: string): (() => Uint8Array) | undefined {
  const exact = files.get(name);
  if (exact) return exact;
  const want = (name.split(/[\\/]/).pop() ?? name).toLowerCase();
  for (const [path, read] of files) if ((path.split(/[\\/]/).pop() ?? path).toLowerCase() === want) return read;
  return undefined;
}

/** Turns a glTF mesh's y-up metres into z-up millimetres, in place of the faces it reads. */
function glbToScene(xyz: Float64Array): void {
  for (let i = 0; i < xyz.length; i += 3) {
    const y = xyz[i + 1];
    xyz[i] *= 1000;
    xyz[i + 1] = -xyz[i + 2] * 1000;
    xyz[i + 2] = y * 1000;
  }
}

/** A mesh file as its parts in millimetres, z up: a 3DS file as it is, a glTF one turned. Throws when the bytes don't read. */
export function meshParts(name: string, bytes: Uint8Array): Local[] {
  if (/\.3ds$/i.test(name)) {
    return parse3ds(bytes).parts.map((p) => ({ name, xyz: Float64Array.from(p.xyz), starts: Uint32Array.from(p.starts), ...(p.color ? { color: p.color } : {}) }));
  }
  return parseGltf(bytes, undefined, true).parts.map((p) => {
    const xyz = Float64Array.from(p.xyz);
    glbToScene(xyz);
    return { name, xyz, starts: Uint32Array.from(p.starts), ...(p.color ? { color: p.color } : {}) };
  });
}

/** A part's triangles placed by `p`, in a new run (the faces keep their order). */
function placedFaces(p: Placement, faces: { xyz: Float64Array; starts: Uint32Array }): FlatFaces {
  const xyz = new Float64Array(faces.xyz.length);
  for (let i = 0; i < faces.xyz.length; i += 3) {
    const q = pointOf(p, [faces.xyz[i], faces.xyz[i + 1], faces.xyz[i + 2]]);
    xyz[i] = q[0];
    xyz[i + 1] = q[1];
    xyz[i + 2] = q[2];
  }
  return { xyz, starts: Uint32Array.from(faces.starts) };
}

/** What each read of the scene needs: the archive, its meshes read once, its GDTFs, its Symdefs and what it has said. */
interface Reader {
  readonly files: Files;
  readonly meshes: Map<string, Local[] | null>;
  readonly gdtfs: ReadonlyMap<string, GdtfFixture>;
  readonly symdefs: Map<string, XmlElement>;
  readonly warnings: string[];
  /** the symdefs being placed now, so one that refers to itself is cut where it comes back */
  readonly open: Set<string>;
  /** the parts placed so far, over all objects: a file whose symbols repeat themselves is stopped at MAX_PARTS */
  budget: number;
}

/** The most mesh parts one file may place; past it, the rest is left out and said. */
const MAX_PARTS = 500_000;

/** One geometry's parts (a Geometry3D's file, or a Symbol's Symdef, each its own placement) in the placement given. */
function geometryOf(r: Reader, el: XmlElement, placement: Placement, what: string, depth: number, out: MeshPart[]): void {
  if (depth > MAX_DEPTH) {
    r.warnings.push(`${what}: its geometry nests deeper than ${MAX_DEPTH}, so the rest is left out`);
    return;
  }
  const own = placementOf(el, r.warnings, what);
  if (!own) return;
  const local = within(placement, own);
  if (r.budget > MAX_PARTS) {
    if (r.budget === MAX_PARTS + 1) r.warnings.push(`${what}: the file holds more than ${MAX_PARTS.toLocaleString("en")} mesh parts, so the rest is left out`);
    r.budget++;
    return;
  }
  if (el.name === "Geometry3D") {
    const file = el.attrs.fileName ?? "";
    if (file === "") {
      r.warnings.push(`${what}: a Geometry3D names no file`);
      return;
    }
    const key = file.toLowerCase();
    if (!r.meshes.has(key)) {
      const read = memberOf(r.files, file);
      if (!read) {
        r.warnings.push(`${what}: its mesh ${file} is not in the archive, so it is left out`);
        r.meshes.set(key, null);
      } else {
        try {
          r.meshes.set(key, meshParts(file, read()));
        } catch (err) {
          r.warnings.push(`${what}: its mesh ${file} could not be read (${err instanceof Error ? err.message : String(err)})`);
          r.meshes.set(key, null);
        }
      }
    }
    for (const part of r.meshes.get(key) ?? []) {
      r.budget++;
      out.push({ name: el.attrs.name || file, ...placedFaces(local, part), ...(part.color ? { color: part.color } : {}) } as MeshPart);
    }
    return;
  }
  if (el.name === "Symbol") {
    const uuid = el.attrs.symdef ?? "";
    const symdef = r.symdefs.get(uuid.toLowerCase());
    if (!symdef) {
      r.warnings.push(`${what}: its Symbol names symdef ${uuid}, which the file does not hold`);
      return;
    }
    const key = uuid.toLowerCase();
    if (r.open.has(key)) {
      r.warnings.push(`${what}: its Symbol names symdef ${uuid}, which holds itself, so that repeat is left out`);
      return;
    }
    r.open.add(key);
    try {
      for (const c of symdef.children.flatMap((list) => (list.name === "ChildList" ? list.children : []))) geometryOf(r, c, local, what, depth + 1, out);
    } finally {
      r.open.delete(key);
    }
    return;
  }
  // any other element (a Geometries child the reader does not know) is left out, as the spec's list does not give it geometry
}

/** Every object element of a layer or group, in the order the file lists them, with its placement and its groups. */
function objectsIn(r: Reader, list: XmlElement, placement: Placement, groups: readonly string[], depth: number, out: MvrObject[]): void {
  if (depth > MAX_DEPTH) {
    r.warnings.push(`the scene nests deeper than ${MAX_DEPTH}, so the rest is left out`);
    return;
  }
  for (const el of list.children) {
    const kind = OBJECT_KINDS[el.name];
    if (!kind) continue;
    const name = el.attrs.name ?? "";
    const uuid = el.attrs.uuid ?? "";
    const what = `${kind} ${name || uuid || "(no name)"}`;
    const own = placementOf(el, r.warnings, what);
    if (!own) continue;
    const here = within(placement, own);
    if (kind === "group") {
      out.push({ kind, name, uuid, groups, placement: here, parts: [] });
      const children = child(el, "ChildList");
      if (children) objectsIn(r, children, here, [...groups, name || uuid], depth + 1, out);
      continue;
    }
    const parts: MeshPart[] = [];
    let fixture: MvrFixtureData | undefined;
    if (kind === "fixture") {
      const spec = text(el, "GDTFSpec");
      const { address, breaks } = addressesOf(el, r.warnings, what);
      const g = gdtfNamed(spec, r.gdtfs);
      if (spec !== "" && !g) r.warnings.push(`${what}: its GDTF ${spec} is not in the archive (or does not read), so its mesh is left out`);
      fixture = { spec, mode: text(el, "GDTFMode"), unit: unitOf(el), address, breaks, fixtureTypeId: numberOf(text(el, "FixtureTypeId")), customId: numberOf(text(el, "CustomId")), colour: text(el, "Color"), gdtf: g };
      if (g) {
        // the GDTF's 3D look is in metres, z up (its frame says 1000 millimetres a unit)
        const mm = g.mesh.frame?.mm ?? 1000;
        for (const p of g.mesh.parts) {
          parts.push({ name: name || p.name, ...placedFaces(here, { xyz: scaled(p.xyz, mm), starts: p.starts }), ...(p.color ? { color: p.color } : {}) } as MeshPart);
        }
      }
    }
    const geometries = child(el, "Geometries");
    if (geometries) for (const g of geometries.children) geometryOf(r, g, here, what, 0, parts);
    out.push({ kind, name, uuid, groups, placement: here, parts, ...(fixture ? { fixture } : {}) });
  }
}

/** Coordinates in units of `mm` millimetres each, as millimetres, in a new array. */
function scaled(xyz: Float64Array, mm: number): Float64Array {
  const out = new Float64Array(xyz.length);
  for (let i = 0; i < xyz.length; i++) out[i] = xyz[i] * mm;
  return out;
}

/** The root of the scene: the XML document's GeneralSceneDescription, or the first element in it that has that name. */
function sceneRoot(xml: XmlElement): XmlElement | undefined {
  const find = (el: XmlElement, depth: number): XmlElement | undefined => {
    if (el.name === "GeneralSceneDescription") return el;
    if (depth > MAX_DEPTH) return undefined;
    for (const c of el.children) {
      const hit = find(c, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  };
  return find(xml, 0);
}

/**
 * An MVR file read: the layers in order, each with its objects, their placements and their meshes, and the GDTF files
 * the archive holds. Throws with a plain sentence only when the archive is not a zip or holds no scene description;
 * everything else it can't read is in `warnings`.
 */
export function readMvr(bytes: Uint8Array): MvrScene {
  let files: Files;
  try {
    files = unzip(bytes);
  } catch {
    throw new Error("it is not a complete zip archive, so it may be cut off or damaged");
  }
  const scene = memberOf(files, "GeneralSceneDescription.xml") ?? [...files].find(([n]) => /(^|\/)GeneralSceneDescription\.xml$/i.test(n))?.[1];
  if (!scene) throw new Error("the archive has no GeneralSceneDescription.xml in it");
  const warnings: string[] = [];
  const gdtfs = gdtfsOf(files, warnings);
  const xml = parseMvrXml(new TextDecoder().decode(scene()));
  const root = sceneRoot(xml);
  if (!root) throw new Error("the GeneralSceneDescription.xml is not an MVR scene");
  const symdefs = new Map<string, XmlElement>();
  const collect = (el: XmlElement, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    if (el.name === "Symdef" && el.attrs.uuid) symdefs.set(el.attrs.uuid.toLowerCase(), el);
    for (const c of el.children) collect(c, depth + 1);
  };
  collect(root, 0);
  const r: Reader = { files, meshes: new Map(), gdtfs, symdefs, warnings, open: new Set(), budget: 0 };
  const layers: MvrLayer[] = [];
  const sceneEl = child(root, "Scene") ?? root;
  const layersEl = child(sceneEl, "Layers");
  for (const layer of layersEl?.children ?? []) {
    if (layer.name !== "Layer") continue;
    const name = layer.attrs.name ?? "";
    const placement = placementOf(layer, warnings, `layer ${name || "(no name)"}`);
    if (!placement) {
      layers.push({ name, uuid: layer.attrs.uuid ?? "", placement: IDENTITY, objects: [] });
      continue;
    }
    const objects: MvrObject[] = [];
    const list = child(layer, "ChildList");
    if (list) objectsIn(r, list, placement, [], 0, objects);
    layers.push({ name, uuid: layer.attrs.uuid ?? "", placement, objects });
  }
  return {
    version: root.attrs.verMajor !== undefined ? `${root.attrs.verMajor}.${root.attrs.verMinor ?? "0"}` : "",
    provider: root.attrs.provider ?? "",
    layers,
    gdtfs,
    warnings,
  };
}

/** The scene as one list of mesh parts: each part named by its object, and grouped by its layer's name (the viewer and converter's model). */
export function sceneParts(scene: MvrScene): MeshPart[] {
  const out: MeshPart[] = [];
  for (const layer of scene.layers) {
    for (const o of layer.objects) {
      for (const p of o.parts) out.push({ ...p, name: o.name || p.name || o.kind, group: layer.name || "Layer" });
    }
  }
  return out;
}
