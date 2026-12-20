// Checks collada.wasm's colladaModelOf (operation 5, rust/src/model_of.rs) against write.ts's, to the bit, and operation 6
// (colladaModelOf and the writer in one call) against colladaPartsTs(colladaModelOf(...)), to the character. Run from web/:
//   node --expose-gc --import tsx packages/collada/src/colladaModelOfWasm.check.ts </dev/null
// On made-up models and drawings (seeded: layers, symbols present, missing or null, pieces that name textures the drawing
// has with pictures of every kind, without a picture, of another kind, twice under one index, or not at all; indices that
// are fractions, NaN, -0, null or past the end; uvs present, missing or set to undefined; keys of their own on the model,
// its layers, objects and pieces; a model that already has textures), the same models mutated, and the public samples
// under COLLADA_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/collada) read with the package's reader and
// given their own textures as the drawing's. Neither operation is routed: colladaModelOf costs about 6 ms of the
// export's 1,600 at 100,000 boxes and the module's copy of the model back costs more (RUST-COVERAGE.md has the numbers).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, facesOf, uvsOfPart } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { parseCollada, parseKmz, parseZae, wasm } from "./index.ts";
import { colladaFlat, colladaModelOf, colladaPartsTs, COLLADA_VERSIONS, type ColladaVersion } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const moduleBytes = readFileSync(new URL("../collada.wasm", import.meta.url));
await wasm.use(moduleBytes);
check(wasm.inUse(), `collada.wasm starts (${moduleBytes.length.toLocaleString("en")} bytes)`);

type Resource = { index: number; kind: string; name: string; image?: Uint8Array };
type Model = Parameters<typeof colladaModelOf>[0];

/** A drawing that answers resources() with `list`, as colladaModelOf asks it. */
const docOf = (list: Resource[]): VwxDocument => ({ resources: () => list }) as unknown as VwxDocument;
/** What operation 5 takes for the drawing: its textures with an image, in order. */
const imagesOf = (list: Resource[]) => list.filter((r) => r.kind === "texture" && r.image).map((r) => ({ index: r.index, name: r.name, image: r.image! }));

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HEADS: number[][] = [
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  [0xff, 0xd8, 0xff, 0xe0],
  [0x47, 0x49, 0x46, 0x38],
  [0x42, 0x4d],
  [0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
  [0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57],
  [0x89, 0x50],
  [0x00, 0x01, 0x02],
  [],
];
const NAMES = ["tex", "", "naïve ✓", "<&>", "𝔘", "tex", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "x\ud800y"];

function picture(r: () => number): Uint8Array {
  const head = HEADS[Math.floor(r() * HEADS.length)]!;
  const out = new Uint8Array(head.length + Math.floor(r() * 40));
  out.set(head);
  for (let i = head.length; i < out.length; i++) out[i] = Math.floor(r() * 256);
  return out;
}

/** A made-up drawing's resources and a model whose pieces name them (and things that aren't them). */
function madeUp(seed: number): { model: Model; resources: Resource[] } {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const resources: Resource[] = [];
  const n = Math.floor(r() * 7);
  for (let k = 0; k < n; k++) {
    const kind = r() < 0.8 ? "texture" : pick(["hatch", "symbol", "gradient"]);
    const index = r() < 0.15 && resources.length ? resources[Math.floor(r() * resources.length)]!.index : 10 + Math.floor(r() * 8);
    resources.push({ index, kind, name: pick(NAMES), ...(r() < 0.85 ? { image: picture(r) } : {}) });
  }
  const textureValue = (): unknown => {
    const roll = r();
    if (roll < 0.6) return 10 + Math.floor(r() * 9);
    return pick([NaN, -0, 0, 10.5, -1, null, 1e9, Infinity]);
  };
  const piece = (): Record<string, unknown> => {
    const p: Record<string, unknown> = { color: pick(["#336699", "#aa0000", "zz"]), opacity: pick([1, 0.5, NaN]), triangles: Float32Array.from({ length: 9 * Math.floor(r() * 3) }, () => r()) };
    const roll = r();
    if (roll < 0.5) {
      p.texture = textureValue();
      const u = r();
      if (u < 0.75) p.uvs = Float32Array.from({ length: 6 }, () => r());
      else if (u < 0.85) p.uvs = undefined;
    } else if (roll < 0.55) p.texture = undefined;
    else if (roll < 0.6) p.uvs = Float32Array.from({ length: 6 }, () => r());
    if (r() < 0.1) p.extra = { kept: true };
    if (r() < 0.1) {
      // the texture key after the uvs, so the plain piece keeps the rest in their order
      const { texture, ...rest } = p;
      return texture === undefined && !("texture" in p) ? rest : { ...rest, texture };
    }
    return p;
  };
  const objects = (count: number): Record<string, unknown>[] =>
    Array.from({ length: count }, (_, i) => {
      const o: Record<string, unknown> = { id: `o${i}`, name: pick(NAMES), className: "None", pieces: Array.from({ length: Math.floor(r() * 4) }, piece) };
      if (r() < 0.2) o.instance = { symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] };
      if (r() < 0.1) return { pieces: o.pieces, ...o, after: 1 };
      return o;
    });
  const layers = Array.from({ length: Math.floor(r() * 4) }, (_, l) => ({ id: `l${l}`, name: pick(NAMES), elevation: r() * 100, objects: objects(Math.floor(r() * 5)), ...(r() < 0.1 ? { more: "x" } : {}) }));
  const model: Record<string, unknown> = r() < 0.1 ? { before: 1, layers } : { layers };
  const s = r();
  if (s < 0.4) model.symbols = Array.from({ length: 1 + Math.floor(r() * 3) }, (_, k) => ({ name: `S${k}`, objects: objects(1 + Math.floor(r() * 3)) }));
  else if (s < 0.5) model.symbols = null;
  else if (s < 0.6) model.symbols = [];
  else if (s < 0.65) model.symbols = undefined;
  if (r() < 0.1) model.textures = [{ name: "own", image: new Uint8Array([1]), mime: "image/png" }];
  if (r() < 0.1) model.after = "kept";
  return { model: model as unknown as Model, resources };
}

/** The same drawing with a few things changed: a piece's texture or uvs, the resources' order, a picture. */
function mutated(seed: number, model: Model, resources: Resource[]): { model: Model; resources: Resource[] } {
  const r = rng(seed * 31 + 7);
  const copy = structuredClone(model) as unknown as { layers: { objects: { pieces: Record<string, unknown>[] }[] }[] };
  for (const l of copy.layers)
    for (const o of l.objects)
      for (const p of o.pieces) {
        const roll = r();
        if (roll < 0.1) delete p.uvs;
        else if (roll < 0.2) p.texture = 10 + Math.floor(r() * 9);
        else if (roll < 0.25) delete p.texture;
      }
  const res = resources.map((x) => ({ ...x }));
  if (res.length > 1 && r() < 0.5) res.reverse();
  for (const x of res) if (x.image && r() < 0.2) x.image = picture(r);
  return { model: copy as unknown as Model, resources: res };
}

let compared = 0;
let handed = 0;
let firstDiff = "";
/** One drawing: operation 5 against colladaModelOf, and operation 6 against the TypeScript's document. */
function compare(what: string, model: Model, resources: Resource[], version: ColladaVersion = "1.4.1"): void {
  compared++;
  const doc = docOf(resources);
  const ts = colladaModelOf(model, doc);
  let d: string;
  try {
    d = differ(wasm.strict(5, [model, imagesOf(resources)]), ts);
  } catch (e) {
    // a string with a lone surrogate can't cross into WebAssembly: wasm.call gives NO_WASM for it, and the TypeScript reads it
    if ((e as Error).message.includes("unpaired surrogate")) {
      handed++;
      return;
    }
    d = `threw ${(e as Error).message}`;
  }
  if (!d) {
    const now = new Date("2026-12-14T08:00:00.000Z");
    const text = colladaPartsTs(ts, now, version).join("");
    try {
      // the placed model, flat (colladaFlat), through operation 4: the document the export writes
      const flat = colladaFlat(ts, now, version);
      if (!flat) handed++;
      else {
        const rust = wasm.strict(4, flat) as string;
        if (rust !== text) {
          let at = 0;
          while (at < rust.length && at < text.length && rust[at] === text[at]) at++;
          d = `the flat document differs at character ${at} (${rust.length} characters against ${text.length}): ${JSON.stringify(rust.slice(at - 60, at + 60))} against ${JSON.stringify(text.slice(at - 60, at + 60))}`;
        }
      }
    } catch (e) {
      // a name with a lone surrogate, or a colour that isn't ASCII, is handed to the TypeScript as operation 4 hands it
      if (!/unpaired surrogate|handed/i.test(`${(e as Error).message} ${(e as Error).constructor.name}`)) d = `operation 6 threw ${(e as Error).message}`;
    }
  }
  if (d && !firstDiff) firstDiff = `${what}: ${d}`;
}

// 1. made-up drawings, whole and mutated, both versions
const rounds = Number(process.env.COLLADA_MODEL_ROUNDS ?? 3000);
for (let seed = 1; seed <= rounds; seed++) {
  const { model, resources } = madeUp(seed);
  const version = COLLADA_VERSIONS[seed % COLLADA_VERSIONS.length]!;
  compare(`made-up ${seed}`, model, resources, version);
  const m = mutated(seed, model, resources);
  compare(`made-up ${seed} mutated`, m.model, m.resources, version);
}
check(!firstDiff, `${(rounds * 2).toLocaleString("en")} made-up and mutated drawings: the same model and document${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// 2. the edges: no layers, no resources, a piece naming an index twice
compare("empty", { layers: [] }, []);
compare("no textures", { layers: [{ id: "l", name: "", elevation: 0, objects: [{ id: "o", name: "", className: "None", pieces: [{ color: "#000000", opacity: 1, triangles: new Float32Array(9) }] }] }] }, []);
{
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]);
  const p = (texture: number) => ({ color: "#000000", opacity: 1, triangles: new Float32Array(9), texture, uvs: new Float32Array(6) });
  compare("one texture twice, another under the same index later", { layers: [{ id: "l", name: "", elevation: 0, objects: [{ id: "o", name: "", className: "None", pieces: [p(3), p(4), p(3), p(-0), p(0)] }] }] }, [
    { index: 3, kind: "texture", name: "first", image: png },
    { index: 4, kind: "texture", name: "jpeg", image: new Uint8Array([0xff, 0xd8, 0xff]) },
    { index: 3, kind: "texture", name: "second", image: png },
    { index: 0, kind: "texture", name: "zero", image: png },
  ]);
}
check(!firstDiff, `the edges read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// 3. the public samples: each read, its parts as a layer's pieces naming its textures, its textures as the drawing's
const samplesDir = process.env.COLLADA_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/collada");
function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}
let samples = 0;
let textured = 0;
for (const path of listFiles(samplesDir).filter((f) => /\.(dae|kmz|zae)$/i.test(f)).sort()) {
  let file: ReturnType<typeof parseCollada>;
  try {
    const data = readFileSync(path);
    file = /\.dae$/i.test(path) ? parseCollada(data.toString("utf8")) : /\.kmz$/i.test(path) ? parseKmz(new Uint8Array(data)) : parseZae(new Uint8Array(data));
  } catch {
    continue;
  }
  const objects = file.parts.map((part, i) => {
    const flat: number[] = [];
    const uvs: number[] = [];
    facesOf(part).forEach((face, f) => {
      for (let c = 1; c + 1 < face.length / 3; c++)
        for (const k of [0, c, c + 1]) {
          flat.push(face[3 * k]!, face[3 * k + 1]!, face[3 * k + 2]!);
          const uv = uvsOfPart(part)?.[f];
          uvs.push(uv?.[2 * k] ?? 0, uv?.[2 * k + 1] ?? 0);
        }
    });
    const piece = { color: "#cccccc", opacity: part.opacity ?? 1, triangles: Float32Array.from(flat), ...(part.texture !== undefined ? { texture: 100 + part.texture, uvs: Float32Array.from(uvs) } : {}) };
    if (part.texture !== undefined) textured++;
    return { id: `p${i}`, name: part.name, className: "None", pieces: [piece] };
  });
  const resources: Resource[] = (file.textures ?? []).map((t, k) => ({ index: 100 + k, kind: "texture", name: t.name, image: t.image }));
  compare(`sample ${path}`, { layers: [{ id: "file", name: "file", elevation: 0, objects }] } as unknown as Model, resources);
  samples++;
}
check(samples > 0 && !firstDiff, `${samples} public samples (${textured} textured parts): the same model and document${firstDiff ? `: ${firstDiff}` : ""}`);

console.log(`\n${compared.toLocaleString("en")} drawings compared, ${handed} with a lone surrogate left to the TypeScript`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
