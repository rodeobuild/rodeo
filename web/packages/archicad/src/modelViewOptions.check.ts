// Checks the Model View Options reader. Run from web/:
//   npx tsx packages/archicad/src/modelViewOptions.check.ts
// Two synthetic combinations (blocks laid out as the sample projects keep them) are read and the one
// the current view settings name is chosen. Then, with PLN_SAMPLES set to a folder of
// Archicad files (skipped when it isn't set or is missing), every file's current combination is read
// and its door and window settings printed.

import { existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { CURRENT_VIEW_SETTINGS_CLASS, MODEL_VIEW_OPTIONS_CLASSES, MVO_CLASS, readCombination, readModelViewOptions } from "./modelViewOptions.ts";
import { readObjects, type ArchicadObject } from "./objects.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- synthetic combinations ---------------------------------------------------------------------

type P = { name: string; code: number; int?: number; real?: number };

/** One library-global part's block: header, UTF-16 name, GUID, then its parameter list. */
function block(part: string, params: readonly P[]): number[] {
  const out: number[] = [];
  const u16 = (v: number): void => void out.push(v & 0xff, (v >> 8) & 0xff);
  const u32 = (v: number): void => void out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  u16(3);
  u16(1);
  u32(part.length);
  for (const c of part) u16(c.charCodeAt(0));
  for (let i = 0; i < 16; i++) out.push(0x10 + i); // the part's GUID
  for (let i = 0; i < 16; i++) out.push(0);
  u16(1);
  u16(1);
  u32(4 + 16 + 72 * params.length); // the list's length, counted from itself
  u32(params.length);
  for (let i = 0; i < 12; i++) out.push(0);
  for (const p of params) {
    const r = new Uint8Array(72);
    const dv = new DataView(r.buffer);
    dv.setUint16(0, p.code, true);
    if (p.real !== undefined) dv.setFloat64(0x10, p.real, true);
    else dv.setInt32(0x10, p.int ?? 0, true);
    for (let i = 0; i < p.name.length; i++) r[0x18 + i] = p.name.charCodeAt(i);
    out.push(...r);
  }
  return out;
}

const guidHex = (seed: number): string => Array.from({ length: 16 }, (_, i) => ((seed * 37 + i * 11) & 0xff).toString(16).padStart(2, "0")).join("");
const obj = (guid: string, bytes: number[]): ArchicadObject => ({ guid, data: new Uint8Array([...new Array(60).fill(0), ...bytes, 0, 0, 0, 0]) });

const doors = (detail: number, lines: number): number[] => [
  ...block("Stair Library Global", [{ name: "iStairSymbol", code: 0, int: 1 }]),
  ...block("LG_DWSymbSettings", [
    { name: "iDoorMVODetlevel3D", code: 0, int: detail },
    { name: "fDoorClearance", code: 2, real: 0.025 },
  ]),
  ...block("LibraryGlobals13", [{ name: "D_showBOpLine3D", code: 13, int: lines }]),
];
const comboA = guidHex(1), comboB = guidHex(2);
const a = readCombination(obj(comboA, doors(2, 0)).data);
check([...a.keys()].join(",") === "stair library global,lg_dwsymbsettings,libraryglobals13", `every block is read, by its part's name (${[...a.keys()].join(", ")})`);
const dw = a.get("lg_dwsymbsettings") ?? [];
check(dw.find((p) => p.name === "iDoorMVODetlevel3D")?.value === 2, "an integer setting keeps its value");
check(Math.abs(Number(dw.find((p) => p.name === "fDoorClearance")?.value) - 0.025) < 1e-12, "a length keeps its value");
check(a.get("libraryglobals13")?.[0].value === false, "a boolean keeps its value");

// the current view settings name combination B, so B is the one read whichever comes first
const current = obj(guidHex(9), [...new Array(40).fill(7), ...Array.from({ length: 16 }, (_, i) => parseInt(comboB.slice(2 * i, 2 * i + 2), 16)), 1, 2, 3]);
const objects = new Map([
  [MVO_CLASS, [obj(comboA, doors(2, 0)), obj(comboB, doors(3, 1))]],
  [CURRENT_VIEW_SETTINGS_CLASS, [current]],
]);
const chosen = readModelViewOptions(objects);
check(chosen.get("lg_dwsymbsettings")?.find((p) => p.name === "iDoorMVODetlevel3D")?.value === 3, "the combination the current view settings name is the one read");
check(readModelViewOptions(new Map([[MVO_CLASS, [obj(comboA, doors(2, 0)), obj(comboB, doors(3, 1))]]])).size === 0, "with no current view settings and several combinations, none is guessed");
check(readModelViewOptions(new Map([[MVO_CLASS, [obj(comboA, doors(2, 0))]]])).size === 3, "a project with one combination uses it");

// ---- the sample projects -------------------------------------------------------------------------

const dir = process.env.PLN_SAMPLES;
if (dir && existsSync(dir)) {
  for (const name of readdirSync(dir).filter((f) => /\.pla$/i.test(f)).sort()) {
    const path = join(dir, name);
    const fd = openSync(path, "r");
    const size = statSync(path).size;
    const read = async (o: number, l: number): Promise<Uint8Array> => {
      const b = Buffer.alloc(l);
      const n = readSync(fd, b, 0, l, o);
      return new Uint8Array(b.buffer, b.byteOffset, n);
    };
    const mvo = readModelViewOptions(await readObjects(read, size, new Set(MODEL_VIEW_OPTIONS_CLASSES)));
    const v = (part: string, p: string): string => String(mvo.get(part)?.find((x) => x.name === p)?.value ?? "-");
    check(mvo.size > 0, `${name}: its current Model View Options are read (${mvo.size} library-global parts)`);
    console.log(`  doors 3D ${v("lg_dwsymbsettings", "iDoorMVODetlevel3D")}, windows 3D ${v("lg_dwsymbsettings", "iWindowMVODetlevel3D")}, objects 3D ${v("libraryglobals13", "iDetlevelMVO3D")}, door opening lines in 3D ${v("libraryglobals13", "D_showBOpLine3D")}`);
  }
} else console.log("(PLN_SAMPLES not set: the sample projects are skipped)");

if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all passed");
