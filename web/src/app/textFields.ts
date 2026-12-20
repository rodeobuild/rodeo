// Linked text: a text object can be linked to one parameter of the drawing's project and sheet data
// (Object Info's Link), as Vectorworks' Text in Title Block and text fields are. The link is a Rodeo
// record attached to the text, and the text's string always holds the value it resolves to, so every
// export shows it. When project data, a sheet's number, title or page, or the page's size changes,
// relinkTexts sets every linked text to its new value in the same undo step (attempt in commands.ts).
// Pure logic, kept apart from the DOM so it runs under Node (textFields.check.ts).

import type { EditSession, LayerInfo, VwxDocument } from "@rodeo.build/vwx";
import { SHEET_SIZES } from "@rodeo.build/building/sheetBorderShapes";
import { dataRecord, findTitleBlocks, formatNamed, projectData, SHEET_DATA } from "./titleBlockData.ts";

/** The record format a linked text carries: its one field is the parameter's key. */
export const LINK_FORMAT = "Rodeo Text Link";
const LINK_FIELD = "Parameter";

/** A parameter a text can show: `key` is "Group.Name", as Object Info's list names it. */
export interface Parameter {
  readonly key: string;
  readonly group: string;
  readonly name: string;
}

const PARAMETER_NAMES: readonly (readonly [string, readonly string[]])[] = [
  ["Project Data", ["Project Name", "Client Name", "File Name", "Total Num Sheets", "Project Date", "Project ID", "Project Address"]],
  ["Sheet Data", ["Sheet Title", "Sheet Number", "Page Number", "Date", "Status", "Current Plot Date", "Scale A1", "Scale A3", "Scale A4", "Revision"]],
  ["Revision Data", ["Number", "Date", "Note", "By", "Zone", "Recipients", "Publish Date"]],
  ["Issue Data", ["Number", "Date", "Note", "By", "Recipients", "Current Revision"]],
  ["Title Block Border", ["Sheet Size Name", "Current Revision Number"]],
];

/** Every parameter a text can be linked to, in the order Object Info lists them. */
export const PARAMETERS: readonly Parameter[] = PARAMETER_NAMES.flatMap(([group, names]) => names.map((name) => ({ key: `${group}.${name}`, group, name })));

/** Data Type Drawing Stamp: the file's name and today's date. Not in Object Info's parameter list; a text takes it as Drawing Stamp. */
export const DRAWING_STAMP = "Drawing Stamp.File and Date";

const KNOWN = new Set([...PARAMETERS.map((p) => p.key), DRAWING_STAMP]);

/** The file's name without its extension, as the File Name parameter shows it. */
function fileNameOf(doc: VwxDocument): string {
  return doc.info.fileName.replace(/\.[^.]+$/, "");
}

/** Whether a parameter's value comes from the sheet a text is on (no sheet: empty). */
export function isSheetParameter(key: string): boolean {
  return key.startsWith("Sheet Data.") || key.startsWith("Revision Data.") || key.startsWith("Issue Data.") || key.startsWith("Title Block Border.");
}

/** The sheet layers of the drawing, in their order. */
function sheetsOf(doc: VwxDocument): LayerInfo[] {
  return doc.layers().filter((l) => l.kind === "sheet");
}

/** The name of a page size as Page Setup shows it (ISO A1 and the like), either way up; the size itself when none fits. */
function sheetSizeName(page: { width: number; height: number } | undefined): string {
  if (!page) return "";
  const size = SHEET_SIZES.find((s) => (Math.abs(s.width - page.width) < 1 && Math.abs(s.height - page.height) < 1) || (Math.abs(s.width - page.height) < 1 && Math.abs(s.height - page.width) < 1));
  return size?.label ?? `${Math.round(page.width)} × ${Math.round(page.height)} mm`;
}

/**
 * The text a parameter resolves to. Sheet parameters are those of `sheetLayerId` (a sheet's layer), and
 * empty with no sheet. Sheet Data fields other than the sheet's own number, title and page are the ones
 * its title block holds. Revision and issue data resolve to empty until a drawing has revisions.
 */
export function resolve(key: string, doc: VwxDocument, sheetLayerId: string | null): string {
  if (!KNOWN.has(key)) return "";
  if (key === DRAWING_STAMP) return `${fileNameOf(doc)} ${new Date().toISOString().slice(0, 10)}`;
  const [group, name] = [key.slice(0, key.indexOf(".")), key.slice(key.indexOf(".") + 1)];
  const sheets = sheetsOf(doc);
  const sheet = sheetLayerId ? (sheets.find((l) => l.id === sheetLayerId) ?? null) : null;
  if (group === "Project Data") {
    if (name === "File Name") return fileNameOf(doc);
    if (name === "Total Num Sheets") return String(sheets.length);
    return projectData(doc)[name] ?? "";
  }
  if (group === "Sheet Data" && sheet) {
    if (name === "Sheet Title") return sheet.title;
    if (name === "Sheet Number") return sheet.name;
    if (name === "Page Number") return String(sheets.indexOf(sheet) + 1);
    const block = findTitleBlocks(doc).find((t) => t.layerId === sheet.id);
    const field = block ? dataRecord(doc, block.id, SHEET_DATA)?.fields.find((f) => f.name === name) : undefined;
    return field ? String(field.value).trim() : "";
  }
  if (group === "Title Block Border" && sheet) return name === "Sheet Size Name" ? sheetSizeName(sheet.page) : "";
  return "";
}

/** The parameter key a text is linked to, or null when it is not linked. */
export function linkOf(doc: VwxDocument, id: string): string | null {
  const rec = doc.records(id).find((r) => !r.parametric && r.name === LINK_FORMAT);
  const key = rec?.fields.find((f) => f.name === LINK_FIELD)?.value;
  return typeof key === "string" && KNOWN.has(key) ? key : null;
}

/** The string a text is set to for a value: a text can't be empty, so an empty value is one space (it prints as nothing). */
export function shownText(value: string): string {
  return value === "" ? " " : value;
}

/** The sheet a text on `layerId` is on: that layer when it is a sheet, else none. */
function sheetOfLayer(doc: VwxDocument, layerId: string): string | null {
  return doc.layers().find((l) => l.id === layerId)?.kind === "sheet" ? layerId : null;
}

/**
 * Every linked text whose string is not its resolved value, with the value to set it to. Changes
 * nothing. Texts inside groups and title blocks are included, each resolved against its own sheet.
 */
export function relinkEdits(doc: VwxDocument): { id: string; text: string }[] {
  if (formatNamed(doc, LINK_FORMAT) === null) return [];
  const out: { id: string; text: string }[] = [];
  for (const layer of doc.layers()) {
    for (const o of doc.objects(layer.id)) {
      if (o.shape?.kind !== "text") continue;
      const key = linkOf(doc, o.id);
      if (!key) continue;
      const text = shownText(resolve(key, doc, sheetOfLayer(doc, layer.id)));
      if (text !== (o.shape.text ?? "")) out.push({ id: o.id, text });
    }
  }
  return out;
}

/** The title block's cells that take a sheet value, by their caption (tools/sheetBorder.ts draws them). */
const BLOCK_CAPTIONS: Readonly<Record<string, string>> = {
  PROJECT: "Project Data.Project Name",
  "SHEET TITLE": "Sheet Data.Sheet Title",
  SHEET: "Sheet Data.Sheet Number",
};

/**
 * The value texts of a drawn title block that link to the sheet's data: each value directly under its
 * caption (PROJECT, SHEET TITLE, SHEET) when it reads the value the block was drawn with. `texts` are
 * the block's drawn texts in order, with their points; the match is by the caption and the value's text,
 * so a grid label of the same text elsewhere is not taken.
 */
export function titleBlockLinks(texts: readonly { readonly text: string; readonly at: { x: number; y: number } }[], values: Readonly<Record<string, string>>): { at: { x: number; y: number }; key: string }[] {
  const out: { at: { x: number; y: number }; key: string }[] = [];
  for (let i = 0; i + 1 < texts.length; i++) {
    const key = BLOCK_CAPTIONS[texts[i].text];
    if (!key) continue;
    const want = (values[key] ?? "").trim();
    if (texts[i + 1].text.trim() === want) out.push({ at: texts[i + 1].at, key });
  }
  return out;
}

/** Sets every linked text to its resolved value (relinkEdits). Run it inside a batch. Returns how many changed. */
export function relinkTexts(s: EditSession): number {
  const edits = relinkEdits(s.doc);
  for (const e of edits) s.setText(e.id, e.text);
  return edits.length;
}

/**
 * Links text `id` to parameter `key`, or unlinks it (null): the link record is kept on the text, and
 * its string is set to the value at once. Run it inside a batch.
 */
export function setTextLink(s: EditSession, id: string, key: string | null): void {
  if (key === null) {
    const fmt = formatNamed(s.doc, LINK_FORMAT);
    if (fmt !== null) s.detachRecord([id], fmt);
    return;
  }
  if (!KNOWN.has(key)) throw new Error(`"${key}" is not a parameter`);
  const fmt = formatNamed(s.doc, LINK_FORMAT) ?? s.createRecordFormat(LINK_FORMAT, [{ name: LINK_FIELD, kind: "text", value: "" }]);
  s.attachRecords([{ id, format: fmt, fields: { [LINK_FIELD]: key } }]);
  const current = s.doc.object(id)?.shape?.text ?? "";
  const text = shownText(resolve(key, s.doc, sheetOfLayer(s.doc, s.doc.object(id)?.layerId ?? "")));
  if (text !== current) s.setText(id, text);
}
