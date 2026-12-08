// Checks the Revit record census and the IFC GlobalIds read from rvt-rs's export, under Node. Run from web/:
//   npx tsx src/import/rvtRecords.check.ts
// The checks without a file: a census over a stub reader (empty records skipped, family categories
// counted, the Revit class names kept), IFC text with and without a tag and a GlobalId (a project line
// has none), and the GlobalId's 128 bits round-tripped through IFC's 22 characters.
// With RVT_SAMPLES set to a folder of Revit projects (flat, as RVT_SAMPLES expects; never kept in this
// repository), each file is read by rvt-rs and its record census printed beside what rvt-rs gives
// for the same classes (doors, windows, beams, columns, levels). The door and window checks run on
// LittleHouse (2022), whose one door and one window rvt-rs reads; the beam and column counts are
// checked on the 2016 to 2027 rst samples; the GlobalIds of every element on the 2024 sample are
// checked against the records' ids.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import { readWith } from "@rodeo.build/rvt/rvtModel";
import { CATEGORY_IDS, recordCensus, type SavedParametersReader } from "@rodeo.build/rvt/rvtRecords";
import { globalIdHex, ifcGlobalIds } from "@rodeo.build/rvt/rvtGlobalIds";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });

// ---- the census over a stub reader -----------------------------------------------------------------

const param = (parameter_id: number, source_class: string | null, value: unknown = null) => ({ parameter_id, source_class, storage_type: "ElementId", value });
const stub: SavedParametersReader = {
  savedParameters: () => {
    // ids 0 to 9 asked for; 1 and 2 have records with no parameters, 3 a grid, 4 and 5 family instances
    // of doors (one with its category, one with none), 6 a level, 7 a family instance of beams, 8 a view
    const elements: Record<string, unknown[]> = {
      "1": [],
      "2": [],
      "3": [param(-1012201, "Grid")],
      "4": [param(-1140362, "FamilyInstance", -2000023), param(-1001203, "FamilyInstance", "Door")],
      "5": [param(-1001203, "FamilyInstance", "Mystery")],
      "6": [param(-1007112, "Level", 1)],
      "7": [param(-1140362, "FamilyInstance", -2001320), param(-1140362, "FamilyInstance", -2001320)],
      "8": [param(-1012202, "DBViewPlan")],
    };
    return JSON.stringify({ elements });
  },
};
const census = recordCensus(stub, new Uint8Array(0), 9);
check(census.classes.Grid === 1 && census.classes.Level === 1 && census.classes.DBViewPlan === 1, `records are counted by their Revit class (${JSON.stringify(census.classes)})`);
check(census.classes["(none)"] === undefined && census.classes.FamilyInstance === 3, "records with no parameters are not counted; a family instance is counted once, however many parameters it has");
check(census.familyCategories["-2000023"] === 1 && census.familyCategories["-2001320"] === 1, `family instances are counted by category (${JSON.stringify(census.familyCategories)})`);
check(census.maxId === 9, "the census says how far it looked");
check(Object.keys(recordCensus({ savedParameters: () => "{}" }, new Uint8Array(0), 3).classes).length === 0, "a file rvt-rs doesn't read gives an empty census");
check(CATEGORY_IDS["-2000023"] === "Doors" && CATEGORY_IDS["-2000014"] === "Windows", "the door and window category ids are named");

// ---- IFC GlobalIds ----------------------------------------------------------------------------------

const ifc = [
  "#18=IFCPROJECT('293v9dZ5LFqh$dxMtAw_6E',#5,'rstbasicsampleproject','Revit 2024 export',$,$,$,(#17),#12);",
  "#770=IFCWALL('0NWseyvsH7_gBW225aGtuD',#5,'Basic Wall:CL_W1:493612',$,'Basic Wall:CL_W1',#762,#769,'493612',.NOTDEFINED.);",
  "#783=IFCDOOR('0NWseyvsH7_gBW225aGtyM',#5,'Door:Single:1234',$,$,#775,#782,'1234',$,$);",
  "#790=IFCBUILDINGELEMENTPROXY('1RUi90wQT3ihQ$96bMNGiu',#5,'Thing',$,$,#788,#795,$,.NOTDEFINED.);",
  "#801=IFCWALL('short',#5,'Bad id',$,$,#1,#2,'5',.NOTDEFINED.);",
  "#802=IFCWALL('0NWseyvsH7_gBW225aGtzz',#5,'Tagged by name',$,$,#1,#2,'Wall',.NOTDEFINED.);",
].join("\n");
const ids = ifcGlobalIds(ifc);
check(ids.size === 2 && ids.get("493612")?.globalId === "0NWseyvsH7_gBW225aGtuD" && ids.get("1234")?.entity === "IFCDOOR", `each element's GlobalId by its tag, and its IFC entity (${[...ids.keys()].join(", ")})`);
check(!ids.has("1RUi90wQT3ihQ$96bMNGiu") && ids.size === 2, "an element with no numeric tag is left out, and so is a project line");

/** Whether `f` throws. */
function throwsWith(f: () => unknown): boolean {
  try {
    f();
    return false;
  } catch {
    return true;
  }
}

// the 128 bits: a value, IFC's 22 characters and back again
const IFC64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
function encode(hex: string): string {
  let bits = BigInt(`0x${hex}`);
  let out = "";
  for (let i = 0; i < 22; i++) {
    out = IFC64[Number(bits & 63n)] + out;
    bits >>= 6n;
  }
  return out;
}
const sample = "17836a3ce76447faa2e0082164437e0d";
check(globalIdHex(encode(sample)) === sample, "a 128-bit value round-trips through an IFC GlobalId");
check(globalIdHex("0".repeat(22)) === "0".repeat(32) && globalIdHex("$".repeat(22)) === "f".repeat(32), "all zeros and all ones decode to 0 and to 128 one bits (the top four bits are dropped)");
check(throwsWith(() => globalIdHex("short")), "a string that is not 22 IFC characters is refused");

// ---- Revit's own projects ---------------------------------------------------------------------------

const samples = process.env.RVT_SAMPLES;
if (samples) {
  const names = readdirSync(samples)
    .filter((n) => /\.rvt$/i.test(n))
    .sort();
  check(names.length > 0, `RVT_SAMPLES holds Revit projects (${names.length})`);
  for (const name of names) {
    try {
      const bytes = new Uint8Array(readFileSync(join(samples, name)));
      const t0 = performance.now();
      const c = recordCensus(rvt, bytes);
      const t1 = performance.now();
      const read = readWith(rvt, bytes);
      const count = (cls: string) => read.model.entities.filter((e) => e.ifc_type === cls).length;
      const door = c.familyCategories["-2000023"] ?? 0;
      const window = c.familyCategories["-2000014"] ?? 0;
      const beam = c.familyCategories["-2001320"] ?? 0;
      const column = c.familyCategories["-2001330"] ?? 0;
      const pick = (...cls: string[]) => cls.map((k) => `${k} ${c.classes[k] ?? 0}`).join(", ");
      console.log(
        `     ${name}: records ${pick("Level", "Grid", "DBViewPlan", "DBViewSection", "DBView3d", "DBViewSchedule", "Viewer", "Section")}; family categories doors ${door}, windows ${window}, structural framing ${beam}, structural columns ${column}; ` +
          `rvt-rs doors ${count("IFCDOOR")}, windows ${count("IFCWINDOW")}, beams ${count("IFCBEAM")}, columns ${count("IFCCOLUMN")}, storeys ${read.model.building_storeys.length}; census ${Math.round(t1 - t0)} ms`,
      );
      if (name.startsWith("2022-LittleHouse")) check(door === count("IFCDOOR") && window === count("IFCWINDOW") && door === 1, `${name}: its one door and window are the category records (${door}, ${window})`);
      if (/rst_basic_20(1[6-9]|2\d)/.test(name)) {
        check((c.classes.Level ?? 0) > 0 && (c.classes.Grid ?? 0) > 0, `${name}: the census finds ${c.classes.Level} levels and ${c.classes.Grid} grids (the record classes rvt-rs gives no elements for on these files)`);
        check(beam === count("IFCBEAM") && column === count("IFCCOLUMN"), `${name}: structural framing and columns agree with rvt-rs (${beam} beams, ${column} columns)`);
      }
      if (name.startsWith("2024-")) {
        // every element rvt-rs writes into its IFC carries Revit's GlobalId, tagged with the element's id
        const step = rvt.modelToIfcStep(read.model);
        const globals = [...ifcGlobalIds(step).entries()];
        // a type's tag is the type's id, which the elements' records don't carry; the elements' are all records' ids
        const typeIds = new Set(read.model.entities.map((e) => (e.type_guid != null ? String(e.type_guid) : "")).filter(Boolean));
        const elements = globals.filter(([, g]) => !g.entity.endsWith("TYPE"));
        const types = globals.length - elements.length;
        const allElements = elements.every(([tag]) => typeIds.has(tag));
        const unique = new Set(globals.map(([, g]) => g.globalId)).size === globals.length;
        check(elements.length > 0 && allElements && unique, `${name}: ${elements.length} elements and ${types} types carry a GlobalId; every element's tag is a record's id; all unique`);
      }
    } catch (err) {
      check(false, `${name}: census (${err instanceof Error ? err.message : String(err)})`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exit(1);
