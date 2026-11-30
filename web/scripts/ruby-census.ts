// The census of SketchUp extensions in Rodeo's Ruby host: how many real extensions load and run, which
// SketchUp methods and constants they miss, and which errors are ours (raised in Rodeo's own api/ files).
//
// What it does, per extension case (one entry file = one case):
//   1. copies the entry's directory into the Plugins folder (/plugins/<path relative to it>), skipping
//      files over 2 MB and binaries other than images, fonts, HTML, CSS, JS, JSON, strings and Ruby;
//      never reads .rbe or .rbs. An entry that only exists inside an .rbz is unzipped in memory.
//   2. loads it with Rodeo.load_plugins and records what loaded and every error reported;
//   3. records what it registered (menu items, toolbars, context menu, extensions, observers, timers);
//   4. runs up to 12 menu and toolbar handlers against a robot side (message boxes answer OK or Yes,
//      input boxes return their defaults, file panels return nothing, HTML windows close 50 ms after
//      they open, timers run once, tools get a short scripted session), each on a drawing that has a
//      1 m face, a group and a selection; 5 s per handler; each case runs in its own child process
//      with a 60 s kill, because a Ruby infinite loop cannot be interrupted in-process;
//   5. classifies every error (missing method, missing constant, load error, our own bug raised in
//      /rodeo/api, other) and writes census/ruby/<label>.json (one record per case) and <label>.md.
//
// Extensions are only ever run inside Rodeo's Ruby (ruby.wasm, WebAssembly) on a blank drawing in
// memory, never natively. Nothing from the corpus is copied into the repository.
//
// Run from web/:
//   npx tsx scripts/ruby-census.ts --label baseline [--corpus <dir>] [--out <dir>] [--only <substring>] [--jobs 3]
// The corpus folder holds one directory per repository and a manifest.json (in the folder or its parent).
// Any folder of extensions works: give --corpus a folder whose subfolders are repositories, and a
// manifest.json with entries { id, licence, entry_files, rbz, ui, ... } beside them.
// Compare two runs with: npx tsx scripts/ruby-census-compare.ts <before.json> <after.json>
//
// Child mode (internal): npx tsx scripts/ruby-census.ts --child <case id> --corpus <dir>

import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { unzip } from "../src/import/zip.ts";
import type { RubySide } from "../src/features/cadplugins/ruby/bridge.ts";
import type { HtmlDialogHost, HtmlDialogSpec } from "../src/features/cadplugins/ruby/calls/htmldialog.ts";
import type { RubyDefaults } from "../src/features/cadplugins/ruby/calls/loading.ts";
import { rubyKit, type RubyKit } from "../src/features/cadplugins/ruby/rubyCheck.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const RUBY_DIR = join(HERE, "../src/features/cadplugins/ruby");
const DEFAULT_CORPUS = join(homedir(), "Desktop/openvwx-scratch/cadplugins/corpus/sketchup");
const DEFAULT_OUT = join(homedir(), "Desktop/openvwx-scratch/cadplugins/census/ruby");

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_HANDLERS = 12;
const MAX_TIMERS = 12;
const HANDLER_MS = 5000;
const CASE_MS = 60000;
const ALLOWED_EXT = new Set([
  ".rb", ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".svg", ".ico", ".webp",
  ".ttf", ".otf", ".woff", ".woff2", ".html", ".htm", ".css", ".js", ".json", ".strings",
]);
const NEVER_READ = [".rbe", ".rbs"];
const STDLIB = new Set([
  "json", "set", "date", "time", "securerandom", "digest", "tempfile", "tmpdir", "fileutils", "pathname", "uri",
  "net/http", "open-uri", "openssl", "zlib", "base64", "erb", "yaml", "psych", "csv", "logger", "pp", "prettyprint",
  "English", "benchmark", "timeout", "optparse", "ostruct", "singleton", "forwardable", "delegate", "observer",
  "open3", "socket", "etc", "io/console", "stringio", "strscan", "cgi", "rbconfig", "monitor", "thread", "matrix",
  "prime", "bigdecimal", "rexml/document", "find", "shellwords", "tsort", "weakref", "getoptlong", "win32ole",
  "fiddle", "readline", "io/wait", "ripper", "coverage", "objspace", "fcntl", "nkf", "kconv", "resolv", "ipaddr",
  "drb", "syslog", "mkmf", "pstore", "racc", "un", "expect", "pty", "continuation", "digest/md5", "digest/sha1",
  "digest/sha2", "net/https", "net/smtp", "net/ftp", "open3", "zip", "minitest", "test/unit",
]);

// ---- types shared by the parent and the child -----------------------------------------------------

interface ManifestItem {
  readonly id: string;
  readonly url: string;
  readonly licence: string;
  readonly entry_files: readonly string[];
  readonly rbz: readonly string[];
  readonly ui: readonly string[];
}

interface CaseSpec {
  readonly id: string;
  readonly repo: string;
  readonly entry: string | null;
  readonly licence: string;
  readonly url: string;
  readonly ui: readonly string[];
  readonly rbz: readonly string[];
  /** the other candidate entries in the same directory (not loaded in this case) */
  readonly siblings: readonly string[];
}

interface RawError {
  readonly cls: string;
  readonly message: string;
  readonly trace: readonly string[];
}

interface Shown {
  messageboxes: { text: string; type: number; title: string; answer: number }[];
  inputboxes: { title: string; prompts: number }[];
  filePanels: number;
  dialogs: { id: number; title: string; kind: string; modal: boolean }[];
  dialogScripts: number;
  dialogCloses: number;
  toolActivated: string[];
  toolDeactivated: number;
  toolEvents: number;
  openUrls: string[];
  notifications: number;
  timersStarted: number;
}

interface ItemRec {
  kind: "menu" | "toolbar" | "timer" | "load";
  label: string;
  handler: number;
  status: "ok" | "error" | "timeout" | "hung";
  added: number;
  removed: number;
  shown: Shown;
  errors: RawError[];
  printed: string;
  prep: string | null;
}

interface FileStats {
  included: number;
  bytes: number;
  tooBig: string[];
  binary: string[];
  neverRead: number;
  siblings: string[];
  root: string;
  source: "repo" | "rbz";
  included_paths: string[];
}

/** One line of the child's output: the child's progress, read by the parent as it comes. */
type ChildMsg =
  | { t: "files"; stats: FileStats | null; status: string | null; note: string | null }
  | { t: "load"; loaded: string[] | null; errors: RawError[]; printed: string; shown: Shown }
  | { t: "registered"; reg: Registered }
  | { t: "start"; kind: string; label: string }
  | { t: "item"; rec: ItemRec }
  | { t: "done"; stopped: boolean }
  | { t: "fatal"; message: string };

interface Registered {
  menuItems: { menu: string; path: string[]; label: string | null; handler: number }[];
  toolbars: { name: string; items: (string | null)[]; visible: boolean }[];
  contextHandlers: number;
  observers: number;
  extensions: { name: string; version: string; loaded: boolean }[];
  timersAtLoad: number;
  dialogsAtLoad: number;
}

// ---- corpus -----------------------------------------------------------------------------------------

function loadManifest(corpus: string): ManifestItem[] {
  const candidates = [join(corpus, "manifest.json"), join(dirname(corpus), "manifest.json")];
  const file = candidates.find((p) => existsSync(p));
  if (!file) throw new Error(`no manifest.json in ${corpus} or its parent`);
  return JSON.parse(readFileSync(file, "utf8")) as ManifestItem[];
}

/** Every case in the manifest: one per entry file, or one "no entry" case for a repo with none. */
function buildSpecs(manifest: ManifestItem[]): CaseSpec[] {
  const out: CaseSpec[] = [];
  for (const m of manifest) {
    if (m.entry_files.length === 0) {
      out.push({ id: `${m.id}#none`, repo: m.id, entry: null, licence: m.licence, url: m.url, ui: m.ui, rbz: m.rbz, siblings: [] });
      continue;
    }
    m.entry_files.forEach((entry, index) => {
      const dir = posix.dirname(entry);
      const siblings = m.entry_files.filter((other, i) => i !== index && posix.dirname(other) === dir && other.endsWith(".rb"));
      out.push({ id: `${m.id}#${index}`, repo: m.id, entry, licence: m.licence, url: m.url, ui: m.ui, rbz: m.rbz, siblings });
    });
  }
  return out;
}

// ---- the Plugins folder of one case -----------------------------------------------------------------

/** Every file under a folder, as posix paths relative to it. Symbolic links and .git are skipped. */
function listFiles(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, rel))) {
    if (name === ".git") continue;
    const r = rel ? `${rel}/${name}` : name;
    const st = lstatSync(join(dir, r));
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) out.push(...listFiles(dir, r));
    else if (st.isFile()) out.push(r);
  }
  return out;
}

interface Source {
  readonly source: "repo" | "rbz";
  readonly paths: string[];
  /** the bytes of one file, or null when the file cannot be read */
  read(path: string): Uint8Array | null;
  size(path: string): number;
}

/** The files of one case, as /plugins paths: the entry's directory, under the same rules for both sources. */
function collect(spec: CaseSpec, src: Source, root: string): { files: Record<string, Uint8Array>; stats: FileStats } {
  const files: Record<string, Uint8Array> = {};
  const stats: FileStats = {
    included: 0, bytes: 0, tooBig: [], binary: [], neverRead: 0, siblings: [...spec.siblings],
    root, source: src.source, included_paths: [],
  };
  const siblingSet = new Set(spec.siblings);
  for (const path of src.paths) {
    if (root && !path.startsWith(`${root}/`)) continue;
    const rel = root ? path.slice(root.length + 1) : path;
    if (NEVER_READ.some((ext) => rel.toLowerCase().endsWith(ext))) {
      stats.neverRead++;
      continue;
    }
    if (siblingSet.has(path)) continue; // another candidate entry: a case of its own
    const dot = rel.lastIndexOf(".");
    const ext = dot >= 0 ? rel.slice(dot).toLowerCase() : "";
    if (src.size(path) > MAX_FILE_BYTES) {
      stats.tooBig.push(rel);
      continue;
    }
    const data = src.read(path);
    if (!data) continue;
    if (!ALLOWED_EXT.has(ext) && data.subarray(0, 8192).includes(0)) {
      stats.binary.push(rel);
      continue;
    }
    files[rel] = data;
    stats.included++;
    stats.bytes += data.length;
    stats.included_paths.push(rel);
  }
  return { files, stats };
}

function repoSource(repoDir: string): Source {
  const paths = listFiles(repoDir);
  return {
    source: "repo",
    paths,
    read: (p) => new Uint8Array(readFileSync(join(repoDir, p))),
    size: (p) => statSync(join(repoDir, p)).size,
  };
}

function rbzSource(bytes: Uint8Array): Source {
  const entries = unzip(bytes);
  const paths = [...entries.keys()].filter((p) => !p.endsWith("/"));
  return {
    source: "rbz",
    paths,
    read: (p) => entries.get(p)?.() ?? null,
    size: (p) => entries.get(p)?.().length ?? 0,
  };
}

/** The Plugins folder of a case, or why there is none. */
function buildFiles(spec: CaseSpec, corpus: string): { files: Record<string, Uint8Array>; stats: FileStats } | { status: string; note: string } {
  if (spec.entry === null) return { status: "no-entry", note: "the manifest names no entry file" };
  const repoDir = join(corpus, spec.repo);
  const entry = spec.entry;
  if (existsSync(join(repoDir, entry))) {
    const src = repoSource(repoDir);
    const root = posix.dirname(entry) === "." ? "" : posix.dirname(entry);
    return collect(spec, src, root);
  }
  // The entry is only inside an .rbz: unzip it in memory and use the archive's own entries.
  for (const rbz of spec.rbz) {
    const full = join(repoDir, rbz);
    if (!existsSync(full) || !rbz.toLowerCase().endsWith(".rbz")) continue;
    let src: Source;
    try {
      src = rbzSource(new Uint8Array(readFileSync(full)));
    } catch (err) {
      return { status: "bad-rbz", note: `${rbz}: ${err instanceof Error ? err.message : String(err)}` };
    }
    const hit = src.paths.find((p) => p === entry || p.endsWith(`/${basename(entry)}`));
    if (!hit) continue;
    const root = posix.dirname(hit) === "." ? "" : posix.dirname(hit);
    return collect({ ...spec, siblings: [] }, src, root);
  }
  return { status: "missing-entry", note: `${entry} is not in the repository or its .rbz files` };
}

// ---- the child: one case, in its own process ------------------------------------------------------

const TIMEOUT = Symbol("timeout");

/** A promise limited to `ms`; the late result (or error) of a timed-out promise is dropped quietly. */
async function within<T>(p: Promise<T>, ms: number): Promise<{ ok: true; value: T } | { ok: false; error: unknown } | typeof TIMEOUT> {
  const settled = p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), ms);
  });
  try {
    return await Promise.race([settled, limit]);
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function emptyShown(): Shown {
  return {
    messageboxes: [], inputboxes: [], filePanels: 0, dialogs: [], dialogScripts: 0, dialogCloses: 0,
    toolActivated: [], toolDeactivated: 0, toolEvents: 0, openUrls: [], notifications: 0, timersStarted: 0,
  };
}

/** Draws the 1 m face and a group, and selects the face (each handler gets this drawing). */
const DRAW = `
m = Sketchup.active_model
s = 39.3701
$census_face = m.entities.add_face(Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(s, 0, 0), Geom::Point3d.new(s, s, 0), Geom::Point3d.new(0, s, 0))
g = m.entities.add_group
g.entities.add_face(Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(s, 0, 0), Geom::Point3d.new(0, s, 0))
nil
`;
const SELECT = `
m = Sketchup.active_model
m.selection.clear
m.selection.add($census_face) if $census_face
nil
`;

/** The tool session: two clicks with a move before each, a draw, then a cancel. */
const TOOL_SESSION: [string, Record<string, unknown>][] = [
  ["mouse_move", { x: 100, y: 100, flags: 0 }],
  ["l_down", { x: 100, y: 100, flags: 1 }],
  ["l_up", { x: 100, y: 100, flags: 0 }],
  ["mouse_move", { x: 200, y: 150, flags: 0 }],
  ["l_down", { x: 200, y: 150, flags: 1 }],
  ["l_up", { x: 200, y: 150, flags: 0 }],
  ["draw", {}],
  ["cancel", { reason: 0 }],
];

async function child(caseId: string, corpus: string): Promise<void> {
  const emit = (msg: ChildMsg): void => {
    writeSync(1, `@@C ${JSON.stringify(msg)}\n`);
  };
  // The Ruby host can leave a rejection nobody awaits (a plug-in's error after its call was answered).
  // Rodeo has already reported the error (it is in kit.reported), so the run goes on; the note goes to stderr.
  process.on("unhandledRejection", (reason) => {
    writeSync(2, `census: a rejection nobody awaited was kept out of the run: ${reason instanceof Error ? reason.message.slice(0, 200) : String(reason).slice(0, 200)}\n`);
  });
  const manifest = loadManifest(corpus);
  const spec = buildSpecs(manifest).find((s) => s.id === caseId);
  if (!spec) throw new Error(`no case ${caseId}`);
  const built = buildFiles(spec, corpus);
  if ("status" in built) {
    emit({ t: "files", stats: null, status: built.status, note: built.note });
    emit({ t: "done", stopped: false });
    return;
  }
  emit({ t: "files", stats: built.stats, status: null, note: null });

  // Extra calls families (any calls file not yet listed in calls/index.ts; tools.ts is one of them).
  const index = readFileSync(join(RUBY_DIR, "calls/index.ts"), "utf8");
  for (const name of readdirSync(join(RUBY_DIR, "calls"))) {
    if (!name.endsWith(".ts") || index.includes(`./${name}`)) continue;
    await import(join(RUBY_DIR, "calls", name));
  }

  // ---- the robot side --------------------------------------------------------------------------
  let shown = emptyShown();
  let stopped = false;
  const openDialogs = new Set<number>();
  const dialogWaiters = new Map<number, (() => void)[]>();
  const closeDialog = (id: number): void => {
    if (!openDialogs.has(id)) return;
    openDialogs.delete(id);
    for (const resolve of dialogWaiters.get(id) ?? []) resolve();
    dialogWaiters.delete(id);
  };
  const htmlDialogs: HtmlDialogHost = {
    open(id: number, spec: HtmlDialogSpec) {
      openDialogs.add(id);
      shown.dialogs.push({ id, title: spec.title.slice(0, 120), kind: spec.kind, modal: spec.modal });
      setTimeout(() => closeDialog(id), 50);
    },
    script() {
      shown.dialogScripts++;
    },
    close(id: number) {
      shown.dialogCloses++;
      closeDialog(id);
    },
    visible(id: number) {
      return openDialogs.has(id);
    },
    place() {},
    front() {},
    async getValue() {
      return "";
    },
    closed(id: number) {
      if (!openDialogs.has(id)) return Promise.resolve();
      return new Promise<void>((resolve) => {
        dialogWaiters.set(id, [...(dialogWaiters.get(id) ?? []), resolve]);
      });
    },
  };
  const timers = new Map<number, number>();
  let nextTimer = 1;
  let activeTool: { pump: number } | null = null;
  let sessionDue = false;
  const store = new Map<string, string>();
  const defaults: RubyDefaults = {
    get: (key) => store.get(key) ?? null,
    set: (key, json) => {
      store.set(key, json);
    },
  };
  const robot: Partial<RubySide> = {
    messagebox(text, type, title) {
      const answer = type === 2 || type === 5 ? 4 : type === 3 || type === 4 ? 6 : 1;
      shown.messageboxes.push({ text: text.slice(0, 300), type, title: title.slice(0, 120), answer });
      return Promise.resolve(answer);
    },
    inputbox(prompts, defaultsIn, lists, title) {
      shown.inputboxes.push({ title: title.slice(0, 120), prompts: prompts.length });
      return Promise.resolve(prompts.map((_p, i) => (lists[i] ? (lists[i] ?? "").split("|")[0] ?? "" : (defaultsIn[i] ?? ""))));
    },
    filePanel() {
      shown.filePanels++;
      return Promise.resolve(null);
    },
    htmlDialogs,
    timers: {
      start(handler: number) {
        const id = nextTimer++;
        timers.set(id, handler);
        shown.timersStarted++;
        return id;
      },
      stop(id: number) {
        timers.delete(id);
      },
    },
    tools: {
      activate(pump: number, name: string) {
        shown.toolActivated.push(name.slice(0, 80));
        activeTool = { pump };
        sessionDue = true;
      },
      deactivate() {
        shown.toolDeactivated++;
        activeTool = null;
        sessionDue = false;
      },
    },
    viewState() {
      return { scale: 1, originX: 400, originY: 300, width: 800, height: 600 };
    },
    pickAt() {
      return [];
    },
    pickWindow() {
      return [];
    },
    openUrl(url: string) {
      shown.openUrls.push(url.slice(0, 200));
      return false;
    },
    notify() {
      shown.notifications++;
    },
    defaults,
  };

  // ---- the Ruby: a blank drawing with the plug-in files ------------------------------------------
  // rubyKit copies the robot object; the registries the calls create live on kit.side
  const kit: RubyKit = await rubyKit({ files: built.files, side: robot });
  const run = async (code: string): Promise<string> => kit.run(code);
  const ids = (): Set<string> => new Set(kit.doc.all("*").map((e) => e.id));

  const loadStart = kit.reported.length;
  shown = emptyShown();
  const loadedText = await run("Rodeo.load_plugins");
  const loadErrors = kit.reported.slice(loadStart).map((e) => ({ cls: e.cls, message: e.message, trace: [...e.trace] }));
  let loaded: string[] | null = null;
  try {
    loaded = JSON.parse(loadedText) as string[];
  } catch {
    loaded = null;
  }
  emit({ t: "load", loaded, errors: loadErrors, printed: kit.printed().slice(0, 400), shown });
  const dialogsAtLoad = shown.dialogs.length;
  const timersAtLoad = timers.size;

  const num = async (code: string): Promise<number> => {
    const text = await run(code);
    const n = Number.parseInt(text, 10);
    return Number.isFinite(n) ? n : 0;
  };
  const registered: Registered = {
    menuItems: (kit.side.menuItems ?? []).map((m) => ({ menu: m.menu, path: [...m.path], label: m.label, handler: m.handler })),
    toolbars: (kit.side.toolbars ?? []).map((t) => ({ name: t.name, visible: t.visible, items: t.items.map((i) => (i ? i.label : null)) })),
    contextHandlers: await num("(UI.instance_variable_get(:@context_handlers) || []).length.to_s"),
    observers: await num("Rodeo::Observers.instance_variable_get(:@list).length.to_s"),
    extensions: (kit.side.extensions ?? []).map((x) => ({ name: x.name, version: x.version, loaded: x.loaded })),
    timersAtLoad,
    dialogsAtLoad,
  };
  emit({ t: "registered", reg: registered });

  // ---- what to run --------------------------------------------------------------------------------
  interface Todo { kind: "menu" | "toolbar"; label: string; handler: number }
  const todo: Todo[] = [];
  const seen = new Set<number>();
  for (const m of kit.side.menuItems ?? []) {
    if (m.handler > 0 && !seen.has(m.handler)) {
      seen.add(m.handler);
      todo.push({ kind: "menu", label: `${m.menu}>${[...m.path, m.label ?? ""].join(">")}`, handler: m.handler });
    }
  }
  for (const t of kit.side.toolbars ?? []) {
    for (const item of t.items) {
      if (item && item.handler > 0 && !seen.has(item.handler)) {
        seen.add(item.handler);
        todo.push({ kind: "toolbar", label: `${t.name}>${item.label}`, handler: item.handler });
      }
    }
  }

  /** Runs one kept proc with the drawing prepared; the tool session and the dialogs and timers it caused are recorded. */
  const runKept = async (kind: ItemRec["kind"], label: string, handler: number): Promise<ItemRec> => {
    emit({ t: "start", kind, label });
    let prep: string | null = null;
    if (ids().size < 2) {
      const r = await run(DRAW);
      if (r.startsWith("ERROR")) prep = r;
    }
    const sel = await run(SELECT);
    if (sel.startsWith("ERROR")) prep = prep ?? sel;
    shown = emptyShown();
    const before = ids();
    const repStart = kit.reported.length;
    kit.printed();
    const direct = await within(kit.ruby.dispatch(handler, []), HANDLER_MS);
    const errors: RawError[] = [];
    let status: ItemRec["status"] = "ok";
    if (direct !== TIMEOUT && !direct.ok) {
      status = "error";
      const msg = direct.error instanceof Error ? direct.error.message : String(direct.error);
      if (kit.reported.length === repStart) errors.push({ cls: "(unreported)", message: msg.slice(0, 300), trace: [] });
    }
    if (direct === TIMEOUT) {
      // a call that raised but never answered (a rejection nobody awaited) is an error, not a hang
      if (kit.reported.length > repStart) status = "error";
      else {
        status = "timeout";
        stopped = true;
      }
    }
    if (status !== "timeout" && activeTool && sessionDue) {
      sessionDue = false;
      const pump = activeTool.pump;
      for (const [event, payload] of TOOL_SESSION) {
        const r = await within(kit.ruby.dispatch(pump, [event, payload]), HANDLER_MS);
        shown.toolEvents++;
        if (r === TIMEOUT) {
          errors.push({ cls: "Timeout", message: `tool event ${event} did not return in ${HANDLER_MS / 1000} s`, trace: [] });
          stopped = true;
          break;
        }
        if (r.ok) {
          try {
            if ((JSON.parse(r.value) as { done?: boolean }).done === true) break;
          } catch {
            // not JSON: nothing to read
          }
        }
      }
    }
    for (const e of kit.reported.slice(repStart)) errors.push({ cls: e.cls, message: e.message, trace: [...e.trace] });
    if (errors.length && status === "ok") status = "error";
    const after = ids();
    let added = 0;
    for (const id of after) if (!before.has(id)) added++;
    let removed = 0;
    for (const id of before) if (!after.has(id)) removed++;
    return { kind, label, handler, status, added, removed, shown, errors, printed: kit.printed().slice(0, 300), prep };
  };

  let handlers = 0;
  for (const t of todo) {
    if (stopped || handlers >= MAX_HANDLERS) break;
    handlers++;
    const rec = await runKept(t.kind, t.label, t.handler);
    emit({ t: "item", rec });
  }
  // Timers the load and the handlers started: each runs once, after 10 ms.
  let timerRuns = 0;
  while (!stopped && timers.size > 0 && timerRuns < MAX_TIMERS) {
    const [id, handler] = timers.entries().next().value as [number, number];
    timers.delete(id);
    timerRuns++;
    await sleep(10);
    const rec = await runKept("timer", `timer ${id}`, handler);
    emit({ t: "item", rec });
  }
  emit({ t: "done", stopped });
  process.exit(0);
}

// ---- the parent: runs the cases, classifies the errors, writes the files --------------------------

interface Classified extends RawError {
  readonly origin: "api" | "extension" | "other";
  readonly site: string | null;
  readonly kind: string;
  readonly key: string;
  readonly receiver: string | null;
}

interface CaseRec {
  id: string;
  repo: string;
  licence: string;
  url: string;
  ui: string[];
  entry: string | null;
  status: string;
  note: string | null;
  stats: FileStats | null;
  siblings: string[];
  loaded: string[] | null;
  loadedEntry: boolean;
  loadErrors: Classified[];
  registered: Registered | null;
  items: (Omit<ItemRec, "errors"> & { errors: Classified[] })[];
  hungAt: string | null;
  stderrTail: string | null;
}

/** The text of a message with its names kept and its numbers and quoted parts blanked, for grouping. */
function norm(text: string): string {
  return text.replace(/"[^"]*"/g, '"…"').replace(/\d+/g, "N").replace(/\s+/g, " ").slice(0, 160);
}

function classify(e: RawError): Classified {
  const trace0 = e.trace[0] ?? "";
  const api = /\/rodeo\/api\/([\w.-]+):(\d+)/.exec(trace0);
  // a LoadError comes out of Rodeo's require wrapper (api/05_loading.rb): the file is what is missing, not our code
  let origin: Classified["origin"] = e.cls === "LoadError" ? "extension" : api ? "api" : /\/plugins\//.test(trace0) ? "extension" : "other";
  let origin2: Classified["origin"] | null = null;
  const site = api ? `${api[1]}:${api[2]}` : null;
  let kind = "other";
  let key = `${e.cls}: ${norm(e.message)}`;
  let receiver: string | null = null;
  if (e.cls === "NoMethodError") {
    const m = /undefined method '([^']+)' for (.+)$/.exec(e.message);
    if (m) {
      const name = m[1]!;
      const rest = m[2]!;
      if (rest.startsWith("nil")) {
        kind = "missing-method-nil";
        key = `nil#${name}`;
      } else if (rest.startsWith("an instance of ")) {
        const cls = rest.slice("an instance of ".length).trim();
        kind = "missing-method";
        key = `${cls}#${name}`;
        receiver = cls;
      } else if (/^(class|module) /.test(rest)) {
        const cls = rest.replace(/^(class|module) /, "").trim();
        kind = "missing-method";
        key = `${cls}.${name}`;
        receiver = cls;
      } else if (rest.startsWith("main")) {
        kind = "missing-method";
        key = `main#${name}`;
      } else {
        kind = "missing-method";
        key = `${rest.split(/\s+/)[0]}#${name}`;
      }
    } else {
      kind = "name-other";
    }
  } else if (e.cls === "NameError") {
    const c = /uninitialized constant ([\w:]+)/.exec(e.message);
    if (c) {
      kind = "missing-constant";
      key = c[1]!;
    } else {
      kind = "name-other";
    }
  } else if (e.cls === "LoadError") {
    kind = "load-error";
    if (/encrypted/.test(e.message)) key = "(encrypted file)";
    else {
      const lib = /-- (.+)$/.exec(e.message)?.[1]?.trim() ?? e.message;
      key = lib;
      if (/\.(so|bundle|dll|dylib)$/.test(lib)) kind = "load-native";
      else if (STDLIB.has(lib) || STDLIB.has(lib.split("/")[0] ?? "")) kind = "load-stdlib";
      else kind = "load-file-or-gem";
    }
  } else if (e.cls === "Rodeo::HostError" || e.cls === "NotImplementedError") {
    kind = "our-message";
    key = `${e.cls}: ${norm(e.message)}`;
  } else if (e.cls === "ArgumentError" && /wrong number of arguments/.test(e.message)) {
    // raised at the callee's def line when the extension calls with another number of arguments: the call is the extension's
    kind = "arity";
    key = `${norm(e.message)} (${trace0.replace(/^.*in '([^']+)'.*$/, "$1") || "?"})`;
    if (origin === "api") origin2 = "extension";
  } else if (e.cls === "ArgumentError" || e.cls === "TypeError") {
    kind = "argument";
  }
  if (origin2) origin = origin2;
  return { ...e, origin, site, kind, key, receiver };
}

function runChildCase(spec: CaseSpec, corpus: string): Promise<CaseRec> {
  return new Promise((resolve) => {
    const args = [...process.execArgv, SELF, "--child", spec.id, "--corpus", corpus];
    const proc = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"], cwd: join(HERE, "..") });
    const msgs: ChildMsg[] = [];
    let buf = "";
    let stderr = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      proc.kill("SIGKILL");
    }, CASE_MS);
    proc.stdout.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (line.startsWith("@@C ")) {
          try {
            msgs.push(JSON.parse(line.slice(4)) as ChildMsg);
          } catch {
            // a torn line from a killed child: ignored
          }
        }
      }
    });
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-1500);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve(assemble(spec, msgs, killed, code, stderr));
    });
  });
}

function assemble(spec: CaseSpec, msgs: ChildMsg[], killed: boolean, code: number | null, stderr: string): CaseRec {
  const rec: CaseRec = {
    id: spec.id, repo: spec.repo, licence: spec.licence, url: spec.url, ui: [...spec.ui], entry: spec.entry,
    status: "ok", note: null, stats: null, siblings: [...spec.siblings], loaded: null, loadedEntry: false,
    loadErrors: [], registered: null, items: [], hungAt: null, stderrTail: null,
  };
  if (spec.entry === null) {
    rec.status = "no-entry";
    rec.note = "the manifest names no entry file";
    return rec;
  }
  let done = false;
  let last: { kind: string; label: string } | null = null;
  for (const m of msgs) {
    if (m.t === "files") {
      if (m.status) {
        rec.status = m.status;
        rec.note = m.note;
      }
      rec.stats = m.stats;
    } else if (m.t === "load") {
      rec.loaded = m.loaded;
      rec.loadErrors = m.errors.map((e) => classify(e));
      rec.loadedEntry = spec.entry !== null && (m.loaded ?? []).includes(basename(spec.entry));
      if (!rec.loadedEntry && m.errors.length === 0) rec.note = "not loaded and no error reported (see the report's load errors)";
    } else if (m.t === "registered") {
      rec.registered = m.reg;
    } else if (m.t === "start") {
      last = { kind: m.kind, label: m.label };
    } else if (m.t === "item") {
      rec.items.push({ ...m.rec, errors: m.rec.errors.map((e) => classify(e)) });
    } else if (m.t === "done") {
      done = true;
    } else if (m.t === "fatal") {
      rec.status = "fatal";
      rec.note = m.message.slice(0, 400);
    }
  }
  if (rec.status !== "ok" && rec.status !== "fatal") return rec;
  if (!done) {
    if (killed) {
      rec.status = "hung";
      rec.hungAt = last ? `${last.kind}: ${last.label}` : "before the first handler";
      if (last) rec.items.push({ kind: last.kind as ItemRec["kind"], label: last.label, handler: -1, status: "hung", added: 0, removed: 0, shown: emptyShown(), errors: [], printed: "", prep: null });
    } else {
      rec.status = "crashed";
      rec.stderrTail = stderr.slice(-800) + `\n(exit ${code})`;
    }
  }
  return rec;
}

function pct(n: number, d: number): string {
  return d ? `${Math.round((100 * n) / d)}%` : "0%";
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const arg = (name: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const corpus = arg("--corpus") ?? DEFAULT_CORPUS;

  const childId = arg("--child");
  if (childId) {
    try {
      await child(childId, corpus);
    } catch (err) {
      writeSync(1, `@@C ${JSON.stringify({ t: "fatal", message: err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err) })}\n`);
      process.exit(1);
    }
    return;
  }

  const label = arg("--label");
  if (!label) throw new Error("give --label <name> (the files are written as census/ruby/<name>.json and .md)");
  const out = arg("--out") ?? DEFAULT_OUT;
  const only = arg("--only");
  const jobs = Math.max(1, Number.parseInt(arg("--jobs") ?? "3", 10) || 3);
  mkdirSync(out, { recursive: true });

  const manifest = loadManifest(corpus);
  let specs = buildSpecs(manifest);
  if (only) specs = specs.filter((s) => s.id.includes(only));
  console.log(`${specs.length} cases from ${manifest.length} repositories; ${jobs} at a time`);

  const records: CaseRec[] = new Array(specs.length);
  let next = 0;
  let finishedCount = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next++;
      if (i >= specs.length) return;
      const spec = specs[i]!;
      if (spec.entry === null) {
        records[i] = assemble(spec, [], false, 0, "");
      } else {
        records[i] = await runChildCase(spec, corpus);
      }
      finishedCount++;
      const r = records[i]!;
      console.log(`[${finishedCount}/${specs.length}] ${spec.id}: ${r.status}${r.loadedEntry ? ", loaded" : ""}`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, () => worker()));

  const cases = records;
  writeFileSync(join(out, `${label}.json`), JSON.stringify({ label, generated: new Date().toISOString(), corpus, cases }, null, 1));
  writeFileSync(join(out, `${label}.md`), report(label, cases, manifest));
  console.log(`wrote ${join(out, `${label}.json`)} and ${join(out, `${label}.md`)}`);
}

// ---- the report --------------------------------------------------------------------------------------

/** Messages we show: Ruby's own error classes and our own messages; an extension's own raise text is left out. */
function shownMessage(e: Classified): string {
  const own = new Set(["NoMethodError", "NameError", "LoadError", "ArgumentError", "TypeError", "Rodeo::HostError", "NotImplementedError", "FrozenError", "ZeroDivisionError", "IndexError", "KeyError", "RangeError", "IOError", "Timeout", "(unreported)"]);
  if (e.origin === "api" || own.has(e.cls)) return e.key;
  return `${e.cls} (message not shown)`;
}

function table(headers: string[], rows: string[][]): string {
  if (rows.length === 0) return "_none_\n";
  const line = (cells: string[]) => `| ${cells.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`;
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n") + "\n";
}

/** How many extensions and how many times a key appeared, with the extensions in the order they were run. */
class Tally {
  readonly map = new Map<string, { n: number; repos: string[] }>();
  add(key: string, repo: string): void {
    const hit = this.map.get(key) ?? { n: 0, repos: [] };
    hit.n++;
    if (!hit.repos.includes(repo)) hit.repos.push(repo);
    this.map.set(key, hit);
  }
  get size(): number {
    return this.map.size;
  }
  top(limit: number): [string, { n: number; repos: string[] }][] {
    return [...this.map.entries()].sort((a, b) => b[1].repos.length - a[1].repos.length || b[1].n - a[1].n || a[0].localeCompare(b[0])).slice(0, limit);
  }
  rows(limit: number, first: string): string[][] {
    return this.top(limit).map(([k, v], i) => [String(i + 1), `\`${k}\``, String(v.repos.length), String(v.n), v.repos.slice(0, first === "all" ? 3 : 3).join(", ") + (v.repos.length > 3 ? ", …" : "")]);
  }
}

function report(label: string, cases: CaseRec[], manifest: ManifestItem[]): string {
  const runnable = cases.filter((c) => c.entry !== null);
  const ran = runnable.filter((c) => c.status === "ok" || c.status === "hung" || c.status === "crashed" || c.status === "fatal");
  const loadedClean = ran.filter((c) => c.loadedEntry && c.loadErrors.length === 0);
  const loadedErr = ran.filter((c) => c.loadedEntry && c.loadErrors.length > 0);
  const notLoaded = ran.filter((c) => !c.loadedEntry);
  const withUi = ran.filter((c) => (c.registered?.menuItems.some((m) => m.label !== null) ?? false) || (c.registered?.toolbars.length ?? 0) > 0);
  const items = ran.flatMap((c) => c.items);
  const okItems = items.filter((i) => i.status === "ok");
  const visible = okItems.filter((i) => i.added + i.removed > 0 || i.shown.messageboxes.length + i.shown.inputboxes.length + i.shown.dialogs.length + i.shown.toolActivated.length > 0);
  const failedItems = items.filter((i) => i.status === "error" || i.status === "timeout");
  const hung = ran.filter((c) => c.status === "hung");
  const crashed = ran.filter((c) => c.status === "crashed" || c.status === "fatal");

  const missing = new Tally();
  const missingNil = new Tally();
  const constants = new Tally();
  const loadErrs = new Tally();
  const bugs = new Tally();
  const others = new Tally();
  for (const c of ran) {
    if (c.entry !== null && !c.loadedEntry && c.loadErrors.length === 0) loadErrs.add("not loaded, and no error reached Rodeo (see the host note)", c.repo);
    const errors: Classified[] = [...c.loadErrors, ...c.items.flatMap((i) => i.errors)];
    const loadOnly = new Set(c.loadErrors);
    for (const e of errors) {
      const fromLoad = loadOnly.has(e);
      if (e.origin === "api" && e.kind !== "our-message") bugs.add(`${e.site} ${e.cls}: ${norm(e.message)}`, c.repo);
      else if (e.origin === "api") others.add(`${e.kind} ${shownMessage(e)}`, c.repo);
      else if (e.kind === "missing-method") missing.add(e.key, c.repo);
      else if (e.kind === "missing-method-nil") missingNil.add(e.key, c.repo);
      else if (e.kind === "missing-constant") constants.add(e.key, c.repo);
      else if (e.kind.startsWith("load-")) loadErrs.add(`${e.kind.replace("load-", "")}: ${e.key}`, c.repo);
      else if (fromLoad) loadErrs.add(shownMessage(e), c.repo);
      else others.add(`${e.kind} ${shownMessage(e)}`, c.repo);
    }
  }

  const lines: string[] = [];
  lines.push(`# SketchUp census: ${label}`, "");
  lines.push("Ruby host run on the SketchUp corpus. Extensions run only inside Rodeo's Ruby (WebAssembly) on a blank drawing, with a robot side for message boxes, input boxes, HTML windows, timers and tools. Messages below are API names, error classes and our own messages; an extension's own raise text is not shown.", "");
  lines.push("## Totals", "");
  lines.push(table(["count", "value"], [
    ["repositories in the manifest", String(manifest.length)],
    ["cases (entry files)", String(runnable.length)],
    ["repositories with no entry file (not run)", String(cases.length - runnable.length)],
    ["cases that did not run (missing entry, bad archive)", String(runnable.length - ran.length)],
    ["loaded clean (entry loaded, no load error)", `${loadedClean.length} (${pct(loadedClean.length, ran.length)})`],
    ["loaded with errors", String(loadedErr.length)],
    ["not loaded", String(notLoaded.length)],
    ["registered at least one menu item or toolbar", String(withUi.length)],
    ["handlers run", String(items.length)],
    ["handlers ok", String(okItems.length)],
    ["handlers ok that changed the drawing or showed UI", String(visible.length)],
    ["handlers failed (error or timeout)", String(failedItems.length)],
    ["cases hung (killed at 60 s)", String(hung.length)],
    ["cases crashed (child exited without finishing)", String(crashed.length)],
  ]));
  lines.push("");
  lines.push("Missing methods are counted with the receiver class Ruby names. Calls on nil are counted apart (they usually mean an earlier call returned nil).", "");
  const header = ["#", "name", "extensions", "occurrences", "extensions (first 3)"];
  lines.push(`## Top 80 missing methods (${missing.size} distinct)`, "");
  lines.push(table(header, missing.rows(80, "")));
  lines.push(`## Missing methods on nil (top 20; ${missingNil.size} distinct)`, "");
  lines.push(table(header, missingNil.rows(20, "")));
  lines.push(`## Top 40 missing constants (${constants.size} distinct)`, "");
  lines.push(table(header, constants.rows(40, "")));
  lines.push(`## Top 20 load errors (${loadErrs.size} distinct)`, "");
  lines.push(table(header, loadErrs.rows(20, "")));
  lines.push(`## Top 40 errors raised in Rodeo's own api/ files (our bugs; ${bugs.size} distinct)`, "");
  lines.push("Counted where the first backtrace line is under /rodeo/api. Our deliberate messages (HostError, NotImplementedError) are under other errors instead.", "");
  lines.push(table(header, bugs.rows(40, "")));
  lines.push(`## Top 30 other errors (${others.size} distinct)`, "");
  lines.push(table(header, others.rows(30, "")));

  lines.push("## Per extension", "");
  const rows: string[][] = [];
  for (const c of cases) {
    const its = c.items;
    const first = [...c.loadErrors, ...its.flatMap((i) => i.errors)][0];
    const menus = c.registered ? c.registered.menuItems.filter((x) => x.label !== null).length : 0;
    const bars = c.registered ? c.registered.toolbars.length : 0;
    const ok = its.filter((i) => i.status === "ok").length;
    const bad = its.length - ok;
    const firstText = first
      ? first.kind === "missing-method" || first.kind === "missing-method-nil" || first.kind === "missing-constant" ? first.key : shownMessage(first)
      : c.note ?? (c.status === "ok" ? "" : c.status);
    const loaded = c.status !== "ok" && c.status !== "hung" && c.status !== "crashed" ? c.status : c.loadedEntry ? (c.loadErrors.length ? "with errors" : "yes") : "no";
    rows.push([c.repo, c.licence, c.entry ?? "(no entry)", loaded, c.status === "hung" ? `hung: ${c.hungAt ?? ""}` : c.status, String(menus), String(bars), `${ok} / ${bad}`, firstText.slice(0, 100)]);
  }
  lines.push(table(["extension", "licence", "entry", "loaded", "status", "menu items", "toolbars", "handlers ok / failed", "first error"], rows));
  return lines.join("\n") + "\n";
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
