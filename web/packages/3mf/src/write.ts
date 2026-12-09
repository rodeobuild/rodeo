// 3MF, the 3D Manufacturing Format slicers and printers read, as the drawing's 3D model writes it: an OPC zip
// package holding one model part, 3D/3dmodel.model, in millimetres (unit="millimeter"; 3MF is z up, as the
// drawing is, so no axis changes). Each object of the model is one mesh object, its triangles naming a base
// material for their colour (basematerials, with an alpha byte where a colour is see-through). A piece that
// places a PNG or JPEG texture names a texture group of the materials extension instead, each triangle's corners
// taking their (u, v) from its tex2coord list, as the spec's texture coordinates (lower left, v up). A symbol
// definition is an object of components placing its members, and a symbol instance a build item with its
// transform. Each top-level object is a build item, its part number the name of its layer, which readers take
// as the group. Vertices are shared within an object where their positions are exactly the same, and triangles
// squashed to a line or a point are left out, as in PLY. Layers, names and opacity survive; the 3MF core has
// no layers of its own, so the layer's name stands in for them.

import { NO_WASM } from "@rodeo.build/format";
import type { Model3D, ModelObject, ModelPiece, ModelSymbol } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import { wasm } from "./wasm.ts";

const NS_CORE = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const NS_MATERIAL = "http://schemas.microsoft.com/3dmanufacturing/material/2015/02";
const RELS_TYPE = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel";
const TEXTURE_TYPE = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dtexture";
const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
  "</Types>";
const RELS =
  '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  `<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="${RELS_TYPE}"/>` +
  "</Relationships>";

/** The base materials group every colour is a base of: one group for the whole file, so its id is fixed. */
const BASES_ID = 1;

/** The image a texture is written as: its bytes, its type in the package, and its ids and coordinates as the file takes them. */
interface TextureUse {
  /** the image's file extension in the package and its content type */
  ext: "png" | "jpeg";
  bytes: Uint8Array;
  /** the texture2d resource and the texture2dgroup on it */
  texId: number;
  groupId: number;
  /** the package path the texture2d names */
  path: string;
  /** each distinct (u, v) pair's index in `coords`, and the pairs in order */
  index: Map<string, number>;
  coords: [number, number][];
}

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

/** Text for an XML attribute: the characters that would end or confuse it are written as entities. */
function attrText(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ENTITY[c] ?? c);
}

/**
 * A number as XML text. Nine significant digits read back to the same float32 a mesh holds, so a coordinate
 * comes back as it was written; a value that is nothing but rounding noise is 0 (no exponent is written).
 */
function num(v: number): string {
  return Math.abs(v) < 1e-6 ? "0" : String(Number(v.toPrecision(9)));
}

/** A "#rrggbb" colour and an opacity as the base material's displaycolor: #RRGGBB, with an AA byte below full. */
function displayColour(css: string, opacity: number): string {
  const hex = /^#([0-9a-f]{6})/i.exec(css)?.[1].toUpperCase() ?? "000000";
  return opacity < 1 ? `#${hex}${Math.round(Math.max(0, opacity) * 255).toString(16).toUpperCase().padStart(2, "0")}` : `#${hex}`;
}

/** A PNG or JPEG's package extension from its first bytes, or null (a 3MF texture is one of the two). */
function imageExt(b: Uint8Array): "png" | "jpeg" | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  return null;
}

/** True when triangle `i` of `t` is squashed to a line or a point (its normal has no length). */
function squashed(t: Float32Array, i: number): boolean {
  const ux = t[i + 3] - t[i];
  const uy = t[i + 4] - t[i + 1];
  const uz = t[i + 5] - t[i + 2];
  const vx = t[i + 6] - t[i];
  const vy = t[i + 7] - t[i + 1];
  const vz = t[i + 8] - t[i + 2];
  return !(Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-9);
}

/**
 * The 3MF package (a zip) of the model: 3mf.wasm writes it when the program has loaded the module, else export3mfTs
 * does, the same bytes. `textures` gives the bytes of each drawing texture (its resource index).
 */
export function export3mf(model: Model3D, textures?: (index: number) => Uint8Array | undefined): Uint8Array {
  const out = wasm.call(1, input3mf(model, textures));
  return out === NO_WASM ? export3mfTs(model, textures) : (out as Uint8Array);
}

/**
 * What the module takes for a model: the model, the bytes of each texture a piece shows as [index, bytes], and the
 * MS-DOS time and date of the zip's headers, which zipFiles takes from the clock too.
 */
export function input3mf(model: Model3D, textures?: (index: number) => Uint8Array | undefined) {
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  return { model, textures: texturesOf(model, textures), time, date };
}

/** The bytes of each texture a piece of the model names, by its index. */
function texturesOf(model: Model3D, textures?: (index: number) => Uint8Array | undefined): [number, Uint8Array][] {
  const out: [number, Uint8Array][] = [];
  if (!textures) return out;
  const seen = new Set<number>();
  const visit = (objects: readonly ModelObject[]): void => {
    for (const o of objects) {
      for (const p of o.pieces) {
        if (p.texture === undefined || seen.has(p.texture)) continue;
        seen.add(p.texture);
        const bytes = textures(p.texture);
        if (bytes) out.push([p.texture, bytes]);
      }
    }
  };
  for (const l of model.layers) visit(l.objects);
  for (const s of model.symbols ?? []) visit(s.objects);
  return out;
}

/**
 * The 3MF package of the model, in millimetres: see the file's comment, written in TypeScript (the reference that
 * 3mf.wasm's operation 1 gives the same bytes to). `textures` gives the bytes of each drawing texture (its resource
 * index); a texture that is not a PNG or JPEG, or is not given, leaves its pieces to their colour. Empty objects are
 * left out.
 */
export function export3mfTs(model: Model3D, textures?: (index: number) => Uint8Array | undefined): Uint8Array {
  // the colours of the file's base materials, by their displaycolor
  const bases: string[] = [];
  const baseOf = new Map<string, number>();
  const baseIndex = (colour: string): number => {
    let at = baseOf.get(colour);
    if (at === undefined) {
      at = bases.length;
      bases.push(colour);
      baseOf.set(colour, at);
    }
    return at;
  };
  // the textures the file places, by the drawing's texture index, each with its texture group
  const images = new Map<number, TextureUse>();
  const imageOf = (piece: ModelPiece): TextureUse | undefined => {
    if (piece.texture === undefined || !piece.uvs || piece.uvs.length * 9 !== piece.triangles.length * 6) return undefined;
    const made = images.get(piece.texture);
    if (made) return made;
    const bytes = textures?.(piece.texture);
    const ext = bytes ? imageExt(bytes) : null;
    if (!bytes || !ext) return undefined;
    const use: TextureUse = {
      ext,
      bytes,
      texId: 0,
      groupId: 0,
      path: `/3D/Textures/t${images.size}.${ext === "png" ? "png" : "jpeg"}`,
      index: new Map(),
      coords: [],
    };
    images.set(piece.texture, use);
    return use;
  };
  // every resource and build item, in the order the file holds them; a resource names only earlier ones
  const resources: string[] = [];
  const items: string[] = [];
  let nextId = BASES_ID + 1;
  const takeId = (): number => nextId++;

  /** An object's mesh as a resource, or null when it has no triangles to write. */
  const meshObject = (o: ModelObject): number | null => {
    const verts: string[] = [];
    const tris: string[] = [];
    const index = new Map<string, number>();
    for (const piece of o.pieces) {
      const t = piece.triangles;
      const use = imageOf(piece);
      if (use && use.texId === 0) {
        use.texId = takeId();
        use.groupId = takeId();
      }
      const base = use ? 0 : baseIndex(displayColour(piece.color, piece.opacity));
      const vertex = (i: number): number => {
        const key = `${t[i]},${t[i + 1]},${t[i + 2]}`;
        let v = index.get(key);
        if (v === undefined) {
          v = verts.length;
          index.set(key, v);
          verts.push(`<vertex x="${num(t[i])}" y="${num(t[i + 1])}" z="${num(t[i + 2])}"/>`);
        }
        return v;
      };
      // the (u, v) of a triangle's corner, as an index into the texture group's list
      const coord = (uv: ArrayLike<number>, j: number): number => {
        const u = Number(num(uv[j]));
        const v = Number(num(uv[j + 1]));
        const key = `${u},${v}`;
        let at = use!.index.get(key);
        if (at === undefined) {
          at = use!.coords.length;
          use!.index.set(key, at);
          use!.coords.push([u, v]);
        }
        return at;
      };
      for (let i = 0; i + 9 <= t.length; i += 9) {
        if (squashed(t, i)) continue;
        const a = vertex(i);
        const b = vertex(i + 3);
        const c = vertex(i + 6);
        if (use) {
          const j = (i / 9) * 6;
          const uv = piece.uvs!;
          tris.push(`<triangle v1="${a}" v2="${b}" v3="${c}" pid="${use.groupId}" p1="${coord(uv, j)}" p2="${coord(uv, j + 2)}" p3="${coord(uv, j + 4)}"/>`);
        } else {
          tris.push(`<triangle v1="${a}" v2="${b}" v3="${c}" pid="${BASES_ID}" p1="${base}"/>`);
        }
      }
    }
    if (tris.length === 0) return null;
    const id = takeId();
    resources.push(`<object id="${id}" type="model" name="${attrText(o.name)}"><mesh><vertices>${verts.join("")}</vertices><triangles>${tris.join("")}</triangles></mesh></object>`);
    return id;
  };

  // the symbol definitions, each once, in their order: a symbol's object holds components placing its members
  const symbolIds: (number | null)[] = [];
  const writeSymbol = (sym: ModelSymbol): number | null => {
    const comps: string[] = [];
    for (const m of sym.objects) {
      if (m.instance) {
        const target = symbolIds[m.instance.symbol];
        if (target !== null && target !== undefined) comps.push(`<component objectid="${target}" transform="${matrixText(m.instance.matrix)}"/>`);
      } else {
        const id = meshObject(m);
        if (id !== null) comps.push(`<component objectid="${id}"/>`);
      }
    }
    if (comps.length === 0) return null;
    const id = takeId();
    resources.push(`<object id="${id}" type="model" name="${attrText(sym.name)}"><components>${comps.join("")}</components></object>`);
    return id;
  };
  for (const sym of model.symbols ?? []) symbolIds.push(writeSymbol(sym));

  for (const layer of model.layers) {
    const part = attrText(layer.name || "Layer");
    for (const o of layer.objects) {
      if (o.instance) {
        const target = symbolIds[o.instance.symbol];
        if (target !== null && target !== undefined) items.push(`<item objectid="${target}" transform="${matrixText(o.instance.matrix)}" partnumber="${part}"/>`);
      } else {
        const id = meshObject(o);
        if (id !== null) items.push(`<item objectid="${id}" partnumber="${part}"/>`);
      }
    }
  }

  // the textures: each image as a texture2d in the package, and its group of coordinates
  const textureRes: string[] = [];
  const parts: [string, Uint8Array][] = [];
  const contentTypes = new Set<string>();
  // a texture is related to the model part by a relationship of the texture type, as the materials spec requires
  const textureRels: string[] = [];
  for (const use of images.values()) {
    if (use.texId === 0) continue;
    textureRels.push(`<Relationship Target="${use.path}" Id="rel${textureRels.length + 1}" Type="${TEXTURE_TYPE}"/>`);
    textureRes.push(
      `<m:texture2d id="${use.texId}" path="${use.path}" contenttype="image/${use.ext}" tilestyleu="wrap" tilestylev="wrap"/>`,
      `<m:texture2dgroup id="${use.groupId}" texid="${use.texId}">${use.coords.map(([u, v]) => `<m:tex2coord u="${num(u)}" v="${num(v)}"/>`).join("")}</m:texture2dgroup>`,
    );
    parts.push([use.path.slice(1), use.bytes]);
    contentTypes.add(use.ext);
  }
  const baseGroup = bases.length
    ? `<basematerials id="${BASES_ID}">${bases.map((c) => `<base name="${c}" displaycolor="${c}"/>`).join("")}</basematerials>`
    : "";
  const textured = textureRes.length > 0;
  const model3d =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<model unit="millimeter" xmlns="${NS_CORE}"${textured ? ` xmlns:m="${NS_MATERIAL}" requiredextensions="m"` : ""}>` +
    '<metadata name="Application">Rodeo</metadata>' +
    `<resources>${baseGroup}${textureRes.join("")}${resources.join("")}</resources>` +
    `<build>${items.join("")}</build>` +
    "</model>";
  const types = [...contentTypes].map((ext) => `<Default Extension="${ext === "png" ? "png" : "jpeg"}" ContentType="image/${ext}"/>`).join("");
  const enc = new TextEncoder();
  const contentXml = CONTENT_TYPES.replace("</Types>", `${types}</Types>`);
  const modelRels =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    `${textureRels.join("")}</Relationships>`;
  return zipFiles(
    [
      ["[Content_Types].xml", enc.encode(contentXml)],
      ["_rels/.rels", enc.encode(RELS)],
      ["3D/3dmodel.model", enc.encode(model3d)],
      ...(textured ? [["3D/_rels/3dmodel.model.rels", enc.encode(modelRels)] as [string, Uint8Array]] : []),
      ...parts,
    ],
  );
}

/** A placement's 12 numbers as a transform attribute (the images of the axes, then the origin). */
function matrixText(m: readonly number[]): string {
  return m.map((v) => num(v)).join(" ");
}
