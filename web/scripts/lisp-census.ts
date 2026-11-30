// The AutoLISP census: how much of a folder of real AutoCAD .lsp programs Rodeo's interpreter can read,
// load and run, and what is missing. It tells the team which functions and commands to build next, and
// it finds crashes in our own interpreter (reported as "internal error").
//
// Run from web/:
//
//   npx tsx scripts/lisp-census.ts --label baseline [--corpus <dir>] [--out <dir>] [--limit N] [--only <text>] [--default-layer 0|none]
//
// The corpus is a folder with one directory per source repository (default
// ~/Desktop/openvwx-scratch/cadplugins/corpus/autocad). Every .lsp file under it is read, except the ones
// listed in its compiled.json and any that are not text. --out defaults to
// ~/Desktop/openvwx-scratch/cadplugins/census/lisp; the results go to <out>/<label>.json (one record per
// file) and <out>/<label>.md (the summary a person reads). --limit N takes the first N files in sorted
// order; --only keeps the files whose corpus path contains the text.
//
// For each file: (1) parse it with the interpreter's reader; (2) load it into a fresh interpreter on a
// blank millimetre drawing, with the text files of its repository available to it; (3) run each command
// it defined (at most 6) with a robot user on a small sample drawing, and count what the command added,
// removed or changed in the drawing. A file whose missing functions are defined by another file of its
// repository is run again after the other .lsp files of its own folder are loaded (quietly).
//
// The programs are only ever run inside Rodeo's interpreter, in memory, on a blank drawing. Nothing is
// run natively, nothing is written outside the output folder, and no program text is written to the
// summary (the .md): only function and command names and our own error messages, with string literals and
// parenthesised lists replaced by "…". The JSON keeps the raw messages.
//
// Limits: each command has 3 seconds and each file 20 seconds; a program stuck in a JavaScript loop that
// does not pass through the interpreter's evaluator would block the whole run (it cannot be timed out here).

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "../src/core/blank.ts";
import { openVwx } from "../src/core/index.ts";
import { GuestDoc, type AppSide, type V3 } from "../src/features/cadplugins/guestDoc.ts";
import { Interp } from "../src/features/cadplugins/lisp/eval.ts";
import { createLisp } from "../src/features/cadplugins/lisp/families.ts";
import { abandonPending } from "../src/features/cadplugins/lisp/builtins/commands/engine.ts";
import type { DialogModel, DialogView } from "../src/features/cadplugins/lisp/dcl/model.ts";
import type { Answer, InputEvent, LispFiles, LispUi } from "../src/features/cadplugins/lisp/host.ts";
import { read } from "../src/features/cadplugins/lisp/reader.ts";
import { LispError, Subr, type Val } from "../src/features/cadplugins/lisp/types.ts";
import { prin1 } from "../src/features/cadplugins/lisp/printer.ts";

const COMMAND_MS = 3000;
const FILE_MS = 20000;
const MAX_COMMANDS = 6;
const ANSWER_LIMIT = 40;
const EVENT_PICKS = 3;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const CANCEL_RE = /^(Function cancelled|quit \/ exit abort)$/;

// ---- which built-in raised an error ----
//
// The innermost built-in (a Subr) that an error passes out of is recorded against the error, without
// changing what happens: "NAME arg arg ..." with each argument printed short. Errors raised by a special
// form or the evaluator itself are not caught by a built-in, so they keep no record.
const whereOf = new WeakMap<object, string>();

function argSummary(v: Val): string {
  const s = prin1(v);
  return s.length > 28 ? `${s.slice(0, 27)}…` : s;
}

type Invoker = { invoke: (fn: Val, args: Val[]) => Promise<Val> };
const invokerProto = Interp.prototype as unknown as Invoker;
const originalInvoke = invokerProto.invoke;
invokerProto.invoke = async function traced(this: unknown, fn: Val, args: Val[]): Promise<Val> {
  if (!(fn instanceof Subr)) return originalInvoke.call(this, fn, args);
  try {
    return await originalInvoke.call(this, fn, args);
  } catch (e) {
    if (e instanceof LispError && !whereOf.has(e)) {
      const shown = args.slice(0, 4).map(argSummary);
      whereOf.set(e, `${fn.name}${args.length > 4 ? " (+more)" : ""}${shown.length ? " " + shown.join(" ") : ""}`);
    }
    throw e;
  }
};

// ---- records ----

type Outcome = "ok" | "cancelled" | "timeout" | "error";

interface Problem {
  /** missing function | needs companion file | unknown command | not supported yet | nobody to ask | bad argument | other | internal error | parse error */
  category: string;
  /** the name, or the message as scrubbed for the summary (internal: where it was thrown + the message) */
  key: string;
  /** the raw message, 120 characters at most (internal: the JavaScript message) */
  message: string;
  line?: number;
  /** bad argument and other LISP errors: the innermost built-in the error passed out of, with its arguments */
  where?: string;
  /** internal errors only: the first stack frame of our code */
  frame?: string;
}

interface CmdRec {
  name: string;
  outcome: Outcome;
  changed: number;
  added: number;
  removed: number;
  modified: number;
  asks: Record<string, number>;
  answers: number;
  printed: number;
  cancelGiven: boolean;
  problem?: Problem;
}

interface PassRec {
  pass: number;
  companions: number;
  loadOk: boolean;
  load?: Problem;
  commandsDefined: number;
  commands: CmdRec[];
}

interface FileRec {
  path: string;
  repo: string;
  bytes: number;
  encoding: string;
  parse: { ok: boolean; problem?: Problem };
  /** the pass the results below come from (1, or 2 when the companion pass did better) */
  chosen: number | null;
  passes: { pass: number; companions: number; loadOk: boolean; ok: number; problems: number }[];
  pass2Tried: boolean;
  timeout: boolean;
  internal?: Problem;
  loadOk: boolean;
  load: Problem | null;
  commandsDefined: number;
  commands: CmdRec[];
}

// ---- repositories ----

interface RepoFiles {
  name: string;
  /** every text file of the repository, by its path inside it */
  files: Map<string, string>;
  info: Map<string, { bytes: number; enc: string }>;
  /** upper-case defined name -> the paths that define it (defun, defun-q) */
  defuns: Map<string, Set<string>>;
  /** every .lsp path, sorted, text or not */
  lsp: string[];
}

function decode(buf: Buffer): { text: string; enc: string } {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, ""), enc: "utf-8" };
  } catch {
    return { text: buf.toString("latin1"), enc: "latin1" };
  }
}

function loadRepo(dir: string, name: string): RepoFiles {
  const repo: RepoFiles = { name, files: new Map(), info: new Map(), defuns: new Map(), lsp: [] };
  const walk = (abs: string, prefix: string): void => {
    for (const entry of readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(abs, entry.name);
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== ".git") walk(full, rel);
        continue;
      }
      if (!entry.isFile()) continue;
      const isLsp = entry.name.toLowerCase().endsWith(".lsp");
      if (isLsp) repo.lsp.push(rel);
      try {
        const size = statSync(full).size;
        if (size > MAX_FILE_BYTES) continue;
        const buf = readFileSync(full);
        if (buf.includes(0)) continue; // not text
        const { text, enc } = decode(buf);
        repo.files.set(rel, text);
        repo.info.set(rel, { bytes: size, enc });
        for (const m of text.matchAll(/\(\s*defun(?:-q)?\s+([^\s()"']+)/gi)) {
          const key = m[1].toUpperCase();
          const set = repo.defuns.get(key) ?? new Set<string>();
          set.add(rel);
          repo.defuns.set(key, set);
        }
      } catch {
        // unreadable: not part of the corpus
      }
    }
  };
  walk(dir, "");
  return repo;
}

function definedElsewhere(repo: RepoFiles, name: string, rel: string): boolean {
  for (const p of repo.defuns.get(name.toUpperCase()) ?? []) if (p !== rel) return true;
  return false;
}

// ---- messages ----

/** For the summary: string literals and parenthesised lists become "…", whitespace collapses, 120 characters at most. */
export function scrub(s: string): string {
  let out = s.replace(/"(?:[^"\\]|\\.)*"/g, '"…"');
  let prev = "";
  while (prev !== out) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, "(…)");
  }
  return out.replace(/\s+/g, " ").trim().slice(0, 120);
}

function classify(msg: string, rel: string, repo: RepoFiles): { category: string; key: string } {
  const missing = /^no function definition: (.+)$/.exec(msg);
  if (missing) {
    const name = missing[1].trim();
    return definedElsewhere(repo, name, rel) ? { category: "needs companion file", key: name } : { category: "missing function", key: name };
  }
  const unknown = /^Unknown command "(.+?)"/.exec(msg);
  if (unknown) return { category: "unknown command", key: unknown[1] };
  if (/nobody to (ask|show)/.test(msg)) return { category: "nobody to ask", key: scrub(msg) };
  // our own wording: "X isn't supported yet", "not supported", "unsupported"; not "only X is supported"
  if (/isn't supported|aren't supported|not supported|not yet supported|unsupported/i.test(msg)) return { category: "not supported yet", key: scrub(msg) };
  if (/^bad argument|^too (few|many) arguments/.test(msg)) return { category: "bad argument", key: scrub(msg) };
  return { category: "other", key: scrub(msg) };
}

function problemOf(e: unknown, rel: string, repo: RepoFiles): Problem {
  if (e instanceof LispError) {
    const c = classify(e.message, rel, repo);
    const where = whereOf.get(e);
    return { category: c.category, key: c.key, message: e.message.slice(0, 120), line: e.line, ...(where ? { where } : {}) };
  }
  const msg = e instanceof Error ? e.message : String(e);
  const frame = (e instanceof Error ? (e.stack ?? "") : "").split("\n").find((l) => /^\s+at /.test(l))?.trim() ?? "(no frame)";
  return { category: "internal error", key: `${frame} | ${scrub(msg)}`, message: msg.slice(0, 120), frame };
}

// ---- the robot user ----

const POINTS: V3[] = [
  [200, 200, 0],
  [1800, 200, 0],
  [1800, 1800, 0],
  [200, 1800, 0],
  [1000, 1000, 0],
  [500, 1500, 0],
  [1500, 500, 0],
  [1200, 300, 0],
  [300, 1200, 0],
  [700, 700, 0],
  [1600, 1000, 0],
  [1000, 1600, 0],
];

interface Samples {
  line: string;
  circle: string;
  poly: string;
  text: string;
  point: string;
}

/** A dialog that presses its accept button at once; if it is still open then, presses cancel. */
class RobotDialog implements DialogView {
  private closed = false;

  open(model: DialogModel): void {
    setImmediate(() => {
      void model.event({ key: "accept", value: "", reason: 1 }).then(() =>
        setImmediate(() => {
          if (!this.closed) void model.cancel();
        }),
      );
    });
  }

  update(): void {}

  close(): void {
    this.closed = true;
  }
}

class Robot implements LispUi {
  readonly asks: Record<string, number> = {};
  answers = 0;
  cancelGiven = false;
  private pointAt = 0;
  private entityAt = 0;
  private events = 0;
  private readonly targets: string[];
  /** where the robot points at each sample for entsel: on the line, the circle, the polyline and the text */
  private readonly sampleAt: V3[] = [
    [500, 0, 0],
    [700, 500, 0],
    [1000, 1000, 0],
    [100, 100, 0],
  ];
  private readonly doc: GuestDoc;
  readonly dialogView = (): DialogView => new RobotDialog();

  constructor(doc: GuestDoc, samples: Samples) {
    this.targets = [samples.line, samples.circle, samples.poly, samples.text];
    this.doc = doc;
  }

  /** Counts a question; from the 41st answer on the robot cancels everything. */
  private ask(method: string): boolean {
    this.asks[method] = (this.asks[method] ?? 0) + 1;
    this.answers++;
    if (this.answers > ANSWER_LIMIT) {
      this.cancelGiven = true;
      return true;
    }
    return false;
  }

  private nextPoint(): V3 {
    const p = POINTS[this.pointAt % POINTS.length];
    this.pointAt++;
    return p;
  }

  async point(): Promise<Answer<V3>> {
    if (this.ask("point")) return this.cancel<V3>();
    return { kind: "value", value: this.nextPoint() };
  }

  async text(o: { readonly keywords?: readonly string[] }): Promise<Answer<string>> {
    if (this.ask("text")) return this.cancel<string>();
    const first = o.keywords?.[0];
    if (first !== undefined) return { kind: "keyword", word: first };
    return { kind: "value", value: "2" };
  }

  async entity(): Promise<Answer<{ readonly id: string; readonly at: V3 }>> {
    if (this.ask("entity")) return this.cancel<{ readonly id: string; readonly at: V3 }>();
    const k = this.entityAt % this.targets.length;
    this.entityAt++;
    return { kind: "value", value: { id: this.targets[k], at: this.sampleAt[k] } };
  }

  async entities(o: { readonly accept?: (id: string) => boolean }): Promise<Answer<readonly string[]>> {
    if (this.ask("entities")) return this.cancel<readonly string[]>();
    const ids = this.doc.all("*").map((e) => e.id);
    return { kind: "value", value: ids.filter((id) => !o.accept || o.accept(id)) };
  }

  async alert(): Promise<void> {
    this.asks.alert = (this.asks.alert ?? 0) + 1;
  }

  async file(): Promise<string | null> {
    if (this.ask("file")) {
      this.cancelGiven = true;
      return null;
    }
    return null;
  }

  async color(): Promise<number | null> {
    if (this.ask("color")) {
      this.cancelGiven = true;
      return null;
    }
    return 1;
  }

  async event(): Promise<InputEvent> {
    if (this.ask("event")) return { kind: "cancel" };
    this.events++;
    if (this.events <= EVENT_PICKS) return { kind: "pick", at: this.nextPoint() };
    this.cancelGiven = true;
    return { kind: "cancel" };
  }

  draw(): void {}

  clear(): void {}

  status(): void {}

  private cancel<T>(): Answer<T> {
    this.cancelGiven = true;
    return { kind: "cancel" };
  }
}

// ---- the drawing and the interpreter ----

interface Ctx {
  it: Interp | null;
  abandoned: boolean;
}

interface Kit {
  it: Interp;
  doc: GuestDoc;
  printed: { n: number };
}

/** A fresh interpreter on a fresh blank millimetre drawing, with the repository's text files available to it. */
function makeKit(repo: RepoFiles, defaultLayer: string | null): Kit {
  const s = openVwx(blankDrawing("mm"), "check.vwx");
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
  const store = new Map(repo.files);
  const find = (name: string): string | null => {
    if (store.has(name)) return name;
    const base = name.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
    for (const k of store.keys()) if (k.split("/").pop()?.toLowerCase() === base) return k;
    return null;
  };
  const files: LispFiles = {
    read: (name) => {
      const k = find(name);
      return k === null ? null : (store.get(k) ?? null);
    },
    write: (name, text) => void store.set(name, text),
    find,
    list: () => [...store.keys()],
  };
  // The blank drawing's only layer is Rodeo's own name for it ("None", which the core will not rename); AutoCAD's
  // default is "0", which programs use by name. Make one called that and current.
  if (defaultLayer !== null && doc.currentLayer() !== defaultLayer) {
    doc.ensureLayer(defaultLayer);
    doc.setCurrentLayer(defaultLayer);
  }
  // A drawing from a template has the layers a drawing of this kind usually has (programs Set them by name), and
  // a block definition with an instance of it (programs select inserts and read block names).
  for (const name of TEMPLATE_LAYERS) doc.ensureLayer(name);
  if (!doc.blocks().some((b) => b.name === SAMPLE_BLOCK)) {
    const tmp = doc.add({ kind: "line", a: [0, 0, 0], b: [100, 0, 0] });
    doc.makeBlock([tmp], SAMPLE_BLOCK, [0, 0, 0]);
  }
  const printed = { n: 0 };
  const it = createLisp({
    doc,
    files,
    print: (text: string) => {
      printed.n += text.length;
    },
    yield: () => new Promise<void>((r) => setImmediate(r)),
    loadFile: (name: string) => Promise.resolve(files.read(name) ?? files.read(`${name}.lsp`)),
  });
  return { it, doc, printed };
}

/** Layers a drawing made from a template usually has besides "0". */
const TEMPLATE_LAYERS = ["DEFPOINTS", "DIM", "CENTER", "HIDDEN", "TEXT", "WALL", "BEAM", "DETAIL", "DRAW"];
const SAMPLE_BLOCK = "SAMPLEBLOCK";

function drawSamples(doc: GuestDoc): Samples {
  const old = doc.all("*").map((e) => e.id);
  if (old.length) doc.erase(old);
  // beside the first four (which the robot points at): an arc, a second text on TEXT, and a block insert on WALL
  doc.add({ kind: "arc", center: [1500, 300, 0], radius: 150, start: 0, sweep: Math.PI }, { layer: "DETAIL" });
  doc.add({ kind: "text", at: [1200, 1500, 0], text: "Note", height: 80 }, { layer: "TEXT" });
  doc.add({ kind: "insert", block: SAMPLE_BLOCK, at: [600, 1700, 0] }, { layer: "WALL" });
  return {
    line: doc.add({ kind: "line", a: [0, 0, 0], b: [1000, 0, 0] }),
    circle: doc.add({ kind: "circle", center: [500, 500, 0], radius: 200 }),
    poly: doc.add({
      kind: "polyline",
      points: [
        [1000, 1000, 0],
        [1400, 1000, 0],
        [1400, 1400, 0],
        [1000, 1400, 0],
      ],
      closed: true,
    }),
    text: doc.add({ kind: "text", at: [100, 100, 0], text: "Sample", height: 100 }),
    point: doc.add({ kind: "point", at: [300, 300, 0] }),
  };
}

function snapshot(doc: GuestDoc): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of doc.all("*", true)) m.set(e.id, JSON.stringify(e));
  return m;
}

function diff(a: Map<string, string>, b: Map<string, string>): { added: number; removed: number; modified: number } {
  let added = 0;
  let removed = 0;
  let modified = 0;
  for (const [id, json] of b) {
    const was = a.get(id);
    if (was === undefined) added++;
    else if (was !== json) modified++;
  }
  for (const id of a.keys()) if (!b.has(id)) removed++;
  return { added, removed, modified };
}

async function runCommand(kit: Kit, name: string, repo: RepoFiles, rel: string): Promise<CmdRec> {
  const { it, doc } = kit;
  // a command an earlier command left waiting (its (command ...) without the rest) is ended first, as Esc would
  await abandonPending(it);
  const samples = drawSamples(doc);
  const before = snapshot(doc);
  const robot = new Robot(doc, samples);
  it.host.ui = robot;
  it.stopped = false;
  kit.printed.n = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    it.stopped = true;
  }, COMMAND_MS);
  let outcome: Outcome = "ok";
  let problem: Problem | undefined;
  try {
    await it.callCommand(name);
    if (robot.cancelGiven) outcome = "cancelled";
  } catch (e) {
    if (timedOut) outcome = "timeout";
    else if (e instanceof LispError && CANCEL_RE.test(e.message)) outcome = "cancelled";
    else {
      outcome = "error";
      problem = problemOf(e, rel, repo);
    }
  } finally {
    clearTimeout(timer);
    it.stopped = false;
    it.host.ui = undefined;
  }
  const d = diff(before, snapshot(doc));
  return {
    name,
    outcome,
    changed: d.added + d.removed + d.modified,
    added: d.added,
    removed: d.removed,
    modified: d.modified,
    asks: robot.asks,
    answers: robot.answers,
    printed: kit.printed.n,
    cancelGiven: robot.cancelGiven,
    ...(problem ? { problem } : {}),
  };
}

/** One run of the file: load it (after its companions, when there are some), then run its commands. The pass is pushed first, so a run cut short still keeps what it did. */
async function runPass(passes: PassRec[], rel: string, repo: RepoFiles, text: string, companions: { rel: string; text: string }[], ctx: Ctx, defaultLayer: string | null): Promise<void> {
  const pass: PassRec = { pass: passes.length + 1, companions: companions.length, loadOk: false, commandsDefined: 0, commands: [] };
  passes.push(pass);
  const kit = makeKit(repo, defaultLayer);
  ctx.it = kit.it;
  // A file that asks at load time (alert, getpoint at top level) gets the robot too, on the sample drawing.
  kit.it.host.ui = new Robot(kit.doc, drawSamples(kit.doc));
  for (const c of companions) {
    if (ctx.abandoned) return;
    try {
      await kit.it.evalText(c.text, c.rel);
    } catch {
      // quietly: a companion that fails leaves what it defined before the failure
    }
    kit.it.stopped = false;
  }
  if (ctx.abandoned) return;
  const before = new Set(kit.it.commands());
  try {
    await kit.it.evalText(text, rel);
    pass.loadOk = true;
  } catch (e) {
    if (ctx.abandoned) return;
    pass.load = problemOf(e, rel, repo);
  }
  kit.it.host.ui = undefined;
  const names = kit.it.commands().filter((n) => !before.has(n));
  pass.commandsDefined = names.length;
  for (const name of names.slice(0, MAX_COMMANDS)) {
    if (ctx.abandoned) return;
    pass.commands.push(await runCommand(kit, name, repo, rel));
  }
}

function okCount(p: PassRec): number {
  return p.commands.filter((c) => c.outcome === "ok").length;
}

function problemCount(p: PassRec): number {
  return (p.load ? 1 : 0) + p.commands.filter((c) => c.problem).length;
}

function score(p: PassRec): number {
  return (p.loadOk ? 1000 : 0) + okCount(p) * 10 - problemCount(p);
}

/** Copies the best pass's results onto the file record. */
function choose(rec: FileRec, passes: PassRec[]): void {
  if (passes.length === 0) return;
  let best = passes[0];
  for (const p of passes.slice(1)) if (score(p) > score(best)) best = p;
  rec.chosen = best.pass;
  rec.loadOk = best.loadOk;
  rec.load = best.load ?? null;
  rec.commandsDefined = best.commandsDefined;
  rec.commands = best.commands;
  rec.passes = passes.map((p) => ({ pass: p.pass, companions: p.companions, loadOk: p.loadOk, ok: okCount(p), problems: problemCount(p) }));
}

interface Entry {
  path: string;
  rel: string;
}

/** One file, under a 20 second limit. Never throws. */
async function censusFile(entry: Entry, repo: RepoFiles, defaultLayer: string | null): Promise<FileRec> {
  const info = repo.info.get(entry.rel) ?? { bytes: 0, enc: "utf-8" };
  const text = repo.files.get(entry.rel) ?? "";
  const rec: FileRec = {
    path: entry.path,
    repo: repo.name,
    bytes: info.bytes,
    encoding: info.enc,
    parse: { ok: true },
    chosen: null,
    passes: [],
    pass2Tried: false,
    timeout: false,
    loadOk: false,
    load: null,
    commandsDefined: 0,
    commands: [],
  };
  try {
    read(text);
  } catch (e) {
    const p = problemOf(e, entry.rel, repo);
    rec.parse = { ok: false, problem: { ...p, category: "parse error" } };
    return rec;
  }
  const ctx: Ctx = { it: null, abandoned: false };
  const passes: PassRec[] = [];
  const work = (async () => {
    await runPass(passes, entry.rel, repo, text, [], ctx, defaultLayer);
    const p1 = passes[0];
    const needs = [p1.load, ...p1.commands.map((c) => c.problem)].some((p) => p?.category === "needs companion file");
    if (!needs || ctx.abandoned) return;
    rec.pass2Tried = true;
    const dir = entry.rel.includes("/") ? entry.rel.slice(0, entry.rel.lastIndexOf("/")) : "";
    const companions = repo.lsp
      .filter((r) => r !== entry.rel && (r.includes("/") ? r.slice(0, r.lastIndexOf("/")) : "") === dir)
      .map((r) => ({ rel: r, text: repo.files.get(r) ?? "" }));
    await runPass(passes, entry.rel, repo, text, companions, ctx, defaultLayer);
  })();
  const timer = { id: undefined as ReturnType<typeof setTimeout> | undefined };
  const limit = new Promise<"timeout">((resolve) => {
    timer.id = setTimeout(() => resolve("timeout"), FILE_MS);
  });
  try {
    const won = await Promise.race([work.then(() => "done" as const), limit]);
    if (won === "timeout") {
      rec.timeout = true;
      ctx.abandoned = true;
      if (ctx.it) ctx.it.stopped = true;
    }
  } catch (e) {
    rec.internal = problemOf(e, entry.rel, repo);
  } finally {
    clearTimeout(timer.id);
    work.catch(() => undefined);
  }
  // A snapshot: the abandoned run may still be winding down and must not change the record.
  const snap: PassRec[] = JSON.parse(JSON.stringify(passes));
  choose(rec, snap);
  return JSON.parse(JSON.stringify(rec)) as FileRec;
}

// ---- totals, tables and the summary ----

interface Totals {
  files: number;
  parsed: number;
  parseErrors: number;
  loaded: number;
  filesDefiningCommands: number;
  commandsRun: number;
  ok: number;
  okChanged: number;
  okUnchanged: number;
  cancelled: number;
  timeout: number;
  error: number;
  internalErrorCommands: number;
  internalErrorLoads: number;
  fileTimeouts: number;
  /** files where something outside the per-command guard failed (our bug, or a failure to set a program up) */
  internalErrorFiles: number;
  pass2Tried: number;
  pass2Chosen: number;
  filesNeedingCompanion: number;
}

function totalsOf(files: FileRec[]): Totals {
  const t: Totals = {
    files: files.length,
    parsed: 0,
    parseErrors: 0,
    loaded: 0,
    filesDefiningCommands: 0,
    commandsRun: 0,
    ok: 0,
    okChanged: 0,
    okUnchanged: 0,
    cancelled: 0,
    timeout: 0,
    error: 0,
    internalErrorCommands: 0,
    internalErrorLoads: 0,
    fileTimeouts: 0,
    internalErrorFiles: 0,
    pass2Tried: 0,
    pass2Chosen: 0,
    filesNeedingCompanion: 0,
  };
  for (const f of files) {
    if (f.parse.ok) t.parsed++;
    else t.parseErrors++;
    if (f.loadOk) t.loaded++;
    if (f.commandsDefined > 0) t.filesDefiningCommands++;
    if (f.timeout) t.fileTimeouts++;
    if (f.internal) t.internalErrorFiles++;
    if (f.pass2Tried) t.pass2Tried++;
    if (f.pass2Tried && f.chosen === 2) t.pass2Chosen++;
    if (f.load?.category === "needs companion file" || f.commands.some((c) => c.problem?.category === "needs companion file")) t.filesNeedingCompanion++;
    if (f.load?.category === "internal error") t.internalErrorLoads++;
    for (const c of f.commands) {
      t.commandsRun++;
      if (c.outcome === "ok") {
        t.ok++;
        if (c.changed > 0) t.okChanged++;
        else t.okUnchanged++;
      } else if (c.outcome === "cancelled") t.cancelled++;
      else if (c.outcome === "timeout") t.timeout++;
      else t.error++;
      if (c.problem?.category === "internal error") t.internalErrorCommands++;
    }
  }
  return t;
}

interface Agg {
  files: Set<string>;
  commands: number;
  example?: string;
  message?: string;
  /** by built-in: the example's line and the scrubbed call that raised it */
  line?: number;
  call?: string;
}

function bump(map: Map<string, Agg>, key: string, path: string, isCommand: boolean, message?: string): void {
  const e = map.get(key) ?? { files: new Set<string>(), commands: 0, example: path, message };
  e.files.add(path);
  if (isCommand) e.commands++;
  map.set(key, e);
}

/** Groups the problems by the built-in that raised them and the kind of argument it refused. */
function byBuiltin(map: Map<string, Agg>, n: number): string {
  const rows = [...map.entries()].sort((a, b) => b[1].files.size - a[1].files.size || b[1].commands - a[1].commands || (a[0] < b[0] ? -1 : 1)).slice(0, n);
  if (rows.length === 0) return "_none_\n";
  let out = "| # | built-in and argument type | files | commands | example: file (line) | the call that raised it |\n|---|---|---|---|---|---|\n";
  rows.forEach(([k, v], i) => {
    out += `| ${i + 1} | ${k.replace(/\|/g, "\\|")} | ${v.files.size} | ${v.commands} | ${v.example}${v.line !== undefined ? ` (${v.line})` : ""} | ${(v.call ?? "").replace(/\|/g, "\\|")} |\n`;
  });
  return out;
}

function table(map: Map<string, Agg>, n: number): string {
  const rows = [...map.entries()].sort((a, b) => b[1].files.size - a[1].files.size || b[1].commands - a[1].commands || (a[0] < b[0] ? -1 : 1)).slice(0, n);
  if (rows.length === 0) return "_none_\n";
  let out = "| # | key | files | commands |\n|---|---|---|---|\n";
  rows.forEach(([k, v], i) => {
    out += `| ${i + 1} | ${k.replace(/\|/g, "\\|")} | ${v.files.size} | ${v.commands} |\n`;
  });
  return out;
}

function internalTable(map: Map<string, Agg>, n: number): string {
  const rows = [...map.entries()].sort((a, b) => b[1].files.size - a[1].files.size).slice(0, n);
  if (rows.length === 0) return "_none_\n";
  let out = "| # | where thrown (first frame, our code) and message | files | example file |\n|---|---|---|---|\n";
  rows.forEach(([k, v], i) => {
    out += `| ${i + 1} | ${k.replace(/\|/g, "\\|")} | ${v.files.size} | ${v.example} |\n`;
  });
  return out;
}

function buildSummary(label: string, files: FileRec[], totals: Totals, skipped: { compiled: number; notText: number }): string {
  const missing = new Map<string, Agg>();
  const companion = new Map<string, Agg>();
  const unknown = new Map<string, Agg>();
  const notSupported = new Map<string, Agg>();
  const other = new Map<string, Agg>();
  const internal = new Map<string, Agg>();
  const badArg = new Map<string, Agg>();
  const badByBuiltin = new Map<string, Agg>();
  const otherByBuiltin = new Map<string, Agg>();
  const cats = new Map<string, number>();
  const okSig = new Map<string, number>();
  const askedOk = new Map<string, number>();
  const repos = new Map<string, { files: number; loaded: number }>();

  for (const f of files) {
    const r = repos.get(f.repo) ?? { files: 0, loaded: 0 };
    r.files++;
    if (f.loadOk) r.loaded++;
    repos.set(f.repo, r);

    const problems: { p: Problem; isCmd: boolean }[] = [];
    if (f.parse.problem) problems.push({ p: f.parse.problem, isCmd: false });
    if (f.load) problems.push({ p: f.load, isCmd: false });
    if (f.internal) problems.push({ p: f.internal, isCmd: false });
    for (const c of f.commands) {
      if (c.problem) problems.push({ p: c.problem, isCmd: true });
      if (c.outcome === "ok") {
        const asks = Object.values(c.asks).reduce((a, b) => a + b, 0);
        const sig = `${c.printed > 0 ? "printed" : "no output"}, ${asks > 0 ? "asked" : "asked nothing"}`;
        if (c.changed > 0) okSig.set("changed the drawing", (okSig.get("changed the drawing") ?? 0) + 1);
        else {
          okSig.set(`did not change the drawing: ${sig}`, (okSig.get(`did not change the drawing: ${sig}`) ?? 0) + 1);
          for (const [m, n] of Object.entries(c.asks)) askedOk.set(m, (askedOk.get(m) ?? 0) + n);
        }
      }
    }
    for (const { p, isCmd } of problems) {
      cats.set(p.category, (cats.get(p.category) ?? 0) + 1);
      if (p.category === "missing function") bump(missing, p.key, f.path, isCmd);
      else if (p.category === "needs companion file") bump(companion, p.key, f.path, isCmd);
      else if (p.category === "unknown command") bump(unknown, p.key, f.path, isCmd);
      else if (p.category === "not supported yet") bump(notSupported, p.key, f.path, isCmd, p.message);
      else if (p.category === "other") bump(other, p.key, f.path, isCmd, p.message);
      else if (p.category === "internal error") bump(internal, p.key, f.path, isCmd);
      else if (p.category === "bad argument") bump(badArg, p.key, f.path, isCmd, p.message);
      if (p.where !== undefined && (p.category === "bad argument" || p.category === "other")) {
        const fn = p.where.split(" ")[0];
        const k = `${fn} | ${p.key}`;
        const target = p.category === "bad argument" ? badByBuiltin : otherByBuiltin;
        const before = target.get(k);
        bump(target, k, f.path, isCmd, p.message);
        const e = target.get(k);
        if (e && before === undefined) {
          e.line = p.line;
          e.call = scrub(p.where);
        }
      }
    }
  }

  const repoRows = [...repos.entries()]
    .map(([name, r]) => ({ name, files: r.files, loaded: r.loaded, rate: r.files ? r.loaded / r.files : 0 }))
    .sort((a, b) => b.rate - a.rate || b.files - a.files || (a.name < b.name ? -1 : 1));
  const repoTable = (rows: typeof repoRows): string => {
    let out = "| repo | files | loaded | load rate |\n|---|---|---|---|\n";
    for (const r of rows) out += `| ${r.name} | ${r.files} | ${r.loaded} | ${(r.rate * 100).toFixed(0)}% |\n`;
    return out;
  };
  const best = repoRows.slice(0, 30);
  const worst = [...repoRows].reverse().slice(0, 30);

  const catTable = [...cats.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`).join("\n");
  const okTable = [...okSig.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`).join("\n");
  const askedTable = [...askedOk.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k} ${v}`).join(", ");
  const pct = (a: number, b: number): string => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");

  return `# AutoLISP census: ${label}

Corpus: the autocad folder of public repositories. Files considered: ${totals.files} .lsp text files
(skipped: ${skipped.compiled} listed as compiled, ${skipped.notText} not text). Generated ${new Date().toISOString()}. The census runs the interpreter as it is in the tree at that moment: other teams' changes move the numbers, so compare runs made from the same tree.
Programs run only inside Rodeo's interpreter, on a blank millimetre drawing, with a robot user.

## Totals

| measure | count |
|---|---|
| files | ${totals.files} |
| parsed | ${totals.parsed} (${pct(totals.parsed, totals.files)}) |
| loaded | ${totals.loaded} (${pct(totals.loaded, totals.files)}) |
| files defining commands | ${totals.filesDefiningCommands} |
| commands run | ${totals.commandsRun} |
| ok | ${totals.ok} |
| ok that changed the drawing | ${totals.okChanged} |
| ok that did not change the drawing | ${totals.okUnchanged} |
| cancelled | ${totals.cancelled} |
| timeout | ${totals.timeout} |
| error | ${totals.error} |
| files that needed the companion pass | ${totals.pass2Tried} (chosen: ${totals.pass2Chosen}) |
| files that need a file of their own folder | ${totals.filesNeedingCompanion} |
| file time limits (20 s) | ${totals.fileTimeouts} |
| internal errors (commands / loads / whole file) | ${totals.internalErrorCommands} / ${totals.internalErrorLoads} / ${totals.internalErrorFiles} |

## Problems by category (commands and loads together)

| category | count |
|---|---|
${catTable || "| none | 0 |"}

## Top 80 missing functions

Counts: files where the function is missing in the chosen run; commands that stopped on it.

${table(missing, 80)}
## Needs a companion file (defined by another file of the repository)

${table(companion, 40)}
## Top 40 unknown commands

${table(unknown, 40)}
## Top 40 "not supported yet" messages

${table(notSupported, 40)}
## Top 40 other error messages

${table(other, 40)}
## Top 40 bad argument messages

The message names the type that was expected and what came instead (nil, a string, a list), not the function that got it. Where a nil comes from is not traced here; one known source is getvar of a variable the engine does not define, which returns nil instead of an error.

${table(badArg, 40)}
## Bad argument by built-in

Each row is one built-in and the kind of argument it refused, with one example. The call is the built-in and its first arguments (strings and lists shown as "…"). An error raised outside any built-in (a special form or the evaluator) has no row here.

${byBuiltin(badByBuiltin, 60)}
## Other errors by built-in

${byBuiltin(otherByBuiltin, 40)}
## Top 40 internal errors (our bugs)

${internalTable(internal, 40)}
## Commands that finished without error

${okTable || "| none | 0 |"}

Questions the robot answered for the unchanged ones (top 10): ${askedTable || "none"}.

## Best 30 repositories by load rate

${repoTable(best)}
## Worst 30 repositories by load rate

${repoTable(worst)}`;
}

// ---- main ----

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function loadCompiled(corpus: string): Set<string> {
  try {
    const raw = JSON.parse(readFileSync(join(corpus, "compiled.json"), "utf8")) as { id: string }[];
    return new Set(raw.map((x) => x.id));
  } catch {
    return new Set();
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const label = arg(argv, "--label");
  if (!label || !/^[A-Za-z0-9._-]+$/.test(label)) {
    console.error("usage: npx tsx scripts/lisp-census.ts --label <name> [--corpus <dir>] [--out <dir>] [--limit N] [--only <text>]");
    process.exit(2);
  }
  const corpus = arg(argv, "--corpus") ?? join(homedir(), "Desktop/openvwx-scratch/cadplugins/corpus/autocad");
  const out = arg(argv, "--out") ?? join(homedir(), "Desktop/openvwx-scratch/cadplugins/census/lisp");
  const limitArg = arg(argv, "--limit");
  const limit = limitArg === undefined ? undefined : Number(limitArg);
  const only = arg(argv, "--only");
  // the name of the blank drawing's layer: "0" (AutoCAD's, the default); "none" keeps Rodeo's own name
  const layerArg = arg(argv, "--default-layer") ?? "0";
  const defaultLayer = layerArg === "none" ? null : layerArg;
  const compiled = loadCompiled(corpus);
  const repoNames = readdirSync(corpus, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const files: FileRec[] = [];
  const skipped = { compiled: 0, notText: 0 };
  const started = Date.now();
  let n = 0;
  outer: for (const repoName of repoNames) {
    const repo = loadRepo(join(corpus, repoName), repoName);
    for (const rel of repo.lsp) {
      const path = `${repoName}/${rel}`;
      if (only !== undefined && !path.includes(only)) continue;
      if (compiled.has(path)) {
        skipped.compiled++;
        continue;
      }
      if (!repo.files.has(rel)) {
        skipped.notText++;
        continue;
      }
      if (limit !== undefined && n >= limit) break outer;
      n++;
      files.push(await censusFile({ path, rel }, repo, defaultLayer));
      if (files.length % 200 === 0) console.log(`progress: ${files.length} files (${Math.round((Date.now() - started) / 1000)} s)`);
    }
  }

  const totals = totalsOf(files);
  mkdirSync(out, { recursive: true });
  const generatedAt = new Date().toISOString();
  writeFileSync(join(out, `${label}.json`), JSON.stringify({ label, generatedAt, skipped, totals, files }, null, 1));
  writeFileSync(join(out, `${label}.md`), buildSummary(label, files, totals, skipped));
  console.log(`census ${label}: ${JSON.stringify(totals)}`);
  console.log(`skipped: ${skipped.compiled} compiled, ${skipped.notText} not text`);
  console.log(`wrote ${join(out, `${label}.json`)} and ${join(out, `${label}.md`)}`);
}

main().catch((e: unknown) => {
  console.error("census stopped:", e instanceof Error ? e.message : String(e));
  process.exit(1);
});
