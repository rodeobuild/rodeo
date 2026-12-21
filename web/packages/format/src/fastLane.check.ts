// Checks the fast lane's in-place form (wasm.ts fastBuffer and fastRunIn, 2026-12-21) against fastInto, on a crate's
// module that answers the echo op every crate answers (999999: the input back, then as many zeros as its first number
// says): the answers equal fastInto's to the bit, the buffer grows for an input or answer bigger than it holds, a
// view taken before a call that grows the memory is detached and a fresh one reads the answer, and a module with no
// fast lane or no module in use gives null and -1 (strict throws). fitDistance (op 2315) in place equals fastNumber.
// The module is geom.wasm (the crate whose lib.rs exports the fast lane). Run from web/:
//   node --import tsx packages/format/src/fastLane.check.ts
import { readFileSync } from "node:fs";
import { NO_WASM, wasmSlot } from "./wasm.ts";

const ECHO = 999_999;
const FIT_DISTANCE = 2315;
let failures = 0;
let compared = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}`);
};
const same = (a: number, b: number): boolean => Object.is(a, b);

// no module in use: null, -1, and strict throws
const none = wasmSlot();
if (none.fastBuffer(3) !== null) fail("fastBuffer with no module in use gave a view");
if (none.fastRunIn(ECHO, 3) !== -1) fail("fastRunIn with no module in use did not give -1");
let threw = false;
try {
  none.fastRunIn(ECHO, 3, true);
} catch {
  threw = true;
}
if (!threw) fail("strict fastRunIn with no module did not throw");

const slot = wasmSlot();
await slot.use(readFileSync(new URL("../../geom/geom.wasm", import.meta.url)));
if (!slot.inUse()) throw new Error("geom.wasm did not start");

// the in-place answer for `input`, read as fastBuffer(k) after the call; a fresh array each time
function inPlace(op: number, input: ArrayLike<number>): Float64Array {
  const n = input.length;
  const view = slot.fastBuffer(n);
  if (view === null) throw new Error("fastBuffer gave no view on a module with a fast lane");
  if (view.length !== n) throw new Error(`fastBuffer(${n}) has length ${view.length}`);
  for (let i = 0; i < n; i++) view[i] = input[i]!;
  const k = slot.fastRunIn(op, n, true);
  if (k < 0) throw new Error(`fastRunIn gave ${k}`);
  const answer = slot.fastBuffer(k)!;
  return answer.slice(0, k);
}
// the same answer through fastInto (the existing form), the reference
function viaInto(op: number, input: ArrayLike<number>): Float64Array {
  const big = new Float64Array(Math.max(16, 4 * input.length + 8));
  let k = slot.fastInto(op, input, big, true);
  if (k > big.length) {
    const bigger = new Float64Array(k);
    k = slot.fastInto(op, input, bigger, true);
    return bigger.slice(0, k);
  }
  return big.slice(0, k);
}
function compare(what: string, got: Float64Array, want: Float64Array): void {
  if (got.length !== want.length) {
    fail(`${what}: ${got.length} numbers against ${want.length}`);
    return;
  }
  for (let i = 0; i < want.length; i++) {
    compared++;
    if (!same(got[i]!, want[i]!)) {
      fail(`${what}: number ${i} is ${got[i]} against ${want[i]}`);
      return;
    }
  }
}

let seed = 11;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 2 ** 32;
};
const specials = [0, -0, 1, -1, NaN, Infinity, -Infinity, Number.MIN_VALUE, Number.MAX_VALUE, 1 / 3];

// inputs of 0 to 70,000 numbers (past the buffer's first 16 and past fastCap), the answers equal fastInto's
for (const n of [0, 1, 2, 3, 15, 16, 17, 100, 1000, 70_000]) {
  for (const kind of [0, 1]) {
    const input = new Float64Array(n);
    for (let i = 0; i < n; i++) input[i] = kind === 0 ? specials[i % specials.length]! : (rnd() - 0.5) * 1e6;
    compare(`echo of ${n} (kind ${kind})`, inPlace(ECHO, input), viaInto(ECHO, input));
  }
}
// answers bigger than the input: the buffer grows here (k past fastCap), and past a million numbers the memory grows
for (const more of [1, 15, 16, 1000, 100_000, 3_000_000]) {
  const input = [more, 5, -0, NaN];
  const got = inPlace(ECHO, input);
  compare(`echo asking for ${more} more`, got, viaInto(ECHO, input));
  if (got.length !== 4 + more) fail(`echo asking for ${more} more gave ${got.length}`);
  // a small call straight after reads the new memory
  const small = slot.fastNumber(ECHO, [-2], true);
  if (!same(small as number, -2)) fail(`a call after an answer of ${more} more gave ${String(small)}`);
}

// a view taken before a call that grows the memory is detached: it has length 0 and must not be read, and a fresh one
// reads the answer written by the call
{
  const stale = slot.fastBuffer(3)!;
  stale[0] = 30_000_000;
  stale[1] = 1;
  stale[2] = 2;
  const k = slot.fastRunIn(ECHO, 3, true);
  if (k !== 3 + 30_000_000) fail(`the answer of a 30 million zeros call gave length ${k}`);
  // 240 MB of answer: the memory grows past what it was, so the view taken before the call is detached
  if (stale.length !== 0) fail("a view taken before a call that grew the memory is still attached");
  const fresh = slot.fastBuffer(k)!;
  compared += 3;
  if (fresh[0] !== 30_000_000 || fresh[1] !== 1 || fresh[2] !== 2 || fresh[k - 1] !== 0) fail("the fresh view after the growth reads the wrong answer");
}

// the input read back is the same bits in place as through fastInto, including -0, NaN and infinities
{
  const input = Float64Array.of(3, -0, NaN, Infinity);
  compare("in-place specials", inPlace(ECHO, input), viaInto(ECHO, input));
}

// an empty input: no numbers written, the answer is 0 numbers
{
  const k = slot.fastRunIn(ECHO, 0, true);
  if (k !== 0) fail(`an empty in-place call gave ${k}`);
  if (slot.fastBuffer(0)!.length !== 0) fail("fastBuffer(0) is not empty");
}

// a real op: fitDistance in place against fastNumber, to the bit
for (const r of [...specials, 0.5, 12.25, 1e9]) {
  for (const a of [...specials, 1, 40, 89.9, 200]) {
    const view = slot.fastBuffer(2)!;
    view[0] = r;
    view[1] = a;
    const k = slot.fastRunIn(FIT_DISTANCE, 2, true);
    const got = slot.fastBuffer(k)![0]!;
    const want = slot.fastNumber(FIT_DISTANCE, [r, a], true) as number;
    compared++;
    if (k !== 1 || !same(got, want)) fail(`fitDistance in place (${r}, ${a}): ${k} ${got} against ${want}`);
  }
}

// an op the crate has not: fastRunIn gives -1, strict throws
if (slot.fastRunIn(123_456, 1) !== -1) fail("fastRunIn of an op with no fast form did not give -1");
threw = false;
try {
  slot.fastRunIn(123_456, 1, true);
} catch {
  threw = true;
}
if (!threw) fail("strict fastRunIn of an op with no fast form did not throw");

// a module with no fast lane (wasm.use(null) goes back to the TypeScript): null and -1
await slot.use(null);
if (slot.fastBuffer(3) !== null) fail("fastBuffer after the module was dropped gave a view");
if (slot.fast(ECHO, [1]) !== NO_WASM) fail("fast after the module was dropped answered");

console.log(`${compared.toLocaleString("en")} numbers compared, ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
