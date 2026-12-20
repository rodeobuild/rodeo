// The 3D model (the meshes the 3D view shows) as OBJ text, or as a zip of the OBJ with its material library and
// pictures when a mesh is textured. OBJ is written y-up in metres, as its readers expect: the drawing's millimetres,
// z-up, become x, z, -y over 1000. Each object is its own named mesh under its layer; colours and opacity carry over
// as vertex colours and materials, textures with their texture coordinates.

import type { Mesh3D, VwxDocument } from "@rodeo.build/vwx/types";
import { layerName, meshName, shadedMeshes } from "@rodeo.build/vwx/meshExport";
import { joinParts } from "@rodeo.build/codecs";
import { zipFiles } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const M_PER_MM = 0.001;

/** "#rrggbb" as three 0..1 channels. */
function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  if (!Number.isFinite(n)) return [0.8, 0.8, 0.8];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const num = (v: number): string => (Math.abs(v) < 5e-10 ? "0" : String(Math.round(v * 1e6) / 1e6));

/** The fields of a mesh the OBJ writer reads. */
export type ObjMesh = Pick<Mesh3D, "objectId" | "layerId" | "triangles" | "color" | "opacity" | "texture" | "uvs">;

/** The names and images the OBJ writer takes from a drawing: the layers' and objects' names, and each texture's image. */
export interface ObjNames {
  layer(id: string): string;
  object(objectId: string): string;
  texture(index: number): { name: string; image: Uint8Array } | undefined;
}

function objNames(doc: VwxDocument): ObjNames {
  const textures = new Map(doc.resources().filter((r) => r.kind === "texture").map((r) => [r.index, r] as const));
  return {
    layer: (id) => layerName(doc, id),
    object: (id) => meshName(doc, id),
    texture: (index) => {
      const r = textures.get(index);
      return r?.image ? { name: r.name, image: r.image } : undefined;
    },
  };
}

/** The file type of a texture image OBJ can show (a material's map_Kd is a PNG or a JPEG). */
function imageExt(b: Uint8Array): "png" | "jpg" | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  return null;
}

/** A mesh's texture when OBJ can show it: a PNG or JPEG image, and texture coordinates for each of its triangles' corners. */
function textureOf(m: ObjMesh, names: ObjNames): { index: number; image: Uint8Array; ext: "png" | "jpg" } | undefined {
  if (!(m.texture > 0) || !m.uvs || m.uvs.length * 3 !== m.triangles.length * 2) return undefined;
  const tex = names.texture(m.texture);
  const ext = tex ? imageExt(tex.image) : null;
  return tex && ext ? { index: m.texture, image: tex.image, ext } : undefined;
}

/** A file name base an OBJ material library line and a zip entry take: spaces, # and backslashes become underscores. */
function fileBase(base: string): string {
  return base.replace(/[\s#\\]+/g, "_") || "model";
}

/** The OBJ text of the meshes, in pieces, with the files it names: see objFiles. */
export interface ObjOutput {
  /** the .obj file's name, from the base name given (or "model.obj") */
  obj: string;
  /** the .obj text in pieces, which join to the file */
  parts: string[];
  /** the files the .obj names, with their bytes: the .mtl library and the textures' images; none when no mesh is textured */
  files: [string, Uint8Array][];
}

/**
 * The OBJ of the meshes: a `g` per layer and an `o` per object, vertices shared within an object, each with its
 * object's colour after the position (the "v x y z r g b" form Blender and MeshLab read). With `base` (the file's
 * name without its extension), a textured mesh is written with texture coordinates (`vt`) and its material
 * (`usemtl`) from `${base}.mtl`, which the output's `files` gives with each image it names; a drawing with no
 * textured mesh is the plain form, with no `mtllib`, and no files.
 */
export function objFiles(meshes: readonly ObjMesh[], names: ObjNames, base?: string): ObjOutput {
  const lib = fileBase(base ?? "model");
  const textured = base !== undefined && meshes.some((m) => textureOf(m, names) !== undefined);
  return objFilesWasm(meshes, names, lib, textured) ?? objFilesTs(meshes, names, base);
}

/**
 * objFiles' pure step in obj.wasm (write.rs, op 3): the names, colours and pictures are resolved here, the lines are
 * made there. Undefined when no module is in use, so the TypeScript writes the file.
 */
function objFilesWasm(meshes: readonly ObjMesh[], names: ObjNames, lib: string, textured: boolean): ObjOutput | undefined {
  if (!wasm.inUse()) return undefined;
  const layerNames: string[] = [];
  const layerStarts: number[] = [];
  const objectNames: string[] = [];
  const colours: number[] = [];
  const keys: string[] = [];
  const opacities: number[] = [];
  const textures: number[] = [];
  const exts: number[] = [];
  const triangles: Float32Array[] = [];
  const uvs: Float32Array[] = [];
  const pictures = new Map<number, { ext: "png" | "jpg"; image: Uint8Array }>();
  let layer = "";
  for (const m of meshes) {
    const start = m.layerId !== layer;
    if (start) layer = m.layerId;
    layerNames.push(start ? names.layer(layer) : "");
    layerStarts.push(start ? 1 : 0);
    objectNames.push(names.object(m.objectId));
    const [r, g, b] = rgb(m.color);
    colours.push(r, g, b);
    const tex = textured ? textureOf(m, names) : undefined;
    keys.push(tex ? `t${tex.index}|${m.opacity}` : `${m.color.toLowerCase()}|${m.opacity}`);
    opacities.push(m.opacity);
    textures.push(tex ? tex.index : 0);
    exts.push(tex ? (tex.ext === "png" ? 1 : 2) : 0);
    if (tex && !pictures.has(tex.index)) pictures.set(tex.index, { ext: tex.ext, image: tex.image });
    triangles.push(m.triangles);
    uvs.push(tex && m.uvs ? m.uvs : new Float32Array());
  }
  const out = wasm.call(3, [textured, lib, layerNames, layerStarts, objectNames, colours, keys, opacities, textures, exts, triangles, uvs]);
  if (out === NO_WASM) return undefined;
  const r = out as { parts: string[]; mtl: string; images: number[] };
  const files: [string, Uint8Array][] = [];
  if (textured) {
    files.push([`${lib}.mtl`, new TextEncoder().encode(r.mtl)]);
    for (const index of r.images) {
      const p = pictures.get(index)!;
      files.push([`tex${index}.${p.ext}`, p.image]);
    }
  }
  return { obj: `${lib}.obj`, parts: r.parts, files: textured ? files : [] };
}

function objFilesTs(meshes: readonly ObjMesh[], names: ObjNames, base?: string): ObjOutput {
  const lib = fileBase(base ?? "model");
  const textured = base !== undefined && meshes.some((m) => textureOf(m, names) !== undefined);
  const out: string[] = ["# Rodeo 3D model", "# units: metres, y up"];
  if (textured) out.push(`mtllib ${lib}.mtl`);
  out.push("");
  const materials = new Map<string, number>();
  const mtl: string[] = ["# Rodeo 3D model materials", ""];
  const files: [string, Uint8Array][] = [];
  const imagesOut = new Set<number>();
  // a material per colour, opacity and texture: each object takes one
  const materialOf = (m: ObjMesh, tex: ReturnType<typeof textureOf>): number => {
    const key = tex ? `t${tex.index}|${m.opacity}` : `${m.color.toLowerCase()}|${m.opacity}`;
    const made = materials.get(key);
    if (made !== undefined) return made;
    const k = materials.size;
    materials.set(key, k);
    const [r, g, b] = rgb(m.color);
    mtl.push(`newmtl mat${k}`, `Kd ${num(r)} ${num(g)} ${num(b)}`);
    if (m.opacity < 1) mtl.push(`d ${num(m.opacity)}`);
    if (tex) {
      mtl.push(`map_Kd tex${tex.index}.${tex.ext}`);
      if (!imagesOut.has(tex.index)) {
        imagesOut.add(tex.index);
        files.push([`tex${tex.index}.${tex.ext}`, tex.image]);
      }
    }
    mtl.push("");
    return k;
  };
  let base1 = 1;
  let vt = 1;
  let layer = "";
  for (const m of meshes) {
    if (m.layerId !== layer) {
      layer = m.layerId;
      out.push(`g ${names.layer(layer)}`);
    }
    out.push(`o ${names.object(m.objectId)}`);
    const tex = textured ? textureOf(m, names) : undefined;
    if (textured) out.push(`usemtl mat${materialOf(m, tex)}`);
    const [r, g, b] = rgb(m.color);
    const colour = `${num(r)} ${num(g)} ${num(b)}`;
    // a vertex is keyed by its position, and with a texture by its texture coordinates too
    const index = new Map<string, { v: number; t: number }>();
    const faces: string[] = [];
    const t = m.triangles;
    const uv = tex ? m.uvs : undefined;
    for (let i = 0; i < t.length; i += 9) {
      const corner: { v: number; t: number }[] = [];
      for (let c = 0; c < 3; c++) {
        const k = 3 * c;
        const v = `${num(t[i + k] * M_PER_MM)} ${num(t[i + k + 2] * M_PER_MM)} ${num(-t[i + k + 1] * M_PER_MM)}`;
        const j = (i / 9) * 6 + c * 2;
        const u = uv ? `${num(uv[j])} ${num(uv[j + 1])}` : "";
        const key = uv ? `${v}|${u}` : v;
        let at = index.get(key);
        if (at === undefined) {
          at = { v: base1 + index.size, t: uv ? vt++ : 0 };
          index.set(key, at);
          out.push(`v ${v} ${colour}`);
          if (uv) out.push(`vt ${u}`);
        }
        corner.push(at);
      }
      // a triangle squashed to a line or point by the rounding draws nothing
      if (corner[0].v !== corner[1].v && corner[1].v !== corner[2].v && corner[0].v !== corner[2].v) {
        faces.push(uv ? `f ${corner.map((x) => `${x.v}/${x.t}`).join(" ")}` : `f ${corner.map((x) => x.v).join(" ")}`);
      }
    }
    base1 += index.size;
    // a loop, not a spread: a spread argument list is refused past a few hundred thousand faces
    for (const face of faces) out.push(face);
  }
  out.push("");
  if (textured) files.unshift([`${lib}.mtl`, new TextEncoder().encode(mtl.join("\n"))]);
  return { obj: `${lib}.obj`, parts: joinParts(out, "\n"), files: textured ? files : [] };
}

/** OBJ text of the drawing's visible 3D objects (see objFiles; a textured drawing's file is exportObjFile's zip). */
export function exportObj(doc: VwxDocument, layerIds: ReadonlySet<string>): string {
  return exportObjParts(doc, layerIds).join("");
}

/** The OBJ text in pieces, which join to the text exportObj gives; a big model's file is written from these. */
export function exportObjParts(doc: VwxDocument, layerIds: ReadonlySet<string>): string[] {
  return objFiles(shadedMeshes(doc, layerIds), objNames(doc)).parts;
}

/**
 * What File > Export writes for OBJ: the .obj as text in pieces when no mesh is textured, else a zip holding
 * the .obj (with its `mtllib`, `usemtl` and `vt` lines), its .mtl and the images, so a textured drawing comes
 * back with its colours and textures.
 */
export function exportObjFile(doc: VwxDocument, layerIds: ReadonlySet<string>, base: string): { name: string; parts: string[] } | { name: string; zip: Uint8Array } {
  const out = objFiles(shadedMeshes(doc, layerIds), objNames(doc), base);
  if (out.files.length === 0) return { name: `${base}.obj`, parts: out.parts };
  const obj = new TextEncoder().encode(out.parts.join(""));
  return { name: `${base}.zip`, zip: zipFiles([[out.obj, obj], ...out.files]) };
}
