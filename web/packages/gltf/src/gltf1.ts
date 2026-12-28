// glTF 1.0 (2015) brought up to 2.0 before it is read. A 1.0 file is the same scene with other bookkeeping: its parts
// are named rather than numbered, a node can hold several meshes, an accessor has its own stride, a material is a shader
// "technique" with named values (or KHR_materials_common), and a .glb is one header, the JSON and one run of bytes.
// From the glTF 1.0 specification and its KHR_binary_glTF and KHR_materials_common extensions (Khronos).

import { type Json, glbVersion, makeGlb, mentions, openGltf } from "./container.ts";

/** the names a 1.0 .glb gives the buffer that follows its JSON */
const BODY = ["binary_glTF", "KHR_binary_glTF"];
const ELEMENTS: Readonly<Record<string, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const WIDTH: Readonly<Record<number, number>> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
/** the GL state a technique turns on to blend by alpha */
const GL_BLEND = 3042;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const numbers = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === "number");
/** a colour as it is shown, as the linear light 2.0 has it in: read.ts turns it back */
const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Whether a file is a glTF 1.0 one. */
export function isGltf1(bytes: Uint8Array): boolean {
  if (glbVersion(bytes)) return glbVersion(bytes) === 1;
  // the JSON's own word for it, looked for only where 1.0's parts are: 2.0 has no techniques or "meshes" in a node
  if (!mentions(bytes, '"asset"') || !mentions(bytes, '"scenes"')) return false;
  const version = /"asset"\s*:\s*\{[^]{0,2000}?"version"\s*:\s*"?(\d)/.exec(new TextDecoder().decode(bytes.length > 1 << 20 ? bytes.subarray(0, 1 << 20) : bytes))?.[1];
  if (version === "2") return false;
  return /^1/.test(String((openGltf(bytes)?.json.asset as Json | undefined)?.version ?? ""));
}

/** A glTF 1.0 file as a glTF 2.0 one (a .glb when it has a binary of its own); null when it isn't one that can be read. */
export function fromGltf1(bytes: Uint8Array): Uint8Array | null {
  const file = openGltf(bytes);
  if (!file) return null;
  const old = file.json;
  /** a part's names in order, the .glb's own bytes first (2.0 has them as buffer 0) */
  const names = (part: string): string[] => {
    const of = isObject(old[part]) ? Object.keys(old[part] as Json).filter((k) => isObject(old[part][k])) : [];
    return part === "buffers" ? [...of.filter((n) => BODY.includes(n)), ...of.filter((n) => !BODY.includes(n))] : of;
  };
  const indexes = new Map<string, Map<string, number>>();
  const index = (part: string, name: unknown): number | undefined => {
    let of = indexes.get(part);
    if (!of) indexes.set(part, (of = new Map(names(part).map((n, i) => [n, i]))));
    return typeof name === "string" ? of.get(name) : undefined;
  };
  const each = (part: string, make: (it: Json, name: string) => Json): Json[] => names(part).map((name) => make(old[part][name] as Json, name));
  const indices = (part: string, list: unknown): number[] => (Array.isArray(list) ? list.map((n) => index(part, n)).filter((i) => i !== undefined) : []);

  const out: Json = { asset: { version: "2.0", ...(isObject(old.asset) && typeof old.asset.generator === "string" ? { generator: old.asset.generator } : {}) } };
  out.buffers = each("buffers", (b, name) => ({ byteLength: b.byteLength ?? 0, ...(BODY.includes(name) || b.uri === undefined ? {} : { uri: b.uri }) }));
  const bufferViews: Json[] = each("bufferViews", (v) => ({ buffer: index("buffers", v.buffer) ?? 0, byteOffset: v.byteOffset ?? 0, byteLength: v.byteLength ?? 0 }));
  // 1.0 has the stride on the accessor, 2.0 on its view: a view that is read at a stride gets a copy of itself with it
  const strided = new Map<string, number>();
  out.accessors = each("accessors", (a) => {
    const { bufferView, byteStride, ...rest } = a;
    let view = index("bufferViews", bufferView);
    const tight = (ELEMENTS[String(a.type)] ?? 1) * (WIDTH[Number(a.componentType)] ?? 4);
    if (view !== undefined && typeof byteStride === "number" && byteStride > 0 && byteStride !== tight) {
      const key = `${view}/${byteStride}`;
      if (!strided.has(key)) strided.set(key, bufferViews.push({ ...bufferViews[view], byteStride }) - 1);
      view = strided.get(key);
    }
    return { ...rest, ...(view === undefined ? {} : { bufferView: view }) };
  });

  /** an image's or shader's bytes in the .glb's body */
  const inBody = (it: Json): Json | undefined => {
    const e = (it.extensions as Json | undefined)?.KHR_binary_glTF as Json | undefined;
    return isObject(e) ? e : undefined;
  };
  out.images = each("images", (im, name) => {
    const body = inBody(im);
    return { name: im.name ?? name, ...(body ? { bufferView: index("bufferViews", body.bufferView), mimeType: body.mimeType } : { uri: im.uri }) };
  });
  out.bufferViews = bufferViews;
  out.samplers = each("samplers", (s) => ({ ...(typeof s.wrapS === "number" ? { wrapS: s.wrapS } : {}), ...(typeof s.wrapT === "number" ? { wrapT: s.wrapT } : {}) }));
  out.textures = each("textures", (t, name) => ({ ...(t.name === undefined ? {} : { name: t.name ?? name }), source: index("images", t.source), sampler: index("samplers", t.sampler) }));

  out.materials = each("materials", (m, name) => {
    const common = (m.extensions as Json | undefined)?.KHR_materials_common as Json | undefined;
    const technique = isObject(old.techniques) ? (old.techniques[String(m.technique)] as Json | undefined) : undefined;
    const values: Json = { ...(isObject(common?.values) ? common.values : {}), ...(isObject(m.values) ? m.values : {}) };
    // a value the material leaves out is the technique's own
    const given = values.diffuse ?? (technique?.parameters as Json | undefined)?.diffuse?.value;
    const texture = index("textures", Array.isArray(given) ? given[0] : given);
    const colour = texture === undefined && numbers(given) && given.length >= 3 ? given : undefined;
    const clear = Array.isArray(values.transparency) ? values.transparency[0] : values.transparency;
    const alpha = (typeof clear === "number" ? clear : 1) * (colour?.[3] ?? 1);
    const enable = (technique?.states as Json | undefined)?.enable;
    const blends = common?.transparent === true || (Array.isArray(enable) && enable.includes(GL_BLEND));
    return {
      name: m.name ?? name,
      ...(blends ? { alphaMode: "BLEND" } : {}),
      pbrMetallicRoughness: {
        ...(colour || alpha !== 1 ? { baseColorFactor: [...(colour ?? [1, 1, 1]).slice(0, 3).map(linear), alpha] } : {}),
        ...(texture === undefined ? {} : { baseColorTexture: { index: texture } }),
      },
    };
  });

  /** 1.0's semantics may leave the set's number out */
  const semantic = (name: string): string => (name === "TEXCOORD" || name === "COLOR" ? `${name}_0` : name);
  out.meshes = each("meshes", (m, name) => ({
    name: m.name ?? name,
    primitives: (Array.isArray(m.primitives) ? m.primitives.filter(isObject) : []).map((p) => {
      const attributes: Json = {};
      for (const [k, a] of Object.entries(isObject(p.attributes) ? p.attributes : {})) {
        const at = index("accessors", a);
        if (at !== undefined) attributes[semantic(k)] = at;
      }
      const indicesAt = index("accessors", p.indices);
      const material = index("materials", p.material);
      return { attributes, mode: p.mode ?? 4, ...(indicesAt === undefined ? {} : { indices: indicesAt }), ...(material === undefined ? {} : { material }) };
    }),
  }));
  out.cameras = each("cameras", (c, name) => ({ ...c, name: c.name ?? name }));
  // a node's second mesh and on hang from it as nodes of their own, after all the file's
  const extra: Json[] = [];
  const count = names("nodes").length;
  out.nodes = each("nodes", (n, name) => {
    const meshes = indices("meshes", n.meshes);
    const children = indices("nodes", n.children);
    for (const mesh of meshes.slice(1)) children.push(count + extra.push({ mesh }) - 1);
    const camera = index("cameras", n.camera);
    const place = Object.fromEntries((["matrix", "translation", "rotation", "scale"] as const).filter((k) => n[k] !== undefined).map((k) => [k, n[k]]));
    return { name: n.name ?? name, ...place, ...(meshes.length ? { mesh: meshes[0] } : {}), ...(camera === undefined ? {} : { camera }), ...(children.length ? { children } : {}) };
  });
  out.nodes.push(...extra);
  out.scenes = each("scenes", (s) => ({ nodes: indices("nodes", s.nodes) }));
  out.scene = index("scenes", old.scene) ?? 0;
  // what 2.0 says it leaves out, it says of these too
  out.skins = each("skins", () => ({ joints: [] }));
  out.animations = each("animations", () => ({ channels: [], samplers: [] }));
  for (const part of Object.keys(out)) if (Array.isArray(out[part]) && !out[part].length) delete out[part];
  return makeGlb(out, file.bin && BODY.some((n) => isObject(old.buffers?.[n])) ? [file.bin] : []);
}
