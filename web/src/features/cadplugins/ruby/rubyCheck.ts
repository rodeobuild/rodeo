// What every Ruby check starts from: a Ruby (ruby.wasm) started with the SketchUp API from api/ and
// the plug-in files the check gives, on a blank drawing, with what the plug-in printed, reported and
// added to the menus to read back. Node only (checks); nothing here is in the editor's bundle.
//
// The Ruby build itself (31 MB) is fetched once from the CDN the editor uses and kept under
// node_modules/.cache/rodeo, so the first check run needs the network.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { blankDrawing } from "../../../core/blank.ts";
import { openVwx } from "../../../core/index.ts";
import type { EditSession } from "../../../core/types.ts";
import { GuestDoc, type AppSide } from "../guestDoc.ts";
import { rubyHost, type RubySide } from "./bridge.ts";
import "./calls/index.ts";
import { bootRuby, RUBY_WASM_URL, RUBY_WASM_VERSION, type Ruby } from "./vm.ts";

const HERE = dirname(fileURLToPath(import.meta.url));

let compiled: Promise<WebAssembly.Module> | null = null;

/** The Ruby build, compiled once per process. */
export function rubyModule(): Promise<WebAssembly.Module> {
  compiled ??= (async () => {
    const dir = join(HERE, "../../../../node_modules/.cache/rodeo");
    const file = join(dir, `ruby+stdlib-${RUBY_WASM_VERSION}.wasm`);
    if (!existsSync(file)) {
      console.log(`fetching ${RUBY_WASM_URL} (once)…`);
      const res = await fetch(RUBY_WASM_URL);
      if (!res.ok) throw new Error(`the Ruby build couldn't be fetched: ${res.status}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
    }
    return WebAssembly.compile(readFileSync(file));
  })();
  return compiled;
}

/** Rodeo's own Ruby files as the editor gives them to Ruby: /rodeo/boot.rb and /rodeo/api/*.rb. */
export function apiFiles(): Record<string, string> {
  const dir = join(HERE, "api");
  const names = readdirSync(dir).filter((n) => n.endsWith(".rb")).sort();
  const files: Record<string, string> = {};
  for (const n of names) files[`/rodeo/api/${n}`] = readFileSync(join(dir, n), "utf8");
  files["/rodeo/boot.rb"] = names.map((n) => `require "/rodeo/api/${n.replace(/\.rb$/, "")}"`).join("\n") + "\n";
  return files;
}

export interface RubyKit {
  readonly ruby: Ruby;
  readonly doc: GuestDoc;
  readonly s: EditSession;
  /** what the calls work on: read what plug-ins added to it (menuItems…) */
  readonly side: RubySide;
  /** errors plug-ins raised and Rodeo was told of */
  readonly reported: { cls: string; message: string; trace: readonly string[] }[];
  /** Everything Ruby printed since the last call. */
  printed(): string;
  /** Runs Ruby code that may wait for the user; what it gives as text, or "ERROR: …" when it raised. */
  run(code: string): Promise<string>;
}

/**
 * A Ruby on a blank drawing (millimetres unless "ftin"). `files` are plug-in files by path under
 * /plugins ("hello.rb", "hello/main.rb"); `side` adds the stand-ins a check's family needs
 * (a scripted messagebox, say). The plug-ins are not loaded: call `kit.run("Rodeo.load_plugins")`.
 */
export async function rubyKit(opts: { units?: "mm" | "ftin"; files?: Readonly<Record<string, string | Uint8Array>>; side?: Partial<RubySide> } = {}): Promise<RubyKit> {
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
  const reported: RubyKit["reported"] = [];
  let out = "";
  const side: RubySide = { doc: () => doc, report: (e) => void reported.push(e), ...opts.side };
  const files: Record<string, string | Uint8Array> = { ...apiFiles() };
  for (const [path, data] of Object.entries(opts.files ?? {})) files[`/plugins/${path}`] = data;
  const ruby = await bootRuby({ module: await rubyModule(), files, host: rubyHost(side), print: (_kind, text) => (out += text) });
  return {
    ruby,
    doc,
    s,
    side,
    reported,
    printed() {
      const text = out;
      out = "";
      return text;
    },
    async run(code) {
      try {
        return await ruby.run(code);
      } catch (err) {
        return `ERROR: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  };
}

let passed = 0;
export function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}

export function same(got: unknown, want: unknown, what: string): void {
  if (got !== want) throw new Error(`FAILED: ${what}\n  got:  ${String(got)}\n  want: ${String(want)}`);
  passed++;
}

export function done(name: string): void {
  console.log(`${name}: ${passed} checks passed`);
}
