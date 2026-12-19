// Checks stage.wasm (the Rust in ../rust, module 11: panel_layout.rs, ops 1101 to 1106) against panelLayoutShapes.ts's *Ts
// bodies: buildPanel, appendConnectors, arrayAlong, arrayGrid, layoutBox and panelMarks give the same answer to the bit and in
// the same key order, on seeded made-up layouts: rack-mount panels of 1 to 12 units (a 10 in or a 19 in opening), custom
// plates of 1 to 900 mm with and without corner holes, no graphics (an unbounded panel); rows of 0 to 40 connectors of every
// arrangement, names from each footprint family and some no family knows (empty and unicode among them), prefixes empty,
// short, long and unicode; writing from 0 to 20 mm. An infinite row count never finishes, so it is passed over in both
// bodies (the module hands it to the TypeScript, which skips it: the check counts that). An array of more than a million
// points is refused in both (the one point at its start); the check gives such a case. Then times the TypeScript against
// the module for a typical layout. Run from web/:
//   npx tsx packages/stage/src/panelLayoutWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  appendConnectors,
  appendConnectorsTs,
  appendWire,
  arrayAlong,
  arrayAlongTs,
  arrayGrid,
  arrayGridTs,
  buildPanel,
  buildPanelTs,
  buildPanelWire,
  layoutBox,
  layoutBoxTs,
  layoutBoxWire,
  panelMarks,
  panelMarksTs,
  panelMarksWire,
  panelSize,
  type Arrangement,
  type BuilderRow,
  type PanelConnector,
  type PanelSpec,
} from "./panelLayoutShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty = { build: 0, append: 0, along: 0, grid: 0, box: 0, marks: 0 };
let refusedMany = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(op: number, input: unknown[]): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const r = prng(1101);
const LETTERS = "abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ-/.0123456789";
const UNICODE = ["Küche", "室内", "🏠", "Åhus"];
const NAMES = [
  "Speakon", "Powercon", "XLR", "Neutrik XLR", "HDMI", "USB-C", "DisplayPort", "VGA", "DB25", "EtherCON", "RJ45 Cat6",
  "BNC", "SDI", "LC duplex", "Phoenix terminal", "TRS jack", "Mystery plug", "", "Ünïcode plug 室", "Other 4",
];
const ARRANGES: Arrangement[] = ["Horizontal", "Vertical", "Square"];

function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}
function text(max: number): string {
  const n = Math.floor(r() * (max + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += r() < 0.05 ? UNICODE[Math.floor(r() * UNICODE.length)]! : LETTERS[Math.floor(r() * LETTERS.length)]!;
  return s;
}
function spec(): PanelSpec {
  const pick = r();
  if (pick < 0.45) {
    return { type: "Rack-mount", ru: 1 + Math.floor(r() * 12), opening: r() < 0.7 ? "19 in" : "10 in", width: 0, height: 0, holes: false };
  }
  if (pick < 0.9) {
    return { type: "Custom", ru: 1, opening: "19 in", width: num(1, 900), height: num(1, 900), holes: r() < 0.5 };
  }
  return { type: "No Graphics", ru: 1, opening: "19 in", width: 0, height: 0, holes: false };
}
function row(): BuilderRow {
  const name = NAMES[Math.floor(r() * NAMES.length)]!;
  const prefix = r() < 0.4 ? "" : r() < 0.1 ? text(60) : r() < 0.1 ? UNICODE[Math.floor(r() * UNICODE.length)]! : text(4);
  const qty = r() < 0.05 ? 0 : r() < 0.03 ? Infinity : Math.floor(r() * 41);
  return { qty, connector: name, prefix, arrange: ARRANGES[Math.floor(r() * 3)]! };
}
function connector(): PanelConnector {
  return {
    x: num(-300, 800),
    y: num(-900, 300),
    tag: text(6),
    socket: r() < 0.5 ? "" : text(8),
    connector: NAMES[Math.floor(r() * NAMES.length)]!,
  };
}

// buildPanel: rows of connectors, from none to 40 each, on a rack-mount, custom or unbounded panel
for (let i = 0; i < 500; i++) {
  const s = spec();
  const rows: BuilderRow[] = Array.from({ length: r() < 0.1 ? 0 : Math.floor(r() * 6) }, () => row());
  const writing = r() < 0.2 ? 0 : num(0, 20);
  cases++;
  // an infinite row count is handed to the TypeScript (the module reads only finite numbers), which passes the row over
  const infinite = rows.some((x) => x.qty === Infinity);
  check(handedBy(1101, buildPanelWire(rows, s, writing)) === infinite, `buildPanel ${i}: handed to TypeScript ${infinite ? "not" : "unexpectedly"}`);
  const got = buildPanel(rows, s, writing);
  const want = buildPanelTs(rows, s, writing);
  if (!infinite && want.connectors.length > 0) nonEmpty.build++;
  check(same(got, want), `buildPanel ${i} (${rows.length} rows, ${s.type}, writing ${writing}): module and TypeScript differ`);
}

// appendConnectors: connectors added after a layout's last, from none to 12 in the layout and 0 to 8 added
for (let i = 0; i < 400; i++) {
  const s = spec();
  const existing: PanelConnector[] = Array.from({ length: r() < 0.3 ? 0 : Math.floor(r() * 13) }, () => connector());
  const add = Array.from({ length: Math.floor(r() * 9) }, () => {
    const c = connector();
    return { tag: c.tag, socket: c.socket, connector: c.connector };
  });
  const writing = num(0, 20);
  cases++;
  check(!handedBy(1102, appendWire(existing, add, s, writing)), `appendConnectors ${i}: handed to TypeScript`);
  const got = appendConnectors(existing, add, s, writing);
  const want = appendConnectorsTs(existing, add, s, writing);
  if (add.length > 0) nonEmpty.append++;
  check(same(got, want), `appendConnectors ${i} (${existing.length} in layout, ${add.length} added): module and TypeScript differ`);
}

// arrayAlong and arrayGrid: from a point toward another, spacings from zero (or below) to 500, points on the same line or not
function pt(): Pt {
  return { x: num(-2000, 2000), y: num(-2000, 2000) };
}
for (let i = 0; i < 400; i++) {
  const a = r() < 0.1 ? { x: 0, y: 0 } : pt();
  const b = r() < 0.1 ? { ...a } : r() < 0.1 ? { x: a.x, y: a.y + num(-900, 900) } : pt();
  const spacing = r() < 0.1 ? 0 : r() < 0.05 ? -5 : num(1, 500);
  cases++;
  check(!handedBy(1103, [a.x, a.y, b.x, b.y, spacing]) && !handedBy(1104, [a.x, a.y, b.x, b.y, spacing]), `arrayAlong/arrayGrid ${i}: handed to TypeScript`);
  const got = arrayAlong(a, b, spacing);
  const want = arrayAlongTs(a, b, spacing);
  if (want.length > 1) nonEmpty.along++;
  check(same(got, want), `arrayAlong ${i} (spacing ${spacing}): module and TypeScript differ`);
  const gridGot = arrayGrid(a, b, spacing);
  const gridWant = arrayGridTs(a, b, spacing);
  if (gridWant.length > 1) nonEmpty.grid++;
  check(same(gridGot, gridWant), `arrayGrid ${i} (spacing ${spacing}): module and TypeScript differ`);
}
// the refusal: an array of more than a million points is the one point at its start, in both bodies
{
  cases++;
  const a = { x: 3, y: 4 };
  const b = { x: 1000, y: 0 };
  const got = arrayAlong(a, b, 0.0001);
  const want = arrayAlongTs(a, b, 0.0001);
  check(same(got, want) && want.length === 1, `arrayAlong over a million points is refused in both (${want.length} point)`);
  refusedMany++;
  const gg = arrayGrid({ x: 0, y: 0 }, { x: 1000, y: 1000 }, 0.01);
  const gw = arrayGridTs({ x: 0, y: 0 }, { x: 1000, y: 1000 }, 0.01);
  check(same(gg, gw) && gw.length === 1, `arrayGrid over a million points is refused in both (${gw.length} point)`);
  refusedMany++;
}

// layoutBox over connectors (the panel's own box comes from its size, in TypeScript): none to 12 connectors
for (let i = 0; i < 300; i++) {
  const s: PanelSpec = { type: "No Graphics", ru: 1, opening: "19 in", width: 0, height: 0, holes: false };
  const cs: PanelConnector[] = Array.from({ length: Math.floor(r() * 13) }, () => connector());
  const writing = num(0, 20);
  cases++;
  check(!handedBy(1105, layoutBoxWire(cs, writing)), `layoutBox ${i}: handed to TypeScript`);
  const got = layoutBox(s, cs, writing);
  const want = layoutBoxTs(s, cs, writing);
  if (want !== null) nonEmpty.box++;
  check(same(got, want), `layoutBox ${i} (${cs.length} connectors): module and TypeScript differ`);
}

// panelMarks: rack-mount panels of 1 to 48 units, custom plates with and without holes, no graphics
for (let i = 0; i < 300; i++) {
  const s = spec();
  cases++;
  if (panelSize(s)) check(!handedBy(1106, panelMarksWire(s)), `panelMarks ${i}: handed to TypeScript`);
  const got = panelMarks(s);
  const want = panelMarksTs(s);
  if (want.length > 0) nonEmpty.marks++;
  check(same(got, want), `panelMarks ${i} (${s.type}, ${s.ru} RU, holes ${s.holes}): module and TypeScript differ`);
}

// timing: the TypeScript bodies against the module (through the routed wrappers) for a typical layout
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const rackSpec: PanelSpec = { type: "Rack-mount", ru: 2, opening: "19 in", width: 0, height: 0, holes: false };
const typicalRows: BuilderRow[] = [
  { qty: 12, connector: "XLR", prefix: "In", arrange: "Horizontal" },
  { qty: 8, connector: "Speakon", prefix: "Out", arrange: "Square" },
  { qty: 4, connector: "BNC", prefix: "", arrange: "Vertical" },
];
const typicalConnectors: PanelConnector[] = Array.from({ length: 12 }, (_, k) => ({ x: k * 30, y: -40, tag: `T${k}`, socket: "", connector: "XLR" }));
const buildTs = time(() => buildPanelTs(typicalRows, rackSpec, 6), 2000);
const buildWasm = time(() => buildPanel(typicalRows, rackSpec, 6), 2000);
const alongTs = time(() => arrayAlongTs({ x: 0, y: 0 }, { x: 2000, y: 0 }, 50), 2000);
const alongWasm = time(() => arrayAlong({ x: 0, y: 0 }, { x: 2000, y: 0 }, 50), 2000);
// a layout with no panel: its box is the connectors' (a panel's box is its size, which takes no loop)
const noGraphics: PanelSpec = { type: "No Graphics", ru: 1, opening: "19 in", width: 0, height: 0, holes: false };
const boxTs = time(() => layoutBoxTs(noGraphics, typicalConnectors, 6), 2000);
const boxWasm = time(() => layoutBox(noGraphics, typicalConnectors, 6), 2000);

console.log(
  `panelLayout: cases ${cases}, non-empty buildPanel ${nonEmpty.build}, appendConnectors ${nonEmpty.append}, arrayAlong ${nonEmpty.along}, arrayGrid ${nonEmpty.grid}, layoutBox ${nonEmpty.box}, panelMarks ${nonEmpty.marks}, refused (over a million) ${refusedMany}, failures ${failures}`,
);
console.log(`timing (ms per call): buildPanel 3 rows TypeScript ${buildTs.toFixed(5)}, module ${buildWasm.toFixed(5)}`);
console.log(`timing (ms per call): arrayAlong 40 points TypeScript ${alongTs.toFixed(5)}, module ${alongWasm.toFixed(5)}`);
console.log(`timing (ms per call): layoutBox 12 connectors TypeScript ${boxTs.toFixed(5)}, module ${boxWasm.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("panelLayout: all checks passed");
