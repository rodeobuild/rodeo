// AMF, the additive manufacturing format, the reading side (no DOM). parseAmf reads an .amf XML file, or a zip
// holding one .amf (the compressed form): each object's meshes, its volumes' triangles coloured by the most
// specific colour the file gives (the triangle's, the vertex's averaged, the volume's, its material's, then the
// object's). The root's unit (millimetre, inch, foot, metre or micron) sets the frame, and z is up. A
// constellation places copies of objects, each by a move and three rotations in degrees (about x, then y, then z);
// an object that a constellation places is not also printed on its own. Curved triangles are read flat and counted;
// textures are not read. Names are the standard's as recalled (ISO/ASTM 52915 is paid), so each is checked on the
// files the open tools write.

import type { MeshModel, MeshPart } from "@rodeo.build/format";
import { child, childrenNamed, parseXml, unzip, type XmlNode } from "@rodeo.build/codecs";
import { flatPart, type MeshPartDraft } from "@rodeo.build/format";

/** The millimetres in each unit the root's `unit` attribute names (millimeter when it names none). */
const UNIT_MM: Readonly<Record<string, number>> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, feet: 304.8, foot: 304.8, meter: 1000 };
/** How many constellations deep a placed copy may nest before it is left out. */
const MAX_DEPTH = 16;

/** A colour as the file gives it (0..1 channels; alpha 1 when it gives none). */
interface Rgb {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** A triangle: its three vertex indices and its own colour, when the file gives one. */
interface Tri {
  v: [number, number, number];
  colour?: Rgb;
}

/** A volume: its name, its material, its colour and its triangles. */
interface Volume {
  name?: string;
  material?: string;
  colour?: Rgb;
  tris: Tri[];
}

/** An object: its name, its colour, its vertex positions (x, y, z flat) and the colour of each vertex where given. */
interface Obj {
  id: string;
  name?: string;
  colour?: Rgb;
  xyz: Float64Array;
  vertexColour: (Rgb | undefined)[] | null;
  volumes: Volume[];
}

/** One instance of a constellation: the object it places, its move and its rotations (degrees, about x, y and z). */
interface Instance {
  objectId: string;
  move: [number, number, number];
  turn: [number, number, number];
}

/** A material: its name and colour. */
interface Material {
  name?: string;
  colour?: Rgb;
}

// ---- matrices (column vectors, row-major, as the VRML reader has them) ----

function mul(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = s;
    }
  return out;
}

const I4 = (): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A rotation of `degrees` about the x, y or z axis. */
function axisTurn(axis: "x" | "y" | "z", degrees: number): number[] {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  if (axis === "x") return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1];
  if (axis === "y") return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** The placement of an instance: its rotations about x, then y, then z, then its move. */
function placement(inst: Instance): number[] {
  let m = I4();
  m = mul(m, [1, 0, 0, inst.move[0], 0, 1, 0, inst.move[1], 0, 0, 1, inst.move[2], 0, 0, 0, 1]);
  m = mul(m, axisTurn("z", inst.turn[2]));
  m = mul(m, axisTurn("y", inst.turn[1]));
  m = mul(m, axisTurn("x", inst.turn[0]));
  return m;
}

// ---- reading the XML ----

/** The text of a named child element as a number, or undefined when it is absent or not a number. */
function numberOf(el: XmlNode | undefined, name: string): number | undefined {
  const t = child(el, name)?.text.trim();
  if (t === undefined || t === "") return undefined;
  const v = Number(t);
  return Number.isFinite(v) ? v : undefined;
}

/** A colour element (r, g, b and an optional a), or undefined when it is absent or lacks r, g or b. */
function colourOf(el: XmlNode | undefined): Rgb | undefined {
  if (!el) return undefined;
  const r = numberOf(el, "r");
  const g = numberOf(el, "g");
  const b = numberOf(el, "b");
  if (r === undefined || g === undefined || b === undefined) return undefined;
  return { r, g, b, a: numberOf(el, "a") ?? 1 };
}

/** The value of an element's `metadata` with type "name", trimmed, or undefined. */
function nameOf(el: XmlNode): string | undefined {
  const m = childrenNamed(el, "metadata").find((x) => x.attrs.type === "name");
  const t = m?.text.trim();
  return t ? t : undefined;
}

function readVolume(el: XmlNode, counts: { curved: number; textured: number }): Volume {
  const tris: Tri[] = [];
  for (const t of childrenNamed(el, "triangle")) {
    const v: [number, number, number] = [Number(child(t, "v1")?.text), Number(child(t, "v2")?.text), Number(child(t, "v3")?.text)];
    if (childrenNamed(t, "edge").length) counts.curved++;
    if (childrenNamed(t, "texmap").length) counts.textured++;
    const colour = colourOf(child(t, "color"));
    tris.push(colour ? { v, colour } : { v });
  }
  const name = nameOf(el);
  const material = el.attrs.materialid;
  const colour = colourOf(child(el, "color"));
  return {
    ...(name !== undefined ? { name } : {}),
    ...(material !== undefined ? { material } : {}),
    ...(colour ? { colour } : {}),
    tris,
  };
}

function readObject(el: XmlNode, index: number, counts: { curved: number; textured: number }): Obj {
  const id = el.attrs.id ?? String(index);
  const mesh = child(el, "mesh");
  const verts = childrenNamed(child(mesh, "vertices"), "vertex");
  const xyz = new Float64Array(3 * verts.length);
  const vcol: (Rgb | undefined)[] = [];
  verts.forEach((v, i) => {
    const c = child(v, "coordinates");
    xyz[3 * i] = numberOf(c, "x") ?? NaN;
    xyz[3 * i + 1] = numberOf(c, "y") ?? NaN;
    xyz[3 * i + 2] = numberOf(c, "z") ?? NaN;
    vcol.push(colourOf(child(v, "color")));
  });
  const name = nameOf(el);
  const colour = colourOf(child(el, "color"));
  const volumes = childrenNamed(mesh, "volume").map((v) => readVolume(v, counts));
  return {
    id,
    ...(name !== undefined ? { name } : {}),
    ...(colour ? { colour } : {}),
    xyz,
    vertexColour: vcol.some((c) => c !== undefined) ? vcol : null,
    volumes,
  };
}

/** A mean colour of the given vertices' colours, or undefined when none of them has one. */
function meanOf(cols: (Rgb | undefined)[] | null, idx: number[]): Rgb | undefined {
  if (!cols) return undefined;
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let n = 0;
  for (const i of idx) {
    const c = cols[i];
    if (!c) continue;
    r += c.r;
    g += c.g;
    b += c.b;
    a += c.a;
    n++;
  }
  return n ? { r: r / n, g: g / n, b: b / n, a: a / n } : undefined;
}

/**
 * An AMF file's meshes as parts: its objects, each volume's triangles coloured, and its constellations' placed
 * copies, in millimetres or the root's unit with z up. Throws an Error saying why a file is refused: not an AMF
 * file or zip, not XML, or no meshes in it.
 */
export function parseAmf(bytes: Uint8Array): MeshModel {
  let text: string;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let files: Map<string, () => Uint8Array>;
    try {
      files = unzip(bytes);
    } catch {
      throw new Error("it isn't an AMF file (a zip that will not open)");
    }
    const name = [...files.keys()].find((n) => n.toLowerCase().endsWith(".amf"));
    if (!name) throw new Error("no AMF file in this zip");
    text = new TextDecoder("utf-8").decode(files.get(name)!());
  } else {
    text = new TextDecoder("utf-8").decode(bytes);
  }
  let root: XmlNode;
  try {
    root = parseXml(text);
  } catch {
    throw new Error("it isn't an AMF file (not XML)");
  }
  if (root.name !== "amf") throw new Error("it isn't an AMF file");

  const warnings: string[] = [];
  const unit = (root.attrs.unit ?? "millimeter").toLowerCase();
  // an own key only: UNIT_MM["constructor"] is Object's constructor, not a unit
  let mm = Object.hasOwn(UNIT_MM, unit) ? UNIT_MM[unit] : undefined;
  if (mm === undefined) {
    warnings.push(`unit ${root.attrs.unit} is not one AMF names; read as millimetres`);
    mm = 1;
  }

  const counts = { curved: 0, textured: 0 };
  const objects = new Map<string, Obj>();
  const objectOrder: Obj[] = [];
  childrenNamed(root, "object").forEach((el, i) => {
    const o = readObject(el, i, counts);
    objects.set(o.id, o);
    objectOrder.push(o);
  });
  const materials = new Map<string, Material>();
  for (const m of childrenNamed(root, "material")) {
    const name = nameOf(m);
    const colour = colourOf(child(m, "color"));
    if (m.attrs.id !== undefined) materials.set(m.attrs.id, { ...(name !== undefined ? { name } : {}), ...(colour ? { colour } : {}) });
  }
  const constellations = new Map<string, Instance[]>();
  for (const c of childrenNamed(root, "constellation")) {
    const insts: Instance[] = childrenNamed(c, "instance").map((i) => ({
      objectId: i.attrs.objectid ?? "",
      move: [numberOf(i, "deltax") ?? 0, numberOf(i, "deltay") ?? 0, numberOf(i, "deltaz") ?? 0],
      turn: [numberOf(i, "rx") ?? 0, numberOf(i, "ry") ?? 0, numberOf(i, "rz") ?? 0],
    }));
    constellations.set(c.attrs.id ?? `constellation ${constellations.size + 1}`, insts);
  }
  // a constellation or an object that another constellation places is not printed on its own
  const placed = new Set<string>();
  for (const insts of constellations.values()) for (const i of insts) placed.add(i.objectId);
  const multi = objectOrder.length > 1;

  const acc = new Map<string, MeshPartDraft & { key: string }>();
  const skipped: Record<string, number> = {};
  const skip = (kind: string): void => {
    skipped[kind] = (skipped[kind] ?? 0) + 1;
  };

  const emitObject = (o: Obj, m: number[]): void => {
    const n = o.xyz.length / 3;
    for (const vol of o.volumes) {
      const groupName = o.name ?? `Object ${o.id}`;
      const partName = vol.name ?? groupName;
      const material = vol.material !== undefined ? materials.get(vol.material)?.colour : undefined;
      for (const t of vol.tris) {
        const [a, b, c] = t.v;
        if (![a, b, c].every((v) => Number.isInteger(v) && v >= 0 && v < n && Number.isFinite(o.xyz[3 * v]))) {
          skip("bad face");
          continue;
        }
        const corners = [a, b, c].map((v) => {
          const x = o.xyz[3 * v];
          const y = o.xyz[3 * v + 1];
          const z = o.xyz[3 * v + 2];
          return [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];
        });
        // the most specific colour: the triangle's, its vertices' mean, the volume's, the material's, the object's
        const colour = t.colour ?? meanOf(o.vertexColour, [a, b, c]) ?? vol.colour ?? material ?? o.colour;
        const face = corners.flat();
        const key = `${multi ? groupName : ""}\u0001${partName}\u0001${colour ? [colour.r, colour.g, colour.b, colour.a].join(",") : "-"}`;
        let part = acc.get(key);
        if (!part) {
          part = {
            key,
            name: partName,
            faces: [],
            ...(multi ? { group: groupName } : {}),
            ...(colour ? { color: { r: colour.r, g: colour.g, b: colour.b } } : {}),
            ...(colour && colour.a < 1 ? { opacity: colour.a } : {}),
          };
          acc.set(key, part);
        }
        part.faces.push(face);
      }
    }
  };

  // the constellations being placed now, outermost first: one that places itself again (directly or through others)
  // is left out, so a loop cannot multiply into 16 levels of copies
  const onPath = new Set<string>();
  const emitRef = (id: string, m: number[], depth: number): void => {
    if (depth > MAX_DEPTH) {
      skip("constellation too deep");
      return;
    }
    const o = objects.get(id);
    if (o) {
      emitObject(o, m);
      return;
    }
    const insts = constellations.get(id);
    if (insts) {
      if (onPath.has(id)) {
        skip("constellation loops");
        return;
      }
      onPath.add(id);
      for (const i of insts) emitRef(i.objectId, mul(m, placement(i)), depth + 1);
      onPath.delete(id);
      return;
    }
    skip("missing object");
  };

  for (const o of objectOrder) if (!placed.has(o.id)) emitObject(o, I4());
  for (const [id, insts] of constellations) if (!placed.has(id)) for (const i of insts) emitRef(i.objectId, placement(i), 1);

  if (counts.curved) warnings.push(`${counts.curved} curved triangles are read as flat ones`);
  if (counts.textured) warnings.push(`textures are not read: ${counts.textured} triangles keep their colour and no texture`);
  const parts: MeshPart[] = [...acc.values()].map(({ key: _key, ...p }) => flatPart(p));
  if (parts.length === 0) throw new Error("no meshes in this AMF file");
  const file: MeshModel = { parts, skipped, frame: { mm, yUp: false } };
  if (warnings.length) file.warnings = warnings;
  return file;
}
