// Rhino's text fields on a layout's page, filled in as Rhino shows them. A title block's text holds
// formulas such as %<DocumentText("Project")>%, %<Date("MMMM d, yyyy")>% or %<PageNumber()>%, which
// Rhino works out each time it draws; Rodeo's text has no formulas, so a page's text comes in with
// what Rhino would show on the day it is opened. A field Rodeo can't work out shows "####", as Rhino
// shows one it can't.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** What a page's fields can be worked out from. */
export interface FieldContext {
  /** the file's document user text (Rhino's DocumentText), by key */
  readonly documentText: ReadonlyMap<string, string>;
  /** the layout's name, its number from 1 and how many layouts the file has */
  readonly pageName: string;
  readonly pageNumber: number;
  readonly pages: number;
  /** the layout's paper, mm */
  readonly pageWidth: number;
  readonly pageHeight: number;
  /** the file's name, when known */
  readonly fileName: string | null;
  readonly now: Date;
}

/** what Rhino shows for a field it can't work out */
const UNKNOWN = "####";

const FIELD = /%<\s*([A-Za-z]+)\s*\(([^)]*)\)\s*>%/g;

/** `text` with each of Rhino's fields in it replaced by its value. */
export function fillFields(text: string, ctx: FieldContext): string {
  if (!text.includes("%<")) return text;
  return text.replace(FIELD, (_, fn: string, rawArgs: string) => {
    const args = [...rawArgs.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    switch (fn.toLowerCase()) {
      case "documenttext":
        return ctx.documentText.get(args[0] ?? "") ?? UNKNOWN;
      case "date":
        return formatDate(ctx.now, args[0] || "d");
      case "pagename":
        return ctx.pageName;
      case "pagenumber":
        return String(ctx.pageNumber);
      case "numpages":
        return String(ctx.pages);
      case "pagewidth":
        return trimmed(ctx.pageWidth);
      case "pageheight":
        return trimmed(ctx.pageHeight);
      case "filename":
        return ctx.fileName ? fileNameField(ctx.fileName, args) : UNKNOWN;
      default:
        return UNKNOWN;
    }
  });
}

/**
 * Every text field of a file's pages in one call (op 69, rust/src/fields.rs's fill_batch): each job is a text and the context
 * it is filled from, and the filled texts come back in the jobs' order. fillFields is the TypeScript it is checked against
 * and the fallback when no module is in use. The module reads a date's parts and the document text as it gets them.
 */
export function fillFieldsAll(jobs: readonly { text: string; ctx: FieldContext }[]): string[] {
  if (jobs.length === 0) return [];
  const out = wasm.call(69, [fieldJobArgs(jobs)]);
  if (out === NO_WASM) return jobs.map((j) => fillFields(j.text, j.ctx));
  return out as string[];
}

/** The jobs as the module takes them: each text with its context (contextForModule). */
export function fieldJobArgs(jobs: readonly { text: string; ctx: FieldContext }[]): unknown[] {
  return jobs.map((j) => [j.text, contextForModule(j.ctx)]);
}

/** A context as the module takes it: the date as its parts (a JavaScript Date's getters), the rest as it is. */
function contextForModule(c: FieldContext): unknown {
  const d = c.now;
  return {
    documentText: c.documentText,
    pageName: c.pageName,
    pageNumber: c.pageNumber,
    pages: c.pages,
    pageWidth: c.pageWidth,
    pageHeight: c.pageHeight,
    fileName: c.fileName,
    now: { year: d.getFullYear(), month: d.getMonth(), date: d.getDate(), day: d.getDay(), hours: d.getHours(), minutes: d.getMinutes(), seconds: d.getSeconds() },
  };
}

/** FileName("…"): the file's name; its options ask for no extension ("false" as the second) or the folder, which a browser never has. */
function fileNameField(name: string, args: readonly string[]): string {
  const keepExtension = (args[1] ?? "true").toLowerCase() !== "false";
  return keepExtension ? name : name.replace(/\.[^.]+$/, "");
}

/** A length with no more than two decimals, as a page size reads. */
function trimmed(n: number): string {
  return String(Math.round(n * 100) / 100);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A date in a .NET format string, the kind Rhino's Date field takes ("MMMM d, yyyy", or "d" and "D" for short and long dates), in English. */
export function formatDate(at: Date, format: string): string {
  if (format === "d") format = "M/d/yyyy";
  else if (format === "D") format = "dddd, MMMM d, yyyy";
  else if (format === "t") format = "h:mm tt";
  else if (format === "T") format = "h:mm:ss tt";
  else if (format === "f") format = "dddd, MMMM d, yyyy h:mm tt";
  const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
  const h12 = at.getHours() % 12 || 12;
  return format.replace(/yyyy|yy|MMMM|MMM|MM|M|dddd|ddd|dd|d|HH|H|hh|h|mm|ss|tt|'[^']*'/g, (tok) => {
    switch (tok) {
      case "yyyy":
        return String(at.getFullYear());
      case "yy":
        return pad(at.getFullYear() % 100);
      case "MMMM":
        return MONTHS[at.getMonth()];
      case "MMM":
        return MONTHS[at.getMonth()].slice(0, 3);
      case "MM":
        return pad(at.getMonth() + 1);
      case "M":
        return String(at.getMonth() + 1);
      case "dddd":
        return DAYS[at.getDay()];
      case "ddd":
        return DAYS[at.getDay()].slice(0, 3);
      case "dd":
        return pad(at.getDate());
      case "d":
        return String(at.getDate());
      case "HH":
        return pad(at.getHours());
      case "H":
        return String(at.getHours());
      case "hh":
        return pad(h12);
      case "h":
        return String(h12);
      case "mm":
        return pad(at.getMinutes());
      case "ss":
        return pad(at.getSeconds());
      case "tt":
        return at.getHours() < 12 ? "AM" : "PM";
      default:
        // a quoted run is written as it is
        return tok.slice(1, -1);
    }
  });
}
