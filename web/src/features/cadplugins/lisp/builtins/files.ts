// Files: open and close, lines and characters, writing to a file or the console, file names, and directories.
// A program reads and writes through host.files (LispFiles). A file it writes is kept as text here and handed
// over on close; append mode starts from the text already there.

import { FileDesc, LispError, T, checkArgs, fromArray, int, str, type Val } from "../types.ts";
import { prin1 } from "../printer.ts";
import type { LispFiles } from "../host.ts";
import type { Interp } from "../eval.ts";
import { charOfCode } from "./strings.ts";

type Mode = "r" | "w" | "a";

interface FileState {
  readonly mode: Mode;
  readonly name: string;
  /** what a read sees, or what a write has built so far */
  text: string;
  /** the next character to read */
  pos: number;
  closed: boolean;
}

/** FileDesc has no room for state, so the state is kept here, by the file object. */
const states = new WeakMap<FileDesc, FileState>();

/** Directories made by vl-mkdir, by the files host they belong to (a directory also exists while a file is under it). */
const madeDirs = new WeakMap<LispFiles, Set<string>>();

let tempCounter = 0;

function stateOf(v: Val, fn: string): FileState {
  if (!(v instanceof FileDesc)) throw new LispError(`bad argument type: filep: ${prin1(v)}`);
  const st = states.get(v);
  if (st === undefined || st.closed) throw new LispError(`${fn}: the file is closed`);
  return st;
}

function readableOf(v: Val, fn: string): FileState {
  const st = stateOf(v, fn);
  if (st.mode !== "r") throw new LispError(`${fn}: the file is not open for reading`);
  return st;
}

/** Writes text to a file object, or to the console (through the host's print) when the target is nil or absent. */
export function emitText(it: Interp, target: Val | undefined, text: string): void {
  if (target === undefined || target === null) {
    it.write(text);
    return;
  }
  const st = stateOf(target, "write");
  if (st.mode === "r") throw new LispError("write: the file is open for reading, not writing");
  st.text += text;
}

/** Slashes made the same both ways, with no trailing slash. */
function normDir(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

function dirExists(host: LispFiles, p: string): boolean {
  const key = p.toLowerCase();
  if (key === "") return false;
  for (const d of madeDirs.get(host) ?? []) if (d.toLowerCase() === key) return true;
  return host.list().some((f) => f.replace(/\\/g, "/").toLowerCase().startsWith(`${key}/`));
}

/** The position of the last path separator, forward or back, or -1. */
function lastSep(p: string): number {
  return Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
}

/** The name part of a path: what follows its last separator. */
function nameOf(p: string): string {
  return p.slice(lastSep(p) + 1);
}

/** The directory part of a path, keeping the root: "C:\\" for "C:\\file", "/" for "/file", "" when there is none. */
function directoryOf(p: string): string {
  const i = lastSep(p);
  if (i < 0) return "";
  const dir = p.slice(0, i);
  if (dir === "") return p[i];
  if (/^[A-Za-z]:$/.test(dir)) return dir + p[i];
  return dir;
}

/** The position of the dot that starts the extension, or -1 (a leading dot starts a name, not an extension). */
function extensionDot(name: string): number {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? dot : -1;
}

/** A glob for vl-directory-files: * and ?, anything else literal, not case-sensitive. "*.*" is every name, as in DOS. */
function globRegex(pattern: string): RegExp {
  const p = pattern === "*.*" ? "*" : pattern;
  let src = "";
  for (const c of p) {
    if (c === "*") src += "[\\s\\S]*";
    else if (c === "?") src += "[\\s\\S]";
    else src += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${src}$`, "i");
}

/** UTF-8 byte count of a string (a file's size). */
function utf8Length(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

export function install(it: Interp): void {
  it.def("OPEN", (a, me) => {
    checkArgs(a, 2);
    const name = str(a[0], "open");
    const raw = str(a[1], "open").toLowerCase();
    if (raw !== "r" && raw !== "w" && raw !== "a") throw new LispError(`open: mode must be "r", "w" or "a"`);
    const mode: Mode = raw;
    const host = me.host.files;
    if (!host) return null;
    let text = "";
    if (mode === "r") {
      const got = host.read(name);
      if (got === null) return null;
      text = got;
    } else if (mode === "a") {
      text = host.read(name) ?? "";
    }
    const fd = new FileDesc(name);
    states.set(fd, { mode, name, text, pos: 0, closed: false });
    return fd;
  });

  it.def("CLOSE", (a, me) => {
    checkArgs(a, 1);
    const st = stateOf(a[0], "close");
    if (st.mode !== "r") me.host.files?.write(st.name, st.text);
    st.closed = true;
    return null;
  });

  it.def("READ-LINE", (a) => {
    checkArgs(a, 1);
    const st = readableOf(a[0], "read-line");
    if (st.pos >= st.text.length) return null;
    const end = st.text.indexOf("\n", st.pos);
    let line: string;
    if (end < 0) {
      line = st.text.slice(st.pos);
      st.pos = st.text.length;
    } else {
      line = st.text.slice(st.pos, end);
      st.pos = end + 1;
    }
    return line.endsWith("\r") ? line.slice(0, -1) : line;
  });

  it.def("READ-CHAR", (a) => {
    checkArgs(a, 1);
    const st = readableOf(a[0], "read-char");
    if (st.pos >= st.text.length) return null;
    const code = st.text.charCodeAt(st.pos);
    st.pos++;
    return BigInt(code);
  });

  it.def("WRITE-LINE", (a, me) => {
    checkArgs(a, 1, 2);
    const text = str(a[0], "write-line");
    emitText(me, a[1], `${text}\n`);
    return a[0];
  });

  it.def("WRITE-CHAR", (a, me) => {
    checkArgs(a, 1, 2);
    const code = int(a[0], "write-char");
    emitText(me, a[1], charOfCode(code, "write-char"));
    return a[0];
  });

  it.def("FINDFILE", (a, me) => {
    checkArgs(a, 1);
    return me.host.files?.find(str(a[0], "findfile")) ?? null;
  });

  it.def("VL-FILENAME-BASE", (a) => {
    checkArgs(a, 1);
    const name = nameOf(str(a[0], "vl-filename-base"));
    const dot = extensionDot(name);
    return dot < 0 ? name : name.slice(0, dot);
  });

  it.def("VL-FILENAME-DIRECTORY", (a) => {
    checkArgs(a, 1);
    return directoryOf(str(a[0], "vl-filename-directory"));
  });

  it.def("VL-FILENAME-EXTENSION", (a) => {
    checkArgs(a, 1);
    const name = nameOf(str(a[0], "vl-filename-extension"));
    const dot = extensionDot(name);
    return dot < 0 ? "" : name.slice(dot);
  });

  it.def("VL-FILENAME-MKTEMP", (a, me) => {
    checkArgs(a, 0, 3);
    const base = a.length > 0 && a[0] !== null ? str(a[0], "vl-filename-mktemp") : "";
    const dir = a.length > 1 && a[1] !== null ? str(a[1], "vl-filename-mktemp") : "";
    const ext = a.length > 2 && a[2] !== null ? str(a[2], "vl-filename-mktemp") : ".tmp";
    const sep = dir === "" || /[\\/]$/.test(dir) ? "" : dir.includes("/") && !dir.includes("\\") ? "/" : "\\";
    const taken = new Set((me.host.files?.list() ?? []).map((f) => f.toLowerCase()));
    let name: string;
    do {
      tempCounter++;
      name = `${base}${tempCounter.toString(36)}${Math.random().toString(36).slice(2, 7)}${ext}`;
    } while (taken.has(`${dir}${sep}${name}`.toLowerCase()));
    return `${dir}${sep}${name}`;
  });

  it.def("VL-FILE-DIRECTORY-P", (a, me) => {
    checkArgs(a, 1);
    const host = me.host.files;
    if (!host) return null;
    return dirExists(host, normDir(str(a[0], "vl-file-directory-p"))) ? T : null;
  });

  it.def("VL-MKDIR", (a, me) => {
    checkArgs(a, 1);
    const host = me.host.files;
    if (!host) return null;
    const p = normDir(str(a[0], "vl-mkdir"));
    if (p === "" || dirExists(host, p)) return null;
    let set = madeDirs.get(host);
    if (!set) madeDirs.set(host, (set = new Set()));
    set.add(p);
    return T;
  });

  // The host may give a way to remove and rename files; without one these return nil.
  it.def("VL-FILE-DELETE", (a, me) => {
    checkArgs(a, 1);
    const host = me.host.files as (LispFiles & { remove?: (name: string) => boolean }) | undefined;
    if (!host?.remove) return null;
    return host.remove(str(a[0], "vl-file-delete")) ? T : null;
  });

  it.def("VL-FILE-RENAME", (a, me) => {
    checkArgs(a, 2);
    const host = me.host.files as (LispFiles & { rename?: (from: string, to: string) => boolean }) | undefined;
    if (!host?.rename) return null;
    const from = str(a[0], "vl-file-rename");
    const to = str(a[1], "vl-file-rename");
    return host.rename(from, to) ? T : null;
  });

  it.def("VL-FILE-SIZE", (a, me) => {
    checkArgs(a, 1);
    const text = me.host.files?.read(str(a[0], "vl-file-size")) ?? null;
    return text === null ? null : BigInt(utf8Length(text));
  });

  it.def("VL-FILE-COPY", (a, me) => {
    checkArgs(a, 2, 3);
    const host = me.host.files;
    if (!host) return null;
    const src = str(a[0], "vl-file-copy");
    const dst = str(a[1], "vl-file-copy");
    const text = host.read(src);
    if (text === null) return null;
    const overwrite = a.length > 2 && a[2] !== null;
    if (!overwrite && host.read(dst) !== null) return null;
    host.write(dst, text);
    return T;
  });

  it.def("VL-DIRECTORY-FILES", (a, me) => {
    checkArgs(a, 0, 3);
    const host = me.host.files;
    if (!host) return null;
    const parent = normDir(a.length > 0 && a[0] !== null ? str(a[0], "vl-directory-files") : "");
    const pattern = a.length > 1 && a[1] !== null ? str(a[1], "vl-directory-files") : "*";
    const kind = a.length > 2 && a[2] !== null ? Number(int(a[2], "vl-directory-files")) : -1;
    const prefix = parent === "" ? "" : `${parent}/`.toLowerCase();
    const want = globRegex(pattern);

    // Entries keyed by lower-case name: a file, or a directory when something lies under it.
    const entries = new Map<string, { name: string; isDir: boolean }>();
    const add = (name: string, isDir: boolean): void => {
      if (name === "" || !want.test(name)) return;
      const key = name.toLowerCase();
      if (!entries.has(key)) entries.set(key, { name, isDir });
    };
    const under = (full: string): string | null => {
      const n = full.replace(/\\/g, "/");
      if (!n.toLowerCase().startsWith(prefix)) return null;
      return n.slice(prefix.length);
    };
    for (const f of host.list()) {
      const rest = under(f);
      if (rest === null || rest === "") continue;
      const slash = rest.indexOf("/");
      if (slash < 0) add(rest, false);
      else add(rest.slice(0, slash), true);
    }
    for (const d of madeDirs.get(host) ?? []) {
      const rest = under(d);
      if (rest === null || rest === "") continue;
      add(rest.split("/")[0], true);
    }

    const picked = [...entries.values()]
      .filter((e) => kind === -1 || (kind === 1 && !e.isDir) || (kind === 0 && e.isDir))
      .map((e) => e.name)
      .sort((x, y) => (x.toLowerCase() < y.toLowerCase() ? -1 : x.toLowerCase() > y.toLowerCase() ? 1 : 0));
    return fromArray(picked);
  });
}
