// Shared by the GDL checks (archicadGdl2dWasm.check.ts, archicadGdl3dWasm.check.ts): a case's shape, the TypeScript's run of
// a case in the shape the module answers with (op 320), the macro tables a case reaches, and the readers of the sample
// projects' files. Nothing runs at import except the command table (commands.ts) that the TypeScript runs need.

import { readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parse } from "./gdl/parser.ts";
import { run, type MacroPart } from "./gdl/interp.ts";
// The TypeScript side has every command the editor has (commands.ts).
import "./gdl/commands.ts";
import { Space, Model3, Plan2, PartMaterials, defaultState } from "./gdl/runtime.ts";
import { setProjectSource } from "./gdl/prims2d.ts";
import { copyValue } from "./gdl/functions.ts";
import type { GdlParam } from "./libparts.ts";

export type Kind = "master" | "2d" | "3d" | "parameter";
export interface MacroIn {
  master: string | null;
  script2d: string | null;
  script3d: string | null;
  params: [string, unknown][];
}
export interface Case {
  label: string;
  text: string;
  kind: Kind;
  vars: [string, unknown][];
  globals: [string, unknown][];
  macros: Map<string, MacroIn>;
  requests: unknown[];
  attributes: unknown[];
  budget: number;
}
/** The parsed macros of a case, for the TypeScript run (exact names; the same table the module gets). */
export function macroParts(macros: Map<string, MacroIn>): Map<string, MacroPart> {
  const out = new Map<string, MacroPart>();
  const tryParse = (t: string | null) => {
    if (t === null) return null;
    try {
      return parse(t);
    } catch {
      return null;
    }
  };
  for (const [name, m] of macros) {
    out.set(name, { name, master: tryParse(m.master), script2d: tryParse(m.script2d), script3d: tryParse(m.script3d), params: m.params.map(([n, v]) => ({ name: n, value: copyValue(v as never) })) });
  }
  return out;
}

/** The macros a case can reach: those named in its text, and in the macros it reaches (names are quoted in CALL). */
export function reachable(text: string, all: Map<string, MacroIn>): Map<string, MacroIn> {
  const quoted = (s: string) => [...s.matchAll(/"([^"]*)"/g)].map((m) => m[1].toLowerCase().replace(/\.gsm$/, ""));
  const byBase = new Map<string, string>();
  for (const k of all.keys()) byBase.set(k.toLowerCase().replace(/\.gsm$/, ""), k);
  const keep = new Map<string, MacroIn>();
  const queue = quoted(text);
  const seen = new Set<string>();
  while (queue.length) {
    const n = queue.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    const key = byBase.get(n);
    if (key === undefined) continue;
    const m = all.get(key)!;
    keep.set(key, m);
    for (const t of [m.master, m.script2d, m.script3d]) if (t) queue.push(...quoted(t));
  }
  return keep;
}

/** What the module's input carries for a case (plain data; Maps cross as Maps). */
export function wasmInput(c: Case, macros: Map<string, MacroIn>, bodies?: unknown): unknown {
  return {
    ...(bodies === undefined ? {} : { projectBodies: structuredClone(bodies) }),
    text: c.text,
    script: c.kind,
    vars: new Map(structuredClone(c.vars)),
    globals: new Map(structuredClone(c.globals)),
    macros: new Map([...macros].map(([k, m]) => [k, structuredClone(m)])),
    requests: structuredClone(c.requests),
    attributes: structuredClone(c.attributes),
    budget: c.budget,
  };
}

/** The TypeScript's run of a case, in the same shape the module answers with. */
export function tsRun(c: Case, parts: Map<string, MacroPart>, bodies?: unknown): unknown | null {
  let prog;
  try {
    prog = parse(c.text);
  } catch {
    return null;
  }
  const vars = new Map<string, unknown>(structuredClone(c.vars));
  const globals = new Map<string, unknown>(structuredClone(c.globals));
  const requests = new Map<string, { value: number | null; outs: (unknown | null)[] }>();
  for (const r of structuredClone(c.requests) as [string, number | null, (unknown | null)[]][]) requests.set(r[0], { value: r[1], outs: r[2] });
  const attrs = (structuredClone(c.attributes) as [string, string, number][]).map(([k, n, i]) => [k, n, i] as const);
  const space = new Space();
  const model = new Model3(space);
  const plan = new Plan2(space);
  // PROJECT2's 3D: the bodies the case gives (the host's source, as setProjectSource gives it)
  if (bodies !== undefined) setProjectSource(plan, () => structuredClone(bodies) as never);
  const state = defaultState();
  const buffer: unknown[] = [];
  const warnings = new Map<string, number>();
  const materials = new PartMaterials();
  const res = run(prog, {
    script: c.kind as never,
    vars: vars as never,
    globals: globals as never,
    space,
    model,
    plan,
    state,
    buffer: buffer as never,
    warnings,
    materials,
    budget: { left: c.budget },
    macro: (name: string) => parts.get(name) ?? null,
    attributeIndex: (kind: string, name: string) => {
      for (const [k, n, i] of attrs) if (k === kind && n === name) return i;
      return 0;
    },
    request: ((name: string, _arg: unknown, outs: (v: readonly unknown[]) => void) => {
      const r = requests.get(name);
      if (!r || r.value === null) return null;
      outs(r.outs.map((x) => (x === null ? undefined : x)) as unknown[]);
      return r.value;
    }) as never,
  } as never);
  const sp = space as unknown as { stack: number[][]; products: number[][]; base: number };
  const mt = materials as unknown as { list: { rgb: number[]; transparency: number; textured: boolean; cutOut: boolean }[]; names: Map<string, number>; textures: Map<string, { index: number; mask: number }>; masks: number[] };
  const byName = (a: [string, unknown], b: [string, unknown]) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return {
    returned: res.returned,
    vars: new Map(vars),
    space: { base: sp.base, stack: sp.stack.map((m) => [...m]), products: sp.products.map((m) => [...m]) },
    state: {
      pen: state.pen,
      material: state.material,
      lineType: state.lineType,
      fill: state.fill,
      resol: state.resol,
      toler: state.toler,
      radius: state.radius ? [state.radius.min, state.radius.max] : null,
      model: state.model,
      shadow: state.shadow,
      style: state.style,
    },
    buffer,
    materials: {
      list: mt.list.map((d) => ({ rgb: [...d.rgb], transparency: d.transparency, textured: d.textured, cutOut: d.cutOut })),
      names: [...mt.names].sort(byName),
      textures: [...mt.textures].map(([k, v]) => [k, v.index, v.mask] as [string, number, number]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
      masks: [...mt.masks],
    },
    warnings,
    bodies: model.out,
    wires: model.wires,
    plan: plan.out,
  };
}
export function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

/** A parameter's value as the host gives it a variable (host.ts's placedValue). */
export function pardValue(p: GdlParam): unknown {
  const v = p.value;
  if (typeof v === "number" || typeof v === "string") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null) return 0;
  const data = (v as readonly (number | string | boolean)[]).map((x) => (typeof x === "boolean" ? (x ? 1 : 0) : x));
  return { kind: "array", rows: p.dims ? p.dims[0] : data.length, cols: p.dims ? p.dims[1] : 0, data, dynamic: false };
}
