// Checks rhino.wasm's small functions (rust/src/small.rs, operations 62 to 65) against their TypeScript bodies, to the bit:
// fontNameOf (rhinoAttributes.ts), linkedWarnings, linkedSourceOf and mmPerUnit (read.ts). Run from web/:
//   npx tsx packages/rhino/src/rhinoSmallWasm.check.ts </dev/null
// Made-up fonts (with and without names, empty names, bold and italic), made-up linked blocks (one file or many, names
// repeated, the count of names as given), made-up update types and archive names (blanks, NaN, spaces) and every
// UnitSystem value with unknown ones. Also checks the routed exports. A trap or any difference fails.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { fontNameOf, fontNameOfTs } from "./rhinoAttributes.ts";
import { linkedSourceOf, linkedSourceOfTs, linkedWarnings, linkedWarningsTs, mmPerUnit, mmPerUnitTs } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../rhino.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `rhino.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Rng = () => number;
function rng32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;

/** Each outcome: the module's answer, or handed over (counted). */
let handed = 0;
function viaModule<T>(f: () => T): T | "handed" {
  try {
    return f();
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return "handed";
    }
    throw e;
  }
}

// fontNameOf
let fontCases = 0;
let fontNamed = 0;
{
  const rng = rng32(0xf047);
  const names = ["", "Arial", "Helvetica Neue", "  Lucida  ", "Ünïcode Fönt", "a\u0000b", "😀 face"];
  for (let i = 0; i < 3000; i++) {
    const quartetName = rng() < 0.2 ? undefined : pick(rng, names);
    const faceName = rng() < 0.3 ? undefined : pick(rng, names);
    const bold = rng() < 0.4;
    const italic = rng() < 0.4;
    const f = { quartetName, faceName, bold, italic } as never;
    const ts = fontNameOfTs(f);
    const rs = viaModule(() => wasm.strict(62, [quartetName ?? "", faceName ?? "", !!bold, !!italic]));
    if (rs === "handed") continue;
    fontCases++;
    if (ts.startsWith("font ") && ts !== "font no font name") fontNamed++;
    const d = differ(ts, rs, `fontNameOf ${i}`) || differ(ts, fontNameOf(f), `routed fontNameOf ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
  }
  check(fontCases > 0, `fontNameOf: ${fontCases} cases, ${fontNamed} with a name, equal`);
}

// linkedWarnings
let warnCases = 0;
let warnings = 0;
{
  const rng = rng32(0x11ac);
  const blocks = ["Door", "Window", "Chair", "Table", "Lamp block", "Ünï"];
  const files = ["a.3dm", "other file.3dm", "/x/y.3dm", "ünï.3dm"];
  for (let i = 0; i < 3000; i++) {
    const map = new Map<string, string[]>();
    const nFiles = Math.floor(rng() * 4);
    for (let j = 0; j < nFiles; j++) {
      const count = 1 + Math.floor(rng() * 4);
      const names = Array.from({ length: count }, () => pick(rng, blocks));
      map.set(pick(rng, files) + (rng() < 0.2 ? j : ""), names);
    }
    const ts = linkedWarningsTs(map);
    const list = [...map].map(([file, names]) => [file, [...names]]);
    const rs = viaModule(() => wasm.strict(64, [list]));
    if (rs === "handed") continue;
    warnCases++;
    warnings += ts.length;
    const d = differ(ts, rs, `linkedWarnings ${i}`) || differ(ts, linkedWarnings(map), `routed linkedWarnings ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
  }
  check(warnCases > 0, `linkedWarnings: ${warnCases} cases, ${warnings} warnings, equal`);
}

// linkedSourceOf
let linkCases = 0;
let linkedNames = 0;
{
  const rng = rng32(0x1b5);
  const archives = ["", "  ", "model.3dm", " spaced name \n", "\t x \t", "name "];
  for (let i = 0; i < 3000; i++) {
    const updateType = pick(rng, [1, 2, 3, 4, 8, NaN, 0]);
    const linkedTypes = Array.from({ length: Math.floor(rng() * 4) }, () => pick(rng, [1, 2, 3, 4, 8, NaN]));
    const archive = pick(rng, archives);
    const objectCount = pick(rng, [0, 0, 1, 5, -1, NaN]);
    const ts = linkedSourceOfTs(updateType, linkedTypes, archive, objectCount);
    const rs = viaModule(() => wasm.strict(63, [updateType, [...linkedTypes], archive, objectCount]));
    if (rs === "handed") continue;
    linkCases++;
    if (ts !== null) linkedNames++;
    const d = differ(ts, rs, `linkedSourceOf ${i}`) || differ(ts, linkedSourceOf(updateType, linkedTypes, archive, objectCount), `routed linkedSourceOf ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
  }
  check(linkCases > 0, `linkedSourceOf: ${linkCases} cases, ${linkedNames} with a name, equal`);
}

// mmPerUnit: the UnitSystem values as rhino3dm gives them (here the enum's numbers, in the TypeScript's case order)
const UNIT_NAMES = [
  "Angstroms", "Nanometers", "Microns", "Millimeters", "Centimeters", "Decimeters", "Meters", "Dekameters", "Hectometers",
  "Kilometers", "Megameters", "Gigameters", "Microinches", "Mils", "Inches", "Feet", "Yards", "Miles", "PrinterPoints",
  "PrinterPicas", "NauticalMiles", "AstronomicalUnits", "LightYears", "Parsecs",
];
let unitCases = 0;
let unitMatches = 0;
{
  const rng = rng32(0x3a7);
  // the enum: the cases' values 0..23, a shuffled set of other values, and one value shared by two cases in the second run
  for (let run = 0; run < 2; run++) {
    const UnitSystem: Record<string, number> = { Unknown: 99 };
    UNIT_NAMES.forEach((n, i) => {
      UnitSystem[n] = run === 1 && i === 5 ? 3 : i;
    });
    const rhino = { UnitSystem } as never;
    for (let i = 0; i < 1500; i++) {
      const units = pick(rng, [...Object.values(UnitSystem), -1, 24, 1.5, NaN, 1e9]);
      const ts = mmPerUnitTs(rhino, units as never);
      const values = UNIT_NAMES.map((n) => UnitSystem[n]!);
      const rs = viaModule(() => wasm.strict(65, [units, ...values]));
      if (rs === "handed") continue;
      unitCases++;
      if (ts !== 1) unitMatches++;
      const d = differ(ts, rs, `mmPerUnit ${run} ${i}`) || differ(ts, mmPerUnit(rhino, units as never), `routed mmPerUnit ${run} ${i}`);
      if (d) {
        console.log(d);
        failures++;
        break;
      }
    }
  }
  check(unitCases > 0, `mmPerUnit: ${unitCases} cases, ${unitMatches} with a factor other than 1, equal`);
}

// timing: the module against the TypeScript, warm, the same calls in one process
{
  const t = (f: () => void): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const UnitSystem = { Angstroms: 0, Nanometers: 1, Microns: 2, Millimeters: 3, Centimeters: 4, Decimeters: 5, Meters: 6, Dekameters: 7, Hectometers: 8, Kilometers: 9, Megameters: 10, Gigameters: 11, Microinches: 12, Mils: 13, Inches: 14, Feet: 15, Yards: 16, Miles: 17, PrinterPoints: 18, PrinterPicas: 19, NauticalMiles: 20, AstronomicalUnits: 21, LightYears: 22, Parsecs: 23 };
  const rhino = { UnitSystem } as never;
  const values = UNIT_NAMES.map((n) => UnitSystem[n as keyof typeof UnitSystem]);
  const tsMs = t(() => { for (let i = 0; i < 20000; i++) mmPerUnitTs(rhino, (i % 24) as never); });
  const rsMs = t(() => { for (let i = 0; i < 20000; i++) wasm.strict(65, [i % 24, ...values]); });
  console.log(`time mmPerUnit, 20,000 calls: TypeScript ${tsMs.toFixed(1)} ms, module ${rsMs.toFixed(1)} ms`);
  const f = { quartetName: "Arial", faceName: "", bold: true, italic: false } as never;
  const tsF = t(() => { for (let i = 0; i < 20000; i++) fontNameOfTs(f); });
  const rsF = t(() => { for (let i = 0; i < 20000; i++) wasm.strict(62, ["Arial", "", true, false]); });
  console.log(`time fontNameOf, 20,000 calls: TypeScript ${tsF.toFixed(1)} ms, module ${rsF.toFixed(1)} ms`);
}

console.log(failures ? `FAILED: ${failures}` : `ok: all rhino small checks pass (${handed} handed over to the TypeScript)`);
if (failures) process.exit(1);
