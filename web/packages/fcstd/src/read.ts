// FreeCAD documents (.FCStd), the reading side (no DOM): the document as FreeCAD shows it. A .FCStd is a ZIP
// whose Document.xml names every object (its type, Name, Label, properties and, for a shape, the member holding its
// OpenCascade BREP text) and whose GuiDocument.xml gives each object's view (Visibility, ShapeColor, Transparency, and
// DiffuseColor, a member of per-face colours). Only the objects FreeCAD shows come in: each a part named by its Label,
// coloured by its ShapeColor (per face by its DiffuseColor when it has one colour per face of the shape), see-through by
// its Transparency, and placed under the containers that list it (App::Part, DocumentObjectGroup, Arch BuildingPart and
// Floor) as groups named by their Labels. A feature inside a PartDesign::Body is not drawn: the body's own shape is the
// tip FreeCAD shows. A BREP carries its object's Placement as its own location, so no placement is applied again.
//
// The objects and views are read by document.ts (in Rust once the program hands the module over). The shapes are read
// the way readBrep (@rodeo.build/step) reads a BREP file: occt-import-js's ReadBrepFile, the same settings,
// each mesh's triangles split by face. The triangles of a face take its DiffuseColor, so the per-face split needs the
// faces of each mesh, which readBrep does not give; the call is otherwise the same. A file this reader can't take (no
// Document.xml, a schema other than 2 to 4, no shown shape) gives a reason and the CAD readers (@rodeo.build/mcad) hand it to cadmpeg as before.
// What was left out is counted by kind, as the other readers do: links, a body's features, shapes with no faces.

import type { MeshFile, MeshTreeGroup, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { FacesBuilder, NO_WASM, type FlatFaces } from "@rodeo.build/format";
import type { Occt, OcctLoader, OcctMesh, OcctParams, OcctResult } from "@rodeo.build/brep";
import { unzip } from "@rodeo.build/codecs";
import { documentOf, rgbOf, type Obj, type Rgb, type View } from "./document.ts";
import { wasm } from "./wasm.ts";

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

/** A read's outcome: the model, or the reason this reader gives the file to cadmpeg. */
export type FcstdOutcome = { file: MeshFile } | { refused: string };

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
  const read = documentOf(bytes, members);
  if ("refused" in read) return read;
  const { schema, objects, views } = read.doc;

  const warnings: string[] = [];
  const skipped: Record<string, number> = {};
  const count = (why: string): void => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };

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
    const materials = view?.appearance?.() ?? [];
    const diffuse = views?.get(target.name)?.diffuse ?? view?.diffuse ?? null;
    const colours = materials.length > 1 ? materials.map((m) => m.colour) : diffuse ? diffuse() : [];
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
 * Each part's corners moved by a row-major 3 by 4 matrix (a link's placement): all the parts' corners in one call (mesh.rs,
 * op 2) when the module is in use, else movedByTs. The same corners to the bit.
 */
export function movedBy(parts: MeshPart[], m: readonly number[]): MeshPart[] {
  if (parts.length === 0 || m.length !== 12 || !m.every((x) => typeof x === "number")) return movedByTs(parts, m);
  const flat = new Float64Array(parts.reduce((n, p) => n + p.xyz.length, 0));
  let at = 0;
  for (const p of parts) {
    flat.set(p.xyz, at);
    at += p.xyz.length;
  }
  const moved = wasm.call(2, [flat, [...m]]);
  if (moved === NO_WASM) return movedByTs(parts, m);
  const out = moved as Float64Array;
  let from = 0;
  return parts.map((p) => {
    const xyz = out.slice(from, from + p.xyz.length);
    from += p.xyz.length;
    return { ...p, xyz };
  });
}

/** movedBy's TypeScript body (the fallback when the module is not in use). */
export function movedByTs(parts: MeshPart[], m: readonly number[]): MeshPart[] {
  return parts.map((p) => {
    const xyz = new Float64Array(p.xyz.length);
    for (let i = 0; i < xyz.length; i += 3) {
      const [x, y, z] = [p.xyz[i] ?? 0, p.xyz[i + 1] ?? 0, p.xyz[i + 2] ?? 0];
      xyz[i] = (m[0] ?? 1) * x + (m[1] ?? 0) * y + (m[2] ?? 0) * z + (m[3] ?? 0);
      xyz[i + 1] = (m[4] ?? 0) * x + (m[5] ?? 1) * y + (m[6] ?? 0) * z + (m[7] ?? 0);
      xyz[i + 2] = (m[8] ?? 0) * x + (m[9] ?? 0) * y + (m[10] ?? 1) * z + (m[11] ?? 0);
    }
    return { ...p, xyz };
  });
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
/**
 * The arguments of partsOf's triangle loop in mesh.rs (op 1) and the colours they name. Each colour's key (its text, as the
 * TypeScript keys it) is numbered once here, so the module sees slots, not colours. A face with no colour of its own is -2;
 * the shape's colour is -1 when it has none.
 */
export function partsArgs(mesh: OcctMesh, view: View | null, diffuse: Rgb[]): { args: unknown[]; colours: Rgb[] } {
  const slots = new Map<string, number>();
  const colours: Rgb[] = [];
  const slotOf = (c: Rgb): number => {
    const key = `${c.r},${c.g},${c.b}`;
    let s = slots.get(key);
    if (s === undefined) {
      s = colours.length;
      slots.set(key, s);
      colours.push(c);
    }
    return s;
  };
  const sc = view?.shapeColour;
  const shape: Rgb | undefined = sc !== null && sc !== undefined && Number.isFinite(sc) ? rgbOf(sc) : undefined;
  const perFace = diffuse.length > 0 && diffuse.length === mesh.brep_faces.length;
  const faces: number[] = [];
  for (const [k, face] of mesh.brep_faces.entries()) {
    const c = perFace ? diffuse[k] : undefined;
    faces.push(face.first, face.last, c ? slotOf(c) : -2);
  }
  const args = [mesh.attributes.position.array, mesh.index.array, faces, shape ? slotOf(shape) : -1];
  return { args, colours };
}

/** partsOf: the mesh's parts by colour, the triangle loop in mesh.rs (op 1) when the module is in use, else partsOfTs. */
export function partsOf(mesh: OcctMesh, name: string, view: View | null, diffuse: Rgb[], o: Obj): MeshPart[] {
  const { args, colours } = partsArgs(mesh, view, diffuse);
  const routed = wasm.call(1, args);
  if (routed === NO_WASM) return partsOfTs(mesh, name, view, diffuse, o);
  const opacity = view?.transparency && view.transparency > 0 ? Math.max(0, Math.min(1, 1 - view.transparency / 100)) : undefined;
  return (routed as { slot: number; xyz: Float64Array; starts: Uint32Array }[]).map((p) => {
    return {
      name,
      xyz: p.xyz,
      starts: p.starts,
      ...(p.slot >= 0 ? { color: colours[p.slot] } : {}),
      ...(opacity !== undefined ? { opacity } : {}),
      extras: extrasOf(o),
    } as MeshPart;
  });
}

/** The FreeCAD set every part of an object carries (its type, name and IfcType when it has one). */
function extrasOf(o: Obj): MeshPart["extras"] {
  return { sets: { FreeCAD: [{ name: "Type", kind: "text", value: o.type }, { name: "Name", kind: "text", value: o.name }, ...(o.ifcType ? [{ name: "IfcType", kind: "text" as const, value: o.ifcType }] : [])] } };
}

/** partsOf's TypeScript body (the fallback when the module is not in use). */
export function partsOfTs(mesh: OcctMesh, name: string, view: View | null, diffuse: Rgb[], o: Obj): MeshPart[] {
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
  // one flat builder a part (its triangles' corners as x, y, z runs), in the order the triangles come
  const parts = new Map<string, { name: string; faces: FacesBuilder; k: Rgb | undefined; extras: MeshPart["extras"] }>();
  for (let t = 0; t < triangles; t++) {
    const [a, b, c] = [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]];
    if (a === b || b === c || a === c || !(a < vertices && b < vertices && c < vertices)) continue;
    const k = colour[t];
    const key = k ? `${k.r},${k.g},${k.b}` : "";
    let part = parts.get(key);
    if (!part) {
      part = {
        name,
        faces: new FacesBuilder(),
        k,
        extras: { sets: { FreeCAD: [{ name: "Type", kind: "text", value: o.type }, { name: "Name", kind: "text", value: o.name }, ...(o.ifcType ? [{ name: "IfcType", kind: "text" as const, value: o.ifcType }] : [])] } },
      };
      parts.set(key, part);
    }
    part.faces.face();
    part.faces.corner(pos[3 * a]!, pos[3 * a + 1]!, pos[3 * a + 2]!);
    part.faces.corner(pos[3 * b]!, pos[3 * b + 1]!, pos[3 * b + 2]!);
    part.faces.corner(pos[3 * c]!, pos[3 * c + 1]!, pos[3 * c + 2]!);
  }
  // the keys in the order flatPart gave them: name, the flat faces, colour, opacity, extras
  return [...parts.values()].map((p) => {
    const f: FlatFaces = p.faces.done();
    return {
      name: p.name,
      xyz: f.xyz,
      starts: f.starts,
      ...(p.k ? { color: p.k } : {}),
      ...(opacity !== undefined ? { opacity } : {}),
      extras: p.extras,
    } as MeshPart;
  });
}
