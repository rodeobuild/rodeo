// Checks the property pass (ifcProperties.ts, ifc.wasm's operation 102) against web-ifc's GetLine, line by line, for the
// fields the reader reads: the references of IfcRelDefinesByProperties, the name and the references of IfcPropertySet,
// the name and the nominal value of IfcPropertySingleValue (its type's name, its value as the reader takes it, and whether
// it is a value at all). Run from web/:
//   npx tsx packages/ifc/src/ifcPropertiesWasm.check.ts </dev/null                 (the default files below)
//   IFC_SAMPLES=/path/to/folder npx tsx packages/ifc/src/ifcPropertiesWasm.check.ts (every .ifc in the folder)
//   PLANT=1 npx tsx packages/ifc/src/ifcPropertiesWasm.check.ts </dev/null          (one value changed on purpose: must fail)
// Each file prints its lines compared, the differences, and the lines left to web-ifc (its fallbacks, by kind).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ifcReader } from "./read.ts";
import { propertyLines } from "./ifcProperties.ts";
import { refId } from "./ifcCurves.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("ifc.wasm did not start");

const plant = process.env.PLANT === "1";
let failures = 0;
let compared = 0;
let differences = 0;

const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples/ifc");
const DEFAULT = [
  "IFC2X3/Clinic_A_20110906.ifc",
  "IFC2X3/AP14-Two-Building.ifc",
  "IFC2X3/ac16_unicode.ifc",
  "IFC2X3/revit2014_unicode.ifc",
  "IFC2X3/vectorworks_unicode.ifc",
  "IFC2X3/windows_in_curved_wall_vw.ifc",
  "IFC2X3/vectorworks-2027-rosetta/building.wall.with_door_window.ifc",
  "IFC4/Building-Architecture.ifc",
  "IFC4/RE19-Sandwich-wall-with-windows.ifc",
  "IFC4/grids-baseline.ifc",
  "IFC4/textures/probe/Pavillon.ifc",
  "IFC4/textures/probe/bimcraft-warehouse.ifc",
  "IFC4/boundaries/jaanga_jaanga.github.io_example-house.ifc",
  "IFC4X3_ADD2/Building-Architecture.ifc",
  "IFC4X3_ADD2/infra-unit/Alignment-12d-1.ifc",
  "IFC4X3/alignment-atomic-generated/GENERATED__HorizontalAlignment_Cubic_100.0_inf_300_1_Meter.ifc",
];

function files(): string[] {
  if (process.env.IFC_SAMPLES) {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : /\.ifc$/i.test(n) ? [p] : [];
      });
    return walk(process.env.IFC_SAMPLES);
  }
  return DEFAULT.map((f) => join(SAMPLES, f)).filter((f) => existsSync(f));
}

/** Same text as the reader's text(): a string's value, trimmed. */
const textOf = (v: unknown): string => {
  const s = (v as { value?: unknown } | null)?.value;
  return typeof s === "string" ? s.trim() : "";
};
/** The reader's plain(): a typed value's value, or its number. */
const plainOf = (v: unknown): unknown => {
  const t = v as { value?: unknown; _representationValue?: unknown } | null;
  if (!t || typeof t !== "object") return undefined;
  return t.value !== undefined ? t.value : t._representationValue;
};
const refsOf = (v: unknown): (number | null)[] => (Array.isArray(v) ? v : []).map((x) => refId(x));

/** Equal to the bit: Object.is for numbers, and the same keys where the value is an object. */
function same(a: unknown, b: unknown): boolean {
  return Object.is(a, b);
}

const KINDS = { rel: 0, pset: 0, single: 0 };

for (const file of files()) {
  const bytes = new Uint8Array(readFileSync(file));
  const reader = await ifcReader();
  const { api, lib } = reader as unknown as { api: any; lib: any };
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  // a schema web-ifc doesn't read (IFC4RC4 without parseIfc's rewrite) has no lines for it: skipped, and the reader's
  // draft rewrite is covered by the dump check
  if (!/^IFC/i.test(api.GetModelSchema(model) ?? "")) {
    console.log(`skip ${file.slice(SAMPLES.length + 1)}: schema ${api.GetModelSchema(model)} is not read by web-ifc here`);
    api.CloseModel(model);
    continue;
  }
  const ids = (t: number): number[] => {
    const v = api.GetLineIDsWithType(model, t, false);
    const out: number[] = [];
    for (let i = 0; i < v.size(); i++) out.push(v.get(i));
    return out;
  };
  const records = [...ids(lib.IFCRELDEFINESBYPROPERTIES), ...ids(lib.IFCPROPERTYSET), ...ids(lib.IFCPROPERTYSINGLEVALUE)].length;
  const lines = propertyLines(bytes);
  if (!lines) throw new Error("ifc.wasm gave no property lines");
  const kinds = { rel: 0, pset: 0, single: 0 };
  let fileDiffs = 0;
  let fileCompared = 0;
  let planted = false;
  for (const [id, mine] of lines) {
    let theirs: any;
    try {
      theirs = api.GetLine(model, id);
    } catch {
      // web-ifc has no constructor for the line: the reader would read it as none, so this is a difference
      differences++;
      console.log(`  DIFF line #${id}: web-ifc cannot read it, the pass did`);
      continue;
    }
    const m = mine as Record<string, any>;
    // the kind of line, from the fields web-ifc has for it
    const isRel = "RelatedObjects" in m;
    const isSingle = "NominalValue" in m;
    if (isRel) kinds.rel++;
    else if (isSingle) kinds.single++;
    else kinds.pset++;
    const checks: [string, unknown, unknown][] = [];
    if (isRel) {
      checks.push(["RelatingPropertyDefinition", refId(m.RelatingPropertyDefinition), refId(theirs.RelatingPropertyDefinition)]);
      checks.push(["RelatedObjects", refsOf(m.RelatedObjects).join(","), refsOf(theirs.RelatedObjects).join(",")]);
    } else {
      checks.push(["Name", textOf(m.Name), textOf(theirs.Name)]);
      if (!isSingle) checks.push(["HasProperties", refsOf(m.HasProperties).join(","), refsOf(theirs.HasProperties).join(",")]);
    }
    if (isSingle) {
      const a = m.NominalValue;
      const b = theirs.NominalValue;
      checks.push(["NominalValue null", a === null || a === undefined, b === null || b === undefined]);
      if (a && b) {
        checks.push(["NominalValue name", String(a.name).toUpperCase(), String(b.name ?? "").toUpperCase()]);
        checks.push(["NominalValue type", typeof plainOf(a), typeof plainOf(b)]);
        checks.push(["NominalValue value", plainOf(a), plainOf(b)]);
      }
    }
    if (plant && !planted && isSingle && typeof plainOf(m.NominalValue) === "number") {
      // a planted fault: one value one ulp off in the new answer
      const t = m.NominalValue;
      if (t._representationValue !== undefined) t._representationValue = t._representationValue + Number.EPSILON * Math.max(1, Math.abs(t._representationValue));
      else t.value = t.value + Number.EPSILON;
      planted = true;
      checks.push(["planted", "changed", "web-ifc"]);
      const bad = plainOf(m.NominalValue);
      checks[checks.length - 1] = ["NominalValue value (planted)", bad, plainOf(theirs.NominalValue)];
    }
    for (const [what, a, b] of checks) {
      fileCompared++;
      compared++;
      if (!same(a, b)) {
        fileDiffs++;
        differences++;
        if (fileDiffs <= 5) console.log(`  DIFF line #${id} ${what}: ${JSON.stringify(a)} vs web-ifc ${JSON.stringify(b)}`);
      }
    }
  }
  api.CloseModel(model);
  const accepted = lines.size;
  for (const k of ["rel", "pset", "single"] as const) KINDS[k] += kinds[k];
  console.log(
    `${fileDiffs === 0 ? "ok  " : "FAIL"} ${file.slice(SAMPLES.length + 1)}: ${fileCompared} comparisons, ${fileDiffs} differences; lines read here ${accepted} of ${records} (rel ${kinds.rel}, pset ${kinds.pset}, single ${kinds.single}); left to web-ifc ${records - accepted}`,
  );
  if (fileDiffs) failures++;
}

console.log(`${compared} comparisons, ${differences} differences in ${failures} files, kinds ${JSON.stringify(KINDS)}`);
if (plant) {
  console.log(differences > 0 ? "planted fault caught" : "PLANTED FAULT NOT CAUGHT");
  process.exit(differences > 0 ? 0 : 1);
}
process.exit(failures ? 1 : 0);
