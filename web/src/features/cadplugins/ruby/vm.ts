// CRuby, built for WebAssembly (ruby.wasm), started with an in-memory folder of files: Rodeo's own
// Ruby sources (the SketchUp API, under /rodeo) and the installed plug-ins (under /plugins). Ruby
// reaches Rodeo through one JavaScript object (`host`), and Rodeo reaches Ruby by dispatching to procs
// Ruby kept (api/00_host.rb). Runs the same in a browser and under Node (the checks), given the
// compiled module: the page fetches it from the CDN, a check from a file.

import { Directory, File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";
import { consolePrinter, RubyVM } from "@ruby/wasm-wasi";

/** The versions the host is written against: the JavaScript loader is bundled, the Ruby build is fetched. */
export const RUBY_WASM_VERSION = "2.10.1";
export const RUBY_WASM_URL = `https://cdn.jsdelivr.net/npm/@ruby/3.4-wasm-wasi@${RUBY_WASM_VERSION}/dist/ruby+stdlib.wasm`;

/** What Ruby calls: both take a call's name and its arguments as JSON, and answer with JSON ({"ok": …} or {"err": "…"}). */
export interface RubyHostObject {
  /** answered at once */
  call(name: string, json: string): string;
  /** answered later (a dialog, a pick): Ruby waits for it */
  ask(name: string, json: string): Promise<string>;
}

export interface RubyBoot {
  readonly module: WebAssembly.Module;
  /** files by absolute path ("/plugins/x/main.rb"), text or bytes */
  readonly files: Readonly<Record<string, string | Uint8Array>>;
  readonly host: RubyHostObject;
  /** what Ruby prints (puts, warn), a piece at a time */
  print(kind: "out" | "err", text: string): void;
}

export interface Ruby {
  /** Runs Ruby code now; what it gives, as text. Code that waits for the user must go through `run`. */
  eval(code: string): string;
  /** Runs Ruby code that may wait for the user (dialogs, picks); what it gives, as text. */
  run(code: string): Promise<string>;
  /** Calls a proc Ruby kept with Rodeo.keep, with JSON arguments; its answer as JSON text. */
  dispatch(id: number, args?: readonly unknown[]): Promise<string>;
  /** Adds or replaces a file Ruby can read. */
  writeFile(path: string, data: string | Uint8Array): void;
  /** A file's bytes as they are now (Ruby may have written it), or null. */
  readFile(path: string): Uint8Array | null;
}

function bytesOf(data: string | Uint8Array): Uint8Array {
  return typeof data === "string" ? new TextEncoder().encode(data) : data;
}

type Tree = Map<string, File | Directory>;

function place(root: Tree, path: string, data: string | Uint8Array): void {
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop();
  if (!name) return;
  let dir = root;
  for (const seg of parts) {
    let next = dir.get(seg);
    if (!(next instanceof Directory)) {
      next = new Directory(new Map());
      dir.set(seg, next);
    }
    dir = next.contents as Tree;
  }
  dir.set(name, new File(bytesOf(data)));
}

function find(root: Tree, path: string): File | Directory | undefined {
  let at: File | Directory | undefined;
  let dir: Tree | undefined = root;
  for (const seg of path.split("/").filter(Boolean)) {
    at = dir?.get(seg);
    dir = at instanceof Directory ? (at.contents as Tree) : undefined;
  }
  return at;
}

/** Starts Ruby with the files and the host object. Each call is a Ruby of its own. */
export async function bootRuby(boot: RubyBoot): Promise<Ruby> {
  const root: Tree = new Map();
  for (const dir of ["tmp", "home", "plugins", "rodeo"]) root.set(dir, new Directory(new Map()));
  for (const [path, data] of Object.entries(boot.files)) place(root, path, data);
  const wasi = new WASI([], ["HOME=/home", "TMPDIR=/tmp"], [new OpenFile(new File([])), new OpenFile(new File([])), new OpenFile(new File([])), new PreopenDirectory("/", root)], { debug: false });
  const printer = consolePrinter({ stdout: (text: string) => boot.print("out", text), stderr: (text: string) => boot.print("err", text) });
  const { vm } = await RubyVM.instantiateModule({
    module: boot.module,
    wasip1: wasi,
    addToImports: (imports) => printer.addToImports(imports),
    setMemory: (memory) => printer.setMemory(memory),
  });
  // one host object per Ruby: Ruby reads it once as it starts (api/00_host.rb)
  (globalThis as unknown as { __rodeoHost?: RubyHostObject }).__rodeoHost = boot.host;
  vm.eval('require "/rodeo/boot"');
  const rodeo = vm.eval("Rodeo");
  return {
    eval: (code) => vm.eval(code).toString(),
    run: async (code) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return (await vm.evalAsync(code)).toString();
    },
    dispatch: async (id, args = []) => {
      // never from inside a call Ruby is making into the page (a host call that starts a tool, say):
      // Ruby can't be entered again until that call has returned, so this waits for the stack to unwind
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return (await rodeo.callAsync("dispatch", vm.wrap(id), vm.wrap(JSON.stringify(args)))).toString();
    },
    writeFile: (path, data) => place(root, path, data),
    readFile: (path) => {
      const f = find(root, path);
      return f instanceof File ? f.data : null;
    },
  };
}
