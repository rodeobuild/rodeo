// Marionette, Vectorworks' visual scripting, as a drawing stores it. A Marionette node is a plug-in
// object (type 86) whose parameters (type 48) use the record format MarionetteNode; a wrapper is one
// whose format is MarionetteObject2D, and it holds a network in its style. A node's script is an aux
// record (type 76) tagged CSPM, its text UTF-16LE from +0x56 to a final NUL. Its label, kind and port
// names are in its parameters (NodeName, NodeType, NodeDef_DataPorts); its typed controls are the JSON in
// NodeDef_OIPControls. There is no link record: a wire is an open polyline (type 21, closed flag 0) drawn
// inside its source node, from an output port's centre to an input port's centre of another node.
//
// Nothing here runs a script. Rodeo reads the networks; the Marionette runtime is not in Rodeo.
//
// The four reads are in vwx.wasm too (marionette.rs, ops 1160 to 1163, their answers flat and made into these objects
// here, checked to the bit by vwxMarionetteWasm.check.ts). marionetteWires and marionetteNetworks go to the module when it
// already holds the drawing (its mirror, Model.heldMirrorIfOpen: never opened for these alone), for nodes read from the
// drawing's records as they are now; else they run here. marionetteNodes and marionetteNodeAt run here: the module wins
// them warm (2 to 4 times) but not on a first call, which compiles their code and may build the module's index of the
// drawing (vwxMarionetteRoute.check.ts; RUST-COVERAGE.md has the numbers).

import { NO_WASM } from "@rodeo.build/format";
import { f64, u16 } from "./bytes.ts";
import { readPluginMatrix } from "./encode.ts";
import type { HeldMirror } from "./heldModel.ts";
import type { Model } from "./model.ts";
import { guidOf, layerTexts } from "./model.ts";
import { readValues, RECORD, recordFormat } from "./params.ts";
import { polylineClosed, type Rec } from "./records.ts";
import { wasm } from "./wasm.ts";

/**
 * The fewest nodes whose wires and networks go to the module before it is warm, or warm with its copy's tree not built
 * (after an edit): below it the module's first call, which compiles its code or builds the tree, loses to the
 * TypeScript's (14 to 18 nodes unwarmed: 1.0 to 1.3 ms against 0.8 to 1.1; 10 nodes in 18,000 records, tree dropped:
 * 1.1 against 0.6), though it wins warm (vwxMarionetteRoute.check.ts, vwxWarmRoute.check.ts).
 */
export const MODULE_MIN_NODES = 100;
/**
 * The fewest nodes whose wires and networks go to the warm module holding a built tree (the editor's warm-up: warm.ts):
 * with one node in 18,000 to 35,000 records its warm call costs 0.009 to 0.033 ms against the TypeScript's 0.003 to
 * 0.004; from 10 nodes it wins both ways (vwxWarmRoute.check.ts).
 */
export const WIRES_WARM_MIN_NODES = 10;
/** The fewest records a drawing has for marionetteNodes to go to the warm module (below it the TypeScript's first call wins). */
export const NODES_WARM_MIN_RECORDS = 4000;
/** The fewest records a drawing has for marionetteNodeAt to go to the warm module (it scans every record, as the TypeScript does). */
export const NODE_AT_WARM_MIN_RECORDS = 25000;
/** marionette.rs's operations on a held drawing */
const NODES_OP = 1160;
const NODE_AT_OP = 1161;
const WIRES_OP = 1162;
const NETWORKS_OP = 1163;

/**
 * Whether marionetteNodes (and, with `at`, marionetteNodeAt) goes to the module: only once it is warm (`warm`, its code
 * compiled by the warm-up) and holds the drawing with its Doc built (`built`, HeldMirror.built: building it in the call
 * loses), and from NODES_WARM_MIN_RECORDS records (NODE_AT_WARM_MIN_RECORDS for nodeAt). Never before it is warm: its
 * first call then compiles the code and loses on every public sample but the largest (vwxWarmRoute.check.ts).
 */
export function moduleReadsNodes(records: number, built: boolean, warm: boolean, at = false): boolean {
  const out = wasm.call(1421, [records, built, warm, at]);
  return out === NO_WASM ? moduleReadsNodesTs(records, built, warm, at) : (out as boolean);
}

/** The TypeScript body of moduleReadsNodes: the fallback (no module, or a hand-off). */
export function moduleReadsNodesTs(records: number, built: boolean, warm: boolean, at = false): boolean {
  return warm && built && records >= (at ? NODE_AT_WARM_MIN_RECORDS : NODES_WARM_MIN_RECORDS);
}

/**
 * Whether marionetteWires and marionetteNetworks go to the module once it holds the drawing: from WIRES_WARM_MIN_NODES
 * nodes once it is warm (`warm`) and its copy's tree is built (`built`, HeldMirror.built), else from MODULE_MIN_NODES.
 */
export function moduleReadsWires(nodes: number, built: boolean, warm: boolean): boolean {
  const out = wasm.call(1422, [nodes, built, warm]);
  return out === NO_WASM ? moduleReadsWiresTs(nodes, built, warm) : (out as boolean);
}

/** The TypeScript body of moduleReadsWires: the fallback (no module, or a hand-off). */
export function moduleReadsWiresTs(nodes: number, built: boolean, warm: boolean): boolean {
  return nodes >= (warm && built ? WIRES_WARM_MIN_NODES : MODULE_MIN_NODES);
}

const PLUGIN = 86;
const ARC = 6;
const POLYLINE = 21;
const LAYER = 31;
const AUX = 76;
const PORT_NAME_FORMAT = "MarionetteNode";
const WRAPPER_FORMAT = "MarionetteObject2D";
/** how close (drawing units) a wire's end must be to a port's centre */
const PORT_TOLERANCE = 0.6;
/** the arc's centre is (y, x) at these offsets in a type-6 record, in its own frame */
const ARC_CENTRE_Y = 0xb0;
const ARC_CENTRE_X = 0xb8;
/** an open polyline: vertex count, then 36-byte vertices (y then x at the start) */
const POLY_COUNT = 0x8e;
const POLY_FIRST = 0x90;
const POLY_STEP = 36;
const CSPM_TEXT = 0x56;

/** A control in a node's Object Info: its name in the script, its label, its type code and its value. */
export interface MarionetteControl {
  readonly name: string;
  readonly label: string;
  readonly type: number;
  readonly value: unknown;
}

/** A node or a wrapper (a plug-in object that holds a network in its style). */
export interface MarionetteNode {
  /** the plug-in object's GUID */
  readonly id: string;
  readonly kind: "node" | "wrapper";
  /** NodeType, e.g. "add" or "Wrapper" */
  readonly type: string;
  /** the label the user gave the node, or its type when it has none */
  readonly name: string;
  /** the layer it is on, or null (inside a symbol definition, or no layer) */
  readonly layerId: string | null;
  /** the GUID of the record that holds it: a layer, a group, or a symbol definition */
  readonly parentId: string | null;
  /** input and output port names, in the order of NodeDef_DataPorts */
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly controls: readonly MarionetteControl[];
  /** the script's text, or null when the node has none; read when first asked */
  readonly script: string | null;
}

export interface MarionettePortRef {
  readonly node: string;
  /** the port's name */
  readonly port: string;
  /** its position among the node's inputs or outputs, which tells ports of the same name apart */
  readonly index: number;
}

/** A wire from an output port to an input port. */
export interface MarionetteWire {
  readonly from: MarionettePortRef;
  readonly to: MarionettePortRef;
}

/** The nodes that sit in one container (a layer, a group or a symbol definition) and the wires between them. */
export interface MarionetteNetwork {
  /** the container's GUID */
  readonly id: string;
  /** the container's kind: "layer", "group" or "symbol-definition" */
  readonly container: string;
  /** the container's name when it has one */
  readonly name: string;
  /** the wrapper whose style holds the container, or null */
  readonly wrapperId: string | null;
  readonly nodes: readonly MarionetteNode[];
  readonly wires: readonly MarionetteWire[];
}

type Kind = MarionetteNode["kind"];

/** The name indexes of the two Marionette formats, and which kind each one is. */
function formatKinds(model: Model): Map<number, Kind> {
  const out = new Map<number, Kind>();
  for (const [index, name] of model.names) {
    if (name === PORT_NAME_FORMAT) out.set(index, "node");
    else if (name === WRAPPER_FORMAT) out.set(index, "wrapper");
  }
  return out;
}

/** Whether the drawing has either Marionette format, so may hold nodes (the editor's warm-up readies the module for such a drawing). */
export function hasMarionetteFormats(model: Model): boolean {
  return formatKinds(model).size > 0;
}

/** The parameter record of a plug-in object when it is a Marionette node's, with its kind. */
function paramOf(r: Rec, kinds: ReadonlyMap<number, Kind>): { param: Rec; kind: Kind } | null {
  for (const c of r.children) {
    if (c.type !== RECORD) continue;
    const kind = kinds.get(recordFormat(c.data));
    if (kind) return { param: c, kind };
  }
  return null;
}

function listOf(text: unknown, key: string): unknown[] {
  if (typeof text !== "string" || !text) return [];
  try {
    const list = (JSON.parse(text) as Record<string, unknown>)[key];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function layerOf(r: Rec): string | null {
  for (let p = r.parent; p; p = p.parent) if (p.type === LAYER) return guidOf(p);
  return null;
}

/** The script's text: the CSPM aux record's UTF-16 from +0x56 to its final NUL. */
function scriptOf(r: Rec): string | null {
  const aux = r.children.find((c) => c.type === AUX && c.data.length >= 0x54 && String.fromCharCode(c.data[0x50], c.data[0x51], c.data[0x52], c.data[0x53]) === "CSPM");
  if (!aux) return null;
  const d = aux.data;
  let end = CSPM_TEXT;
  while (end + 1 < d.length && (d[end] | d[end + 1]) !== 0) end += 2;
  return new TextDecoder("utf-16le").decode(d.subarray(CSPM_TEXT, end));
}

/** The plug-in object record each node was read from (model.rec does not index objects inside groups). */
const recOfNode = new WeakMap<MarionetteNode, Rec>();

function nodeOf(model: Model, r: Rec, kinds: ReadonlyMap<number, Kind>): MarionetteNode | null {
  const found = paramOf(r, kinds);
  if (!found) return null;
  const fmt = model.formatDef(recordFormat(found.param.data));
  const values = new Map<string, unknown>();
  for (const f of (fmt && readValues(found.param.data, fmt)) ?? []) values.set(f.name, f.value);
  const text = (key: string): string => {
    const v = values.get(key);
    return typeof v === "string" ? v : "";
  };
  // an entry that is not an object reads as one with no fields (a null one threw a TypeError before 2026-12-14)
  const ports = listOf(text("NodeDef_DataPorts"), "data") as ({ name?: unknown; input?: unknown } | null)[];
  const portNames = (input: boolean): string[] => ports.filter((p) => !!p?.input === input).map((p) => String(p?.name ?? ""));
  const controls = listOf(text("NodeDef_OIPControls"), "data") as ({ varName?: unknown; text?: unknown; type?: unknown; value?: unknown } | null)[];
  const type = text("NodeType");
  const label = text("NodeName");
  const parent = r.parent;
  return nodeObject(
    r,
    guidOf(r),
    found.kind,
    type,
    label || type || (found.kind === "wrapper" ? "Marionette object" : "Marionette node"),
    layerOf(r),
    parent ? guidOf(parent) : null,
    portNames(true),
    portNames(false),
    controls.map((c) => ({
      name: String(c?.varName ?? ""),
      label: String(c?.text ?? "") || String(c?.varName ?? ""),
      type: typeof c?.type === "number" ? c.type : 0,
      value: c?.value,
    })),
  );
}

/** A node as nodeOf and the module's answers make it, the same object either way: its script read from `r` when first asked. */
function nodeObject(
  r: Rec,
  id: string,
  kind: Kind,
  type: string,
  name: string,
  layerId: string | null,
  parentId: string | null,
  inputs: string[],
  outputs: string[],
  controls: MarionetteControl[],
): MarionetteNode {
  let script: string | null | undefined;
  const node: MarionetteNode = {
    id,
    kind,
    type,
    name,
    layerId,
    parentId,
    inputs,
    outputs,
    controls,
    // the script is decoded only when somebody reads it: a drawing can hold many nodes
    get script(): string | null {
      if (script === undefined) script = scriptOf(r);
      return script;
    },
  };
  recOfNode.set(node, r);
  return node;
}

/** The module's answer of marionette.rs's ops 1160 and 1161, flat (see there), made into nodes. */
type FlatNodes = [string[], Uint32Array, Uint32Array, Uint32Array, Float64Array, unknown[]];

function nodesOfFlat(flat: FlatNodes, recs: readonly Rec[]): MarionetteNode[] {
  const [strs, head, ports, ctl, types, values] = flat;
  const out: MarionetteNode[] = [];
  let p = 0;
  let c = 0;
  for (let i = 0; i < head.length; i += 10) {
    const nIn = head[i + 7];
    const nOut = head[i + 8];
    const nC = head[i + 9];
    const inputs: string[] = [];
    for (let k = 0; k < nIn; k++) inputs.push(strs[ports[p++]]);
    const outputs: string[] = [];
    for (let k = 0; k < nOut; k++) outputs.push(strs[ports[p++]]);
    const controls: MarionetteControl[] = [];
    for (let k = 0; k < nC; k++, c++) controls.push({ name: strs[ctl[2 * c]], label: strs[ctl[2 * c + 1]], type: types[c], value: values[c] });
    const layer = head[i + 5];
    const parent = head[i + 6];
    out.push(
      nodeObject(
        recs[head[i]],
        strs[head[i + 1]],
        head[i + 2] === 1 ? "wrapper" : "node",
        strs[head[i + 3]],
        strs[head[i + 4]],
        layer ? strs[layer - 1] : null,
        parent ? strs[parent - 1] : null,
        inputs,
        outputs,
        controls,
      ),
    );
  }
  return out;
}

/** The nodes' record indexes in the drawing as it is now, for the module; null when one wasn't read from these records. */
function recIndexes(model: Model, nodes: readonly MarionetteNode[]): Uint32Array | null {
  const recs = model.recs;
  const out = new Uint32Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const r = recOfNode.get(nodes[i]);
    if (!r || recs[r.index] !== r) return null;
    out[i] = r.index;
  }
  return out;
}

/** The module's wires, four numbers each (op 1162), made into wires of `nodes`. */
function wiresOfFlat(w: Uint32Array, nodes: readonly MarionetteNode[]): MarionetteWire[] {
  const out: MarionetteWire[] = [];
  for (let i = 0; i < w.length; i += 4) {
    const f = nodes[w[i]];
    const fk = w[i + 1];
    const t = nodes[w[i + 2]];
    const tk = w[i + 3];
    out.push({
      from: { node: f.id, port: f.outputs[fk] ?? `#${fk}`, index: fk },
      to: { node: t.id, port: t.inputs[tk] ?? `#${tk}`, index: tk },
    });
  }
  return out;
}

/** the nodes read from each drawing, with the records' version they were read at (Model.recsVersion) */
const listCache = new WeakMap<Model, { version: number; nodes: readonly MarionetteNode[] }>();

/**
 * Every Marionette node and wrapper in the drawing, in record order. Only plug-in objects are looked
 * at, and only their parameter records; the list is kept while the drawing's records stay the same.
 */
export function marionetteNodes(model: Model): readonly MarionetteNode[] {
  const version = model.recsVersion;
  const cached = listCache.get(model);
  if (cached && cached.version === version) return cached.nodes;
  const held = model.heldMirrorIfOpen();
  if (held && moduleReadsNodes(model.recs.length, held.built, wasm.warm(NODES_OP)) && formatKinds(model).size) {
    const out = nodesInModule(model, held);
    if (out) {
      listCache.set(model, { version, nodes: out });
      return out;
    }
  }
  return nodesHere(model);
}

/** marionetteNodes read by the module (op 1160) from its copy of the drawing; null when it hands the read back. */
function nodesInModule(model: Model, held: HeldMirror): MarionetteNode[] | null {
  const flat = held.read(NODES_OP, [held.id]);
  return flat === NO_WASM ? null : nodesOfFlat(flat as FlatNodes, model.recs);
}

/** marionetteNodeAt read by the module (op 1161); undefined when it hands the read back. */
function nodeAtInModule(model: Model, held: HeldMirror, id: string): MarionetteNode | null | undefined {
  const flat = held.read(NODE_AT_OP, [held.id, id]);
  return flat === NO_WASM ? undefined : (nodesOfFlat(flat as FlatNodes, model.recs)[0] ?? null);
}

/** marionetteNodes read here, kept as marionetteNodes keeps its list (what the module's op 1160 is checked against). */
export function nodesHere(model: Model): readonly MarionetteNode[] {
  const kinds = formatKinds(model);
  const out: MarionetteNode[] = [];
  if (kinds.size) {
    for (const r of model.recChunks) {
      if (r.type !== PLUGIN) continue;
      const node = nodeOf(model, r, kinds);
      if (node) out.push(node);
    }
  }
  listCache.set(model, { version: model.recsVersion, nodes: out });
  return out;
}

/** The Marionette node or wrapper with this GUID, or null when that object is not one. */
export function marionetteNodeAt(model: Model, id: string): MarionetteNode | null {
  const held = model.heldMirrorIfOpen();
  if (held && moduleReadsNodes(model.recs.length, held.built, wasm.warm(NODE_AT_OP), true)) {
    const node = nodeAtInModule(model, held, id);
    if (node !== undefined) return node;
  }
  return nodeAtHere(model, id);
}

/** marionetteNodeAt read here (what the module's op 1161 is checked against). */
export function nodeAtHere(model: Model, id: string): MarionetteNode | null {
  const kinds = formatKinds(model);
  if (!kinds.size) return null;
  for (const r of model.recChunks) {
    if (r.type === PLUGIN && guidOf(r) === id) return nodeOf(model, r, kinds);
  }
  return null;
}

/** The drawn records inside a node: its own groups, arcs and polylines, not those of a node nested in it. */
function drawnIn(r: Rec, out: Rec[] = []): Rec[] {
  for (const c of r.children) {
    if (c.type === PLUGIN || c.type === AUX || c.type === RECORD) continue;
    out.push(c);
    drawnIn(c, out);
  }
  return out;
}

interface Port {
  readonly node: string;
  readonly index: number;
  readonly name: string;
  /** world position */
  readonly x: number;
  readonly y: number;
}

interface NodePorts {
  readonly inputs: Port[];
  readonly outputs: Port[];
}

/** A node's port arcs as world points: inputs on its left edge, outputs on its right edge, each sorted top to bottom. */
function portsOf(model: Model, node: MarionetteNode): NodePorts {
  const r = recOfNode.get(node);
  const empty = { inputs: [], outputs: [] };
  if (!r) return empty;
  const found = paramOf(r, formatKinds(model));
  if (!found) return empty;
  const fmt = model.formatDef(recordFormat(found.param.data));
  const values = fmt ? readValues(found.param.data, fmt) : null;
  const width = Number(values?.find((f) => f.name === "NodeWidth")?.value ?? 0);
  const at = new Map<string, { x: number; y: number }>();
  for (const c of drawnIn(r)) {
    if (c.type !== ARC) continue;
    const x = f64(c.data, ARC_CENTRE_X);
    const y = f64(c.data, ARC_CENTRE_Y);
    if (x > -2 && x < width + 2) at.set(`${x.toFixed(0)},${y.toFixed(0)}`, { x, y });
  }
  const arcs = [...at.values()];
  const left = arcs.filter((a) => Math.abs(a.x) < 2).sort((a, b) => a.y - b.y);
  const right = arcs.filter((a) => Math.abs(a.x - width) < 2).sort((a, b) => a.y - b.y);
  const m = readPluginMatrix(r.data);
  const world = (a: { x: number; y: number }) => ({ x: m.a * a.x + m.c * a.y + m.e, y: m.b * a.x + m.d * a.y + m.f });
  const names = (input: boolean) => (input ? node.inputs : node.outputs);
  const port = (a: { x: number; y: number }, k: number, input: boolean): Port => {
    const w = world(a);
    return { node: node.id, index: k, name: names(input)[k] ?? `#${k}`, x: w.x, y: w.y };
  };
  return { inputs: left.map((a, k) => port(a, k, true)), outputs: right.map((a, k) => port(a, k, false)) };
}

/**
 * The wires between the given nodes: each open polyline drawn inside a node, from one of its own
 * output ports to an input port of a node, once per pair of ports (each wire is drawn twice).
 */
export function marionetteWires(model: Model, nodes: readonly MarionetteNode[] = marionetteNodes(model)): MarionetteWire[] {
  const held = model.heldMirrorIfOpen();
  const indexes = held && moduleReadsWires(nodes.length, held.built, wasm.warm(WIRES_OP)) && recIndexes(model, nodes);
  if (held && indexes) {
    const w = wiresInModule(held, indexes, nodes);
    if (w) return w;
  }
  return wiresHere(model, nodes);
}

/** marionetteWires read by the module (op 1162) for the nodes at record `indexes`; null when it hands the read back. */
function wiresInModule(held: HeldMirror, indexes: Uint32Array, nodes: readonly MarionetteNode[]): MarionetteWire[] | null {
  const w = held.read(WIRES_OP, [held.id, indexes]);
  return w === NO_WASM ? null : wiresOfFlat(w as Uint32Array, nodes);
}

/** marionetteWires read here (what the module's op 1162 is checked against). */
export function wiresHere(model: Model, nodes: readonly MarionetteNode[]): MarionetteWire[] {
  const ports = nodes.map((n) => portsOf(model, n));
  const inputs = ports.flatMap((p) => p.inputs);
  const seen = new Set<string>();
  const out: MarionetteWire[] = [];
  nodes.forEach((n, i) => {
    const r = recOfNode.get(n);
    if (!r) return;
    for (const c of drawnIn(r)) {
      if (c.type !== POLYLINE || c.data.length < POLY_FIRST || polylineClosed(c.data)) continue;
      const count = u16(c.data, POLY_COUNT);
      if (count < 2 || POLY_FIRST + POLY_STEP * count > c.data.length) continue;
      const first = { x: f64(c.data, POLY_FIRST + 8), y: f64(c.data, POLY_FIRST) };
      const lastAt = POLY_FIRST + POLY_STEP * (count - 1);
      const last = { x: f64(c.data, lastAt + 8), y: f64(c.data, lastAt) };
      const m = readPluginMatrix(r.data);
      const mapPoint = (p: { x: number; y: number }) => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });
      const start = mapPoint(first);
      const end = mapPoint(last);
      const from = ports[i].outputs.find((p) => Math.hypot(p.x - start.x, p.y - start.y) < PORT_TOLERANCE);
      if (!from) continue;
      const to = inputs.find((p) => Math.hypot(p.x - end.x, p.y - end.y) < PORT_TOLERANCE);
      if (!to) continue;
      const key = `${from.node}.${from.index}>${to.node}.${to.index}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        from: { node: from.node, port: from.name, index: from.index },
        to: { node: to.node, port: to.name, index: to.index },
      });
    }
  });
  return out;
}

/** The networks the nodes sit in, one per container, each with the wires whose source node is in it. */
export function marionetteNetworks(model: Model, nodes: readonly MarionetteNode[] = marionetteNodes(model)): MarionetteNetwork[] {
  const held = model.heldMirrorIfOpen();
  const indexes = held && moduleReadsWires(nodes.length, held.built, wasm.warm(NETWORKS_OP)) && recIndexes(model, nodes);
  if (held && indexes) {
    const out = networksInModule(held, indexes, nodes);
    if (out) return out;
  }
  return networksHere(model, nodes);
}

/** marionetteNetworks read by the module (op 1163) for the nodes at record `indexes`; null when it hands the read back. */
function networksInModule(held: HeldMirror, indexes: Uint32Array, nodes: readonly MarionetteNode[]): MarionetteNetwork[] | null {
  const flat = held.read(NETWORKS_OP, [held.id, indexes]);
  return flat === NO_WASM ? null : networksOfFlat(flat as FlatNetworks, nodes);
}

/** The module's answer of op 1163 (see marionette.rs), made into networks of `nodes`. */
type FlatNetworks = [Uint32Array, Uint32Array, Uint32Array, Uint32Array, string[]];

function networksOfFlat(flat: FlatNetworks, nodes: readonly MarionetteNode[]): MarionetteNetwork[] {
  const [w, head, members, wireIndexes, strs] = flat;
  const wires = wiresOfFlat(w, nodes);
  const out: MarionetteNetwork[] = [];
  let m = 0;
  let x = 0;
  for (let g = 0; g < head.length; g += 5) {
    const list: MarionetteNode[] = [];
    for (let k = head[g + 3]; k > 0; k--) list.push(nodes[members[m++]]);
    const own: MarionetteWire[] = [];
    for (let k = head[g + 4]; k > 0; k--) own.push(wires[wireIndexes[x++]]);
    const wrapper = head[g + 2];
    out.push({
      id: list[0].parentId ?? "",
      container: strs[head[g]],
      name: strs[head[g + 1]],
      wrapperId: wrapper ? nodes[wrapper - 1].id : null,
      nodes: list,
      wires: own,
    });
  }
  return out;
}

/** marionetteNetworks read here (what the module's op 1163 is checked against). */
export function networksHere(model: Model, nodes: readonly MarionetteNode[]): MarionetteNetwork[] {
  const wires = wiresHere(model, nodes);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = new Map<string, MarionetteNode[]>();
  for (const n of nodes) {
    const key = n.parentId ?? "";
    const list = groups.get(key);
    if (list) list.push(n);
    else groups.set(key, [n]);
  }
  const out: MarionetteNetwork[] = [];
  for (const [id, members] of groups) {
    // the container is the record each node sits in (the index of model.rec leaves out objects in groups)
    const container = recOfNode.get(members[0])?.parent ?? null;
    // the wrapper whose style holds the container: the nearest plug-in above it that is a wrapper
    let wrapperId: string | null = null;
    for (let p = container?.parent ?? null; p && !wrapperId; p = p.parent) {
      if (p.type !== PLUGIN) continue;
      const above = byId.get(guidOf(p));
      if (above?.kind === "wrapper") wrapperId = above.id;
    }
    const memberIds = new Set(members.map((m) => m.id));
    const name = !container ? "" : container.type === LAYER ? (layerTexts(container.data).name ?? "") : (model.names.get(container.nameIndex) ?? "");
    out.push({
      id,
      container: container?.typeName ?? "none",
      name,
      wrapperId,
      nodes: members,
      wires: wires.filter((w) => memberIds.has(w.from.node)),
    });
  }
  return out;
}

/** The module's answers made into objects, and the nodes' record indexes, for the checks (vwxMarionetteWasm.check.ts). */
export const marionetteFlat = { nodesOfFlat, wiresOfFlat, networksOfFlat, recIndexes };

/** The module's reads whatever the gates say, for the warm-up (warm.ts: the TypeScript around each call run once) and the checks. */
export const marionetteInModule = { nodes: nodesInModule, nodeAt: nodeAtInModule, wires: wiresInModule, networks: networksInModule };
