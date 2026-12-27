// Checks archicad.wasm's operations 500 (openingRunKey), 501 (objectRunKey), 502 (imageFillKeys), 503 (textureKeys), 504
// (paletteTable) and 505 (archicadNotes) against their TypeScript bodies (openingRunKeyTs, objectRunKeyTs, imageFillKeysTs,
// textureKeysTs, paletteTableTs, archicadNotesTs), value for value (differ), on thousands of made-up inputs: file names and
// parameters with extensions, cases, spaces and non-ASCII letters; numbers from zero, -0, NaN and infinities to 1e21 and 1e-7;
// fills and surfaces of every kind; palettes with good, short, upper-case and broken CSS colours; notes with hidden, used and
// unused layers, problem records that share keys, and counts past a thousand; layers that only double another. Where the TypeScript throws, the module must too
// (wasm.strict throws, or hands the input to the TypeScript, which is counted and not compared). Timed at the end: the
// TypeScript against the module, warm, per call.
//
//   npx tsx packages/archicad/src/archicadKeysWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { openingRunKeyTs, objectRunKeyTs, archicadNotes, archicadNotesTs } from "./building.ts";
import { imageFillKeysTs, textureKeysTs } from "./imageColors.ts";
import { paletteTableTs } from "./model.ts";
import type { ArchicadRead } from "./read.ts";
import type { EditSession } from "@rodeo.build/vwx";
import type { Category } from "@rodeo.build/vwx/building";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    if (failures < 20) console.log(`FAIL ${what}`);
  }
}

await wasm.use(readFileSync(new URL("../archicad.wasm", import.meta.url)));
check(wasm.inUse(), "archicad.wasm starts");

let seed = 0x6b3e;
const rand = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 2 ** 32;
};
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

const LETTERS = ["a", "B", "3", " ", "é", "ß", "Σ", "/", ".", "|", "Ä", "x", "PNG", "jpg", "🙂"];
const word = (): string => {
  let s = "";
  for (let n = Math.floor(rand() * 7); n > 0; n--) s += pick(LETTERS);
  return s;
};
const nums = (): number => pick([0, -0, 1, 2.5, 1.0004, -3.14159, NaN, Infinity, -Infinity, 1e21, 1e-7, 123456.7891, rand() * 1000, rand() * 1e-3, 0.0005]);
const fileName = (): string => pick([word(), word() + ".pln", word() + ".PNG", word() + ".jpeg", word() + ".ab", word() + ".", "", "x.tiff", word() + " .PNG"]);
const params = (): unknown => pick<unknown>([undefined, {}, { a: 1, b: "x" }, { w: word(), n: nums() }, [1, 2], "text", 3, null, { deep: { k: [1, word()] } }]);

/** Runs a TypeScript body and the module on one input: a value, or "error" when the body throws. */
function both(ts: () => unknown, op: number, input: unknown): { ts: unknown; rust: unknown; handed: boolean } {
  let t: unknown;
  try {
    t = ts();
  } catch {
    t = "error";
  }
  let r: unknown;
  let handed = false;
  try {
    r = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) handed = true;
    else if (!(e instanceof Error)) throw e;
    r = "error";
  }
  return { ts: t, rust: r, handed };
}

let compared = 0;
let handed = 0;
let nonEmpty = 0;

// openingRunKey and objectRunKey (the library part's parts as the routed functions build them)
type Part = { libPart?: { fileName: string }; params: unknown; mirrored?: boolean; otherSide?: boolean; refSide?: boolean; revealDepthFromSide?: number };
for (let i = 0; i < 4000; i++) {
  const o: Part = { params: params(), mirrored: pick([true, false, undefined]), otherSide: pick([true, false, undefined]), refSide: pick([true, false, undefined]), revealDepthFromSide: pick([0, 0.1, 0.13, -0.01, 1 / 3, undefined]) };
  if (rand() < 0.8) o.libPart = { fileName: fileName() };
  const t = nums();
  const w = nums();
  const h = nums();
  const open = { libPart: !!o.libPart, fileName: o.libPart?.fileName, params: o.libPart ? JSON.stringify(o.params) : undefined, t, width: w, height: h, mirrored: o.mirrored, otherSide: o.otherSide, refSide: o.refSide, reveal: o.revealDepthFromSide };
  const p = both(() => openingRunKeyTs(o as never, t, w, h), 500, open);
  const d = differ(p.rust, p.ts);
  check(d === "", `openingRunKey ${i}: ${d}`);
  if (p.handed) handed++;
  compared++;
  if (typeof p.ts === "string") nonEmpty++;

  const obj = { libPart: !!o.libPart, fileName: o.libPart?.fileName, params: o.libPart ? JSON.stringify(o.params) : undefined };
  const q = both(() => objectRunKeyTs(o as never), 501, obj);
  const e = differ(q.rust, q.ts);
  check(e === "", `objectRunKey ${i}: ${e}`);
  if (q.handed) handed++;
  compared++;
}

// imageFillKeys and textureKeys
for (let i = 0; i < 3000; i++) {
  const fills = Array.from({ length: Math.floor(rand() * 8) }, () => ({ kind: pick(["image", "image", "solid", undefined]) as string, image: pick<string | undefined>([fileName(), fileName(), undefined, ""]) }));
  const surfaces = Array.from({ length: Math.floor(rand() * 8) }, () => ({ texture: pick<{ name: string } | undefined>([{ name: fileName() }, { name: fileName() }, undefined, { name: "" }]) }));
  const r = { attributes: { fills, surfaces } } as unknown as ArchicadRead;
  const a = both(() => [...imageFillKeysTs(r)], 502, fills.map((f) => ({ kind: f.kind, image: f.image })));
  check(differ(a.rust, a.ts) === "", `imageFillKeys ${i}: ${differ(a.rust, a.ts)}`);
  if (a.handed) handed++;
  const b = both(() => [...textureKeysTs(r)], 503, surfaces.map((s) => ({ name: s.texture?.name })));
  check(differ(b.rust, b.ts) === "", `textureKeys ${i}: ${differ(b.rust, b.ts)}`);
  if (b.handed) handed++;
  compared += 2;
  if (Array.isArray(a.ts) && a.ts.length) nonEmpty++;
  if (Array.isArray(b.ts) && b.ts.length) nonEmpty++;
}

// paletteTable: CSS colours that take the regular expression and some that don't
const CSS = ["#ffffff", "#ABCDEF", "#0a1B2c", "#abc", "#abcdeg", "x#ffffff", "#ffffff tail", "#12345", "rgb(1,2,3)", "#", "#00ff00ff", "", "#FFFFFF"];
for (let i = 0; i < 3000; i++) {
  const list = Array.from({ length: Math.floor(rand() * 12) }, () => ({ index: pick([0, 1, 7, 255, 256, 1.5, nums()]), css: pick(CSS) }));
  const s = { doc: { colors: () => list } } as unknown as EditSession;
  const p = both(() => paletteTableTs(s), 504, list.map((c) => ({ index: c.index, css: c.css })));
  check(differ(p.rust, p.ts) === "", `paletteTable ${i}: ${differ(p.rust, p.ts)}`);
  if (p.handed) handed++;
  compared++;
  if (Array.isArray(p.ts) && p.ts.length) nonEmpty++;
}

// archicadNotes: a fresh set of categories for each side, since the TypeScript clears the hidden flags it is handed
for (let i = 0; i < 4000; i++) {
  const approximated = new Map<string, unknown>(Array.from({ length: Math.floor(rand() * 3) }, () => [word() + "x", 1] as [string, unknown]));
  const hiddenFlags = Array.from({ length: Math.floor(rand() * 6) }, () => pick([true, true, false, undefined]));
  const used = Array.from({ length: Math.floor(rand() * 6) }, () => pick([0, 1, 2, 3, 5, 0.5, -1, 1]));
  const elements = [used.map((category) => ({ category }))];
  const problemsByRead = Array.from({ length: Math.floor(rand() * 4) }, () => {
    const rec: Record<string, number> = {};
    for (let k = Math.floor(rand() * 3); k > 0; k--) rec[pick(["Walls", "Slabs", "wall", "2"])!] = pick([1, 2, 999, 1234, 1234567, 0, 3]);
    return rec;
  });
  const textured = rand() < 0.3;
  const fresh = (): Category[] => hiddenFlags.map((h) => ({ hidden: h, name: "c" }) as unknown as Category);
  const tsCats = fresh();
  let tsNotes: unknown;
  try {
    tsNotes = archicadNotesTs(approximated, tsCats, elements, problemsByRead, textured);
  } catch {
    tsNotes = "error";
  }
  const tsCleared = tsCats.map((c, k) => (hiddenFlags[k] && c.hidden === undefined ? k : -1)).filter((k) => k >= 0);
  const input = {
    approximated: [...approximated.keys()],
    hidden: hiddenFlags.map((h) => !!h),
    used,
    problemKeys: problemsByRead.flatMap((r) => Object.keys(r)),
    problemValues: problemsByRead.flatMap((r) => Object.values(r)),
    textured,
  };
  const p = both(() => tsNotes, 505, input);
  if (p.handed) {
    handed++;
    compared++;
    continue;
  }
  const rustNotes = p.rust === "error" ? "error" : (p.rust as { notes: unknown }).notes;
  const rustUnhide = p.rust === "error" ? [] : (p.rust as { unhide: number[] }).unhide;
  const d = differ(rustNotes, tsNotes);
  check(d === "", `archicadNotes ${i}: ${d}`);
  check(differ([...rustUnhide].sort((a, b) => a - b), tsCleared) === "", `archicadNotes ${i} unhide: ${rustUnhide} against ${tsCleared}`);
  if (p.handed) handed++;
  compared++;
  if (Array.isArray(tsNotes) && tsNotes.length) nonEmpty++;
}

// the helper layers of a project saved with every layer showing (archicadNotes with `shownIn`): made-up elements, most of them on
// the first layer, the rest copies of those (cut smaller, shifted, renamed or as they are) on layers fewer combinations show
{
  let hid = 0;
  for (let i = 0; i < 3000; i++) {
    const layers = 2 + Math.floor(rand() * 5);
    const most = 30 + Math.floor(rand() * 60);
    const n = (): number => pick([0, 1, 2.5, -0.5, -1.5, 3.49, 10, 1000, rand() * 50 - 25]);
    const main = Array.from({ length: most }, () => ({ category: 0, name: pick(["R-1", "R-2", "W", "", "Ä"]), at: [n(), n(), n(), n(), n()] }));
    const extra = Array.from({ length: Math.floor(rand() * 7) }, () => {
      const m = pick(main);
      const by = pick([0, 0, 0, 0.2, 1, -1]);
      return { category: 1 + Math.floor(rand() * (layers - 1)), name: rand() < 0.9 ? m.name : "other", at: [m.at[0]! + by, m.at[1]! + by, m.at[2]! - by, m.at[3]! - by, m.at[4]! + pick([0, 0, 0, 1, NaN])] };
    });
    const all = [...main, ...extra];
    // each element a wall whose line and height give its box
    const elements = [all.map((e) => ({ category: e.category, name: e.name, start: { x: e.at[0]!, y: e.at[1]! }, end: { x: e.at[2]!, y: e.at[3]! }, bottom: 0, height: e.at[4]! }))];
    const shownIn = Array.from({ length: layers }, (_, k) => (k ? pick([0, 0, 1, 3, 9]) : 9));
    const fresh = (): Category[] => shownIn.map(() => ({ name: "c" }) as unknown as Category);
    const [tsCats, rustCats] = [fresh(), fresh()];
    const tsNotes = archicadNotesTs(new Map(), tsCats, elements, [], false, shownIn);
    const rustNotes = archicadNotes(new Map(), rustCats, elements, [], false, shownIn);
    const d = differ([rustNotes, rustCats], [tsNotes, tsCats]);
    check(d === "", `helper layers ${i}: ${d}`);
    if (tsNotes.length) hid++;
    compared++;
  }
  check(hid > 200 && hid < 2800, `helper layers are found in some and not in others (${hid} of 3000)`);
}

// timings: the TypeScript and the module, per call, on one opening key and a palette of 300 colours (warm, best of three)
const time = (f: () => unknown, n: number): number => {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const s = performance.now();
    for (let k = 0; k < n; k++) f();
    best = Math.min(best, performance.now() - s);
  }
  return best;
};
const o = { libPart: { fileName: "door.gsm" }, params: { w: 900, h: 2100, type: "single" } } as never;
const openIn = { libPart: true, fileName: "door.gsm", params: JSON.stringify({ w: 900, h: 2100, type: "single" }), t: 100, width: 900, height: 2100, mirrored: false, otherSide: true, refSide: false, reveal: 0.1 };
const tsKey = time(() => openingRunKeyTs(o, 100, 900, 2100), 20000);
const rsKey = time(() => wasm.call(500, openIn), 20000);
const palette = Array.from({ length: 300 }, (_, k) => ({ index: k, css: `#${(k * 997 + 3).toString(16).padStart(6, "0").slice(-6)}` }));
const sPal = { doc: { colors: () => palette } } as unknown as EditSession;
const tsPal = time(() => paletteTableTs(sPal), 200);
const rsPal = time(() => wasm.call(504, palette.map((c) => ({ index: c.index, css: c.css }))), 200);

console.log(`${nonEmpty} of ${compared} results non-empty; ${handed} handed to the TypeScript (not compared)`);
console.log(`timings (per call, warm): openingRunKey TypeScript ${(tsKey / 20000 * 1000).toFixed(2)} us, module ${(rsKey / 20000 * 1000).toFixed(2)} us; paletteTable of 300 TypeScript ${(tsPal / 200 * 1000).toFixed(1)} us, module ${(rsPal / 200 * 1000).toFixed(1)} us`);
console.log(failures === 0 ? "archicadKeysWasm check passed" : `archicadKeysWasm check: ${failures} failures`);
if (failures) process.exitCode = 1;
