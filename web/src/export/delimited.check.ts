// Checks the worksheet number rule (export/delimited.ts isPlainNumber, import/worksheet.ts cellOf) under Node.
// Run from web/:
//   npx tsx src/export/delimited.check.ts
// A code with a leading zero ("007") stays text; plain numbers ("1e5", "-0", "1.50", ".5") are numbers; each value
// written to a workbook, DIF and SYLK reads back as the CSV import reads the same text.

import { readXlsx, parseDif, parseSylk, cellOf } from "../import/worksheet.ts";
import { difText, isPlainNumber, sylkText } from "./delimited.ts";
import { xlsxWorkbook } from "./xlsx.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** each value and whether it is a plain number */
const cases: [string, boolean][] = [
  ["007", false],
  ["00", false],
  ["0", true],
  ["1e5", true],
  ["-0", true],
  ["1.50", true],
  [".5", true],
  ["+3", true],
  ["1.", false],
  ["1,000", false],
  ["12 mm", false],
  ["e5", false],
  ["-", false],
  ["1e999", false],
];
for (const [v, number] of cases) check(isPlainNumber(v) === number, `"${v}" is ${number ? "a number" : "text"}`);

const row = cases.map(([v]) => v);
const want = row.map((v) => cellOf(v)?.value);
const asRead = (cells: readonly ({ value: string | number } | null)[] | undefined): unknown[] => row.map((_, i) => cells?.[i]?.value);
const sameAs = (got: unknown[]): string => got.map((g, i) => (g === want[i] ? "" : `${row[i]}: ${JSON.stringify(g)} not ${JSON.stringify(want[i])}`)).filter(Boolean).join("; ");

const xlsx = readXlsx(xlsxWorkbook("Numbers", [row]))[0];
const x = sameAs(asRead(xlsx?.rows[0]));
check(x === "", `a workbook reads each value back as the CSV import reads it${x ? `: ${x}` : ""}`);
const dif = sameAs(asRead(parseDif(difText([row], "Numbers"))[0]));
check(dif === "", `DIF reads each value back as the CSV import reads it${dif ? `: ${dif}` : ""}`);
const slk = sameAs(asRead(parseSylk(sylkText([row]))[0]));
check(slk === "", `SYLK reads each value back as the CSV import reads it${slk ? `: ${slk}` : ""}`);
check(typeof xlsx?.rows[0]?.[0]?.value === "string" && xlsx.rows[0][0]!.value === "007", "the code 007 comes back from a workbook as the text 007");

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
