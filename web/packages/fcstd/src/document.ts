// A FreeCAD document's objects and views (no DOM): Document.xml's objects (their type, Name, Label, shape member, groups,
// IFC type, link and placement) and GuiDocument.xml's views (visibility, ShapeColor, Transparency, the colour list of
// DiffuseColor and FreeCAD 1.0's ShapeAppearance materials). The reading is in Rust (../rust/src/doc.rs, through wasm)
// once the program hands the module over; documentOfTs below reads it until then, or where the module hands a file back.
// A colour list or material list is decoded when its object is drawn, as before, so a bad one only matters then.

import { NO_WASM } from "@rodeo.build/format";
import { attr, child, childrenNamed, parseXml, type XmlNode } from "@rodeo.build/codecs";
import { wasm } from "./wasm.ts";

/** An RGB colour, each channel 0..1. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** One colour of FreeCAD 1.0's ShapeAppearance: its colour word, its diffuse colour and its transparency (0 to 1). */
export interface Material {
  word: number;
  colour: Rgb;
  transparency: number;
}

/** One object of Document.xml: its type, its Name, Label, the member of its shape (if any), the objects it groups and its IFC type. */
export interface Obj {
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

/** An object's view in GuiDocument.xml. The colour lists are read when the object is drawn (null when it has none). */
export interface View {
  visible: boolean;
  shapeColour: number | null;
  transparency: number | null;
  diffuse: (() => Rgb[]) | null;
  /** FreeCAD 1.0's ShapeAppearance: the materials that take the place of ShapeColor and DiffuseColor */
  appearance: (() => Material[]) | null;
}

/** A document: its schema version, its objects by name in document order, and its views (null when it has no GuiDocument.xml). */
export interface Doc {
  schema: string;
  objects: Map<string, Obj>;
  views: Map<string, View> | null;
}

/** The document, or the reason this reader can't take the file. */
export type DocOutcome = { doc: Doc } | { refused: string };

/** The module's reading of a document: what document.rs gives, with its lists in the order the TypeScript keeps them. */
interface RoutedObj {
  name: string;
  type: string;
  label: string;
  shape: string | null;
  group: string[];
  ifcType: string | null;
  linked: string | null;
  place: ArrayLike<number> | null;
}
interface RoutedRgb {
  r: number;
  g: number;
  b: number;
}
interface RoutedView {
  name: string;
  visible: boolean;
  shapeColour: number | null;
  transparency: number | null;
  diffuse: RoutedRgb[] | null;
  appearance: { word: number; colour: RoutedRgb; transparency: number }[] | null;
}
interface RoutedDoc {
  schema: string;
  objects: RoutedObj[];
  views: RoutedView[] | null;
}

/**
 * A document's objects and views from its .FCStd bytes, read in document.rs once `wasm` has the module, else here. `members`
 * is the archive's files (already read by the caller, which refuses a file that is not a ZIP). The same document either way.
 */
export function documentOf(bytes: Uint8Array, members: Map<string, () => Uint8Array>): DocOutcome {
  const routed = wasm.call(0, [bytes]);
  if (routed !== NO_WASM) return { doc: docOfRouted(routed as RoutedDoc) };
  return documentOfTs(members);
}

/** The TypeScript reading of a document (documentOf's fallback). */
export function documentOfTs(members: Map<string, () => Uint8Array>): DocOutcome {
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
  return { doc: { schema, objects: objectsOf(doc), views: viewsOf(members) } };
}

/** The document schemas this reader takes (cadmpeg's spec covers 2 to 4). */
const SCHEMAS = new Set(["2", "3", "4"]);

/** The module's reading as a Doc: its colour lists become the functions a view's draw calls. */
function docOfRouted(r: RoutedDoc): Doc {
  const objects = new Map<string, Obj>();
  for (const o of r.objects) {
    objects.set(o.name, {
      name: o.name,
      type: o.type,
      label: o.label,
      shape: o.shape,
      group: o.group,
      ifcType: o.ifcType,
      linked: o.linked,
      place: o.place === null ? null : Array.from(o.place),
    });
  }
  let views: Map<string, View> | null = null;
  if (r.views !== null) {
    views = new Map<string, View>();
    for (const v of r.views) {
      const diffuse = v.diffuse;
      const appearance = v.appearance;
      views.set(v.name, {
        visible: v.visible,
        shapeColour: v.shapeColour,
        transparency: v.transparency,
        diffuse: diffuse === null ? null : () => diffuse,
        appearance: appearance === null ? null : () => appearance,
      });
    }
  }
  return { schema: r.schema, objects, views };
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

/** An enumeration property's text: its index into the enumeration's list (CustomEnumList), or null. */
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
    const diffuseName = diffuse ? attr(child(diffuse, "ColorList"), "file") ?? null : null;
    const appearanceName = appearance ? attr(child(appearance, "MaterialList"), "file") ?? null : null;
    out.set(name, {
      visible: attr(child(props.get("Visibility"), "Bool"), "value") === "true",
      shapeColour: colour ? Number(attr(child(colour, "PropertyColor"), "value")) : null,
      transparency: transparency ? Number(attr(child(transparency, "Integer"), "value")) : null,
      diffuse: diffuseName === null ? null : () => diffuseOf(members, diffuseName),
      appearance: appearanceName === null ? null : () => materialsOf(members, appearanceName),
    });
  }
  return out;
}

/**
 * A MaterialList member (FreeCAD 1.0's ShapeAppearance): a u32 count, then per material its ambient, diffuse, specular
 * and emissive colour words and its shininess and transparency (f32, 0 to 1), little-endian, 24 bytes each; then each
 * material's image, image path and UUID strings, not read. The diffuse colour is the one FreeCAD shows. Empty when the
 * object has none or the member is malformed.
 */
function materialsOf(members: Map<string, () => Uint8Array>, name: string): Material[] {
  const read = members.get(name);
  if (!read) return [];
  const bytes = read();
  if (bytes.length < 4) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(0, true);
  if (bytes.length < 4 + 24 * n) return [];
  const out: Material[] = [];
  for (let i = 0; i < n; i++) {
    const at = 4 + 24 * i;
    const word = view.getUint32(at + 4, true);
    const transparency = view.getFloat32(at + 20, true);
    out.push({ word, colour: rgbOf(word), transparency: Number.isFinite(transparency) ? Math.max(0, Math.min(1, transparency)) : 0 });
  }
  return out;
}

/** A FreeCAD colour word (0xRRGGBBAA) as RGB in 0..1. */
export function rgbOf(word: number): Rgb {
  return { r: ((word >>> 24) & 255) / 255, g: ((word >>> 16) & 255) / 255, b: ((word >>> 8) & 255) / 255 };
}

/**
 * A ColorList member's colours, one per face: a u32 count, then that many u32 words, little-endian, each a colour word.
 * Empty when the object has no list or it is malformed.
 */
function diffuseOf(members: Map<string, () => Uint8Array>, name: string): Rgb[] {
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
