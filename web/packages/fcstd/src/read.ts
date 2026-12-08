// FreeCAD documents (.FCStd), the reading side (no DOM): the document as FreeCAD shows it. A .FCStd is a ZIP
// whose Document.xml names every object (its type, Name, Label, properties and, for a shape, the member holding its
// OpenCascade BREP text) and whose GuiDocument.xml gives each object's view (Visibility, ShapeColor, Transparency, and
// DiffuseColor, a member of per-face colours). Only the objects FreeCAD shows come in: each a part named by its Label,
// coloured by its ShapeColor (per face by its DiffuseColor when it has one colour per face of the shape), see-through by
// its Transparency, and placed under the containers that list it (App::Part, DocumentObjectGroup, Arch BuildingPart and
// Floor) as groups named by their Labels. A feature inside a PartDesign::Body is not drawn: the body's own shape is the
// tip FreeCAD shows. A BREP carries its object's Placement as its own location, so no placement is applied again.
//
// The shapes are read the way readBrep (@rodeo.build/step) reads a BREP file: occt-import-js's ReadBrepFile, the same settings,
// each mesh's triangles split by face. The triangles of a face take its DiffuseColor, so the per-face split needs the
// faces of each mesh, which readBrep does not give; the call is otherwise the same. A file this reader can't take (no
// Document.xml, a schema other than 2 to 4, no shown shape) gives a reason and the CAD readers (@rodeo.build/mcad) hand it to cadmpeg as before.
// What was left out is counted by kind, as the other readers do: links, a body's features, shapes with no faces.

import type { MeshFile, MeshTreeGroup, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import type { Occt, OcctLoader, OcctMesh, OcctParams, OcctResult } from "@rodeo.build/brep";
import { attr, child, childrenNamed, parseXml, type XmlNode } from "@rodeo.build/codecs";
import { unzip } from "@rodeo.build/codecs";

/** How far a triangle may stray from its surface, as a fraction of the shape's average bounding box (@rodeo.build/step's readBrep). */
const DEFLECTION = 0.001;
/** The most a triangle may turn from its surface, in radians (about 14 degrees). */
const ANGULAR = 0.25;

/** The triangulation settings readBrep uses: millimetres, the bounding box ratio. */
const PARAMS: OcctParams = {
  linearUnit: "millimeter",
  linearDeflectionType: "bounding_box_ratio",
  linearDeflection: DEFLECTION,
  angularDeflection: ANGULAR,
};

/** Shapes read by one OpenCascade instance before a fresh one is taken (a big document's shapes would fill its memory). */
const SHAPES_PER_INSTANCE = 60;

/** The document schemas this reader takes (cadmpeg's spec covers 2 to 4). */
const SCHEMAS = new Set(["2", "3", "4"]);

/** A read's outcome: the model, or the reason this reader gives the file to cadmpeg. */
export type FcstdOutcome = { file: MeshFile } | { refused: string };

/** One object of Document.xml: its type, its Name, Label, the member of its shape (if any), the objects it groups and its IFC type. */
interface Obj {
  name: string;
  type: string;
  label: string;
  shape: string | null;
  group: string[];
  ifcType: string | null;
  /** an App::Link's target object (in this document), and the link's placement as a row-major 3 by 4 matrix (null when none) */
  linked: string | null;
  place: number[] | null;
}

/** An object's view in GuiDocument.xml. */
interface View {
  visible: boolean;
  shapeColour: number | null;
  transparency: number | null;
  diffuse: string | null;
  /** FreeCAD 1.0's ShapeAppearance: the member holding its material list, which takes the place of ShapeColor and DiffuseColor */
  appearance: string | null;
}

/** An RGB colour, each channel 0..1. */
interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * A FreeCAD document's shown objects as a tree of parts, in millimetres, z up (FreeCAD's own units and up axis). `load`
 * gives an occt-import-js instance. Returns the reason when this reader can't take the file.
 */
export async function readFcstd(bytes: Uint8Array, load: OcctLoader): Promise<FcstdOutcome> {
  let members: Map<string, () => Uint8Array>;
  try {
    members = unzip(bytes);
  } catch {
    return { refused: "it is not a ZIP package" };
  }
  const docMember = members.get("Document.xml");
  if (!docMember) return { refused: "it has no Document.xml" };
  let doc: XmlNode;
  try {
    doc = parseXml(new TextDecoder("utf-8").decode(docMember()));
  } catch {
    return { refused: "its Document.xml does not parse" };
  }
  const schema = attr(doc, "SchemaVersion") ?? "";
  if (!SCHEMAS.has(schema)) return { refused: `its document schema ${schema || "is not named"} is not one this reader takes (2 to 4)` };

  const warnings: string[] = [];
  const skipped: Record<string, number> = {};
  const count = (why: string): void => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };

  const objects = objectsOf(doc);
  const views = viewsOf(members);
  if (!views) warnings.push("no GuiDocument.xml: the shapes are drawn with no FreeCAD visibility or colours, outside any body");

  // who holds each object: the containers that list it, and the body whose feature it is
  const parentOf = new Map<string, string>();
  const bodyOf = new Map<string, string>();
  for (const o of objects.values()) {
    if (o.type === "PartDesign::Body") {
      for (const c of o.group) if (!bodyOf.has(c)) bodyOf.set(c, o.name);
    }
  }
  for (const o of objects.values()) {
    if (o.type === "PartDesign::Body") continue;
    for (const c of o.group) if (!parentOf.has(c) && !bodyOf.has(c)) parentOf.set(c, o.name);
  }

  // the bodies' own shapes and the objects FreeCAD shows: shown is its Visibility; without a GuiDocument, every shape outside a body
  const shown = (o: Obj): boolean => (views ? views.get(o.name)?.visible === true : !bodyOf.has(o.name));

  const top: MeshTreeNode = { parts: [], groups: [], instances: [] };
  const groupOf = new Map<string, MeshTreeGroup>();
  // the node an object's part goes into: its container's group, made with its own containers above it
  const nodeFor = (container: string | undefined, seen: Set<string> = new Set()): MeshTreeNode => {
    if (!container || seen.has(container)) return top;
    const have = groupOf.get(container);
    if (have) return have;
    seen.add(container);
    const o = objects.get(container);
    const group: MeshTreeGroup = { name: o?.label || container, parts: [], groups: [], instances: [] };
    groupOf.set(container, group);
    nodeFor(parentOf.get(container), seen).groups.push(group);
    return group;
  };

  let occt: Occt | null = null;
  let drawn = 0;
  let shapes = 0;
  // draws a shape object's BREP as parts: its colours from `view`, moved by `place` (a link's placement), under `label`
  const draw = async (target: Obj, label: string, view: View | undefined, place: number[] | null): Promise<MeshPart[] | string> => {
    const read = members.get(target.shape ?? "");
    if (!read) return "shape with no member";
    // OpenCascade's memory is not given back while its instance lives, so a fresh instance is taken every SHAPES_PER_INSTANCE shapes
    if (occt === null || shapes % SHAPES_PER_INSTANCE === 0) occt = await load();
    shapes++;
    const brep = read();
    if (brep.length === 0) return "empty shape member";
    const meshes = breps(occt, brep, target.name);
    if (typeof meshes === "string") return meshes;
    // FreeCAD 1.0 keeps an object's colours as a material list (ShapeAppearance): one material is the object's colour and
    // transparency, one per face its faces' colours; older files keep ShapeColor, Transparency and DiffuseColor
    const materials = materialsOf(members, view?.appearance ?? null);
    const colours = materials.length > 1 ? materials.map((m) => m.colour) : diffuseOf(members, views?.get(target.name)?.diffuse ?? view?.diffuse ?? null);
    const looks: View | null = view && materials.length > 0 ? { ...view, shapeColour: materials[0].word, transparency: view.transparency ?? Math.round(materials[0].transparency * 100) } : (view ?? null);
    const out: MeshPart[] = [];
    for (const mesh of meshes) out.push(...partsOf(mesh, label, looks, colours, target));
    return place ? movedBy(out, place) : out;
  };
  // the shapes a shown link draws: FreeCAD shows the link's copy where the link places it, and the object it links to is
  // then not drawn where it lies (the thumbnail of an assembly shows its posed copies only)
  const linkedTo = new Set<string>();
  for (const o of objects.values()) {
    if (o.linked && shown(o) && objects.get(o.linked)?.shape) linkedTo.add(o.linked);
  }
  for (const o of objects.values()) {
    if (!o.shape) continue;
    if (!shown(o)) continue;
    // a feature is left out where its body has a shape of its own to draw (FreeCAD shows the body's tip, which is that shape);
    // a body with an empty shape (FreeCAD 0.19 saves one) shows its visible features themselves
    const body = bodyOf.get(o.name);
    if (body !== undefined && bodyHasShape(members, objects.get(body))) {
      count("body feature (its body is drawn)");
      continue;
    }
    if (linkedTo.has(o.name)) {
      count("object drawn by its link");
      continue;
    }
    const res = await draw(o, o.label || o.name, views?.get(o.name) ?? undefined, null);
    if (typeof res === "string") {
      count(res);
      continue;
    }
    if (res.length === 0) {
      count("shape with no triangles");
      continue;
    }
    nodeFor(parentOf.get(o.name)).parts.push(...res);
    drawn += res.length;
  }
  for (const o of objects.values()) {
    if (o.shape || !o.linked || !shown(o)) continue;
    const target = objects.get(o.linked);
    if (!target?.shape) {
      count("link to an object with no shape");
      continue;
    }
    const res = await draw(target, o.label || o.name, linkView(views?.get(o.name), views?.get(target.name)), o.place);
    if (typeof res === "string") {
      count(res);
      continue;
    }
    if (res.length === 0) {
      count("shape with no triangles");
      continue;
    }
    nodeFor(parentOf.get(o.name)).parts.push(...res);
    drawn += res.length;
  }

  if (drawn === 0) {
    return { refused: shapes === 0 ? "it holds no shown shape (a document of sketches or drawings)" : "none of its shown shapes could be read" };
  }
  // a link to a container (an App::Part or a group) or an external file is not drawn: counted
  for (const o of objects.values()) {
    if (o.shape || !shown(o)) continue;
    if (o.linked && objects.get(o.linked)?.shape) continue;
    if (o.type === "App::Link" || o.type === "App::LinkGroup" || o.type === "App::LinkElement") count("link (its shape is not drawn)");
  }
  return {
    file: {
      parts: [],
      skipped,
      frame: { mm: 1, yUp: false },
      tree: { symbols: [], top },
      warnings: [...warnings, `FreeCAD document schema ${schema}; objects drawn as FreeCAD shows them`],
    },
  };
}

/** Whether a body's shape member holds anything (an empty member is a body with no shape of its own). */
function bodyHasShape(members: Map<string, () => Uint8Array>, body: Obj | undefined): boolean {
  const read = body?.shape ? members.get(body.shape) : undefined;
  return read !== undefined && read().length > 0;
}

/**
 * A PropertyPlacement as a row-major 3 by 4 matrix (the rotation of its quaternion Q0..Q3, x y z w, and its position
 * Px..Pz), or null when it is the identity.
 */
function placementOf(p: XmlNode | undefined): number[] | null {
  const pl = child(p, "PropertyPlacement");
  if (!pl) return null;
  const n = (k: string): number => Number(attr(pl, k) ?? 0);
  const [x, y, z, w] = [n("Q0"), n("Q1"), n("Q2"), n("Q3")];
  const [px, py, pz] = [n("Px"), n("Py"), n("Pz")];
  const m = [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), px,
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), py,
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), pz,
  ];
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  return m.every((v, i) => Math.abs(v - (identity[i] ?? 0)) < 1e-12) ? null : m;
}

/** Each part's corners moved by a row-major 3 by 4 matrix (a link's placement). */
function movedBy(parts: MeshPart[], m: readonly number[]): MeshPart[] {
  return parts.map((p) => ({
    ...p,
    faces: p.faces.map((f) => {
      const out = new Array<number>(f.length);
      for (let i = 0; i < f.length; i += 3) {
        const [x, y, z] = [f[i] ?? 0, f[i + 1] ?? 0, f[i + 2] ?? 0];
        out[i] = (m[0] ?? 1) * x + (m[1] ?? 0) * y + (m[2] ?? 0) * z + (m[3] ?? 0);
        out[i + 1] = (m[4] ?? 0) * x + (m[5] ?? 1) * y + (m[6] ?? 0) * z + (m[7] ?? 0);
        out[i + 2] = (m[8] ?? 0) * x + (m[9] ?? 0) * y + (m[10] ?? 1) * z + (m[11] ?? 0);
      }
      return out;
    }),
  }));
}

/** Every object of Document.xml, by name, in document order: its type from the Objects list, its Label, shape, groups and IFC type. */
function objectsOf(doc: XmlNode): Map<string, Obj> {
  const types = new Map<string, string>();
  for (const o of childrenNamed(child(doc, "Objects"), "Object")) {
    const name = attr(o, "name");
    if (name) types.set(name, attr(o, "type") ?? "");
  }
  const out = new Map<string, Obj>();
  for (const o of childrenNamed(child(doc, "ObjectData"), "Object")) {
    const name = attr(o, "name");
    if (!name) continue;
    const props = propsOf(o);
    const shape = props.get("Shape");
    const ifc = props.get("IfcType");
    const link = child(props.get("LinkedObject"), "XLink");
    const linked = link && !attr(link, "file") ? attr(link, "name") ?? null : null;
    out.set(name, {
      name,
      type: types.get(name) ?? "",
      label: stringOf(props.get("Label")) ?? name,
      shape: shape ? (child(shape, "Part") ? attr(child(shape, "Part"), "file") ?? null : null) : null,
      group: linksOf(props.get("Group")),
      ifcType: ifc ? enumOf(ifc) : null,
      linked: linked && linked !== "" ? linked : null,
      place: placementOf(props.get("Placement")),
    });
  }
  return out;
}

/** An object's properties by name (Properties and its _Property entries). */
function propsOf(o: XmlNode): Map<string, XmlNode> {
  const out = new Map<string, XmlNode>();
  for (const p of childrenNamed(child(o, "Properties"), "Property")) {
    const name = attr(p, "name");
    if (name) out.set(name, p);
  }
  return out;
}

/** A string property's text, or undefined. */
function stringOf(p: XmlNode | undefined): string | undefined {
  return attr(child(p, "String"), "value");
}

/** The objects a link list property names, in order. */
function linksOf(p: XmlNode | undefined): string[] {
  return childrenNamed(child(p, "LinkList"), "Link")
    .map((l) => attr(l, "value") ?? "")
    .filter((v) => v !== "");
}

/** An enumeration property's text: its index into the enumeration's list (CustomEnumList), or undefined. */
function enumOf(p: XmlNode): string | null {
  const index = Number(attr(child(p, "Integer"), "value"));
  const list = childrenNamed(child(p, "CustomEnumList"), "Enum").map((e) => attr(e, "value") ?? "");
  return Number.isInteger(index) && index >= 0 && index < list.length && list[index] ? list[index] : null;
}

/** Each object's view in GuiDocument.xml, by name; null when the document has none. */
function viewsOf(members: Map<string, () => Uint8Array>): Map<string, View> | null {
  const member = members.get("GuiDocument.xml");
  if (!member) return null;
  let gui: XmlNode;
  try {
    gui = parseXml(new TextDecoder("utf-8").decode(member()));
  } catch {
    return null;
  }
  const out = new Map<string, View>();
  for (const vp of childrenNamed(child(gui, "ViewProviderData"), "ViewProvider")) {
    const name = attr(vp, "name");
    if (!name) continue;
    const props = propsOf(vp);
    const colour = props.get("ShapeColor");
    const transparency = props.get("Transparency");
    const diffuse = props.get("DiffuseColor");
    const appearance = props.get("ShapeAppearance");
    out.set(name, {
      visible: attr(child(props.get("Visibility"), "Bool"), "value") === "true",
      shapeColour: colour ? Number(attr(child(colour, "PropertyColor"), "value")) : null,
      transparency: transparency ? Number(attr(child(transparency, "Integer"), "value")) : null,
      diffuse: diffuse ? attr(child(diffuse, "ColorList"), "file") ?? null : null,
      appearance: appearance ? attr(child(appearance, "MaterialList"), "file") ?? null : null,
    });
  }
  return out;
}

/**
 * A link's view: its own visibility, and its own colours where it sets them, else the colours of the object it links to
 * (a link shows its target's colours unless it overrides them).
 */
function linkView(own: View | undefined, target: View | undefined): View | undefined {
  if (!own) return target;
  if (!target) return own;
  return {
    visible: own.visible,
    shapeColour: own.shapeColour ?? target.shapeColour,
    transparency: own.transparency ?? target.transparency,
    diffuse: own.diffuse ?? target.diffuse,
    appearance: own.appearance ?? target.appearance,
  };
}

/**
 * A MaterialList member (FreeCAD 1.0's ShapeAppearance): a u32 count, then per material its ambient, diffuse, specular
 * and emissive colour words and its shininess and transparency (f32, 0 to 1), little-endian, 24 bytes each; then each
 * material's image, image path and UUID strings, not read. The diffuse colour is the one FreeCAD shows. Empty when the
 * object has none or the member is malformed.
 */
function materialsOf(members: Map<string, () => Uint8Array>, name: string | null): { word: number; colour: Rgb; transparency: number }[] {
  if (!name) return [];
  const read = members.get(name);
  if (!read) return [];
  const bytes = read();
  if (bytes.length < 4) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(0, true);
  if (bytes.length < 4 + 24 * n) return [];
  const out: { word: number; colour: Rgb; transparency: number }[] = [];
  for (let i = 0; i < n; i++) {
    const at = 4 + 24 * i;
    const word = view.getUint32(at + 4, true);
    const transparency = view.getFloat32(at + 20, true);
    out.push({ word, colour: rgbOf(word), transparency: Number.isFinite(transparency) ? Math.max(0, Math.min(1, transparency)) : 0 });
  }
  return out;
}

/** A FreeCAD colour word (0xRRGGBBAA) as RGB in 0..1. */
function rgbOf(word: number): Rgb {
  return { r: ((word >>> 24) & 255) / 255, g: ((word >>> 16) & 255) / 255, b: ((word >>> 8) & 255) / 255 };
}

/**
 * A ColorList member's colours, one per face: a u32 count, then that many u32 words, little-endian, each a colour word.
 * Empty when the object has no list or it is malformed.
 */
function diffuseOf(members: Map<string, () => Uint8Array>, name: string | null): Rgb[] {
  if (!name) return [];
  const read = members.get(name);
  if (!read) return [];
  const bytes = read();
  if (bytes.length < 4) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(0, true);
  if (bytes.length < 4 + 4 * n) return [];
  const out: Rgb[] = [];
  for (let i = 0; i < n; i++) out.push(rgbOf(view.getUint32(4 + 4 * i, true)));
  return out;
}

/**
 * A BREP member's meshes, read by OpenCascade: each mesh one shape's triangles with its faces. Returns the reason when the
 * member is not a text BREP or holds no faces to draw (edges, wires or points only).
 */
function breps(occt: Occt, bytes: Uint8Array, name: string): OcctMesh[] | string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 256));
  if (/^\s*Open CASCADE Topology/.test(head)) return "binary BREP (not read)";
  if (!/^\s*(?:DBRep_DrawableShape\s+)?CASCADE Topology V\d+/.test(head)) return "shape that is not a BREP";
  let r: OcctResult;
  try {
    r = occt.ReadBrepFile(bytes, PARAMS);
  } catch {
    return `shape of ${name} that OpenCascade could not read`;
  }
  if (!r.success || r.meshes.length === 0) return "shape with no faces (edges, wires or points)";
  return r.meshes;
}

/**
 * A mesh's triangles as parts, one per colour: each face takes its DiffuseColor when the object has one colour per face,
 * else the object's ShapeColor; a see-through object (Transparency above 0) is given its opacity. Triangles outside a
 * face's range take the ShapeColor.
 */
function partsOf(mesh: OcctMesh, name: string, view: View | null, diffuse: Rgb[], o: Obj): MeshPart[] {
  const pos = mesh.attributes.position.array;
  const idx = mesh.index.array;
  const triangles = Math.floor(idx.length / 3);
  const vertices = Math.floor(pos.length / 3);
  const sc = view?.shapeColour;
  const shape: Rgb | undefined = sc !== null && sc !== undefined && Number.isFinite(sc) ? rgbOf(sc) : undefined;
  const perFace = diffuse.length > 0 && diffuse.length === mesh.brep_faces.length;
  const opacity = view?.transparency && view.transparency > 0 ? Math.max(0, Math.min(1, 1 - view.transparency / 100)) : undefined;
  // each triangle's colour: its face's DiffuseColor when the faces have one each, else the ShapeColor
  const colour = new Array<Rgb | undefined>(triangles).fill(shape);
  mesh.brep_faces.forEach((face, k) => {
    const c = perFace ? diffuse[k] : undefined;
    if (!c) return;
    for (let t = Math.max(0, face.first); t <= Math.min(face.last, triangles - 1); t++) colour[t] = c;
  });
  const parts = new Map<string, MeshPart>();
  for (let t = 0; t < triangles; t++) {
    const [a, b, c] = [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]];
    if (a === b || b === c || a === c || !(a < vertices && b < vertices && c < vertices)) continue;
    const k = colour[t];
    const key = k ? `${k.r},${k.g},${k.b}` : "";
    let part = parts.get(key);
    if (!part) {
      part = {
        name,
        faces: [],
        ...(k ? { color: k } : {}),
        ...(opacity !== undefined ? { opacity } : {}),
        extras: { sets: { FreeCAD: [{ name: "Type", kind: "text", value: o.type }, { name: "Name", kind: "text", value: o.name }, ...(o.ifcType ? [{ name: "IfcType", kind: "text" as const, value: o.ifcType }] : [])] } },
      };
      parts.set(key, part);
    }
    part.faces.push([...corner(pos, a), ...corner(pos, b), ...corner(pos, c)]);
  }
  return [...parts.values()];
}

/** The x, y and z of a vertex. */
function corner(pos: readonly number[], i: number): number[] {
  return [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
}
