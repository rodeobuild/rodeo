// The drawings the Marionette checks share (vwxMarionetteWasm.check.ts, vwxMarionetteRoute.check.ts): the public samples
// that hold Marionette networks, made-up drawings of N copies of a sample's networks (each copy moved aside and given
// fresh GUIDs), and seeded mutations of a drawing's nodes: their port and control JSON, names, widths, port arcs, wires,
// placements, GUIDs, formats and records cut short or taken out; and drawings with a few made-up nodes added to many
// other objects (withMadeUpNodes, vwxWarmRoute.check.ts).

import { readContainer } from "./container.ts";
import { Session } from "./edit.ts";
import { encodeUtf16, setF64, setU16, setU64, u16 } from "./bytes.ts";
import { PLUGIN_MATRIX } from "./encode.ts";
import { guidOf, Model } from "./model.ts";
import { readFormat, RECORD, recordFormat } from "./params.ts";
import { splitRecords, type Rec } from "./records.ts";

export const PLUGIN = 86;
const ARC = 6;
const POLYLINE = 21;

/** A drawing's records and what a Model needs beside them. */
export interface Drawing {
  readonly base: Omit<ReturnType<typeof readContainer>, "raw">;
  readonly records: Uint8Array[];
}

export function drawingOf(bytes: Uint8Array): Drawing {
  const c = readContainer(bytes) as ReturnType<typeof readContainer> & { raw?: Uint8Array; records?: Uint8Array[] };
  const records = c.raw ? splitRecords(c.raw).map((r) => r.data) : (c.records ?? []);
  const { raw: _raw, ...base } = c;
  return { base, records };
}

export function modelOf(d: Drawing, records: Uint8Array[] = d.records): Model {
  return new Model({ ...d.base, records, held: null } as never, "made-up.vwx");
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The index past a record's subtree (its last descendant + 1). */
function subtreeEnd(r: Rec): number {
  let x = r;
  while (x.children.length) x = x.children[x.children.length - 1];
  return x.index + 1;
}

/** The Marionette plug-in objects of a model (the plug-ins with a parameter record of either Marionette format). */
export function marionetteRecs(m: Model): Rec[] {
  const kinds = new Set<number>();
  for (const [k, n] of m.names) if (n === "MarionetteNode" || n === "MarionetteObject2D") kinds.add(k);
  return m.recs.filter((r) => r.type === PLUGIN && r.children.some((c) => c.type === RECORD && c.data.length >= 0x52 && kinds.has(recordFormat(c.data))));
}

/**
 * A made-up drawing of `copies` copies of the sample's networks: each container that holds Marionette nodes copied
 * whole after itself, its records given fresh GUIDs, and every plug-in in it moved `step` units to the right per copy.
 */
export function grown(d: Drawing, copies: number, seed = 1, step = 5000): Uint8Array[] {
  const m = modelOf(d);
  const rnd = rng(seed);
  const containers = new Set<Rec>();
  for (const r of marionetteRecs(m)) {
    let top = r;
    // the outermost container below a layer or a symbol definition
    while (top.parent && top.parent.type !== 31 && top.parent.type !== 16 && top.parent.parent) top = top.parent;
    containers.add(top);
  }
  const ranges = [...containers].map((c) => [c.index, subtreeEnd(c)] as const).sort((a, b) => a[0] - b[0]);
  // drop ranges inside others
  const outer: (readonly [number, number])[] = [];
  for (const r of ranges) if (!outer.some((o) => r[0] >= o[0] && r[1] <= o[1])) outer.push(r);
  const out: Uint8Array[] = [];
  let at = 0;
  for (const [s, e] of outer) {
    while (at < e) out.push(d.records[at++]);
    for (let k = 1; k <= copies; k++) {
      for (let i = s; i < e; i++) {
        const c = d.records[i].slice();
        if (c.length >= 0x48) for (let b = 0x38; b < 0x48; b++) c[b] = Math.floor(rnd() * 256);
        if (c[0x19] === PLUGIN && c.length >= PLUGIN_MATRIX + 96) {
          const dv = new DataView(c.buffer, c.byteOffset, c.byteLength);
          dv.setFloat64(PLUGIN_MATRIX + 72, dv.getFloat64(PLUGIN_MATRIX + 72, true) + k * step, true);
        }
        out.push(c);
      }
    }
  }
  while (at < d.records.length) out.push(d.records[at++]);
  return out;
}

const JSON_VALUES = [
  "null", "0", "-0", "1", "2.5", "-3", "1e400", "1e-400", "\"\"", "\"x\"", "\"0\"", "\" a b \"", "true", "false", "[]", "{}", "[null]",
  "[[1,[2,null]],null,\"s\"]", "{\"a\":1}", "\"\\ud800\"", "\"a\\u0000b\"", "\"\\u00e9t\\u00e9\"", "[{}]", "123456789012345678901234",
];
const PORT_ENTRIES = [
  "null", "5", "\"s\"", "[1,2]", "true", "{}", "{\"input\":true}", "{\"name\":\"a\",\"name\":\"b\",\"input\":1}",
  "{\"__proto__\":{\"name\":\"p\",\"input\":true},\"name\":\"q\"}", "{\"1\":\"x\",\"name\":\"n\",\"0\":2}",
];
const CONTROL_VALUES = [
  ...JSON_VALUES, "{\"b\":1,\"a\":[1,{\"c\":null}],\"1\":0,\"0\":\"z\"}", "{\"__proto__\":5,\"x\":1}", "{\"\\ud800\":1}",
  "{\"a\":1,\"a\":2}", "[1,2,3]", "-0.0", "1.7976931348623157e308",
];

/** Fields nothing reads, some of them no JSON at all: the module passes over these without making them. */
const SKIPPED = [
  "\"\\u51E1\\u4F8B\"", "\"\\x\"", "\"\\u12G4\"", "\"\\u12\"", "\"a\tb\"", "\"tab\\tnl\\n\\/\\b\\f\\r\\\"\\\\\"", "[1,[2,[3,[4,{\"a\":[]}]]]]",
  "01", "1.", "-", "1e", "1e+", "-01", ".5", "tru", "nul", "fals", "[1,]", "{\"a\":1,}", "{\"a\" 1}", "{1:2}", "[1 2]", "\"open",
  "\"\\ud83d\\ude00\"", "{\"a\":\"\\\"}\"}", "\u000b1", "[\n\t1 ,\r 2 ]", "\"\\u0022\"", "\"é—\"", "\"\\U0041\"", "\"\\u00411\"",
  "1E5", "-0e-0", "[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]", "[[[]", "{\"a\":{\"b\":{\"c\":[{}]}}}",
];

function pickFrom<T>(rnd: () => number, list: readonly T[]): T {
  return list[Math.floor(rnd() * list.length)];
}

/** Parts nobody reads put among an entry's parts, now and then. */
function withSkipped(rnd: () => number, parts: string[]): string[] {
  while (rnd() < 0.35) parts.splice(Math.floor(rnd() * (parts.length + 1)), 0, `"${pickFrom(rnd, ["description", "locName", "d\\u0061ta", "valSize", "nam\\u0065"])}":${pickFrom(rnd, SKIPPED)}`);
  return parts;
}

function portsJson(rnd: () => number): string {
  const n = Math.floor(rnd() * 6);
  const items: string[] = [];
  for (let i = 0; i < n; i++) {
    if (rnd() < 0.3) items.push(pickFrom(rnd, PORT_ENTRIES));
    else {
      const parts: string[] = [];
      if (rnd() < 0.85) parts.push(`"name":${rnd() < 0.7 ? `"p${i}"` : pickFrom(rnd, JSON_VALUES)}`);
      if (rnd() < 0.85) parts.push(`"input":${pickFrom(rnd, ["true", "false", "0", "1", "\"\"", "\"0\"", "null", "[]", "{}", "-0"])}`);
      items.push(`{${withSkipped(rnd, parts).join(",")}}`);
    }
  }
  return wrapList(rnd, items);
}

function controlsJson(rnd: () => number): string {
  const n = Math.floor(rnd() * 5);
  const items: string[] = [];
  for (let i = 0; i < n; i++) {
    if (rnd() < 0.15) {
      items.push(pickFrom(rnd, PORT_ENTRIES));
      continue;
    }
    const parts: string[] = [];
    if (rnd() < 0.8) parts.push(`"varName":${rnd() < 0.7 ? `"v${i}"` : pickFrom(rnd, JSON_VALUES)}`);
    if (rnd() < 0.7) parts.push(`"text":${rnd() < 0.6 ? `"Label ${i}"` : pickFrom(rnd, JSON_VALUES)}`);
    if (rnd() < 0.8) parts.push(`"type":${pickFrom(rnd, ["3", "-0", "\"3\"", "null", "2.5", "1e308", "true"])}`);
    if (rnd() < 0.85) parts.push(`"value":${pickFrom(rnd, CONTROL_VALUES)}`);
    items.push(`{${withSkipped(rnd, parts).join(",")}}`);
  }
  return wrapList(rnd, items);
}

function wrapList(rnd: () => number, items: string[]): string {
  const list = `[${items.join(",")}]`;
  const x = rnd();
  if (x < 0.75) return `{"data":${list}}`;
  return pickFrom(rnd, [
    "", "not json", "null", "5", "\"data\"", list, `{"data":5}`, `{"Data":${list}}`, ` {"data":${list}} `, `{"data":[],"data":${list}}`,
    `{"x":1,"data":${list},"y":[1}`, `{"data":${list}}x`, `\t{"data" : ${list}}\n`, `{"data":${list},"data":5}`,
    `{"data":${list},"data":{}}`, `{"d\\u0061ta":${list}}`, `{"data":${list},"x":${pickFrom(rnd, SKIPPED)}}`, `{"x":${pickFrom(rnd, SKIPPED)},"data":${list}}`,
    `{"data":${list},}`, `{"data":${list}`, `{"data":${list}}}`, `{"data"\u000b:${list}}`, `{"data":${list.slice(0, -1)},]}`,
  ]);
}

/** A copy of a record with a text field's value written (params.ts's writeValue): null when the field can't be written. */
async function withText(m: Model, d: Uint8Array, field: string, text: string): Promise<Uint8Array | null> {
  const { writeValue } = await import("./params.ts");
  const fmt = m.formatDef(recordFormat(d));
  if (!fmt) return null;
  try {
    return writeValue(d, fmt, field, text);
  } catch {
    return null;
  }
}

/** A text field's value written by hand (UTF-16 that may have unpaired surrogates): null when it isn't one of the format's. */
function rawText(m: Model, d: Uint8Array, field: string, units: Uint8Array): Uint8Array | null {
  const fmt = m.formatDef(recordFormat(d));
  const f = fmt?.fields.find((x) => x.name === field);
  if (!fmt || !f || f.kind !== "text") return null;
  // the text goes at the end, its offset from the values' start
  const at = 0x56 + u16(d, 0x54);
  const out = new Uint8Array(d.length + units.length);
  out.set(d);
  out.set(units, d.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(at + f.off, units.length, true);
  dv.setUint32(at + f.off + 4, d.length - at, true);
  setU64(out, 0, BigInt(out.length));
  return out;
}

const NUMBERS = [NaN, Infinity, -Infinity, -0, 0, 0.5, -0.5, 1.5, 2.5, -1.4999, -2.5, 1e21, -1e21, 4e21, 1e300, 0.49999999999999994, 2 ** 53 + 2, -1.9999, 2.0001];

function numberNear(rnd: () => number, v: number): number {
  const x = rnd();
  if (x < 0.35) return pickFrom(rnd, NUMBERS);
  if (x < 0.7) return v + (rnd() - 0.5) * 1.4;
  if (x < 0.85) return Math.round(v) + 0.5;
  return v + (rnd() - 0.5) * 40;
}

/** One seeded change of the drawing's Marionette records, or null when the one picked can't be made. */
export async function mutated(m: Model, rnd: () => number): Promise<{ what: string; records: Uint8Array[] } | null> {
  const records = m.datas.slice();
  const nodes = marionetteRecs(m);
  if (!nodes.length) return null;
  const node = pickFrom(rnd, nodes);
  const param = node.children.find((c) => c.type === RECORD) ?? null;
  const drawn: Rec[] = [];
  const walk = (r: Rec): void => {
    for (const c of r.children) {
      if (c.type === PLUGIN || c.type === 76 || c.type === RECORD) continue;
      drawn.push(c);
      walk(c);
    }
  };
  walk(node);
  const arcs = drawn.filter((c) => c.type === ARC);
  const polys = drawn.filter((c) => c.type === POLYLINE);
  const put = (r: Rec, d: Uint8Array): void => {
    records[r.index] = d;
  };
  const kind = Math.floor(rnd() * 13);
  switch (kind) {
    case 0:
    case 1: {
      if (!param) return null;
      const field = kind === 0 ? "NodeDef_DataPorts" : "NodeDef_OIPControls";
      const d = await withText(m, param.data, field, kind === 0 ? portsJson(rnd) : controlsJson(rnd));
      if (!d) return null;
      put(param, d);
      return { what: `${field} rewritten`, records };
    }
    case 2: {
      if (!param) return null;
      const field = pickFrom(rnd, ["NodeType", "NodeName", "NodeWidth"]);
      const d =
        (await withText(m, param.data, field, pickFrom(rnd, ["", "add", " 12 ", "0x10", "Infinity", "1e3", "-", "名前", "x".repeat(300)]))) ??
        (await withText(m, param.data, field, pickFrom(rnd, [0, -0, 1, 37.5, -3, 1e22, 120, 2.5]) as never));
      if (!d) return null;
      put(param, d);
      return { what: `${field} rewritten`, records };
    }
    case 3: {
      // a text with an unpaired surrogate and an escape that makes one in the JSON
      if (!param) return null;
      const field = pickFrom(rnd, ["NodeDef_DataPorts", "NodeDef_OIPControls", "NodeName"]);
      const text = pickFrom(rnd, ['{"data":[{"name":"\\udc00x","input":1}]}', '{"data":[{"varName":"a","value":"\\ud83d"}]}', "a\ud800b"]);
      const units = encodeUtf16(text);
      if (rnd() < 0.5) {
        // a lone surrogate in the bytes themselves
        units[0] = 0x00;
        units[1] = 0xd8;
      }
      const d = rawText(m, param.data, field, units);
      if (!d) return null;
      put(param, d);
      return { what: `${field} with unpaired surrogates`, records };
    }
    case 4: {
      if (!arcs.length) return null;
      const a = pickFrom(rnd, arcs);
      const d = a.data.slice();
      if (d.length < 0xc0) return null;
      const off = rnd() < 0.5 ? 0xb0 : 0xb8;
      setF64(d, off, numberNear(rnd, new DataView(d.buffer).getFloat64(off, true)));
      put(a, d);
      return { what: "a port arc moved", records };
    }
    case 5: {
      if (!polys.length) return null;
      const p = pickFrom(rnd, polys);
      const d = p.data.slice();
      if (d.length < 0x90) return null;
      const count = u16(d, 0x8e);
      const x = rnd();
      if (x < 0.2) d[0x8d] = d[0x8d] ? 0 : 1;
      else if (x < 0.4) setU16(d, 0x8e, pickFrom(rnd, [0, 1, 2, count - 1, count + 1, 65535]));
      else {
        const v = rnd() < 0.5 ? 0 : Math.max(0, count - 1);
        const off = 0x90 + 36 * v + (rnd() < 0.5 ? 0 : 8);
        if (off + 8 > d.length) return null;
        setF64(d, off, numberNear(rnd, new DataView(d.buffer).getFloat64(off, true)));
      }
      put(p, d);
      return { what: "a wire changed", records };
    }
    case 6: {
      const d = node.data.slice();
      if (d.length < PLUGIN_MATRIX + 96) return null;
      const off = PLUGIN_MATRIX + pickFrom(rnd, [0, 8, 24, 32, 72, 80]);
      setF64(d, off, numberNear(rnd, new DataView(d.buffer).getFloat64(off, true)));
      put(node, d);
      return { what: "a node's placement changed", records };
    }
    case 7: {
      // another node's GUID
      const other = pickFrom(rnd, nodes);
      const d = node.data.slice();
      d.set(other.data.subarray(0x38, 0x48), 0x38);
      put(node, d);
      return { what: "a node given another's GUID", records };
    }
    case 8: {
      // the parameter record names another format
      if (!param) return null;
      const d = param.data.slice();
      const names = [...m.names.keys()];
      setU16(d, 0x50, pickFrom(rnd, [...names.slice(0, 50), 0, 65535]));
      put(param, d);
      return { what: "a parameter record's format changed", records };
    }
    case 9: {
      // a record cut short
      const r = pickFrom(rnd, [node, ...(param ? [param] : []), ...arcs, ...polys]);
      const len = 0x2e + Math.floor(rnd() * Math.max(1, r.data.length - 0x2e));
      const d = r.data.slice(0, len);
      setU64(d, 0, BigInt(d.length));
      put(r, d);
      return { what: `a record of type ${r.type} cut to ${len} bytes`, records };
    }
    case 10: {
      // an arc or polyline taken out (with its subtree)
      const r = pickFrom(rnd, [...arcs, ...polys]);
      if (!r) return null;
      records.splice(r.index, subtreeEnd(r) - r.index);
      return { what: "a drawn record taken out", records };
    }
    case 11: {
      // a format's field renamed or its kind changed (all formats re-read)
      const formats = m.recs.filter((r) => r.type === 47 && r.nameIndex && (m.names.get(r.nameIndex) ?? "").startsWith("Marionette"));
      if (!formats.length) return null;
      const f = pickFrom(rnd, formats);
      const fmt = readFormat(f.data);
      if (!fmt.fields.length) return null;
      const d = f.data.slice();
      const i = Math.floor(rnd() * fmt.fields.length);
      const o = 0x60 + i * 0x88;
      if (rnd() < 0.5) setU16(d, o, pickFrom(rnd, [1, 2, 3, 4, 28, 99]));
      else d.set(encodeUtf16(pickFrom(rnd, ["NodeWidth", "NodeType", "NodeName"]).padEnd(12, "\0")).subarray(0, 24), o + 8);
      put(f, d);
      return { what: "a format's field changed", records };
    }
    default: {
      // a polyline's end put on another node's input arc (in this node's frame where both are unturned)
      if (!polys.length) return null;
      const others = nodes.flatMap((n) => {
        const out: Rec[] = [];
        const w = (r: Rec): void => {
          for (const c of r.children) {
            if (c.type === PLUGIN || c.type === 76 || c.type === RECORD) continue;
            if (c.type === ARC) out.push(c);
            w(c);
          }
        };
        w(n);
        return out.map((a) => ({ n, a }));
      });
      if (!others.length) return null;
      const { n, a } = pickFrom(rnd, others);
      const p = pickFrom(rnd, polys);
      const d = p.data.slice();
      if (d.length < 0x90 || a.data.length < 0xc0) return null;
      const count = u16(d, 0x8e);
      if (count < 2 || 0x90 + 36 * count > d.length) return null;
      const dv = new DataView(a.data.buffer, a.data.byteOffset, a.data.byteLength);
      const ax = dv.getFloat64(0xb8, true);
      const ay = dv.getFloat64(0xb0, true);
      const mOf = (r: Rec) => {
        const v = new DataView(r.data.buffer, r.data.byteOffset, r.data.byteLength);
        return r.data.length >= PLUGIN_MATRIX + 96 ? [v.getFloat64(PLUGIN_MATRIX + 72, true), v.getFloat64(PLUGIN_MATRIX + 80, true)] : [0, 0];
      };
      const [ex, ey] = mOf(n);
      const [sx, sy] = mOf(node);
      const last = 0x90 + 36 * (count - 1);
      setF64(d, last + 8, ax + ex - sx + (rnd() - 0.5) * 0.9);
      setF64(d, last, ay + ey - sy + (rnd() - 0.5) * 0.9);
      put(p, d);
      return { what: "a wire led to another node's port", records };
    }
  }
}

/** A node's GUID, as the lists give it. */
export const idOf = (r: Rec): string => guidOf(r);

/**
 * `m` with `fill` made-up rectangles and then `nodes` made-up Marionette nodes (two ports and a control each, no wires)
 * added to its first design layer through a session: a drawing of many records and few nodes. The same Model, changed.
 */
export function withMadeUpNodes(m: Model, nodes: number, fill = 0): Model {
  const s = new Session(m);
  const layer = s.doc.layers().find((l) => l.kind === "design")?.id;
  if (!layer) return m;
  for (let k = 0; k < fill; k++) s.addObject(layer, { kind: "rect", x0: k, y0: 0, x1: k + 1, y1: 1 });
  for (let k = 0; k < nodes; k++) {
    const specs = [
      { name: "NodeName", type: 4, value: `N${k}` },
      { name: "NodeType", type: 4, value: "add" },
      { name: "NodeWidth", type: 3, value: 60 },
      { name: "NodeDef_DataPorts", type: 4, value: JSON.stringify({ data: [{ name: "x", input: true }, { name: "out", input: false }] }) },
      { name: "NodeDef_OIPControls", type: 4, value: JSON.stringify({ data: [{ varName: "v", text: "V", type: 1, value: k }] }) },
    ];
    s.addPluginObject(layer, "MarionetteNode", specs, Object.fromEntries(specs.map((f) => [f.name, f.value])), { x: 100 * k, y: 0 }, 0);
  }
  return m;
}
