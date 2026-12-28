// A scope: its variables (hoisted, the last assignment winning, worked out when first asked for), functions and modules,
// the scope it is written in, and, for the $ variables, the scope it is called from.

import type { Expr, Stmt } from "./parser.ts";
import type { Value } from "./values.ts";

export type Module = Extract<Stmt, { t: "module" }>;
export type Function_ = Extract<Stmt, { t: "function" }>;

/** The child statements a module was called with, and the scope they are written in. */
export interface Kids {
  readonly stmts: readonly Stmt[];
  readonly scope: Scope;
}

export class Scope {
  readonly vars = new Map<string, Value>();
  private pending: Map<string, Expr> | null = null;
  private busy: Set<string> | null = null;
  funcs: Map<string, { readonly def: Function_; readonly scope: Scope }> | null = null;
  mods: Map<string, { readonly def: Module; readonly scope: Scope }> | null = null;
  kids: Kids | undefined;
  readonly parent: Scope | null;
  readonly caller: Scope | null;

  constructor(parent: Scope | null, caller: Scope | null = null) {
    this.parent = parent;
    this.caller = caller;
  }

  /** Takes in a statement list's assignments, functions and modules. */
  hoist(stmts: readonly Stmt[]): this {
    for (const s of stmts) {
      if (s.t === "assign") (this.pending ??= new Map()).set(s.name, s.value);
      else if (s.t === "function") (this.funcs ??= new Map()).set(s.name, { def: s, scope: this });
      else if (s.t === "module") (this.mods ??= new Map()).set(s.name, { def: s, scope: this });
    }
    return this;
  }

  /** Works the hoisted assignments out in the order written, so that their echoes come out as OpenSCAD's do. */
  settle(evaluate: (e: Expr, scope: Scope) => Value): void {
    if (this.pending) for (const name of this.pending.keys()) this.get(name, evaluate);
  }

  get(name: string, evaluate: (e: Expr, scope: Scope) => Value): Value {
    const special = name.charCodeAt(0) === 36; // $
    for (let s: Scope | null = this; s; s = special ? (s.caller ?? s.parent) : s.parent) {
      if (s.vars.has(name)) return s.vars.get(name);
      const e = s.pending?.get(name);
      // one being worked out (`r = r * 2`) reads the value outside, a parameter's
      if (e === undefined || s.busy?.has(name)) continue;
      (s.busy ??= new Set()).add(name);
      const v = evaluate(e, s);
      s.busy.delete(name);
      s.vars.set(name, v);
      return v;
    }
    return undefined;
  }

  func(name: string): { readonly def: Function_; readonly scope: Scope } | undefined {
    for (let s: Scope | null = this; s; s = s.parent) {
      const f = s.funcs?.get(name);
      if (f) return f;
    }
    return undefined;
  }

  mod(name: string): { readonly def: Module; readonly scope: Scope } | undefined {
    for (let s: Scope | null = this; s; s = s.parent) {
      const m = s.mods?.get(name);
      if (m) return m;
    }
    return undefined;
  }

  /** The children of the module this is inside. */
  children(): Kids | undefined {
    for (let s: Scope | null = this; s; s = s.parent) if (s.kids) return s.kids;
    return undefined;
  }
}
