// Checks building.wasm (the Rust in ../rust, module 16: member.rs, op 1601 linearMember and op 1602 columnSection) against
// memberShapes.ts's TypeScript bodies (linearMemberTs, columnSectionTs): the same left and right edges, caps and centre
// marks to the bit, or the same message, on seeded made-up members and columns. A steel section stays in TypeScript, so it
// is only checked for the routed export. Then checks the routed exports and times the TypeScript against the module for a
// typical member and column. Run from web/:
//   npx tsx packages/building/src/memberWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import type { SteelSize } from "@rodeo.build/stage/detailShapes";
import { wasm } from "./wasm.ts";
import { columnSection, columnSectionTs, linearMember, linearMemberTs, type LinearMember, type MemberPlan, type MemberProfile } from "./memberShapes.ts";

let failures = 0;
let linValid = 0;
let linPlans = 0;
let linMessages = 0;
let linHanded = 0;
let colValid = 0;
let colMessages = 0;
let colHanded = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** The TypeScript's answer, or undefined when it throws. */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

const flat = (ps: readonly Pt[]): number[] => ps.flatMap((q) => [q.x, q.y]);

/** The plan as the module lays it out: edges, caps and marks as flat lists (caps and marks four numbers each). */
function flatOf(p: MemberPlan): unknown {
  return { left: flat(p.left), right: flat(p.right), caps: p.caps.flatMap((c) => flat(c)), marks: p.marks.flatMap((c) => flat(c)) };
}

function rawFlat(raw: unknown): unknown {
  const f = raw as Record<"left" | "right" | "caps" | "marks", ArrayLike<number>>;
  return { left: Array.from(f.left), right: Array.from(f.right), caps: Array.from(f.caps), marks: Array.from(f.marks) };
}

const rand = prng(0x6e3b);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

function randomPath(): Pt[] {
  const n = 2 + Math.floor(rand() * 4);
  const pts: Pt[] = [{ x: between(-4000, 4000), y: between(-4000, 4000) }];
  for (let i = 1; i < n; i++) {
    const last = pts[i - 1]!;
    pts.push({ x: last.x + between(-3000, 3000), y: last.y + between(-3000, 3000) });
  }
  return pts;
}

function randomMember(): LinearMember {
  const mark = rand() < 0.5 ? null : { length: pick([0, 50, 100, 300]), gap: pick([0, 50, 150]) };
  return {
    align: pick(["left", "centre", "right"] as const),
    offset: pick([0, 0, 25, -40, 120]),
    startOffset: pick([0, 0, -100, 150, 300, -500]),
    endOffset: pick([0, 0, -100, 150, 300]),
    startMiter: pick([0, 0, 15, -30, 45, 60, 70, -70]),
    endMiter: pick([0, 0, -15, 30, -45, 70, -70]),
    startCap: rand() < 0.5,
    endCap: rand() < 0.5,
    mark,
  };
}

function checkLinear(path: readonly Pt[], breadth: number, m: LinearMember, isValid: boolean): void {
  const tsOut = tsOr(() => linearMemberTs(path, breadth, m));
  const raw = strictOr(1601, [Float64Array.from(path.flatMap((q) => [q.x, q.y])), breadth, m]);
  const routed = tsOr(() => linearMember(path, breadth, m));
  if (raw === HANDED) {
    linHanded++;
    check(same(routed, tsOut), `member: handed input gives the TypeScript's answer`);
    return;
  }
  if (isValid) linValid++;
  check(tsOut !== undefined, `member: the TypeScript answers (valid=${isValid})`);
  if (tsOut === undefined) return;
  if (typeof tsOut === "string") {
    linMessages++;
    check(raw === tsOut, `member: the module gives the message "${tsOut}"`);
  } else {
    linPlans++;
    check(same(rawFlat(raw), flatOf(tsOut)), `member: module agrees with linearMemberTs`);
  }
  check(same(routed, tsOut), `member: routed linearMember agrees with linearMemberTs`);
}

function checkColumn(p: MemberProfile): void {
  const tsOut = tsOr(() => columnSectionTs(p));
  const routed = tsOr(() => columnSection(p));
  check(same(routed, tsOut), `column: routed columnSection agrees with columnSectionTs (${p.shape.kind})`);
  if (p.shape.kind === "steel") return;
  const raw = strictOr(1602, [p.shape.kind, p.size.depth, p.size.width]);
  if (raw === HANDED) {
    colHanded++;
    return;
  }
  colValid++;
  check(tsOut !== undefined, `column: the TypeScript answers (${p.shape.kind})`);
  if (tsOut === undefined) return;
  if (typeof tsOut === "string") {
    colMessages++;
    check(raw === tsOut, `column: the module gives the message "${tsOut}"`);
  } else {
    check(same(Array.from(raw as ArrayLike<number>), tsOut.flatMap((q) => [q.x, q.y])), `column: module agrees with columnSectionTs`);
  }
}

// valid made-up members: two to five clicks, breadths of 40 to 300 mm, ends run on or cut back, miters within 70 degrees
for (let i = 0; i < 2400; i++) checkLinear(randomPath(), pick([40, 50, 75, 120, 200, 300]), randomMember(), true);
// invalid ones: a single point, a breadth of 0, a miter past 70 degrees, end offsets that leave nothing, a breadth too big for the path
for (let i = 0; i < 240; i++) {
  const path = randomPath();
  const m = randomMember();
  const k = i % 4;
  if (k === 0) checkLinear([path[0]!, { ...path[0]! }], 100, m, false);
  else if (k === 1) checkLinear(path, 0, m, false);
  else if (k === 2) checkLinear(path, 100, { ...m, startMiter: 75 }, false);
  else checkLinear([{ x: 0, y: 0 }, { x: 800, y: 0 }], 100, { ...m, startOffset: 900, endOffset: 0 }, false);
}
// handed: a field that is not a number or a flag goes to the TypeScript, which gives its answer
for (let i = 0; i < 40; i++) {
  const path = randomPath();
  const m = randomMember();
  const k = i % 3;
  if (k === 0) checkLinear(path, 100, { ...m, offset: "25" as unknown as number }, false);
  else if (k === 1) checkLinear(path, 100, { ...m, startCap: 1 as unknown as boolean }, false);
  else checkLinear(path, 100, { ...m, mark: { length: "50" as unknown as number, gap: 0 } }, false);
}

// columns: round and rectangular ones (a steel section is checked against the TypeScript only)
const sizes = [0, 40, 50, 75, 150, 300, 600, 900, -20];
for (let i = 0; i < 1200; i++) {
  const kind = pick(["circle", "rect"] as const);
  checkColumn({ shape: { kind }, size: { depth: pick(sizes), width: pick(sizes), web: 6, flange: 9 } as SteelSize });
}
checkColumn({ shape: { kind: "steel", shape: "i" }, size: { depth: 300, width: 150, web: 9, flange: 12 } as SteelSize });
checkColumn({ shape: { kind: "steel", shape: "rd" }, size: { depth: 200, width: 200, web: 0, flange: 0 } as SteelSize });

// the typical member and column: routed equals TypeScript, and timings
const typicalPath: Pt[] = [
  { x: 0, y: 0 },
  { x: 4200, y: 1800 },
  { x: 6000, y: 1800 },
];
const typicalM: LinearMember = { align: "centre", offset: 0, startOffset: 0, endOffset: 0, startMiter: 0, endMiter: 0, startCap: true, endCap: true, mark: { length: 300, gap: 100 } };
check(same(linearMember(typicalPath, 150, typicalM), linearMemberTs(typicalPath, 150, typicalM)), "typical member: routed equals TypeScript");
const typicalCol: MemberProfile = { shape: { kind: "circle" }, size: { depth: 300, width: 300, web: 0, flange: 0 } as SteelSize };
check(same(columnSection(typicalCol), columnSectionTs(typicalCol)), "typical column: routed equals TypeScript");

function time(label: string, f: () => unknown, n: number): void {
  for (let i = 0; i < 200; i++) f();
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    best = Math.min(best, (performance.now() - t0) / n);
  }
  console.log(`time ${label}: ${(best * 1000).toFixed(1)} us`);
}
time("linear member, TypeScript", () => linearMemberTs(typicalPath, 150, typicalM), 3000);
time("linear member, module (routed)", () => linearMember(typicalPath, 150, typicalM), 3000);
time("circle column, TypeScript", () => columnSectionTs(typicalCol), 5000);
time("circle column, module (routed)", () => columnSection(typicalCol), 5000);

console.log(`member linear: ${linValid} valid compared (${linPlans} plans, ${linMessages} messages), ${linHanded} handed, ${failures} failures so far`);
console.log(`member column: ${colValid} valid compared (${colMessages} messages), ${colHanded} handed`);
console.log(failures === 0 ? `member: all ${linValid + colValid} valid and ${linHanded + colHanded} handed inputs agree with the TypeScript` : `member: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
