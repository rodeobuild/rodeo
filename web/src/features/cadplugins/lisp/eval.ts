// The AutoLISP evaluator. One global table holds variables and functions; calls to user functions bind their
// parameters and locals dynamically (saved and restored around the call). Built-ins are registered with def
// and defSpecial; the core and list families come from builtins/.

import { CatchAllError, Cons, LispError, LispExit, Subr, Sym, T, Usubr, checkArgs, equalVals, fromArray, int, isTrue, str, sym, toArray, typeName, type Val } from "./types.ts";
import { prin1 } from "./printer.ts";
import { read } from "./reader.ts";
import * as core from "./builtins/core.ts";
import * as lists from "./builtins/lists.ts";

/** Fields the host may set. Other teams add their own members by declaration merging. */
export interface LispHost {
  /** Console output (princ, prin1, print, prompt, terpri). */
  print?: (text: string) => void;
  /** Called every 20,000 evaluations; the host can await here to keep the page responsive. */
  yield?: () => Promise<void>;
  /** Text of a file for load, or null when the file is missing. */
  loadFile?: (name: string) => Promise<string | null>;
}

type BuiltinFn = (args: Val[], it: Interp) => Val | Promise<Val>;
type FormFn = (argForms: Val[], it: Interp) => Val | Promise<Val>;

const TICK = 20000;
const MAX_DEPTH = 10000;
const HARD_ERROR = "hard error occurred *** internal stack limit reached";

/** Turns a JavaScript stack overflow into the AutoLISP error; other JavaScript errors are rethrown as they are. */
export function normalize(e: unknown): LispError {
  if (e instanceof LispError) return e;
  if (e instanceof RangeError) return new LispError(HARD_ERROR);
  throw e;
}

function isFunction(v: Val | undefined): v is Subr | Usubr {
  return v instanceof Subr || v instanceof Usubr;
}

export class Interp {
  /** The one global table. A name bound to nil is absent. */
  readonly table = new Map<string, Val>();
  /** Console text, collected here when host.print is not set. */
  readonly output: string[] = [];
  /** Environment for getenv and setenv. */
  readonly env = new Map<string, string>();
  host: LispHost = {};
  /** Set by the host to cancel the running program; checked every 20,000 evaluations. */
  stopped = false;
  /**
   * Consulted when a name in function position has no definition, before the "no function definition"
   * error is raised. A family resolves names of its own here (the VLA- names); null or undefined: no such function.
   */
  fallback?: (name: string) => Subr | undefined;

  private readonly specials = new Map<string, FormFn>();
  private readonly registered = new Set<string>();
  private evalCount = 0;
  private depth = 0;
  private readonly frames: string[] = [];

  constructor() {
    this.table.set("T", T);
    installEvaluatorFunctions(this);
  }

  /** Registers a function whose arguments are evaluated first. A name registered twice throws. */
  def(name: string, fn: BuiltinFn): void {
    const key = this.claim(name);
    this.table.set(key, new Subr(key, fn));
  }

  /** Registers a function, replacing an earlier registration of the same name. */
  redef(name: string, fn: BuiltinFn): void {
    const key = name.toUpperCase();
    this.registered.add(key);
    this.table.set(key, new Subr(key, fn));
  }

  /** Registers a special form: it receives the unevaluated argument forms. */
  defSpecial(name: string, fn: FormFn): void {
    const key = this.claim(name);
    this.specials.set(key, fn);
  }

  /** Every built-in function and special form registered, lower-case and sorted: what the ledger counts (docs/plugins). */
  builtinNames(): string[] {
    return [...this.registered].map((n) => n.toLowerCase()).sort();
  }

  private claim(name: string): string {
    const key = name.toUpperCase();
    if (this.registered.has(key)) throw new Error(`AutoLISP function defined twice: ${key}`);
    this.registered.add(key);
    return key;
  }

  /** Evaluates one form. */
  async eval(form: Val): Promise<Val> {
    if (form instanceof Sym) return this.table.get(form.name) ?? null;
    if (!(form instanceof Cons)) return form;
    if (++this.depth > MAX_DEPTH) {
      this.depth--;
      throw new LispError(HARD_ERROR);
    }
    try {
      return await this.evalCall(form);
    } catch (e) {
      throw normalize(e);
    } finally {
      this.depth--;
    }
  }

  /** Calls a function value (Subr or Usubr), a symbol naming one, or a quoted (LAMBDA ...) list. */
  async apply(fn: Val, args: Val[]): Promise<Val> {
    let f: Val = fn;
    if (f instanceof Sym) {
      const v = this.table.get(f.name) ?? this.fallback?.(f.name);
      if (v === undefined) throw new LispError(`no function definition: ${f.name}`);
      f = v;
    } else if (f instanceof Cons && f.car instanceof Sym && f.car.name === "LAMBDA") {
      f = await this.eval(f);
    }
    return this.invoke(f, args);
  }

  /** Evaluates every top-level form of a text and returns the last value. An uncaught error calls *error*. */
  async run(text: string, fileName?: string): Promise<Val> {
    try {
      return await this.evalText(text, fileName);
    } catch (e) {
      const err = normalize(e);
      await this.reportError(err);
      throw err;
    }
  }

  /** Evaluates a text without calling *error* (used by run and by load). */
  async evalText(text: string, fileName?: string): Promise<Val> {
    const { forms, lines } = read(text);
    let last: Val = null;
    for (let i = 0; i < forms.length; i++) {
      try {
        last = await this.eval(forms[i]);
      } catch (e) {
        const err = normalize(e);
        if (err instanceof LispExit) return err.value;
        if (err.line === undefined) err.line = lines[i];
        if (err.file === undefined && fileName !== undefined) err.file = fileName;
        throw err;
      }
    }
    return last;
  }

  /** Runs the command C:NAME. */
  async callCommand(name: string): Promise<Val> {
    const key = `C:${name.toUpperCase()}`;
    try {
      const fn = this.table.get(key);
      if (!isFunction(fn)) throw new LispError(`no function definition: ${key}`);
      return await this.invoke(fn, []);
    } catch (e) {
      const err = normalize(e);
      if (err instanceof LispExit) return err.value;
      await this.reportError(err);
      throw err;
    }
  }

  /** Names defined with defun C:NAME, without the prefix. */
  commands(): string[] {
    const out: string[] = [];
    for (const [key, v] of this.table) {
      if (key.startsWith("C:") && v instanceof Usubr) out.push(key.slice(2));
    }
    return out;
  }

  get(name: string): Val {
    return this.table.get(name.toUpperCase()) ?? null;
  }

  set(name: string, v: Val): void {
    this.setVal(name.toUpperCase(), v);
  }

  /** Writes console text through host.print, or into output. */
  write(text: string): void {
    if (this.host.print) this.host.print(text);
    else this.output.push(text);
  }

  private setVal(name: string, v: Val): void {
    if (v === null) this.table.delete(name);
    else this.table.set(name, v);
  }

  private async evalCall(form: Cons): Promise<Val> {
    if (++this.evalCount % TICK === 0) await this.pause();
    const head = form.car;
    const argForms = toArray(form.cdr);
    if (head instanceof Sym) {
      const special = this.specials.get(head.name);
      if (special !== undefined) return await special(argForms, this);
      const fn = this.table.get(head.name) ?? this.fallback?.(head.name);
      if (fn === undefined) throw new LispError(`no function definition: ${head.name}`);
      if (!isFunction(fn)) throw new LispError(`bad function: ${head.name}`);
      return this.invoke(fn, await this.evalArgs(argForms));
    }
    const fn = await this.eval(head);
    if (!isFunction(fn)) throw new LispError(`bad function: ${prin1(fn)}`);
    return this.invoke(fn, await this.evalArgs(argForms));
  }

  private async evalArgs(forms: Val[]): Promise<Val[]> {
    const out: Val[] = [];
    for (const f of forms) out.push(await this.eval(f));
    return out;
  }

  private async invoke(fn: Val, args: Val[]): Promise<Val> {
    if (fn instanceof Subr) return await fn.fn(args, this);
    if (fn instanceof Usubr) return await this.callUser(fn, args);
    throw new LispError(`bad function: ${prin1(fn)}`);
  }

  private async callUser(fn: Usubr, args: Val[]): Promise<Val> {
    checkArgs(args, fn.params.length);
    // Dynamic scope: save every parameter and local, bind the arguments, clear the locals.
    const saved = [...fn.params, ...fn.locals].map((s): [string, Val | undefined] => [s.name, this.table.get(s.name)]);
    fn.params.forEach((s, i) => this.setVal(s.name, args[i]));
    for (const s of fn.locals) this.setVal(s.name, null);
    this.frames.push(fn.name);
    try {
      let result: Val = null;
      for (const form of fn.body) result = await this.eval(form);
      return result;
    } catch (e) {
      const err = normalize(e);
      if (err.frames === undefined) err.frames = [...this.frames].reverse();
      throw err;
    } finally {
      this.frames.pop();
      for (let i = saved.length - 1; i >= 0; i--) this.setVal(saved[i][0], saved[i][1] ?? null);
    }
  }

  private async reportError(err: LispError): Promise<void> {
    const handler = this.table.get("*ERROR*");
    if (!isFunction(handler)) return;
    try {
      await this.invoke(handler, [err.message]);
    } catch {
      // An error inside the *error* handler does not replace the original error.
    }
  }

  /** Every 20,000 evaluations: let the host yield, then stop if the host asked. */
  private async pause(): Promise<void> {
    if (this.host.yield) await this.host.yield();
    else await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (this.stopped) throw new LispError("Function cancelled");
  }
}

async function progn(it: Interp, forms: Val[]): Promise<Val> {
  let r: Val = null;
  for (const f of forms) r = await it.eval(f);
  return r;
}

/** Splits a parameter list (a/b/ c d) into parameters and locals (the names after /). */
function parseParams(spec: Val): { params: Sym[]; locals: Sym[] } {
  const params: Sym[] = [];
  const locals: Sym[] = [];
  let inLocals = false;
  for (const item of toArray(spec)) {
    if (!(item instanceof Sym)) throw new LispError(`bad argument type: symbolp: ${prin1(item)}`);
    if (item.name === "/") {
      inLocals = true;
      continue;
    }
    (inLocals ? locals : params).push(item);
  }
  return { params, locals };
}

function symArg(v: Val): Sym {
  if (v instanceof Sym) return v;
  throw new LispError(`bad argument type: symbolp: ${prin1(v)}`);
}

/** Merge sort that awaits the comparison; stable. before(a, b) is true when a must come before b. */
async function mergeSort<X>(xs: X[], before: (a: X, b: X) => Promise<boolean>): Promise<X[]> {
  if (xs.length < 2) return xs.slice();
  const mid = xs.length >> 1;
  const left = await mergeSort(xs.slice(0, mid), before);
  const right = await mergeSort(xs.slice(mid), before);
  const out: X[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (await before(right[j], left[i])) out.push(right[j++]);
    else out.push(left[i++]);
  }
  while (i < left.length) out.push(left[i++]);
  while (j < right.length) out.push(right[j++]);
  return out;
}

/** The first tail of the list whose element's test result is `want`, or nil. */
async function memberIf(it: Interp, fn: Val, lst: Val, want: boolean): Promise<Val> {
  let cur: Val = lst;
  while (cur instanceof Cons) {
    if (isTrue(await it.apply(fn, [cur.car])) === want) return cur;
    cur = cur.cdr;
  }
  return null;
}

/** The elements of the given lists, one at a time, as far as the shortest list goes. */
function zipLists(lists: Val[]): Val[][] {
  const arrays = lists.map((l) => toArray(l));
  const n = arrays.length === 0 ? 0 : Math.min(...arrays.map((l) => l.length));
  const rows: Val[][] = [];
  for (let i = 0; i < n; i++) rows.push(arrays.map((l) => l[i]));
  return rows;
}

function installEvaluatorFunctions(it: Interp): void {
  // Special forms.
  it.defSpecial("QUOTE", (f) => {
    checkArgs(f, 1);
    return f[0];
  });

  it.defSpecial("FUNCTION", async (f, me) => {
    checkArgs(f, 1);
    const x = f[0];
    if (x instanceof Sym) {
      const v = me.get(x.name) ?? me.fallback?.(x.name) ?? null;
      if (isFunction(v)) return v;
      throw new LispError(v === null ? `no function definition: ${x.name}` : `bad function: ${x.name}`);
    }
    return me.eval(x);
  });

  it.defSpecial("LAMBDA", (f) => {
    checkArgs(f, 1, Infinity);
    const { params, locals } = parseParams(f[0]);
    return new Usubr("LAMBDA", params, locals, f.slice(1));
  });

  it.defSpecial("SETQ", async (f, me) => {
    if (f.length % 2 === 1) throw new LispError("too few arguments");
    let last: Val = null;
    for (let i = 0; i < f.length; i += 2) {
      const target = f[i];
      if (!(target instanceof Sym)) throw new LispError(`bad argument type: symbolp: ${prin1(target)}`);
      last = await me.eval(f[i + 1]);
      me.set(target.name, last);
    }
    return last;
  });

  const defineFunction: FormFn = (f, me) => {
    checkArgs(f, 2, Infinity);
    const name = symArg(f[0]);
    const { params, locals } = parseParams(f[1]);
    me.set(name.name, new Usubr(name.name, params, locals, f.slice(2)));
    return name;
  };
  it.defSpecial("DEFUN", defineFunction);
  it.defSpecial("DEFUN-Q", defineFunction);

  it.defSpecial("IF", async (f, me) => {
    checkArgs(f, 2, 3);
    if (isTrue(await me.eval(f[0]))) return me.eval(f[1]);
    return f.length === 3 ? me.eval(f[2]) : null;
  });

  it.defSpecial("COND", async (f, me) => {
    for (const clause of f) {
      const items = toArray(clause);
      if (items.length === 0) continue;
      const test = await me.eval(items[0]);
      if (isTrue(test)) return items.length === 1 ? test : progn(me, items.slice(1));
    }
    return null;
  });

  it.defSpecial("PROGN", (f, me) => progn(me, f));

  it.defSpecial("WHILE", async (f, me) => {
    checkArgs(f, 1, Infinity);
    while (isTrue(await me.eval(f[0]))) await progn(me, f.slice(1));
    return null;
  });

  it.defSpecial("REPEAT", async (f, me) => {
    checkArgs(f, 1, Infinity);
    const n = Number(int(await me.eval(f[0]), "repeat"));
    let last: Val = null;
    for (let i = 0; i < n; i++) last = await progn(me, f.slice(1));
    return last;
  });

  it.defSpecial("FOREACH", async (f, me) => {
    checkArgs(f, 2, Infinity);
    const target = symArg(f[0]);
    const items = toArray(await me.eval(f[1]));
    let last: Val = null;
    for (const item of items) {
      me.set(target.name, item);
      last = await progn(me, f.slice(2));
    }
    return last;
  });

  it.defSpecial("AND", async (f, me) => {
    for (const x of f) if (!isTrue(await me.eval(x))) return null;
    return T;
  });

  it.defSpecial("OR", async (f, me) => {
    for (const x of f) if (isTrue(await me.eval(x))) return T;
    return null;
  });

  it.defSpecial("LOAD", async (f, me) => {
    checkArgs(f, 1, 2);
    const name = str(await me.eval(f[0]), "load");
    const text = me.host.loadFile ? await me.host.loadFile(name) : null;
    if (text === null) {
      if (f.length === 2) return me.eval(f[1]);
      throw new LispError(`LOAD failed: "${name}"`);
    }
    return me.evalText(text, name);
  });

  // Functions that need the evaluator.
  it.def("EVAL", (a, me) => {
    checkArgs(a, 1);
    return me.eval(a[0]);
  });

  it.def("APPLY", (a, me) => {
    checkArgs(a, 2);
    return me.apply(a[0], toArray(a[1]));
  });

  it.def("MAPCAR", async (a, me) => {
    checkArgs(a, 2, Infinity);
    const out: Val[] = [];
    for (const row of zipLists(a.slice(1))) out.push(await me.apply(a[0], row));
    return fromArray(out);
  });

  it.def("VL-CATCH-ALL-APPLY", async (a, me) => {
    checkArgs(a, 2);
    try {
      return await me.apply(a[0], toArray(a[1]));
    } catch (e) {
      const err = normalize(e);
      if (me.stopped || err instanceof LispExit) throw err;
      return new CatchAllError(err.message);
    }
  });

  it.def("VL-CATCH-ALL-ERROR-P", (a) => {
    checkArgs(a, 1);
    return a[0] instanceof CatchAllError ? T : null;
  });

  it.def("VL-CATCH-ALL-ERROR-MESSAGE", (a) => {
    checkArgs(a, 1);
    return a[0] instanceof CatchAllError ? a[0].message : null;
  });

  it.def("VL-SORT", async (a, me) => {
    checkArgs(a, 2);
    const sorted = await mergeSort(toArray(a[0]), async (x, y) => isTrue(await me.apply(a[1], [x, y])));
    return fromArray(sorted);
  });

  it.def("VL-SORT-I", async (a, me) => {
    checkArgs(a, 2);
    const items = toArray(a[0]);
    const order = await mergeSort(
      items.map((_, i) => i),
      async (x, y) => isTrue(await me.apply(a[1], [items[x], items[y]])),
    );
    return fromArray(order.map((i) => BigInt(i)));
  });

  it.def("VL-REMOVE-IF", async (a, me) => {
    checkArgs(a, 2);
    const out: Val[] = [];
    for (const x of toArray(a[1])) if (!isTrue(await me.apply(a[0], [x]))) out.push(x);
    return fromArray(out);
  });

  it.def("VL-REMOVE-IF-NOT", async (a, me) => {
    checkArgs(a, 2);
    const out: Val[] = [];
    for (const x of toArray(a[1])) if (isTrue(await me.apply(a[0], [x]))) out.push(x);
    return fromArray(out);
  });

  it.def("VL-MEMBER-IF", (a, me) => {
    checkArgs(a, 2);
    return memberIf(me, a[0], a[1], true);
  });

  it.def("VL-MEMBER-IF-NOT", (a, me) => {
    checkArgs(a, 2);
    return memberIf(me, a[0], a[1], false);
  });

  it.def("VL-SOME", async (a, me) => {
    checkArgs(a, 2, Infinity);
    for (const row of zipLists(a.slice(1))) {
      const r = await me.apply(a[0], row);
      if (isTrue(r)) return r;
    }
    return null;
  });

  it.def("VL-EVERY", async (a, me) => {
    checkArgs(a, 2, Infinity);
    let last: Val = T;
    for (const row of zipLists(a.slice(1))) {
      const r = await me.apply(a[0], row);
      if (!isTrue(r)) return null;
      last = r;
    }
    return last;
  });

  it.def("VL-POSITION", (a) => {
    checkArgs(a, 2);
    const i = toArray(a[1]).findIndex((x) => equalVals(a[0], x));
    return i < 0 ? null : BigInt(i);
  });

  it.def("VL-REMOVE", (a) => {
    checkArgs(a, 2);
    return fromArray(toArray(a[1]).filter((x) => !equalVals(a[0], x)));
  });

  it.def("ATOMS-FAMILY", (a, me) => {
    checkArgs(a, 1, 2);
    const mode = int(a[0], "atoms-family");
    if (mode !== 0n && mode !== 1n) throw new LispError(`bad argument type: fixnump: ${prin1(a[0])}`);
    const filter = a.length === 2 ? new Set(toArray(a[1]).map((x) => str(x, "atoms-family").toUpperCase())) : null;
    const out: Val[] = [];
    for (const [name, v] of me.table) {
      if (v === null) continue;
      if (filter !== null && !filter.has(name)) continue;
      out.push(mode === 0n ? sym(name) : name);
    }
    return fromArray(out);
  });

  // Symbols and variables.
  it.def("BOUNDP", (a, me) => {
    checkArgs(a, 1);
    return me.get(symArg(a[0]).name) === null ? null : T;
  });

  it.def("SET", (a, me) => {
    checkArgs(a, 2);
    me.set(symArg(a[0]).name, a[1]);
    return a[1];
  });

  it.def("VL-SYMBOL-VALUE", (a, me) => {
    checkArgs(a, 1);
    return me.get(symArg(a[0]).name);
  });

  it.def("VL-SYMBOL-NAME", (a) => {
    checkArgs(a, 1);
    return symArg(a[0]).name;
  });

  it.def("VL-SYMBOLP", (a) => {
    checkArgs(a, 1);
    return a[0] instanceof Sym ? T : null;
  });

  it.def("TYPE", (a) => {
    checkArgs(a, 1);
    return typeName(a[0]);
  });

  it.def("EXIT", () => {
    throw new LispError("quit / exit abort");
  });

  it.def("QUIT", () => {
    throw new LispError("quit / exit abort");
  });

  it.def("TRACE", () => null);
  it.def("UNTRACE", () => null);
}

/** A fresh interpreter with every built-in family registered. */
export function createInterp(): Interp {
  const it = new Interp();
  core.install(it);
  lists.install(it);
  return it;
}
