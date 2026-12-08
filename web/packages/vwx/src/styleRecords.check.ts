// Checks the layers of a style (styleRecords.ts). Run from web/:
//   npx tsx packages/vwx/src/styleRecords.check.ts
// With ROSETTA_DIR set to the vwx-rosetta folder, it also reads every slab style (102, 107) and wall
// style (127) record of every public .vwx and checks the two named styles against their IFC exports.
// Without it, only the blocks built here are read (2022, 2023 and 2027 layouts, refusals, chaining).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { setF64, setU16, setU64, u32, f64 } from "./bytes.ts";
import { readContainer } from "./container.ts";
import { Rec, buildTree, splitRecords } from "./records.ts";
import { readNameTable } from "./names.ts";
import { fileYear } from "./yearExport.ts";
import { layersChain, readStyleLayers, STYLE_LAYERS, stackThickness, styleLayersOf, styleLayout, type StyleLayer } from "./styleRecords.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A 69 child built by hand: u16 count at +0x50, blocks of `stride` bytes from `head`, edges and fills set. */
function childOf(head: number, stride: number, layers: { start: number; end: number; number?: number; fills?: [number, number] }[], edges: [number, number], number: number | null, fills: [number, number] | null): Uint8Array {
  const d = new Uint8Array(head + stride * layers.length);
  setU64(d, 0, BigInt(d.length));
  d[0x19] = 69;
  setU16(d, 0x50, layers.length);
  layers.forEach((l, i) => {
    const at = head + i * stride;
    setF64(d, at + edges[0], l.start);
    setF64(d, at + edges[1], l.end);
    if (number !== null) setU16(d, at + number, l.number ?? 0);
    if (fills !== null) {
      setU16(d, at + fills[0], l.fills?.[0] ?? 0);
      setU16(d, at + fills[1], l.fills?.[1] ?? 0);
    }
  });
  return d;
}

const TWO_LAYERS = [
  { start: 100, end: 40, number: 1, fills: [1, 1] as [number, number] },
  { start: 40, end: -100, number: 0, fills: [3, 1] as [number, number] },
];

// 2023 layout: blocks at +0x52, 294 bytes, edges +0x98/+0xa0, number +0x80, fills +0xf4/+0xf8
const c2023 = readStyleLayers(childOf(0x52, 0x126, TWO_LAYERS, [0x98, 0xa0], 0x80, [0xf4, 0xf8]));
check(c2023 !== null && c2023.length === 2, "2023 layout: two layers read");
check(c2023?.[0].start === 100 && c2023?.[0].end === 40 && c2023?.[0].thickness === 60, "2023 layout: first layer 100 to 40, 60 thick");
check(c2023?.[1].start === 40 && c2023?.[1].end === -100 && c2023?.[1].thickness === 140, "2023 layout: second layer 40 to -100, 140 thick");
check(c2023?.[0].number === 1 && c2023?.[1].number === 0, "2023 layout: the u16 at +0x80 reads back");
check(c2023?.[1].fills?.[0] === 3 && c2023?.[1].fills?.[1] === 1, "2023 layout: fill slots at +0xf4 and +0xf8 read back");
check(c2023 !== null && layersChain(c2023) && stackThickness(c2023) === 200, "2023 layout: layers chain and total 200");

// 2027 layout: blocks at +0x54, 296 bytes, the same fields in each block
const c2027 = readStyleLayers(childOf(0x54, 0x128, TWO_LAYERS, [0x98, 0xa0], 0x80, [0xf4, 0xf8]));
check(c2027 !== null && c2027.length === 2 && c2027[0].thickness === 60 && c2027[1].thickness === 140, "2027 layout: 60 and 140 read");
check(c2027 !== null && layersChain(c2027) && stackThickness(c2027) === 200, "2027 layout: layers chain and total 200");

// 2022 layout: blocks at +0x52, 284 bytes, edges +0x8e/+0x96, no number or fills located
const c2022 = readStyleLayers(childOf(0x52, 0x11c, [{ start: 75, end: -75 }], [0x8e, 0x96], null, null));
check(c2022 !== null && c2022.length === 1 && c2022[0].thickness === 150, "2022 layout: one 150 mm layer");
check(c2022?.[0].number === null && c2022?.[0].fills === null, "2022 layout: number and fills are not read (null)");

// refusals: a length that is no layout, and an edge that is not a number
check(readStyleLayers(new Uint8Array(0x52 + 294 * 2 + 1)) === null, "a child that fits no layout is refused (null)");
check(styleLayout(0x52 + 294 * 2, 2)?.stride === 0x126, "the 2023 layout is found by length from the count");
check(styleLayout(0x54 + 296 * 2, 2)?.stride === 0x128, "the 2027 layout is found by length from the count");
const bad = childOf(0x52, 0x126, [{ start: 1, end: 0 }], [0x98, 0xa0], 0x80, [0xf4, 0xf8]);
setF64(bad, 0x52 + 0x98, NaN);
check(readStyleLayers(bad) === null, "a layer whose edge is NaN is refused (null)");
check(readStyleLayers(new Uint8Array(0x51)) === null, "a child too short to hold its count is refused (null)");

// a layer list that does not chain is seen as not chaining
const gap: StyleLayer[] = [
  { name: "", number: null, start: 10, end: 0, thickness: 10, fills: null },
  { name: "", number: null, start: 5, end: -5, thickness: 10, fills: null },
];
check(!layersChain(gap), "layers that do not meet are not a chain");

// a record: the layers come from its own type-69 child
const childRec = (data: Uint8Array) => new Rec(data, 0);
const styleData = new Uint8Array(0x50);
setU64(styleData, 0, BigInt(0x50));
styleData[0x19] = 127;
const styleRec = new Rec(styleData, 0);
styleRec.children = [childRec(childOf(0x52, 0x126, TWO_LAYERS, [0x98, 0xa0], 0x80, [0xf4, 0xf8]))];
const fromRec = styleLayersOf(styleRec);
check(fromRec !== null && fromRec.length === 2 && stackThickness(fromRec) === 200, "styleLayersOf reads the layers of a record's type-69 child");
styleRec.children = [];
check(styleLayersOf(styleRec) === null, "a style with no layer child reads nothing (null)");

// public files
const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = `${dir}/${f}`;
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".vwx")) files.push(p);
    }
  };
  walk(`${rosetta}/files`);
  walk(`${rosetta}/sources`);

  // the IFC exports (ifcopenshell, IFC2X3): the wall type Rosetta-WallStyle has layers of 60 and 140 mm
  // from an offset of 100 (AXIS2, NEGATIVE); the slab type Rosetta-SlabStyle has one layer of 250 mm
  // (AXIS3, NEGATIVE, offset 0). The VW names come from the name table (record name index 9 in both).
  const WALL_IFC = [60, 140];
  const SLAB_IFC = [250];

  const rows = new Map<string, number>();
  let read = 0;
  let unread = 0;
  let wallNamedSeen = 0;
  let slabNamedSeen = 0;
  for (const path of files) {
    const bytes = new Uint8Array(readFileSync(path));
    const recs = splitRecords(readContainer(bytes).raw);
    buildTree(recs);
    const names = readNameTable(recs.find((r) => r.type === 55) ?? new Rec(new Uint8Array(0x60), 0));
    const year = fileYear(bytes) ?? 0;
    const rel = path.slice(rosetta.length + 1);
    for (const r of recs) {
      if (r.type !== 102 && r.type !== 107 && r.type !== 127) continue;
      const layers = styleLayersOf(r);
      if (!layers) {
        unread++;
        console.log(`  not read: ${rel} type ${r.type}`);
        continue;
      }
      read++;
      const named = r.nameIndex !== 0;
      const label = `${year} type ${r.type} ${named ? "named" : "default"} ${layers.length} layer${layers.length === 1 ? "" : "s"} total ${stackThickness(layers)} chains ${layersChain(layers)}`;
      rows.set(label, (rows.get(label) ?? 0) + 1);
      if (named) {
        const name = names.get(r.nameIndex) ?? "";
        if (r.type === 127) {
          wallNamedSeen++;
          check(name === "Rosetta-WallStyle", `${rel}: the named wall style is Rosetta-WallStyle`);
          check(JSON.stringify(layers.map((l) => l.thickness)) === JSON.stringify(WALL_IFC), `${rel}: wall style layers 60 and 140 mm, as the IFC layer set (got ${layers.map((l) => l.thickness)})`);
          check(layers[0].start === 100 && layers[1].end === -100, `${rel}: wall style starts at 100 and ends at -100 (the IFC offset is 100)`);
          check(layersChain(layers), `${rel}: wall style layers chain`);
        } else {
          slabNamedSeen++;
          check(name === "Rosetta-SlabStyle", `${rel}: the named slab style is Rosetta-SlabStyle`);
          check(JSON.stringify(layers.map((l) => l.thickness)) === JSON.stringify(SLAB_IFC), `${rel}: slab style layer 250 mm, as the IFC layer set (got ${layers.map((l) => l.thickness)})`);
          check(layers[0].start === 125 && layers[0].end === -125, `${rel}: slab style centred on its line (125 to -125)`);
        }
      }
      // every unnamed default is one layer of 150 mm centred on its line, except the slab-style file's own unnamed 107, which is 250
      if (!named) {
        const slabFile = rel.includes("resource.slab_style.named");
        const want = slabFile && r.type === 107 ? 250 : 150;
        if (stackThickness(layers) !== want || layers.length !== 1) check(false, `${rel}: default type ${r.type} is one ${want} mm layer (got ${layers.length} layers, ${stackThickness(layers)} mm)`);
      }
    }
    // the wall that uses the named style: thickness 200 (its own 68 record at +0xbf) and style index 9
    if (rel.includes("resource.wall_style.named")) {
      const wall = recs.find((r) => r.type === 68);
      if (wall) {
        check(f64(wall.data, 0xbf) === 200, `${rel}: the wall is 200 mm thick (68 at +0xbf)`);
        check(u32(wall.data, 0xf7) === 9, `${rel}: the wall names style index 9 (+0xf7)`);
      }
    }
  }
  // every public wall's own 69 layers add up to its thickness (68 at +0xbf) and chain, except the arc wall, whose record is not
  // laid out the same (its +0xbf is not a thickness)
  let walls = 0;
  let walled = 0;
  for (const path of files) {
    const recs = splitRecords(readContainer(new Uint8Array(readFileSync(path))).raw);
    buildTree(recs);
    for (const w of recs) {
      if (w.type !== 68) continue;
      const child = w.children.find((c) => c.type === STYLE_LAYERS);
      if (!child) continue;
      walls++;
      const layers = readStyleLayers(child.data);
      const rel = path.slice(rosetta.length + 1);
      if (rel === "sources/building.wall.curved.vwx") continue;
      walled++;
      check(layers !== null && layersChain(layers) && Math.abs(stackThickness(layers) - f64(w.data, 0xbf)) < 1e-6, `${rel}: the wall's own layers add up to its thickness and chain`);
    }
  }
  console.log(`walls with layers: ${walls}; checked against their thickness: ${walled}`);
  check(wallNamedSeen === 2 && slabNamedSeen === 2, `the named styles were found in both the 2023 saves and the 2027 sources (wall ${wallNamedSeen}, slab ${slabNamedSeen})`);
  console.log(`public files: ${read} style records read, ${unread} not read`);
  check(unread === 0, "every slab and wall style record of every public file reads (2022, 2023, 2024, 2025, 2026, 2027)");
  for (const [label, n] of [...rows].sort()) console.log(`  ${String(n).padStart(4)}  ${label}`);
} else {
  console.log("ROSETTA_DIR not set: public files not read");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
