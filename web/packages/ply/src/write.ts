// PLY, the polygon file format Blender, MeshLab, CloudCompare and 3D scanners read, as a Model3D
// is written: binary little endian 1.0, or the same values as text ("ascii", which scripts and
// older tools read), in metres with z up (which Blender's PLY import takes by default). Each vertex is a float position and a red, green and blue byte, its piece's colour; each
// face is a triangle of vertex indices. A piece's vertices are shared where their positions are exactly
// the same, so a piece keeps its own colour. Triangles squashed to a line or a point are left out, as
// in STL. A point cloud's points are vertices of their own, in their colours (white where the cloud has none), after the
// pieces' vertices, which no face uses; a model with points is written here, not in ply.wasm. Opacity, names and layers
// are left out: PLY holds none of them.

import { NO_WASM, type Model3D, type ModelPoints } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The forms exportPly writes PLY 1.0 in: text, or binary little endian. */
export const PLY_VERSIONS = ["ascii", "binary"] as const;
export type PlyVersion = (typeof PLY_VERSIONS)[number];
/** The form written when none is asked for. */
export const PLY_DEFAULT: PlyVersion = "binary";

/**
 * The gate (moduleWritesPly). Measured in fresh Node processes (plyExportRoute.check.ts, 2026-12-14, which fails on any
 * routed loss), each first call the median of three, warm the best batch after 400 ms.
 *
 * On a module nothing has warmed: the binary file from MODULE_BINARY_MIN_NUMBERS numbers (the triangles' floats, nine a
 * triangle), the text from MODULE_ASCII_MIN_NUMBERS. A fresh instance's first call pays for compiling the code it reaches
 * (V8 compiles a module's functions as they are first called, about 1.3 to 1.5 ms here), which the TypeScript's whole
 * first call on a small model is less than.
 *
 * Once operation 2 has run on the module (`wasm.warm(2)`: the editor warms ply.wasm when File › Export opens and while
 * Export PLY asks, web/src/app/formatWarm.ts) or its warm-up has run long enough to be optimised (`wasm.hot(2)`): the
 * binary file and the text from three triangles (MODULE_BINARY_WARM_MIN_NUMBERS, MODULE_ASCII_WARM_MIN_NUMBERS: 27
 * numbers). Headless Chromium 156 (2026-12-15, gates/ scratch, a fresh page on a cached module, best of 3; warm is the
 * best batch after 400 ms): unwarmed, both forms cross near 2,000 triangles (1,600: binary 2.50 ms against TypeScript's
 * 2.32, text 3.71 against 3.30; 2,222: binary 2.62 against 2.87, text 4.28 against 4.47), so the unwarmed floors stay at
 * 20,000 numbers. Warmed the module's first call wins at every size measured, from one triangle: binary 0.055 ms against
 * TypeScript's 0.23 (1 triangle), 0.20 against 0.72 (256), 0.78 against 1.63 (1,024), 1.40 against 2.87 (2,222); text
 * 0.05 against 0.21 (1), 0.36 against 1.09 (256), 1.48 against 2.22 (1,024). The warm call itself is level at one or two
 * triangles (Chromium: 1.4 and 1.6 µs against 1.6 and 1.9; Node loses by 20%), so the warm floor is three triangles; from
 * there warm calls win (Chromium, 16 triangles binary 3.4 µs against 7.1; 256 text 0.10 ms against 0.21).
 *
 * The text, warm or not, only where the pieces average MODULE_ASCII_NUMBERS_PER_PIECE numbers or more (pieces with
 * triangles always do): since rodeo-format's push_num prints a float32's shortest text about nine times faster than V8
 * (RUST.md, Printing numbers), pieces of one triangle win too (100 triangles: 0.044 ms warm against 0.11), and the text
 * gates came down from 30,000 / 180 / 36 a piece (2026-12-14, fresh Node and fresh headless Chromium 156 both: 2,223
 * triangles in pieces of one, unwarmed, 4.0 ms against 4.7 in Chromium; two triangles warm are level in Node and kept).
 */
export const MODULE_BINARY_MIN_NUMBERS = 20_000;
export const MODULE_BINARY_WARM_MIN_NUMBERS = 27;
export const MODULE_ASCII_MIN_NUMBERS = 20_000;
export const MODULE_ASCII_WARM_MIN_NUMBERS = 27;
export const MODULE_ASCII_NUMBERS_PER_PIECE = 9;

/**
 * The gate for a model with point clouds (operation 3): from this many points, once the module is there. Measured in fresh
 * Node processes, the first call (median of three, 2026-12-22, a cloud with colours): binary 1,000 points 0.7 ms TypeScript
 * against the module's 0.7, 10,000 1.7 against 1.7 (level), 100,000 8.0 against 2.9; ASCII 1,000 1.0 against 1.0, 10,000
 * 6.9 against 3.5, 100,000 62 against 15. Warm, a million points: binary 27 ms TypeScript against 6 module
 * (plyWriteWasm.check.ts).
 */
export const MODULE_CLOUD_MIN_POINTS = 10_000;
/** The most a module write of clouds may hold: its input and twice its estimated output (the module's copy and the answer's), in the 32-bit address space (10 million points peak at 0.93 GB in the module against 0.39 GB in TypeScript). */
export const MODULE_PLY_SAFE_BYTES = 1_500_000_000;

/** The numbers (floats) of the pieces' triangles. */
function numbersOf(pieces: readonly { triangles: Float32Array }[]): number {
  let numbers = 0;
  for (const p of pieces) numbers += p.triangles.length;
  return numbers;
}

/**
 * Whether ply.wasm writes a model (operation 2) of `numbers` floats in `pieces` pieces, as text (`ascii`) or binary, the
 * module warm (`warm`, by default whether operation 2 has run on it) or hot (`hot`) or neither: the gate above.
 */
export function moduleWritesPly(numbers: number, pieces: number, ascii: boolean, warm = wasm.warm(2), hot = wasm.hot(2)): boolean {
  const ready = warm || hot;
  if (!ascii) return numbers >= (ready ? MODULE_BINARY_WARM_MIN_NUMBERS : MODULE_BINARY_MIN_NUMBERS);
  return numbers >= (ready ? MODULE_ASCII_WARM_MIN_NUMBERS : MODULE_ASCII_MIN_NUMBERS) && numbers >= MODULE_ASCII_NUMBERS_PER_PIECE * pieces;
}

/** Whether ply.wasm writes a model's text (moduleWritesPly for "ascii"). */
export function moduleWritesAscii(pieces: readonly { triangles: Float32Array }[], warm = wasm.warm(2), hot = wasm.hot(2)): boolean {
  return moduleWritesPly(numbersOf(pieces), pieces.length, true, warm, hot);
}

/** plyFlat sends each piece's triangles as they are, not copied into one array, where the pieces average this many numbers. */
const FLAT_COPY_MAX_PER_PIECE = 4096;

/**
 * The pieces as ply.wasm's operation 2 takes them, flat (a piece of a few triangles crossing as a Float32Array of its
 * own costs more than the module's work on it): every piece's triangles in one Float32Array, or the list of each one's
 * where they average FLAT_COPY_MAX_PER_PIECE numbers or more, and four numbers a piece in a Float64Array, its number of
 * floats and its colour's three bytes.
 */
export function plyFlat(pieces: readonly { triangles: Float32Array; color: string }[]): [Float32Array | Float32Array[], Float64Array] {
  const numbers = numbersOf(pieces);
  const counts = new Float64Array(4 * pieces.length);
  const each = numbers >= FLAT_COPY_MAX_PER_PIECE * pieces.length;
  const triangles = each ? ([] as Float32Array[]) : new Float32Array(numbers);
  let at = 0;
  // a model's pieces share a few colours: each one's bytes read once
  const seen = new Map<string, [number, number, number]>();
  for (const [k, p] of pieces.entries()) {
    let rgb = seen.get(p.color);
    if (!rgb) seen.set(p.color, (rgb = bytesOf(p.color)));
    const [r, g, b] = rgb;
    counts[4 * k] = p.triangles.length;
    counts[4 * k + 1] = r;
    counts[4 * k + 2] = g;
    counts[4 * k + 3] = b;
    if (Array.isArray(triangles)) triangles.push(p.triangles);
    else triangles.set(p.triangles, at);
    at += p.triangles.length;
  }
  return [triangles, counts];
}

/**
 * The model as a PLY file, binary little endian or text: metres, z up, each vertex in its piece's colour. Made in ply.wasm
 * (write.rs, operation 2) once a program hands this slot the module and moduleWritesPly says so, else here. The same
 * bytes either way.
 */
export function exportPly(model: Model3D, version: PlyVersion = PLY_DEFAULT): Uint8Array {
  if (!PLY_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write PLY ${String(version)} (it writes ${PLY_VERSIONS.join(", ")})`);
  const pieces = model.layers.flatMap((layer) => layer.objects.flatMap((obj) => obj.pieces));
  const clouds: ModelPoints[] = model.layers.flatMap((layer) => layer.objects.flatMap((obj) => (obj.points ? [obj.points] : [])));
  const ascii = version === "ascii";
  if (wasm.module() && pieces.every((p) => p.triangles instanceof Float32Array)) {
    if (!clouds.length) {
      if (moduleWritesPly(numbersOf(pieces), pieces.length, ascii)) {
        const out = wasm.call(2, [...plyFlat(pieces), version]);
        if (out !== NO_WASM) return out as Uint8Array;
      }
    } else {
      // a model with point clouds goes to operation 3: the clouds as their typed arrays cross, and the module's memory
      // (input and estimated output, the text's lines at 90 bytes a vertex) under MODULE_PLY_SAFE_BYTES
      const flat = plyCloudsFlat(clouds);
      let points = 0;
      for (let k = 0; flat && k < clouds.length; k++) points += flat[0][5 * k]!;
      const numbers = numbersOf(pieces);
      if (flat && points >= MODULE_CLOUD_MIN_POINTS) {
        const vertices = numbers / 3 + points;
        const input = 8 * numbers + 16 * points;
        const output = ascii ? 90 * vertices + 36 * (numbers / 9) : 15 * vertices + 13 * (numbers / 9);
        if (input + 2 * output <= MODULE_PLY_SAFE_BYTES) {
          const out = wasm.call(3, [...plyFlat(pieces), version, flat[0], flat[1], flat[2]]);
          if (out !== NO_WASM) return out as Uint8Array;
        }
      }
    }
  }
  return exportPlyTs(model, version);
}

/**
 * The point clouds as operation 3 takes them after the pieces (write.rs's clouds_of): meta, five numbers a cloud (its
 * point count, its origin in mm, whether it has colours), each cloud's xyz and its colours (empty where none). Null when
 * a cloud's arrays don't match its points, so the TypeScript writes the model.
 */
export function plyCloudsFlat(clouds: readonly ModelPoints[]): [Float64Array, Float32Array[], Uint8Array[]] | null {
  const meta = new Float64Array(5 * clouds.length);
  const xyz: Float32Array[] = [];
  const rgb: Uint8Array[] = [];
  for (const [k, c] of clouds.entries()) {
    if (!(c.xyz instanceof Float32Array) || c.xyz.length % 3 !== 0) return null;
    const points = c.xyz.length / 3;
    if (c.rgb && !(c.rgb instanceof Uint8Array && c.rgb.length === 3 * points)) return null;
    const [ox, oy, oz] = c.origin;
    meta.set([points, ox, oy, oz, c.rgb ? 1 : 0], 5 * k);
    xyz.push(c.xyz);
    rgb.push(c.rgb ?? new Uint8Array(0));
  }
  return [meta, xyz, rgb];
}

// the module's warm-up (format's WasmSlot.warmWith): two made-up pieces of 8 triangles in two colours, one with a
// squashed triangle and a shared corner, written as text and as binary (operation 2; here plyFlat too), and a made-up
// text file read (operation 0, parsePly), so each one's usual code runs
const warmPieces = (): { triangles: Float32Array; color: string }[] => {
  const piece = (dx: number): Float32Array => {
    const t: number[] = [];
    for (let i = 0; i < 8; i++) t.push(dx + i, 0, 0, dx + i + 1, 0, 0.25, dx + i, 1.5, i === 3 ? 0 : 0.75);
    t.splice(27, 9, dx + 3, 0, 0, dx + 3, 0, 0, dx + 3, 0, 0);
    return Float32Array.from(t);
  };
  return [
    { triangles: piece(0), color: "#c08040" },
    { triangles: piece(10), color: "#4080c0" },
  ];
};
const WARM_TEXT = "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0 255 0 0\n1 0 0 0 255 0\n0 1 0.5 0 0 255\n3 0 1 2\n";
wasm.warmWith(
  () => [
    [2, [...plyFlat(warmPieces()), "ascii"]],
    [2, [...plyFlat(warmPieces()), "binary"]],
    [0, [new TextEncoder().encode(WARM_TEXT), "warm.ply", undefined]],
  ],
  () => {
    for (const version of PLY_VERSIONS) wasm.call(2, [...plyFlat(warmPieces()), version]);
    wasm.call(0, [new TextEncoder().encode(WARM_TEXT), "warm.ply", undefined]);
  },
);

/** A float32 at `at`, little-endian; a NaN is written as the canonical quiet NaN, whatever the engine would give. */
function setF32(dv: DataView, at: number, v: number): void {
  if (Number.isNaN(v)) dv.setUint32(at, 0x7fc00000, true);
  else dv.setFloat32(at, v, true);
}

function exportPlyTs(model: Model3D, version: PlyVersion): Uint8Array {
  // metres, the vertices' positions; 0..255 bytes, their colours; vertex indices, three to a triangle
  const xyz: number[] = [];
  const rgb: number[] = [];
  const tri: number[] = [];
  for (const layer of model.layers) {
    for (const obj of layer.objects) {
      for (const piece of obj.pieces) {
        const t = piece.triangles;
        const colour = bytesOf(piece.color);
        const index = new Map<string, number>();
        const vertex = (i: number): number => {
          const key = `${t[i]},${t[i + 1]},${t[i + 2]}`;
          let v = index.get(key);
          if (v === undefined) {
            v = xyz.length / 3;
            index.set(key, v);
            xyz.push(t[i] / 1000, t[i + 1] / 1000, t[i + 2] / 1000);
            rgb.push(...colour);
          }
          return v;
        };
        for (let i = 0; i + 9 <= t.length; i += 9) {
          if (squashed(t, i)) continue;
          tri.push(vertex(i), vertex(i + 3), vertex(i + 6));
        }
      }
    }
  }
  const clouds: ModelPoints[] = model.layers.flatMap((layer) => layer.objects.flatMap((obj) => (obj.points ? [obj.points] : [])));
  let np = 0;
  for (const c of clouds) np += Math.floor(c.xyz.length / 3);
  const meshVertices = xyz.length / 3;
  const nv = meshVertices + np;
  const nf = tri.length / 3;
  const head = new TextEncoder().encode(
    [
      "ply",
      version === "ascii" ? "format ascii 1.0" : "format binary_little_endian 1.0",
      "comment Rodeo 3D model, metres, z up",
      `element vertex ${nv}`,
      "property float x",
      "property float y",
      "property float z",
      "property uchar red",
      "property uchar green",
      "property uchar blue",
      `element face ${nf}`,
      "property list uchar int vertex_indices",
      "end_header",
      "",
    ].join("\n"),
  );
  if (version === "ascii") {
    // a line a vertex and a line a face, the floats as short as they read back the same; encoded a block of lines at a
    // time, as a scan's millions of lines are too many for one string
    const enc = new TextEncoder();
    const blocks: Uint8Array[] = [head];
    let lines: string[] = [];
    const line = (text: string): void => {
      lines.push(text);
      if (lines.length === 65_536) {
        blocks.push(enc.encode(`${lines.join("\n")}\n`));
        lines = [];
      }
    };
    for (let v = 0; v < meshVertices; v++) line(`${Math.fround(xyz[3 * v])} ${Math.fround(xyz[3 * v + 1])} ${Math.fround(xyz[3 * v + 2])} ${rgb[3 * v]} ${rgb[3 * v + 1]} ${rgb[3 * v + 2]}`);
    for (const c of clouds) {
      const [ox, oy, oz] = c.origin;
      for (let i = 0; i + 2 < c.xyz.length; i += 3) {
        const r = c.rgb ? `${c.rgb[i]} ${c.rgb[i + 1]} ${c.rgb[i + 2]}` : "255 255 255";
        line(`${Math.fround((ox + c.xyz[i]) / 1000)} ${Math.fround((oy + c.xyz[i + 1]) / 1000)} ${Math.fround((oz + c.xyz[i + 2]) / 1000)} ${r}`);
      }
    }
    for (let f = 0; f < nf; f++) line(`3 ${tri[3 * f]} ${tri[3 * f + 1]} ${tri[3 * f + 2]}`);
    if (lines.length) blocks.push(enc.encode(`${lines.join("\n")}\n`));
    let size = 0;
    for (const b of blocks) size += b.length;
    const text = new Uint8Array(size);
    let at = 0;
    for (const b of blocks) {
      text.set(b, at);
      at += b.length;
    }
    return text;
  }
  // a vertex is 15 bytes (three floats, three bytes); a triangle 13 (a count of 3, three ints)
  const out = new Uint8Array(head.length + 15 * nv + 13 * nf);
  out.set(head);
  const dv = new DataView(out.buffer);
  let at = head.length;
  for (let v = 0; v < meshVertices; v++, at += 15) {
    setF32(dv, at, xyz[3 * v]);
    setF32(dv, at + 4, xyz[3 * v + 1]);
    setF32(dv, at + 8, xyz[3 * v + 2]);
    dv.setUint8(at + 12, rgb[3 * v]);
    dv.setUint8(at + 13, rgb[3 * v + 1]);
    dv.setUint8(at + 14, rgb[3 * v + 2]);
  }
  for (const c of clouds) {
    const [ox, oy, oz] = c.origin;
    for (let i = 0; i + 2 < c.xyz.length; i += 3, at += 15) {
      setF32(dv, at, (ox + c.xyz[i]) / 1000);
      setF32(dv, at + 4, (oy + c.xyz[i + 1]) / 1000);
      setF32(dv, at + 8, (oz + c.xyz[i + 2]) / 1000);
      out[at + 12] = c.rgb ? c.rgb[i] : 255;
      out[at + 13] = c.rgb ? c.rgb[i + 1] : 255;
      out[at + 14] = c.rgb ? c.rgb[i + 2] : 255;
    }
  }
  for (let f = 0; f < nf; f++, at += 13) {
    dv.setUint8(at, 3);
    for (let k = 0; k < 3; k++) dv.setInt32(at + 1 + 4 * k, tri[3 * f + k], true);
  }
  return out;
}

/** A piece's "#rrggbb" as 0..255 bytes; black when it is not one. */
function bytesOf(css: string): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(css);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 0, 0];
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
