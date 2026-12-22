// Checks held strokes (rust/src/paint_stroke.rs, raster.wasm module 39, ops 3907 hold, 3908 drop, 3911 brush, 3912 pencil)
// against the TypeScript bodies (brushDabsTs, pencilDabsTs). A stroke of many moves goes on made-up pictures (1 × 1 up to
// 300 × 200), each move one to eight dabs at points inside, on the edges and outside the picture, sizes 1 to 60, hardness 0 to
// 100, Opacity, Flow and every blend mode except dissolve, with and without a pixel selection, and now and then a move with a
// non-finite dab (the TypeScript's own fallback). The module's stroke runs through brushDabs / pencilDabs (the editor's path,
// which holds the stroke once its window traffic has cut the picture's bytes); the reference runs the TypeScript body. After
// EVERY move the whole picture (Object.is), the coverage and the dirty box are compared. Some strokes lose the module in the
// middle (the module is started afresh): the stroke must be held again from the TypeScript's state, with the same bytes. Each
// stroke ends with heldStrokeEnd, as the Paint tool's release does, and the next stroke on the same picture starts afresh.
// Every module call runs strict. The check also counts the calls: holds (3907) and session moves (3911, 3912) must happen.
// Run from web/:
//   npx tsx packages/raster/src/paint/heldStrokeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { BLEND_MODES } from "../blend.ts";
import { wasm } from "../wasm.ts";
import type { Mask, Raster, Rgb } from "../types.ts";
import { brushDabs, brushDabsTs, pencilDabs, pencilDabsTs, type BrushOpts, type PencilOpts } from "./basicStroke.ts";
import { heldStrokeEnd } from "./heldStroke.ts";
import { coverOfS, type PaintStroke } from "./paintBatch.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const counts = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 3905 && op <= 3912 && wasm.inUse()) {
    counts.set(op, (counts.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function picture(r: () => number, w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(r() * 256);
  return { width: w, height: h, data };
}

function maskOf(r: () => number, w: number, h: number): Mask {
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = r() < 0.2 ? 0 : Math.floor(r() * 256);
  return { width: w, height: h, data };
}

function strokeOf(pic: Raster, mask: Mask | null): PaintStroke {
  return {
    raster: { width: pic.width, height: pic.height, data: new Uint8ClampedArray(pic.data) },
    before: { width: pic.width, height: pic.height, data: new Uint8ClampedArray(pic.data) },
    mask,
    dirty: null,
    state: {},
  };
}

/** The moves of a stroke: a path with a few dabs a move, some at the edges or outside, now and then a non-finite dab. */
function movesOf(r: () => number, w: number, h: number, count: number): number[][] {
  const moves: number[][] = [];
  let x = r() * w;
  let y = r() * h;
  for (let m = 0; m < count; m++) {
    const n = 1 + Math.floor(r() * 8);
    const pts: number[] = [];
    for (let k = 0; k < n; k++) {
      x += (r() - 0.5) * 6;
      y += (r() - 0.5) * 6;
      if (r() < 0.04) x = -r() * 40 + (r() < 0.5 ? 0 : w + 40);
      pts.push(x, y);
    }
    if (r() < 0.03) pts[0] = Number.NaN;
    moves.push(pts);
    if (r() < 0.05) {
      x = r() * w;
      y = r() * h;
    }
  }
  return moves;
}

/** The moves a stroke makes on one picture, compared after every move. Returns the differences found. */
async function sameStroke(label: string, pic: Raster, mask: Mask | null, moves: number[][], tsMove: (s: PaintStroke, pts: number[]) => void, modMove: (s: PaintStroke, pts: number[]) => void, loseAt: number): Promise<number> {
  const ref = strokeOf(pic, mask);
  const sm = strokeOf(pic, mask);
  let differences = 0;
  for (let m = 0; m < moves.length; m++) {
    if (m === loseAt) {
      // the module starts afresh: nothing it held survives
      await wasm.use(null);
      await wasm.use(bytes);
    }
    tsMove(ref, moves[m]);
    modMove(sm, moves[m]);
    const a = ref.raster.data;
    const b = sm.raster.data;
    let bad = 0;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) bad++;
    const ca = coverOfS(ref);
    const cb = coverOfS(sm);
    for (let i = 0; i < ca.length; i++) if (!Object.is(ca[i], cb[i])) bad++;
    const da = JSON.stringify(ref.dirty);
    const db = JSON.stringify(sm.dirty);
    if (da !== db) bad++;
    if (bad) {
      differences++;
      if (differences < 4) console.log(`  ${label}: move ${m} differs in ${bad} places`);
    }
  }
  heldStrokeEnd(sm);
  return differences;
}

async function main(): Promise<void> {
  await wasm.use(bytes);
  const r = prng(20261222);
  let strokes = 0;
  let moves = 0;
  let differences = 0;
  const sizes: [number, number][] = [
    [1, 1], [1, 9], [9, 1], [2, 2], [3, 5], [17, 9], [33, 21], [64, 48], [300, 200],
  ];
  for (let round = 0; round < 18; round++) {
    const [w, h] = sizes[round % sizes.length];
    const pic = picture(r, w, h);
    const withMask = round % 3 === 1;
    const mask = withMask ? maskOf(r, w, h) : null;
    const isPencil = round % 4 === 3;
    const modes = BLEND_MODES.filter((m) => m.id !== "dissolve");
    const mode = modes[Math.floor(r() * modes.length)].id;
    const fg: Rgb = { r: Math.floor(r() * 256), g: Math.floor(r() * 256), b: Math.floor(r() * 256) };
    const count = w * h > 20000 ? 400 : 120;
    const mv = movesOf(r, w, h, count);
    const loseAt = round % 5 === 4 ? Math.floor(count / 2) : -1;
    if (isPencil) {
      const o: PencilOpts = { size: 1 + Math.floor(r() * 20), opacity: 10 + Math.floor(r() * 90), mode, colour: fg };
      differences += await sameStroke(`pencil ${w}×${h} round ${round}`, pic, mask, mv, (s, p) => pencilDabsTs(s, p, o), (s, p) => pencilDabs(s, p, o), loseAt);
    } else {
      const o: BrushOpts = { size: 1 + Math.floor(r() * 60), hardness: Math.floor(r() * 101), opacity: 10 + Math.floor(r() * 90), flow: 10 + Math.floor(r() * 90), mode, fg };
      differences += await sameStroke(`brush ${w}×${h} round ${round}`, pic, mask, mv, (s, p) => brushDabsTs(s, p, o), (s, p) => brushDabs(s, p, o), loseAt);
    }
    strokes++;
    moves += mv.length;
  }
  console.log(`held strokes: ${strokes} strokes, ${moves} moves; picture, coverage and dirty box compared after every move, ${differences} differences`);
  check(differences === 0, "held strokes differ from the TypeScript");
  const holds = counts.get(3907) ?? 0;
  const brushMoves = counts.get(3911) ?? 0;
  const pencilMoves = counts.get(3912) ?? 0;
  console.log(`module calls: hold ${holds}, brush moves ${brushMoves}, pencil moves ${pencilMoves}, drops ${counts.get(3908) ?? 0}`);
  check(holds > 0 && brushMoves > 0 && pencilMoves > 0, "the held path ran (holds and session moves)");
  await wasm.use(null);
  console.log(failures === 0 ? "held strokes: all checks passed" : `held strokes: ${failures} failed`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main();
