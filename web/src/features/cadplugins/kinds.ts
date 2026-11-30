// What a file someone gives Rodeo as a plug-in is, from its name and, for the kinds that share an
// ending, its text: which program it was written for, whether Rodeo runs that kind, and for those it
// can't run, the reason to tell the user. No DOM: checked under Node (kinds.check.ts).

/** The programs whose plug-ins Rodeo takes. "rodeo" is Rodeo's own JavaScript plug-ins. */
export type HostId = "autolisp" | "sketchup" | "rhino" | "vectorworks" | "rodeo";

export const HOST_LABEL: Readonly<Record<HostId, string>> = {
  autolisp: "AutoCAD LISP",
  sketchup: "SketchUp",
  rhino: "Rhino",
  vectorworks: "Vectorworks",
  rodeo: "Rodeo",
};

export type FileRole =
  /** code the host runs */
  | "program"
  /** a file that comes with a program (a dialog definition, an icon, a data file) */
  | "companion"
  /** an archive of the others, to open */
  | "archive"
  /** a kind Rodeo will never run: compiled or encrypted */
  | "refused"
  /** a kind Rodeo doesn't run yet */
  | "planned";

export interface FileKind {
  readonly host: HostId | null;
  readonly role: FileRole;
  /** what it is, in a few words ("AutoLISP program") */
  readonly what: string;
  /** refused or planned: why, as a sentence */
  readonly why?: string;
}

const COMPILED = "it is compiled, so there is no script to run";
const ENCRYPTED = "its author encrypted it, and Rodeo never decodes a plug-in";

const BY_ENDING: Readonly<Record<string, FileKind>> = {
  lsp: { host: "autolisp", role: "program", what: "AutoLISP program" },
  mnl: { host: "autolisp", role: "program", what: "AutoLISP menu program" },
  dcl: { host: "autolisp", role: "companion", what: "AutoCAD dialog definition" },
  scr: { host: "autolisp", role: "program", what: "AutoCAD script" },
  fas: { host: "autolisp", role: "refused", what: "compiled AutoLISP", why: COMPILED },
  vlx: { host: "autolisp", role: "refused", what: "compiled Visual LISP application", why: COMPILED },
  des: { host: "autolisp", role: "refused", what: "encrypted BricsCAD LISP", why: ENCRYPTED },
  arx: { host: "autolisp", role: "refused", what: "ObjectARX application", why: COMPILED },
  crx: { host: "autolisp", role: "refused", what: "ObjectARX application", why: COMPILED },
  dbx: { host: "autolisp", role: "refused", what: "ObjectDBX module", why: COMPILED },
  brx: { host: "autolisp", role: "refused", what: "BricsCAD BRX application", why: COMPILED },
  dvb: { host: "autolisp", role: "refused", what: "AutoCAD VBA project", why: "it is a VBA project, which only AutoCAD's own VBA runs" },
  cuix: { host: "autolisp", role: "planned", what: "AutoCAD menu file", why: "Rodeo doesn't read AutoCAD's menu files yet" },
  rb: { host: "sketchup", role: "program", what: "SketchUp Ruby script" },
  rbz: { host: "sketchup", role: "archive", what: "SketchUp extension" },
  rbe: { host: "sketchup", role: "refused", what: "encrypted SketchUp Ruby", why: ENCRYPTED },
  rbs: { host: "sketchup", role: "refused", what: "scrambled SketchUp Ruby", why: ENCRYPTED },
  rvb: { host: "rhino", role: "program", what: "RhinoScript" },
  gh: { host: "rhino", role: "program", what: "Grasshopper definition" },
  ghx: { host: "rhino", role: "program", what: "Grasshopper definition" },
  rhp: { host: "rhino", role: "refused", what: "Rhino plug-in", why: COMPILED },
  gha: { host: "rhino", role: "refused", what: "Grasshopper add-on", why: COMPILED },
  ghpy: { host: "rhino", role: "refused", what: "compiled Grasshopper Python component", why: COMPILED },
  rhi: { host: "rhino", role: "archive", what: "Rhino installer package" },
  yak: { host: "rhino", role: "archive", what: "Rhino package" },
  vsm: { host: "vectorworks", role: "program", what: "Vectorworks menu command" },
  vst: { host: "vectorworks", role: "program", what: "Vectorworks tool" },
  vso: { host: "vectorworks", role: "program", what: "Vectorworks object" },
  vlb: { host: "vectorworks", role: "refused", what: "Vectorworks SDK plug-in", why: COMPILED },
  vwlibrary: { host: "vectorworks", role: "refused", what: "Vectorworks SDK plug-in", why: COMPILED },
  js: { host: "rodeo", role: "program", what: "Rodeo plug-in" },
  dll: { host: null, role: "refused", what: "compiled library", why: COMPILED },
  so: { host: null, role: "refused", what: "compiled library", why: COMPILED },
  bundle: { host: null, role: "refused", what: "compiled library", why: COMPILED },
  dylib: { host: null, role: "refused", what: "compiled library", why: COMPILED },
  exe: { host: null, role: "refused", what: "program", why: "it is a program for Windows, not a plug-in script" },
  zip: { host: null, role: "archive", what: "zip archive" },
};

export function ending(path: string): string {
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** The program a Python script was written for, from what it imports; null when it names none Rodeo knows. */
export function pythonHost(text: string): HostId | null {
  let rhino = false;
  let vw = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const m = /^(?:import|from)\s+([A-Za-z_][\w.]*)/.exec(line);
    if (!m) continue;
    const top = (m[1] ?? "").split(".")[0];
    if (top === "rhinoscriptsyntax" || top === "scriptcontext" || top === "Rhino" || top === "ghpythonlib" || top === "Eto" || top === "rhinoscript") rhino = true;
    if (top === "vs") vw = true;
  }
  return rhino ? "rhino" : vw ? "vectorworks" : null;
}

/** What a file is. `text` is its start as text, needed only for .py and .vs files. */
export function fileKind(path: string, text = ""): FileKind {
  const end = ending(path);
  if (end === "py") {
    const host = pythonHost(text);
    if (host === "rhino") return { host, role: "program", what: "Rhino Python script" };
    if (host === "vectorworks") return { host, role: "program", what: "Vectorworks Python script" };
    return { host: null, role: "companion", what: "Python file" };
  }
  if (end === "vs" || end === "px") return { host: "vectorworks", role: "program", what: "Vectorscript" };
  return BY_ENDING[end] ?? { host: null, role: "companion", what: end ? `.${end} file` : "file" };
}

/** Whether a dropped or chosen file should go to the plug-in installer rather than be opened as a drawing. */
export function isPluginFile(path: string): boolean {
  const end = ending(path);
  if (end === "zip" || end === "js" || end === "py" || end === "dll" || end === "so" || end === "exe" || end === "bundle" || end === "dylib") return false;
  const kind = BY_ENDING[end];
  return !!kind && kind.host !== null;
}

export interface PickedFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** A file as a package keeps it: its text, or "base64:" and its data when it isn't text. */
export function keptText(bytes: Uint8Array): string {
  if (!bytes.includes(0)) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      // not UTF-8: Windows text (CP1252), which most old LISP and Ruby files are, unless it has control bytes
      let odd = 0;
      for (const b of bytes) if (b < 9 || (b > 13 && b < 32)) odd++;
      if (odd === 0) return new TextDecoder("windows-1252").decode(bytes);
    }
  }
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `base64:${btoa(text)}`;
}

/** A kept file's bytes again. */
export function keptBytes(text: string): Uint8Array {
  if (!text.startsWith("base64:")) return new TextEncoder().encode(text);
  return Uint8Array.from(atob(text.slice(7)), (c) => c.charCodeAt(0));
}

/** A path made safe to keep: forward slashes, no leading slash, no "." or ".." parts; null when nothing is left. */
export function cleanPath(path: string): string | null {
  const parts = path.replace(/\\/g, "/").split("/").filter((p) => p !== "" && p !== ".");
  return parts.length && !parts.includes("..") ? parts.join("/") : null;
}

export interface Sorted {
  /** by program: the files that go together as one package */
  readonly packages: { readonly host: HostId; readonly name: string; readonly files: Record<string, string> }[];
  /** files Rodeo can't or doesn't yet run, with the reason */
  readonly refused: { readonly path: string; readonly why: string }[];
}

/**
 * Sorts files given together into packages, one per program: the programs among them and, with each,
 * the files of no program of their own (pictures, data, dialog definitions), since a plug-in reads the
 * files beside it. `name` names the packages (the archive they came in, or the first program's file).
 */
export function sortFiles(files: readonly PickedFile[], name?: string): Sorted {
  const refused: Sorted["refused"] = [];
  const programs = new Map<HostId, PickedFile[]>();
  const loose: PickedFile[] = [];
  const headOf = (path: string, bytes: Uint8Array): string => (ending(path) === "py" ? new TextDecoder().decode(bytes.subarray(0, 65536)) : "");
  // a .js file beside another program's files is that program's (the script of an HTML dialog), not a Rodeo plug-in
  const others = files.some((f) => {
    const kind = fileKind(f.path, headOf(f.path, f.bytes));
    return kind.role === "program" && kind.host !== null && kind.host !== "rodeo";
  });
  for (const f of files) {
    const path = cleanPath(f.path);
    if (!path || path.startsWith("__MACOSX/") || /(^|\/)\._/.test(path) || /(^|\/)\.DS_Store$/.test(path)) continue;
    const head = headOf(path, f.bytes);
    let kind = fileKind(path, head);
    if (others && kind.host === "rodeo") kind = { host: null, role: "companion", what: "JavaScript file" };
    const file = { path, bytes: f.bytes };
    if (kind.role === "refused" || kind.role === "planned") {
      refused.push({ path, why: `${path}: ${kind.why ?? "Rodeo can't run it"}` });
      // kept beside the programs all the same: a loader may look for it and say so itself
      continue;
    }
    if (kind.role === "program" && kind.host) {
      const list = programs.get(kind.host);
      if (list) list.push(file);
      else programs.set(kind.host, [file]);
    } else if (kind.role === "companion" && kind.host) {
      // a companion of one program only (a .dcl): with that program's files
      const list = programs.get(kind.host);
      if (list) list.push(file);
      else programs.set(kind.host, [file]);
    } else loose.push(file);
  }
  const packages: Sorted["packages"] = [];
  for (const [host, list] of programs) {
    const hasProgram = list.some((f) => fileKind(f.path, ending(f.path) === "py" ? new TextDecoder().decode(f.bytes.subarray(0, 65536)) : "").role === "program");
    if (!hasProgram) {
      for (const f of list) refused.push({ path: f.path, why: `${f.path}: it comes with a program, and none was given with it` });
      continue;
    }
    const kept: Record<string, string> = {};
    for (const f of [...list, ...loose]) kept[f.path] = keptText(f.bytes);
    const first = list[0]?.path.split("/").pop() ?? "plug-in";
    packages.push({ host, name: (name ?? first).replace(/\.(zip|rbz|rhi|yak|lsp|rb|py|mnl|scr)$/i, ""), files: kept });
  }
  return { packages, refused };
}
