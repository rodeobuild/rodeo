// Checks the break list of a wall record (wallBreaks.ts) on records built by hand: a head of zeros, the
// count, then blocks of the sizes of the 2024 layout (no real data). Run from web/:
//   npx tsx packages/vwx/src/wallBreaks.check.ts
// Reading and solving sizes; moving, removing and adding breaks with exact round trips; the refusals
// (end caps, offsets off the wall, a list that doesn't parse, a block that isn't a symbol).

import { readFileSync, readdirSync } from "node:fs";
import {
  addSymbolBreak,
  fallbackBreakSizes,
  wallComponentCount,
  moveWallBreak,
  readWallBreaks,
  removeWallBreak,
  solveBreakSizes,
  symbolBlockFromHead,
  symbolBreakFlags,
  YEAR_BREAK_SIZES,
  type WallBreakSizes,
} from "./wallBreaks.ts";
import { readContainer } from "./container.ts";
import { buildTree, splitRecords, type Rec } from "./records.ts";
import { fileYear } from "./yearExport.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// the 2024 layout with no name: cap 611, half 603, symbol 615 + 88 × components (size = base + 4 + u32 at +20)
const SZ: WallBreakSizes = { cap: 607, half: 599, peak: 599, symbolBase: 611, symbolPer: 88, comp69Base: 82, comp69Stride: 294 };
const HEAD = 0x130; // where the count sits: zeros before it, so the scan finds only the list

/** One block: kind at +10, off at 0, flags at +8; a symbol carries height (f64) and ref (u32) at its end. */
function block(kind: 1 | 2 | 3 | 4, off: number, opts: { n?: number; flags?: number; height?: number; ref?: number } = {}): Uint8Array {
  const size = kind === 4 ? SZ.cap + 4 : kind === 2 ? SZ.half + 4 : kind === 3 ? SZ.peak + 4 : SZ.symbolBase + SZ.symbolPer * (opts.n ?? 1) + 4;
  const b = new Uint8Array(size);
  const dv = new DataView(b.buffer);
  dv.setFloat64(0, off, true);
  dv.setUint16(8, opts.flags ?? 0, true);
  b[10] = kind;
  if (kind === 1) {
    dv.setFloat64(size - 20, opts.height ?? 0, true);
    dv.setUint32(size - 12, opts.ref ?? 0, true);
  }
  return b;
}
const cap0 = () => block(4, -1);
const capEnd = () => {
  const b = block(4, 1e91);
  return b;
};

/** A record: zeros, the count, then the blocks. */
function record(blocks: Uint8Array[]): Uint8Array {
  const total = HEAD + 2 + blocks.reduce((s, b) => s + b.length, 0);
  const out = new Uint8Array(total);
  new DataView(out.buffer).setUint16(HEAD, blocks.length, true);
  let at = HEAD + 2;
  for (const b of blocks) { out.set(b, at); at += b.length; }
  return out;
}
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

// sizes from walls alone: type-69 children of 82 + 294n bytes (n = 1, 3, 4), two-cap walls, three-break walls with a
// half, symbols of 1, 3 and 4 components, and a four-break wall with a peak whose size only the search finds
const t69 = (n: number) => 82 + 294 * n;
const solveWalls = [
  { data: record([cap0(), capEnd()]), components69: null },
  { data: record([cap0(), capEnd()]), components69: null },
  { data: record([cap0(), block(2, 300), capEnd()]), components69: t69(0) },
  { data: record([cap0(), block(1, 200, { n: 1, ref: 7 }), capEnd()]), components69: t69(1) },
  { data: record([cap0(), block(1, 900, { n: 3, ref: 9 }), capEnd()]), components69: t69(3) },
  { data: record([cap0(), block(1, 500, { n: 4, ref: 9 }), block(3, 600), capEnd()]), components69: t69(4) },
];
const solved = solveBreakSizes(solveWalls);
check(solved?.cap === SZ.cap, `cap base solved from two-cap walls (${solved?.cap})`);
check(solved?.half === SZ.half, `half base solved from a three-break wall (${solved?.half})`);
check(solved?.symbolBase === SZ.symbolBase && solved?.symbolPer === SZ.symbolPer, `symbol base and per-component solved from two counts (${solved?.symbolBase}, ${solved?.symbolPer})`);
check(solved?.comp69Base === 82 && solved?.comp69Stride === 294, `type-69 base and stride from the lengths seen (${solved?.comp69Base}, ${solved?.comp69Stride})`);
check(solved?.peak === SZ.peak, `peak base found by searching a four-break list (${solved?.peak})`);
check(wallComponentCount(null, SZ) === 0, "no type-69 child is 0 components");
check(wallComponentCount(82 + 294 * 5, SZ) === 5, "a length on the stride gives its count");
check(wallComponentCount(82 + 294 * 2 + 1, SZ) === null, "a length between counts gives null");
check(wallComponentCount(10, SZ) === null, "a length below the base gives null");
check(solveBreakSizes([{ data: record([cap0(), capEnd()]), components69: 82 + 294 }]) === null, "one type-69 length alone can't solve the stride");

// reading
const r1 = record([cap0(), block(2, 300), block(1, 700, { n: 2, ref: 42, height: 1234.5 }), capEnd()]);
const l1 = readWallBreaks(r1, 2, SZ);
check(l1 !== null && l1.breaks.length === 4, "a four-break record reads with its count");
check(l1?.breaks.map((b) => b.kind).join() === "4,2,1,4", `kinds in order (${l1?.breaks.map((b) => b.kind).join()})`);
check(l1?.breaks[2].ref === 42 && l1?.breaks[2].height === 1234.5, "a symbol break carries its ref and height");
check(l1?.countAt === HEAD, "the count's place is found");
check(readWallBreaks(r1, 3, SZ) === null, "the wrong component count refuses the record");
check(readWallBreaks(r1.subarray(0, r1.length - 1), 2, SZ) === null, "a record one byte short doesn't parse");
const bad = record([block(2, -1), capEnd()]);
check(readWallBreaks(bad, 0, SZ) === null, "a list not starting with a cap at -1 refuses");

// moving: out and back gives the same bytes; a move past a neighbour re-sorts
const moved = moveWallBreak(r1, l1!, 1, 800);
const ml = readWallBreaks(moved, 2, SZ)!;
check(ml.breaks[2].kind === 2 && ml.breaks[2].off === 800, "a half moved past the symbol is re-sorted after it");
const back = moveWallBreak(moved, ml, 2, 300);
check(same(back, r1), "moved out and back gives the original bytes");
check(same(moveWallBreak(r1, l1!, 2, 700), r1), "moving a break to where it is leaves the bytes the same");
let threw = false;
try { moveWallBreak(r1, l1!, 0, 5); } catch { threw = true; }
check(threw, "an end cap doesn't move");
threw = false;
try { moveWallBreak(r1, l1!, 1, -5); } catch { threw = true; }
check(threw, "an offset before the wall's start is refused");

// removing: the caps stay; a removed break parses with one fewer; add back from its own block gives the same bytes
const removed = removeWallBreak(r1, l1!, 2);
const rl = readWallBreaks(removed, 2, SZ)!;
check(rl.breaks.length === 3, "a symbol removed leaves three breaks");
threw = false;
try { removeWallBreak(r1, l1!, 3); } catch { threw = true; }
check(threw, "the last cap can't be removed");
const own = r1.slice(l1!.breaks[2].at, l1!.breaks[2].at + l1!.breaks[2].size);
const readded = addSymbolBreak(removed, rl, own, 700, l1!.breaks[2].flags, 1234.5, 42);
check(same(readded, r1), "a removed symbol added back from its own block gives the original bytes");

// adding a symbol from another wall with the same components: sorted, and a count of 4 more
const other = record([cap0(), block(1, 10, { n: 2, ref: 5, flags: 0x20 }), capEnd()]);
const ol = readWallBreaks(other, 2, SZ)!;
const withNew = addSymbolBreak(r1, l1!, other.slice(ol.breaks[1].at, ol.breaks[1].at + ol.breaks[1].size), 150, symbolBreakFlags(false, false, false), 2100, 77);
const wl = readWallBreaks(withNew, 2, SZ)!;
check(wl.breaks.length === 5 && wl.breaks[1].off === 150 && wl.breaks[1].ref === 77 && wl.breaks[1].height === 2100, "an added symbol is placed by its offset with its ref and height");
threw = false;
try { addSymbolBreak(r1, l1!, block(2, 0), 10, 0, 0, 0); } catch { threw = true; }
check(threw, "a half block is refused as a symbol to add");

// flags
check(symbolBreakFlags(true, true, true) === 0xc4, "plug-in, mirrored, against the left: 0xc4");
check(symbolBreakFlags(false, false, false) === 0x20, "a symbol alone: 0x20");
check(symbolBreakFlags(true, false, false, 0x200) === 0x204, "bits kept from the old flags (0x200), symbol bits set");

// not built from the head: no real symbol block equals its wall's head struct, so the function refuses
check(symbolBlockFromHead(r1, 2, SZ) === null, "symbolBlockFromHead refuses (no block equals its head struct): null");

// a four-break list with a peak of the searched size reads back exactly, and a record with a short tail doesn't
const four = record([cap0(), block(1, 500, { n: 2, ref: 3 }), block(3, 600), capEnd()]);
check(readWallBreaks(four, 2, SZ)?.breaks.map((b) => b.kind).join() === "4,1,3,4", "a list of symbol then peak reads");
check(readWallBreaks(four, 2, { ...SZ, peak: 598 }) === null, "a wrong peak base refuses the list");

// the year table: a wall of one component with a symbol, a wall of none with only caps, a wall of two with caps and
// no symbol, all built from the table's own sizes (caps and symbols take their u32 at +20 as 0)
console.log("the year table");
{
  const T = YEAR_BREAK_SIZES[2023];
  const sized = (sz: WallBreakSizes, kind: 1 | 2 | 3 | 4, off: number, n = 1, ref = 0): Uint8Array => {
    const size = kind === 4 ? sz.cap + 4 : kind === 2 ? sz.half + 4 : kind === 3 ? sz.peak + 4 : sz.symbolBase + sz.symbolPer * n + 4;
    const b = new Uint8Array(size);
    const dv = new DataView(b.buffer);
    dv.setFloat64(0, off, true);
    b[10] = kind;
    if (kind === 1) {
      dv.setFloat64(size - 20, 0, true);
      dv.setUint32(size - 12, ref, true);
    }
    return b;
  };
  const rec = (blocks: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(HEAD + 2 + blocks.reduce((s, b) => s + b.length, 0));
    new DataView(out.buffer).setUint16(HEAD, blocks.length, true);
    let at = HEAD + 2;
    for (const b of blocks) { out.set(b, at); at += b.length; }
    return out;
  };
  const cap0T = () => sized(T, 4, -1);
  const capEndT = () => sized(T, 4, 1e91);
  const t69T = (n: number) => T.comp69Base + T.comp69Stride * n;
  const straight = { data: rec([cap0T(), capEndT()]), components69: t69T(1) };
  const door = { data: rec([cap0T(), sized(T, 1, 300, 1, 9), sized(T, 1, 900, 1, 10), capEndT()]), components69: t69T(1) };
  const two = { data: rec([cap0T(), capEndT()]), components69: t69T(2) };
  const twoSym = { data: rec([cap0T(), sized(T, 1, 300, 2, 11), capEndT()]), components69: t69T(2) };
  // a half of 603 bytes (the 2027 size, base 599 with a u32 of 0): the 2023 table has none, so it must refuse
  const halfBlock = new Uint8Array(603);
  new DataView(halfBlock.buffer).setFloat64(0, 300, true);
  halfBlock[10] = 2;
  const half = { data: rec([cap0T(), halfBlock, capEndT()]), components69: t69T(1) };
  const bare = { data: rec([cap0T()]), components69: null };

  check(fallbackBreakSizes(2023, [straight, door]) === T, "2023: walls of one component walk under the 2023 table, so it is used");
  check(fallbackBreakSizes(2023, [straight, door, two]) === T, "2023: a wall of two with caps only walks too");
  check(fallbackBreakSizes(2023, [straight, twoSym]) === null, "2023: a symbol in a wall of two is refused (its size is not measured)");
  check(readWallBreaks(twoSym.data, 2, T) === null, "the table's symbols read for one component only");
  check(readWallBreaks(door.data, 1, T)?.breaks.length === 4, "a one-component list with two symbols reads under the table");
  check(fallbackBreakSizes(2023, [straight, half]) === null, "2023: a half is refused, none has been seen in that year");
  // the 2027 walls: caps of 611 bytes, a half of 603, and a one-component wall of 380 bytes of type-69 child
  const U = YEAR_BREAK_SIZES[2027];
  const cap27 = (off: number) => { const c = new Uint8Array(U.cap + 4); new DataView(c.buffer).setFloat64(0, off, true); c[10] = 4; return c; };
  const half27 = new Uint8Array(U.half + 4);
  new DataView(half27.buffer).setFloat64(0, 300, true);
  half27[10] = 2;
  const w27 = { data: rec([cap27(-1), half27, cap27(1e91)]), components69: U.comp69Base + U.comp69Stride };
  check(fallbackBreakSizes(2027, [w27]) === U, "2027 walls with its half walk under the 2027 table (the one half seen)");
  check(fallbackBreakSizes(2023, [w27]) === null, "the 2027 sizes don't walk a 2027 wall as 2023's");
  check(fallbackBreakSizes(2023, [straight, bare]) === null, "a wall with no list (one Rodeo made) refuses the table for the whole drawing");
  check(fallbackBreakSizes(2022, [straight]) === null && fallbackBreakSizes(2026, [straight]) === null && fallbackBreakSizes(null, [straight]) === null, "years with no entry, or no year, give nothing");
  check(fallbackBreakSizes(2023, []) === null, "no walls give nothing");
  check(solveBreakSizes([straight, door]) === null, "the solver still gives nothing for one component count (the table is the fallback)");
  check(readWallBreaks(straight.data, 1, { ...T, oneComponentSymbols: false }) !== null, "the guard is set by the table, not by the sizes' values");
}

// the corpus (ROSETTA_DIR): every wall of every case that has one, under the year of its own header
const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  console.log("the corpus");
  const files: string[] = [];
  for (const f of readdirSync(`${rosetta}/sources`)) if (f.endsWith(".vwx")) files.push(`${rosetta}/sources/${f}`);
  for (const dir of readdirSync(`${rosetta}/files`)) for (const f of readdirSync(`${rosetta}/files/${dir}`)) if (/\.v202[2-6]\.vwx$/.test(f)) files.push(`${rosetta}/files/${dir}/${f}`);
  let walled = 0;
  for (const path of files) {
    const bytes = new Uint8Array(readFileSync(path));
    const recs = splitRecords(readContainer(bytes).raw);
    buildTree(recs);
    const walls = recs.filter((r) => r.type === 68);
    if (!walls.length) continue;
    walled++;
    const year = fileYear(bytes);
    const items = walls.map((w: Rec) => ({ data: w.data, components69: w.children.find((x) => x.type === 69)?.data.length ?? null }));
    const sizes = fallbackBreakSizes(year, items);
    const name = path.split("/").slice(-2).join("/");
    check(sizes !== null, `${name}: its ${walls.length} wall${walls.length === 1 ? "" : "s"} walk${walls.length === 1 ? "s" : ""} under the ${year} table`);
    check(solveBreakSizes(items) === null, `${name}: the drawing's own walls settle no sizes (one type-69 length)`);
  }
  check(walled > 0, `${walled} rosetta files with walls walked`);
}

console.log(failures === 0 ? "all ok" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
