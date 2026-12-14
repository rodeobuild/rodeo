// File > Import > Import Worksheet…, as Vectorworks' command does: a tab-delimited (.txt), CSV,
// DIF, SYLK or Excel (.xlsx) file becomes a new worksheet resource named after the file, which
// opens in the worksheet editor. A workbook of several sheets asks which, as Vectorworks' Excel
// Import Options do, one checkbox a sheet: hidden sheets are marked and unticked (keeping a reference
// to the file isn't offered: Rodeo can't save one). Plain
// numbers become number cells with the decimals they're written with, the rest text; a workbook's
// values are the ones it last calculated, with its bold, alignment and column widths. Like Create
// Report, the worksheet takes its settings and font from one the drawing has, else Rodeo's own. A
// dropped .csv, .dif, .slk or .xlsx imports the same way.

import { readWorksheetFile, type ImportedSheet } from "@rodeo.build/worksheet";
import { withWasm } from "./formatWasm.ts";
import { warmFormat } from "./formatWarm.ts";
import { attempt } from "./commands.ts";
import { fileIn } from "./ext.ts";
import { h } from "./dom.ts";
import { newWorksheet } from "./importedSheet.ts";
import { showDialog } from "./menubar.ts";
import { store } from "./state.ts";
import { errorMessage, toast } from "./toast.ts";
import { editWorksheet } from "./worksheetEditor.ts";

const ACCEPT = ".txt,.tsv,.csv,.dif,.slk,.sylk,.xlsx,.xlsm,.xls,text/plain,text/csv,text/tab-separated-values";

/** A file a drop imports as a worksheet (tab-delimited .txt aside, which might be anything). */
/** A text file this big waits for the worksheet module to be fetched, if it isn't yet. */
const BIG_TEXT_BYTES = 1 << 20;

export function isWorksheetFile(name: string): boolean {
  return /\.(csv|tsv|dif|slk|sylk|xlsx|xlsm)$/i.test(name);
}

/** A drawing is open: the worksheet's settings come from one the drawing has, else Rodeo's own. */
function ready(): boolean {
  return store.session !== null;
}

/** File > Import > Import Worksheet…: asks for the file, then imports it. */
export function importWorksheetFile(): void {
  if (!ready()) return;
  // the reader's module, compiled while the user chooses (formatWarm.ts): then every size of file is read there
  void warmFormat("worksheet");
  const input = h("input", { attrs: { type: "file", accept: ACCEPT }, hidden: true });
  document.body.append(input);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (file) void importWorksheet(file);
  });
  input.addEventListener("cancel", () => input.remove());
  input.click();
}

/** Imports `file` as a new worksheet and opens it. */
export async function importWorksheet(file: File): Promise<void> {
  if (!ready()) return;
  let sheets: ImportedSheet[];
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // a workbook is read by the package's module, fetched the first time one is read; so is a big text file (100,000
    // rows of CSV in 56 ms against 148), a small one only when the module is there already
    if (/\.xls[xm]$/i.test(file.name) || (bytes[0] === 0x50 && bytes[1] === 0x4b) || bytes.length >= BIG_TEXT_BYTES) await withWasm(import("@rodeo.build/worksheet"), "worksheet");
    sheets = readWorksheetFile(file.name, bytes);
  } catch (err) {
    toast(`Could not read ${file.name}: ${errorMessage(err)}`);
    fileIn(file, file.name, errorMessage(err));
    return;
  }
  const doc = store.session?.doc;
  if (!doc) return;
  // a workbook of several sheets asks which to import: the visible sheets holding values are ticked,
  // and a hidden sheet is listed as hidden and left unticked
  let picks = [0];
  if (sheets.length > 1) {
    const boxes = sheets.map((s) => {
      const box = h("input", { attrs: { type: "checkbox", "aria-label": s.name } }) as HTMLInputElement;
      box.checked = !s.hidden && s.rows.some((r) => r.some(Boolean));
      return box;
    });
    const picked = await showDialog<number[]>({
      title: "Excel Import Options",
      okLabel: "Import",
      body: sheets.map((s, i) =>
        h("label", { cls: "menu-dialog-field" }, boxes[i], h("span", { cls: "menu-dialog-label", text: s.hidden ? `${s.name} (hidden)` : s.name })),
      ),
      check: () => {
        const ticked = boxes.flatMap((b, i) => (b.checked ? [i] : []));
        return ticked.length ? { value: ticked } : { error: "Tick a sheet to import.", focus: boxes[0] };
      },
    });
    if (picked === null) return;
    picks = picked;
  }
  const base = file.name.replace(/\.[^.]+$/, "").trim() || "Worksheet";
  let first: number | null = null;
  for (const index of picks) {
    const chosen = sheets[index];
    const taken = new Set([...doc.resources().map((r) => r.name), ...doc.layers().map((l) => l.name)]);
    // one sheet keeps the file's name; several are named after their sheets
    const want = picks.length === 1 ? base : `${base} ${chosen.name}`;
    let name = want;
    for (let n = 2; taken.has(name); n++) name = `${want} ${n}`;
    const sheet = newWorksheet(name, chosen);
    if (typeof sheet === "string") {
      toast(`Could not import ${file.name}: ${sheet}`);
      fileIn(file, file.name, sheet);
      return;
    }
    const made = attempt("Import Worksheet", (s) => s.createWorksheet(sheet));
    if (!made) return;
    first ??= made.value;
    const rows = sheet.rows.length;
    const cols = sheet.widths.length;
    const f = chosen.uncalculated ?? 0;
    const empty = f ? ` ${f} ${f === 1 ? "formula" : "formulas"} the file holds with no value calculated ${f === 1 ? "was" : "were"} left empty: open it in a spreadsheet and save it again to keep ${f === 1 ? "its value" : "their values"}.` : "";
    // hidden rows come in with their values, and a hidden sheet is said so
    const hiddenCount = chosen.hiddenRows ?? 0;
    const hidden = hiddenCount ? ` ${hiddenCount} hidden ${hiddenCount === 1 ? "row came" : "rows came"} in with ${hiddenCount === 1 ? "its" : "their"} values.` : "";
    const hiddenSheet = chosen.hidden ? ` "${chosen.name}" is a hidden sheet in the workbook.` : "";
    toast(`${name}: ${rows} ${rows === 1 ? "row" : "rows"} and ${cols} ${cols === 1 ? "column" : "columns"} imported.${empty}${hidden}${hiddenSheet}`, "info");
  }
  fileIn(file, file.name);
  if (first !== null) await editWorksheet(first);
}
