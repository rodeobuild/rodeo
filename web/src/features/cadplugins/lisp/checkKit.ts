// What every AutoLISP check starts from: a blank drawing, the guest view of it, a scripted user and
// an interpreter with every family, and a way to run a program and read what it gave back as AutoLISP
// prints it. Node only (checks); nothing here is in the editor's bundle.

import { blankDrawing } from "../../../core/blank.ts";
import { openVwx } from "../../../core/index.ts";
import type { EditSession } from "../../../core/types.ts";
import { GuestDoc, type AppSide } from "../guestDoc.ts";
import type { Interp } from "./eval.ts";
import { createLisp } from "./families.ts";
import type { LispFiles } from "./host.ts";
import { prin1 } from "./printer.ts";
import { ScriptedUi, type Scripted } from "./scriptedUi.ts";
import { LispError } from "./types.ts";

export interface Kit {
  readonly it: Interp;
  readonly doc: GuestDoc;
  readonly s: EditSession;
  readonly ui: ScriptedUi;
  /** the files the program can read, by name; what it writes lands here too */
  readonly files: Map<string, string>;
  /** Runs a program; what its last form gave, as prin1 prints it, or "ERROR: message" when it failed. */
  run(code: string): Promise<string>;
  /** Everything printed since the last call. */
  printed(): string;
}

/** A fresh drawing (millimetres unless "ftin"), with `answers` for the questions the program asks and `files` beside it. */
export function kit(opts: { units?: "mm" | "ftin"; answers?: readonly Scripted[]; files?: Readonly<Record<string, string>> } = {}): Kit {
  const s = openVwx(blankDrawing(opts.units ?? "mm"), "check.vwx");
  const space = (s.doc.layers()[0] as { id: string }).id;
  let selected: string[] = [];
  let active = (s.doc.classes()[0] as { index: number }).index;
  const app: AppSide = {
    activeSpace: () => space,
    activeClass: () => active,
    setActiveClass: (i) => (active = i),
    selection: () => selected,
    select: (ids) => (selected = [...ids]),
    drawAttrs: () => null,
  };
  const doc = new GuestDoc(s, app);
  const ui = new ScriptedUi(opts.answers ?? []);
  const files = new Map<string, string>(Object.entries(opts.files ?? {}));
  const find = (name: string): string | null => {
    if (files.has(name)) return name;
    const base = name.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
    for (const k of files.keys()) if (k.replace(/\\/g, "/").split("/").pop()?.toLowerCase() === base) return k;
    return null;
  };
  const lispFiles: LispFiles = {
    read: (name) => {
      const k = find(name);
      return k === null ? null : (files.get(k) ?? null);
    },
    write: (name, text) => void files.set(name, text),
    find,
    list: () => [...files.keys()],
    remove: (name) => {
      const k = find(name);
      return k !== null && files.delete(k);
    },
    rename: (from, to) => {
      const k = find(from);
      if (k === null || find(to) !== null) return false;
      files.set(to, files.get(k) ?? "");
      files.delete(k);
      return true;
    },
  };
  let out = "";
  const it = createLisp({
    doc,
    ui,
    files: lispFiles,
    print: (text) => (out += text),
    yield: () => Promise.resolve(),
    loadFile: (name) => Promise.resolve(lispFiles.read(name) ?? lispFiles.read(`${name}.lsp`)),
  });
  return {
    it,
    doc,
    s,
    ui,
    files,
    async run(code) {
      try {
        return prin1(await it.evalText(code));
      } catch (e) {
        if (e instanceof LispError) return `ERROR: ${e.message}`;
        throw e;
      }
    },
    printed() {
      const text = out;
      out = "";
      return text;
    },
  };
}

let passed = 0;
/** One assertion of a check: counts it, or throws with what was expected. */
export function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}

/** `got` must equal `want`, both shown on failure. */
export function same(got: unknown, want: unknown, what: string): void {
  if (got !== want) throw new Error(`FAILED: ${what}\n  got:  ${String(got)}\n  want: ${String(want)}`);
  passed++;
}

export function done(name: string): void {
  console.log(`${name}: ${passed} checks passed`);
}
