// The 3D model as Collada (.dae), the XML 3D format SketchUp reads and writes, so a drawing's
// model opens there. It is 1.4.1 unless 1.5.0 is asked for: the same elements in the 2008 namespace.
// Coordinates are written in metres with z up (the file says unit meter="1" and
// up_axis Z_UP), the drawing's millimetres divided by 1000: Blender's importer ignores <unit> unless
// told otherwise and takes metres, and SketchUp reads <unit>, so both bring the model in at its size.
// Each object is one geometry of its positions, shared within the object, with one triangles element
// per piece; a material (lambert, its diffuse colour, and a transparency when the piece is see-through)
// is made per distinct colour and opacity. The layers are
// the top-level nodes of the one visual scene, each holding its objects as instance_geometry nodes,
// and the objects in groups inside a node for each group. Each symbol is a node in library_nodes
// holding its objects as a layer's node does, and each instance a node placing it with instance_node
// through its matrix, as SketchUp writes a component. (Blender 4's importer leaves the nodes inside a
// library node at the instancing node's origin, as it does SketchUp's nested components; Blender
// reads the FBX export's instances right.)
// A piece that shows a texture (its `texture` index into the model's textures, and `uvs` at each corner)
// is written with its picture inside the file as a data: URI in library_images, a TEXCOORD source of
// its corners' (u, v) pairs, and a diffuse texture on its material, so a textured drawing comes back
// textured from read.ts. Edges and normals are left out. It is read back by read.ts.

import type { VwxDocument } from "@rodeo.build/vwx/types";
import type { Model3D, ModelObject, ModelPiece } from "@rodeo.build/vwx/scene3d";
import { joinParts } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const HEADER = '<?xml version="1.0" encoding="utf-8"?>\n';

/**
 * A piece that shows one of the model's textures: `texture` indexes ColladaModel.textures, and `uvs`
 * holds (u, v) at each triangle corner, 6 numbers per triangle, as fractions of the image across and up
 * from its lower left. A piece whose `uvs` do not match its triangles is written untextured.
 */
export interface TexturedPiece extends ModelPiece {
  texture?: number;
  uvs?: Float32Array;
}

/** An image a piece shows: its name and its file's bytes, with the media type they are in. */
export interface ColladaTexture {
  name: string;
  image: Uint8Array;
  mime: "image/png" | "image/jpeg" | "image/gif" | "image/bmp" | "image/webp";
}

/** The model, with the textures its pieces may show. A model with no textures is a Model3D. */
export type ColladaModel = Model3D & { textures?: readonly ColladaTexture[] };

/** The bytes as base64 text, in chunks, so a large picture does not overflow the stack. */
function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** The Collada versions exportCollada writes, oldest first. */
export const COLLADA_VERSIONS = ["1.4.1", "1.5.0"] as const;
export type ColladaVersion = (typeof COLLADA_VERSIONS)[number];
/** The version written when none is asked for. */
export const COLLADA_DEFAULT: ColladaVersion = "1.4.1";

/** Each version's namespace: Collada 1.5 moved to the 2008 schema. */
const NAMESPACE: Record<ColladaVersion, string> = {
  "1.4.1": "http://www.collada.org/2005/11/COLLADASchema",
  "1.5.0": "http://www.collada.org/2008/03/COLLADASchema",
};

/** A group's node while it is filled: the object nodes and groups in it, in order. */
interface GroupNode {
  name: string;
  nodes: (string | GroupNode)[];
}

/** A number as Collada text, rounded to a billionth of a metre (a millionth of a millimetre), so equal positions compare equal. */
function fmt(v: number): string {
  return Number.isFinite(v) ? String(Number(v.toFixed(9))) : "0";
}

/** "#rrggbb" as three 0..1 channels; grey when it does not read. */
function rgbOf(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  if (!Number.isFinite(n)) return [0.8, 0.8, 0.8];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Text or an attribute value with the markup characters escaped and the characters XML cannot hold dropped. */
function esc(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * A name as the 1.4.1 schema's `name` attribute takes it: an XML NCName, so no spaces or other symbols, and no digit
 * first. Other characters become "_" (ASCII letters, digits, ".", "-" and "_" are kept). A name that changes is
 * also written whole in the node's `extra` (the Rodeo technique's title), so the drawing keeps its own name.
 */
function ncName(name: string): string {
  const s = name.replace(/[^A-Za-z0-9._-]/g, "_");
  return /^[A-Za-z_]/.test(s) ? s : `_${s}`;
}

/** The ` name="…"` of an element, with the NCName form; and the `extra` that keeps a changed name, placed last in the element. */
function nameOf(name: string): { attr: string; extra: string } {
  const attr = ` name="${esc(ncName(name))}"`;
  const extra = ncName(name) === name ? "" : `<extra><technique profile="Rodeo"><title>${esc(name)}</title></technique></extra>`;
  return { attr, extra };
}

/** The media type of a picture Collada can carry, from its first bytes (null for another kind). */
function mimeOf(b: Uint8Array): ColladaTexture["mime"] | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return "image/webp";
  return null;
}

/**
 * The model with the drawing's textures its pieces show (modelOf gives a piece the drawing's texture index): each
 * texture with a picture Collada can carry once, and the pieces' indices turned into places in that list. A piece
 * whose texture has no such picture goes untextured, in its colour.
 */
export function colladaModelOf(model: Model3D, doc: VwxDocument): ColladaModel {
  const images = new Map(doc.resources().filter((r) => r.kind === "texture" && r.image).map((r) => [r.index, r] as const));
  const textures: ColladaTexture[] = [];
  const at = new Map<number, number | null>();
  const placeOf = (index: number): number | null => {
    if (at.has(index)) return at.get(index)!;
    const r = images.get(index);
    const mime = r?.image ? mimeOf(r.image) : null;
    at.set(index, r?.image && mime ? textures.push({ name: r.name, image: r.image, mime }) - 1 : null);
    return at.get(index)!;
  };
  const pieces = (list: readonly ModelPiece[]): ModelPiece[] =>
    list.map((p) => {
      if (p.texture === undefined) return p;
      const { texture, uvs, ...plain } = p;
      const k = placeOf(texture);
      return k === null || !uvs ? plain : { ...plain, texture: k, uvs };
    });
  const objects = (list: readonly ModelObject[]): ModelObject[] => list.map((o) => ({ ...o, pieces: pieces(o.pieces) }));
  const out: ColladaModel = {
    ...model,
    layers: model.layers.map((l) => ({ ...l, objects: objects(l.objects) })),
    ...(model.symbols ? { symbols: model.symbols.map((x) => ({ ...x, objects: objects(x.objects) })) } : {}),
  };
  return textures.length ? { ...out, textures } : out;
}

/**
 * The model as a Collada 1.4.1 document: the effects and materials, one per distinct colour and
 * opacity; a geometry per object; a library node per symbol; and the visual scene, one node per layer
 * holding a node per object. `now` dates the file's asset; `version` picks the Collada version.
 */
export function exportCollada(model: ColladaModel, now = new Date(), version: ColladaVersion = COLLADA_DEFAULT): string {
  return exportColladaParts(model, now, version).join("");
}

/**
 * The Collada document in pieces, which join to the text exportCollada gives. collada.wasm (rust/src/write.rs) writes it
 * when the program has loaded the module, else colladaPartsTs does, the same text.
 */
export function exportColladaParts(model: ColladaModel, now = new Date(), version: ColladaVersion = COLLADA_DEFAULT): string[] {
  if (!COLLADA_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write COLLADA ${version} (it writes ${COLLADA_VERSIONS.join(", ")})`);
  const text = wasm.call(4, { layers: model.layers, symbols: model.symbols ?? null, textures: model.textures ?? null, now: now.getTime(), version });
  return text === NO_WASM ? colladaPartsTs(model, now, version) : [text as string];
}

/** The Collada document in pieces, written in TypeScript: the reference that collada.wasm gives the same text as. */
export function colladaPartsTs(model: ColladaModel, now: Date, version: ColladaVersion): string[] {
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const images: string[] = [];
  const effects: string[] = [];
  const materials: string[] = [];
  const geometries: string[] = [];
  const layerNodes: string[] = [];
  const textures = model.textures ?? [];
  // the library_images id of each texture a piece shows, made the first time one does
  const imageOf = new Map<number, string>();
  const imageId = (t: number): string | undefined => {
    if (!Number.isInteger(t) || t < 0 || t >= textures.length) return undefined;
    const known = imageOf.get(t);
    if (known !== undefined) return known;
    const tex = textures[t];
    const id = `img${imageOf.size + 1}`;
    imageOf.set(t, id);
    images.push(`<image id="${id}" name="${esc(ncName(tex.name))}"><init_from>data:${tex.mime};base64,${base64(tex.image)}</init_from></image>`);
    return id;
  };
  // material number by "colour/opacity", or by texture and opacity when it shows an image
  const made = new Map<string, number>();
  const material = (hex: string, opacity: number, image?: string): number => {
    const key = image !== undefined ? `image ${image}/${fmt(opacity)}` : `${hex.toLowerCase().slice(0, 7)}/${fmt(opacity)}`;
    const known = made.get(key);
    if (known !== undefined) return known;
    const k = made.size + 1;
    made.set(key, k);
    const [r, g, b] = rgbOf(hex);
    const see =
      opacity < 1
        ? `<transparent opaque="A_ONE"><color>1 1 1 ${fmt(opacity)}</color></transparent><transparency><float>1</float></transparency>`
        : "";
    // a textured material samples its image through a surface and a sampler2D, which the reader follows
    const sampler =
      image !== undefined
        ? `<newparam sid="fx${k}-surface"><surface type="2D"><init_from>${image}</init_from></surface></newparam>` +
          `<newparam sid="fx${k}-sampler"><sampler2D><source>fx${k}-surface</source></sampler2D></newparam>`
        : "";
    const diffuse =
      image !== undefined
        ? `<diffuse><texture texture="fx${k}-sampler" texcoord="CHANNEL1"/></diffuse>`
        : `<diffuse><color>${fmt(r)} ${fmt(g)} ${fmt(b)} 1</color></diffuse>`;
    effects.push(`<effect id="fx${k}"><profile_COMMON>${sampler}<technique sid="common"><lambert>${diffuse}${see}</lambert></technique></profile_COMMON></effect>`);
    // a material's name is an XML name (the schema's NCName: no spaces, no '#'), so it is built from the colour or image
    const label =
      image !== undefined
        ? `texture_${image}`
        : `colour_${hex.toLowerCase().slice(1, 7)}${opacity < 1 ? `_${Math.round(opacity * 100)}` : ""}`;
    materials.push(`<material id="mat${k}" name="${label}"><instance_effect url="#fx${k}"/></material>`);
    return k;
  };

  let geometryCount = 0;
  let nodeCount = 0;
  // an object's node: its geometry placed, or the symbol it places through its matrix; "" when it has no faces
  const objectNode = (obj: ModelObject): string => {
    if (obj.instance) {
      const m = obj.instance.matrix;
      // the axes' images as columns, the offset in metres
      const rows = [0, 1, 2].map((r) => `${fmt(m[r])} ${fmt(m[3 + r])} ${fmt(m[6 + r])} ${fmt(m[9 + r] / 1000)}`);
      return (
        `<node id="node${++nodeCount}"${nameOf(obj.name).attr}><matrix sid="transform">${rows.join(" ")} 0 0 0 1</matrix>` +
        `<instance_node url="#symbol${obj.instance.symbol + 1}"/>${nameOf(obj.name).extra}</node>`
      );
    }
    const pieces = obj.pieces.filter((p) => p.triangles.length >= 9);
    if (!pieces.length) return "";
    const gid = ++geometryCount;
    // the object's distinct positions, each once, and the triangles of each piece as their indices; a
    // textured piece's corners are index pairs, a position and a (u, v) pair, which the uvs make distinct
    const index = new Map<string, number>();
    const coords: string[] = [];
    const uvIndex = new Map<string, number>();
    const uvCoords: string[] = [];
    const bindings: string[] = [];
    const bound = new Set<number>();
    const triangles: string[] = [];
    for (const piece of pieces) {
      const tp = piece as TexturedPiece;
      const t = piece.triangles;
      // uvs of a piece whose image is in the model, and that has two per triangle corner
      const image = tp.uvs !== undefined && tp.uvs.length === (t.length / 9) * 6 ? imageId(tp.texture ?? -1) : undefined;
      const uvs = image !== undefined ? tp.uvs : undefined;
      const k = material(piece.color, piece.opacity, image);
      const symbol = `M${k}`;
      if (!bound.has(k)) {
        bound.add(k);
        bindings.push(
          image !== undefined
            ? `<instance_material symbol="${symbol}" target="#mat${k}"><bind_vertex_input semantic="CHANNEL1" input_semantic="TEXCOORD" input_set="0"/></instance_material>`
            : `<instance_material symbol="${symbol}" target="#mat${k}"/>`,
        );
      }
      const corners: number[] = [];
      for (let i = 0; i + 2 < t.length; i += 3) {
        // millimetres to metres
        const key = `${fmt(t[i] / 1000)} ${fmt(t[i + 1] / 1000)} ${fmt(t[i + 2] / 1000)}`;
        let at = index.get(key);
        if (at === undefined) {
          at = index.size;
          index.set(key, at);
          coords.push(key);
        }
        corners.push(at);
        if (uvs) {
          const j = (i / 3) * 2;
          const uv = `${fmt(uvs[j])} ${fmt(uvs[j + 1])}`;
          let ut = uvIndex.get(uv);
          if (ut === undefined) {
            ut = uvIndex.size;
            uvIndex.set(uv, ut);
            uvCoords.push(uv);
          }
          corners.push(ut);
        }
      }
      const count = Math.floor(t.length / 9);
      triangles.push(
        uvs !== undefined
          ? `<triangles material="${symbol}" count="${count}">` +
              `<input semantic="VERTEX" source="#geom${gid}-vertices" offset="0"/>` +
              `<input semantic="TEXCOORD" source="#geom${gid}-uvs" offset="1" set="0"/><p>${corners.join(" ")}</p></triangles>`
          : `<triangles material="${symbol}" count="${count}">` +
              `<input semantic="VERTEX" source="#geom${gid}-vertices" offset="0"/><p>${corners.join(" ")}</p></triangles>`,
      );
    }
    const n = index.size;
    const m = uvIndex.size;
    // the TEXCOORD source, when some piece is textured: its (u, v) pairs, S and T
    const uvSource =
      m > 0
        ? `<source id="geom${gid}-uvs"><float_array id="geom${gid}-uvs-array" count="${2 * m}">${uvCoords.join(" ")}</float_array>` +
          `<technique_common><accessor source="#geom${gid}-uvs-array" count="${m}" stride="2">` +
          `<param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>`
        : "";
    geometries.push(
      `<geometry id="geom${gid}"${nameOf(obj.name).attr}><mesh>` +
        `<source id="geom${gid}-positions"><float_array id="geom${gid}-positions-array" count="${3 * n}">${coords.join(" ")}</float_array>` +
        `<technique_common><accessor source="#geom${gid}-positions-array" count="${n}" stride="3">` +
        `<param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>` +
        uvSource +
        `<vertices id="geom${gid}-vertices"><input semantic="POSITION" source="#geom${gid}-positions"/></vertices>` +
        `${triangles.join("")}</mesh>${nameOf(obj.name).extra}</geometry>`,
    );
    return (
      `<node id="node${++nodeCount}"${nameOf(obj.name).attr}><instance_geometry url="#geom${gid}"><bind_material><technique_common>` +
      `${bindings.join("")}</technique_common></bind_material></instance_geometry>${nameOf(obj.name).extra}</node>`
    );
  };
  // objects, and the groups holding some, in their order, as the nodes inside a layer's or symbol's
  const nodesOf = (objects: readonly ModelObject[]): string => {
    const root: GroupNode = { name: "", nodes: [] };
    const groupNodes = new Map<string, GroupNode>();
    for (const obj of objects) {
      const node = objectNode(obj);
      if (!node) continue;
      let into = root;
      for (const g of obj.groups ?? []) {
        let group = groupNodes.get(g.id);
        if (!group) {
          group = { name: g.name, nodes: [] };
          groupNodes.set(g.id, group);
          into.nodes.push(group);
        }
        into = group;
      }
      into.nodes.push(node);
    }
    const inside = (g: GroupNode): string =>
      g.nodes.map((n) => (typeof n === "string" ? n : `<node id="node${++nodeCount}"${nameOf(n.name).attr}>${inside(n)}${nameOf(n.name).extra}</node>`)).join("");
    return inside(root);
  };
  const symbolNodes = (model.symbols ?? []).map((sym, k) => `<node id="symbol${k + 1}"${nameOf(sym.name).attr}>${nodesOf(sym.objects)}${nameOf(sym.name).extra}</node>`);
  model.layers.forEach((layer, li) => {
    layerNodes.push(`<node id="layer${li + 1}"${nameOf(layer.name).attr}>${nodesOf(layer.objects)}${nameOf(layer.name).extra}</node>`);
  });

  return joinParts([
    `${HEADER}<COLLADA xmlns="${NAMESPACE[version]}" version="${version}">\n`,
    `<asset><contributor><authoring_tool>Rodeo</authoring_tool></contributor><created>${stamp}</created><modified>${stamp}</modified>` +
      `<unit meter="1" name="meter"/><up_axis>Z_UP</up_axis></asset>\n`,
    ...(images.length ? [`<library_images>`, ...images, `</library_images>\n`] : []),
    `<library_effects>`,
    ...effects,
    `</library_effects>\n`,
    `<library_materials>`,
    ...materials,
    `</library_materials>\n`,
    `<library_geometries>`,
    ...geometries,
    `</library_geometries>\n`,
    ...(symbolNodes.length ? [`<library_nodes>`, ...symbolNodes, `</library_nodes>\n`] : []),
    `<library_visual_scenes><visual_scene id="Scene" name="Scene">`,
    ...layerNodes,
    `</visual_scene></library_visual_scenes>\n`,
    `<scene><instance_visual_scene url="#Scene"/></scene>\n`,
    `</COLLADA>\n`,
  ], "");
}
