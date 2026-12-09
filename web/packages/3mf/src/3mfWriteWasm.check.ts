// Checks the 3MF writer's pure step in 3mf.wasm (rust/src/write.rs, operation 1) against write.ts's export3mfTs: the same
// package, to the byte. Run from web/:
//   npx tsx packages/3mf/src/3mfWriteWasm.check.ts </dev/null
// On made-up models (seeded: layers, objects and their pieces, symbols and instances, including instances that name no
// symbol and symbols that name later ones, colours that read and ones that don't, opacities out of range, NaN, infinite,
// degenerate and -0 corners, uvs that fit a piece and ones that don't, PNG, JPEG and not-an-image textures, names with
// XML characters and every kind of character; a coordinate of 1e12 mm or more is handed to the TypeScript, as the module
// leaves those digits to it), and timed on a 1,000,000-triangle model. The clock is fixed, so the zip's headers match.
// THREEMF_WRITE_ROUNDS sets the number of made-up models (default 60). The public samples are read into the reader's
// model, which is not a Model3D, so they are not used here.

import { readFileSync } from "node:fs";
import { HandedToTypeScript, NO_WASM, type Model3D, type ModelObject, type ModelPiece } from "@rodeo.build/format";
import { export3mf, export3mfTs, input3mf } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// the clock: the zip's headers take the date and time from it, so a fixed instant makes the bytes repeatable
const RealDate = Date;
const FIXED = new RealDate(2026, 11, 9, 10, 30, 14).getTime();
class FixedDate extends RealDate {
  constructor() {
    super(FIXED);
  }
}
globalThis.Date = FixedDate as unknown as DateConstructor;

const bytesOfModule = readFileSync(new URL("../3mf.wasm", import.meta.url));
await wasm.use(bytesOfModule);
check(wasm.inUse(), `3mf.wasm starts (${bytesOfModule.length.toLocaleString("en")} bytes)`);

/** The first byte where two files differ, or "" when they are the same. */
function firstDiff(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `length ${a.length} against ${b.length}`;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `byte ${i}: ${a[i]} against ${b[i]}`;
  return "";
}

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

const NAMES = ["Wall", "", " ", "a&b<c>\"d'e", "naïve ✓", "𝔘nicode", "tab\there", "L".repeat(200), "Group 1", "x\u0000y"];
const LAYERS = ["", "Layer A", "Walls & doors", "Ü"];
const COLOURS = ["#ff0000", "#00ff00", "#0A0b0C", "#123456", "zzzzzz", "", "#abcdef", "#00000", " #ffffff", "#ffffff", "#abcdefff"];
const OPACITIES = [1, 0.5, 0, 0.25, 2, -1, NaN, 1 / 3, 0.999, -0, 0.004, 0.9999];

// a PNG and a JPEG (their first bytes are what makes them), and bytes that are neither
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 300 }, (_, i) => (i * 37) & 255)]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 500 }, (_, i) => (i * 91) & 255)]);
const NOT_IMAGE = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
const textures = (index: number): Uint8Array | undefined => (index === 0 ? PNG : index === 1 ? JPEG : index === 2 ? NOT_IMAGE : undefined);

/** Triangles: n of them, with degenerate ones, NaN, infinite, -0 and (when `far`) very large corners mixed in. */
function triangles(r: () => number, n: number, far: boolean): Float32Array {
  const out = new Float32Array(9 * n);
  for (let i = 0; i < out.length; i++) {
    const roll = r();
    out[i] =
      roll < 0.02 ? NaN : roll < 0.03 ? Infinity : roll < 0.04 ? -0 : roll < 0.045 && far ? 2e12 : Math.round((r() * 2 - 1) * 4000) / (r() < 0.5 ? 1 : 4);
  }
  // some triangles with two equal corners, and some with all three equal
  for (let t = 0; t < n; t += 7) for (let k = 0; k < 3; k++) out[9 * t + 3 + k] = out[9 * t + k]!;
  for (let t = 3; t < n; t += 11) for (let k = 0; k < 9; k++) out[9 * t + k] = out[9 * t + (k % 3)]!;
  return out;
}

/** A made-up model: `seed` picks its shape; `scale` its size. */
function randomModel(seed: number, scale = 1): Model3D {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const far = r() < 0.05;
  const piece = (): ModelPiece => {
    const n = Math.floor(r() * 5 * scale);
    const p: ModelPiece = { color: pick(COLOURS), opacity: pick(OPACITIES), triangles: triangles(r, n, far) };
    if (r() < 0.5) p.texture = Math.floor(r() * 4);
    if (r() < 0.7) {
      const len = r() < 0.9 ? 6 * n : 6 * n + 3;
      p.uvs = Float32Array.from({ length: len }, () => (r() * 1.4 - 0.2));
    }
    return p;
  };
  const object = (id: string, symbols: number): ModelObject => {
    const o: ModelObject = { id, name: pick(NAMES), className: "Wall", pieces: [] };
    const count = Math.floor(r() * 3 * scale);
    for (let k = 0; k < count; k++) o.pieces.push(piece());
    if (symbols > 0 && r() < 0.2) {
      o.instance = {
        symbol: pick([0, Math.max(0, symbols - 1), -1, 0.5, 9]),
        matrix: Array.from({ length: 12 }, () => (r() * 2 - 1) * 100),
      };
    }
    return o;
  };
  const symbols = Array.from({ length: Math.floor(r() * 3) }, (_, k) => ({
    name: pick(NAMES),
    objects: Array.from({ length: 1 + Math.floor(r() * 3) }, (_, j) => object(`s${k}.${j}`, k)),
  }));
  const layers = Array.from({ length: Math.floor(r() * 4) }, (_, g) => ({
    id: `L${g}`,
    name: pick(LAYERS),
    elevation: 0,
    objects: Array.from({ length: Math.floor(r() * 5 * scale) }, (_, k) => object(`o${g}.${k}`, symbols.length)),
  }));
  return r() < 0.5 ? { layers } : { layers, symbols };
}

// made-up models: the module's bytes are the TypeScript's, to the byte
const rounds = Number(process.env.THREEMF_WRITE_ROUNDS ?? 60);
let same = 0;
let handed = 0;
let firstFail = "";
for (let seed = 1; seed <= rounds; seed++) {
  const model = randomModel(seed, seed % 4 === 0 ? 3 : 1);
  const ts = export3mfTs(model, textures);
  let rs: Uint8Array;
  try {
    rs = wasm.strict(1, input3mf(model, textures)) as Uint8Array;
  } catch (err) {
    if (!(err instanceof HandedToTypeScript)) throw err;
    handed++;
    continue;
  }
  const d = firstDiff(ts, rs);
  if (d) {
    if (!firstFail) firstFail = `seed ${seed}: ${d}`;
  } else same++;
}
check(!firstFail, firstFail || `${rounds} made-up models: ${same} written the same by the module and the TypeScript, ${handed} handed to the TypeScript (a coordinate of 1e12 mm or more)`);
check(same > 0, `some made-up models are written by the module (${same})`);

// the edges: an empty model, a model of empty layers, a symbol-only model, no textures given
const edges: [string, Model3D, ((index: number) => Uint8Array | undefined) | undefined][] = [
  ["an empty model", { layers: [] }, undefined],
  ["a layer with no objects", { layers: [{ id: "L", name: "", elevation: 0, objects: [] }] }, undefined],
  [
    "one unit square",
    {
      layers: [
        {
          id: "L",
          name: "Walls",
          elevation: 0,
          objects: [{ id: "o", name: "Square", className: "Wall", pieces: [{ color: "#ff0000", opacity: 1, triangles: new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 0, 0, 10, 10, 0, 0, 10, 0]) }] }],
        },
      ],
    },
    undefined,
  ],
  [
    "a textured piece without its picture",
    {
      layers: [
        {
          id: "L",
          name: "",
          elevation: 0,
          objects: [
            {
              id: "o",
              name: "Pic",
              className: "Wall",
              pieces: [{ color: "#00ff00", opacity: 0.5, texture: 0, triangles: new Float32Array(9), uvs: new Float32Array(6) }],
            },
          ],
        },
      ],
    },
    undefined,
  ],
];
for (const [name, model, tex] of edges) {
  const ts = export3mfTs(model, tex);
  const rs = wasm.strict(1, input3mf(model, tex)) as Uint8Array;
  const d = firstDiff(ts, rs);
  check(!d, `${name} written the same${d ? `: ${d}` : ""}`);
}

// a coordinate of 1e12 mm or more: the module hands the model to the TypeScript, and the routed export3mf writes it
{
  const far: Model3D = {
    layers: [
      {
        id: "L",
        name: "",
        elevation: 0,
        objects: [{ id: "o", name: "Far", className: "Wall", pieces: [{ color: "#ff0000", opacity: 1, triangles: new Float32Array([0, 0, 0, 2e12, 0, 0, 0, 10, 0]) }] }],
      },
    ],
  };
  let handedNow = false;
  try {
    wasm.strict(1, input3mf(far));
  } catch (err) {
    handedNow = err instanceof HandedToTypeScript;
  }
  check(handedNow, "a coordinate of 2e12 mm is handed to the TypeScript (strict throws HandedToTypeScript)");
  check(wasm.call(1, input3mf(far)) === NO_WASM, "a coordinate of 2e12 mm gives NO_WASM through the routed call");
  check(firstDiff(export3mf(far, textures), export3mfTs(far, textures)) === "", "export3mf writes a coordinate of 2e12 mm as the TypeScript does");
}

// the routed export3mf: with the module in use it gives the module's package, and the TypeScript's without it
{
  const model = randomModel(7, 2);
  const routed = export3mf(model, textures);
  const d = firstDiff(export3mfTs(model, textures), routed);
  check(!d, `export3mf (routed) gives the TypeScript's package${d ? `: ${d}` : ""}`);
}

// the largest case: 1,000,000 triangles in ten objects of one layer, finite corners
{
  const r = rng(4242);
  const objects: ModelObject[] = Array.from({ length: 10 }, (_, k) => {
    const n = 100_000;
    const t = new Float32Array(9 * n);
    for (let i = 0; i < t.length; i++) t[i] = Math.round((r() * 2 - 1) * 40000) / 10;
    return { id: `big${k}`, name: `Part ${k}`, className: "Wall", pieces: [{ color: "#c08040", opacity: 1, triangles: t }] };
  });
  const model: Model3D = { layers: [{ id: "L", name: "Big", elevation: 0, objects }] };
  const t0 = performance.now();
  const ts = export3mfTs(model);
  const tsMs = performance.now() - t0;
  const t1 = performance.now();
  const rs = wasm.strict(1, input3mf(model)) as Uint8Array;
  const rsMs = performance.now() - t1;
  const d = firstDiff(ts, rs);
  check(!d, `1,000,000 triangles written the same${d ? `: ${d}` : ""}`);
  console.log(`time: module ${rsMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms on 1,000,000 triangles`);
}

if (failures) process.exit(1);
console.log(`ok: ${rounds} models and the edges written the same by the module and the TypeScript`);
