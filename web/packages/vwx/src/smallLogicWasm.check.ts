// Checks small_logic.rs (ops 1415 isRodeoName, 1416 growBoxFaces, 1417 withFont) against isRodeoNameTs, growBoxFacesTs and
// withFontTs, to the bit: names with the ".rodeo" ending in any capitals and near misses; boxes (null, or six numbers
// with infinities); parts whose faces are made-up and whose starts are in range or not; font lists built from an empty list
// and names of 0 to 254 characters (and past the limit, which must throw the same error in both). A hand-off counts and is
// not compared. Run from web/: node --expose-gc --import tsx packages/vwx/src/smallLogicWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { growBoxFacesTs } from "./edit.ts";
import { withFontTs } from "./fonts.ts";
import { isRodeoNameTs } from "./rodeoFile.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(1415);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;

function deepSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.constructor !== b.constructor) return false;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepSame(v, b[i]));
  }
  return false;
}

let compared = 0;
let handedOver = 0;
let nonEmpty = 0;
let failures = 0;
const shown: string[] = [];

// run the module and the TypeScript on the same input; a throw on both must give the same message
function both(op: 1415 | 1416 | 1417, args: unknown[], ts: () => unknown, label: string): void {
  let want: unknown;
  let wantErr: string | null = null;
  try {
    want = ts();
  } catch (e) {
    wantErr = (e as Error).message;
  }
  let got: unknown;
  let gotErr: string | null = null;
  try {
    got = wasm.strict(op, args);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    gotErr = (e as Error).message;
  }
  compared++;
  if (gotErr !== null || wantErr !== null) {
    if (gotErr !== wantErr) {
      failures++;
      if (shown.length < 8) shown.push(`${label}: module error ${gotErr} TS error ${wantErr}`);
    }
    return;
  }
  if (got !== undefined && got !== null && (typeof got !== "boolean" || got)) nonEmpty++;
  if (!deepSame(got, want)) {
    failures++;
    if (shown.length < 8) shown.push(`${label}: module ${JSON.stringify(got)} TS ${JSON.stringify(want)}`);
  }
}

// isRodeoName
const NAMES = [".rodeo", ".RODEO", "x.rodeo", "a.RoDeO", "rodeo", "a.rodeo.bak", "a.rodeo ", "a.rodeo\n", "", ".rodeo.", "é.rodeo", "a.rodeo ", "name.rodeo2"];
for (const n of NAMES) both(1415, [n], () => isRodeoNameTs(n), `name ${JSON.stringify(n)}`);
const CHARS = "abcdefRODEO.-_ 0";
for (let i = 0; i < 3000; i++) {
  let s = "";
  const len = Math.floor(rnd() * 12);
  for (let k = 0; k < len; k++) s += CHARS[Math.floor(rnd() * CHARS.length)];
  if (rnd() < 0.3) s += pick([".rodeo", ".RoDeO", ".rodeoo"]);
  both(1415, [s], () => isRodeoNameTs(s), `random name ${JSON.stringify(s)}`);
}

// growBoxFaces
const BOXES: (number[] | null)[] = [null, [0, 0, 0, 1, 1, 1], [-5, -5, -5, 5, 5, 5], [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]];
for (let i = 0; i < 2500; i++) {
  const box = rnd() < 0.5 ? pick(BOXES) : [0, 1, 2, 3, 4, 5].map(() => (rnd() - 0.5) * 20);
  const faces = 1 + Math.floor(rnd() * 5);
  const starts: number[] = [0];
  const xyz: number[] = [];
  for (let f = 0; f < faces; f++) {
    const corners = Math.floor(rnd() * 6);
    for (let c = 0; c < corners * 3; c++) xyz.push((rnd() - 0.5) * 100);
    starts.push(xyz.length);
  }
  const part = { xyz: new Float64Array(xyz), starts: new Uint32Array(starts) };
  both(1416, [box, part], () => growBoxFacesTs(box as never, part as never), `box ${JSON.stringify(box)} part ${i}`);
}
// a part whose starts run past its points: the TypeScript reads undefined there, so it is handed over
both(1416, [null, { xyz: new Float64Array([1, 2, 3]), starts: new Uint32Array([0, 9]) }], () => growBoxFacesTs(null, { xyz: new Float64Array([1, 2, 3]), starts: new Uint32Array([0, 9]) } as never), "past the end");
both(1416, [null, { xyz: new Float64Array([]), starts: new Uint32Array([0]) }], () => growBoxFacesTs(null, { xyz: new Float64Array([]), starts: new Uint32Array([0]) } as never), "no faces, no box");

// withFont: lists built up from an empty one, names of several lengths, and names past the limit
let list: Uint8Array = new Uint8Array(0x52);
const LEN = [1, 2, 10, 60, 253, 254, 255];
for (let i = 0; i < 1500; i++) {
  const n = pick(LEN);
  let name = "";
  for (let k = 0; k < n; k++) name += String.fromCharCode(32 + Math.floor(rnd() * 95));
  if (n === 0) name = "";
  const base = list;
  both(1417, [base, name], () => withFontTs(base, name), `font ${n} characters`);
  if (rnd() < 0.2) list = withFontTs(list, name.slice(0, 1 + Math.floor(rnd() * 20)) || "A");
  if (list.length > 6000) list = new Uint8Array(new ArrayBuffer(0x52));
}
both(1417, [new Uint8Array(0x52), ""], () => withFontTs(new Uint8Array(0x52), ""), "empty name");
both(1417, [new Uint8Array(0x52), "é"], () => withFontTs(new Uint8Array(0x52), "é"), "non-ASCII name");
both(1417, [new Uint8Array(10), "Arial"], () => withFontTs(new Uint8Array(10), "Arial"), "short list");

console.log(`smallLogicWasm: ${compared} cases compared with the module, ${handedOver} handed over, ${nonEmpty} non-trivial answers`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`smallLogicWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("smallLogicWasm: all match");

// timings, warm
{
  const N = 20000;
  const box = [0, 0, 0, 1, 1, 1];
  const part = { xyz: new Float64Array(300), starts: new Uint32Array([0, 90, 300]) };
  for (let i = 0; i < 200; i++) {
    growBoxFacesTs(box, part as never);
    wasm.strict(1416, [box, part]);
  }
  let t0 = performance.now();
  for (let i = 0; i < N; i++) growBoxFacesTs(box, part as never);
  const tsUs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(1416, [box, part]);
  const modUs = ((performance.now() - t0) * 1000) / N;
  console.log(`  growBoxFaces (100 points): ${tsUs.toFixed(2)} us TS / ${modUs.toFixed(2)} us module, per call`);
}
