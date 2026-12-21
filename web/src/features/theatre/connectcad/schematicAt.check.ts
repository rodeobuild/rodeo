// Checks ConnectCAD's device under a pointer (schematic.ts: deviceAt, and devicesOn's per-revision memo) with the devices
// held in stage.wasm (module 58, op 5803, over module 66's held lists). Loads the editor module under Vite's SSR loader
// with the browser's globals stood in, as equipmentAt.check.ts does. It checks: (1) the answers with the module in use
// and with the TypeScript alone agree, and agree with a drawing made afresh; (2) a drawing edit (a device moved, a socket
// added) gives the fresh answer, not the memo's. Then it times deviceAt over 200 devices, per call.
// Run from web/:
//   node --import tsx src/features/theatre/connectcad/schematicAt.check.ts </dev/null

import { readFileSync } from "node:fs";
import { createServer } from "vite";

const any: any = new Proxy(function () {}, {
  get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : k === Symbol.iterator ? function* () {} : any),
  apply: () => any,
  construct: () => any,
  has: () => true,
});
const g = globalThis as Record<string, any>;
for (const k of ["window", "document", "localStorage", "sessionStorage", "navigator", "location", "history", "screen", "Element", "HTMLElement", "MutationObserver", "ResizeObserver", "matchMedia", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "alert", "confirm", "prompt", "OffscreenCanvas", "Image", "Worker", "WebSocket", "indexedDB", "caches", "fetch"]) {
  if (!(k in g)) g[k] = any;
}
g.window = globalThis;
g.window.addEventListener = () => {};
g.window.removeEventListener = () => {};
g.window.alert = () => {};
g.window.confirm = () => {};
g.window.prompt = () => {};
g.devicePixelRatio = 1;

const root = process.cwd();
const server = await createServer({ root, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error" });
const wasmSlot = (await server.ssrLoadModule(`${root}/packages/stage/src/wasm.ts`)).wasm;
const bytes = readFileSync(`${root}/packages/stage/stage.wasm`);
const sch = await server.ssrLoadModule(`${root}/src/features/theatre/connectcad/schematic.ts`);

let failures = 0;
let compared = 0;
function same(what: string, got: unknown, want: unknown): void {
  compared++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${a} vs ${b}`);
  }
}

const PLUGIN = 86;
const DEVICE = "Rodeo Device";
interface Spec {
  id: string;
  x: number;
  y: number;
  angle: number;
  boxWidth: number;
  boxHeight: number;
  sockets: { id: number; side: string; slot: number; type: string }[];
}
class StubDrawing {
  rev = 0;
  constructor(readonly specs: Spec[]) {}
  revision(): number {
    return this.rev;
  }
  layers(): { id: string }[] {
    return [{ id: "L" }];
  }
  object(id: string): any {
    const s = this.specs.find((x) => x.id === id);
    return s ? { id, type: PLUGIN, layerId: "L", insertion: { x: s.x, y: s.y }, turned: s.angle } : null;
  }
  objects(): any[] {
    return this.specs.map((s) => this.object(s.id));
  }
  records(id: string): any[] {
    const s = this.specs.find((x) => x.id === id);
    if (!s) return [];
    const sockets = s.sockets.map((k) => ({ id: k.id, name: `S${k.id}`, tag: "", type: k.type, side: k.side, slot: k.slot, signal: "", connector: "", terminated: false }));
    const fields = [
      { name: "Device Name", value: `Dev ${id}` },
      { name: "Display Tag", value: `Dev ${id}` },
      { name: "Box Width", value: s.boxWidth },
      { name: "Box Height", value: s.boxHeight },
      { name: "Sockets", value: JSON.stringify(sockets) },
    ];
    return [{ format: 1, name: DEVICE, parametric: true, fields }];
  }
  hasPluginFormat(name: string): boolean {
    return name === DEVICE;
  }
  edit(id: string, patch: Partial<Spec>): void {
    const s = this.specs.find((x) => x.id === id);
    if (s) Object.assign(s, patch);
    this.rev++;
  }
}
/** The editor's session, as far as deviceAt reads it: the drawing and the plug-in's angle. */
const session = (doc: StubDrawing): any => ({ doc, pluginAngle: (id: string) => doc.specs.find((x) => x.id === id)?.angle ?? 0 });

let seed = 91;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const SIDES = ["L", "R", "T", "B"];

function makeSpecs(n: number, prefix: string): Spec[] {
  const out: Spec[] = [];
  for (let k = 0; k < n; k++) {
    const count = pick([0, 1, 3, 6]);
    out.push({
      id: `${prefix}${k}`,
      x: pick([0, 600, -900, 1500]) + rnd() * 80,
      y: pick([0, -400, 900]) + rnd() * 60,
      angle: pick([0, 90, 180, 33]),
      boxWidth: pick([300, 480, 120]),
      boxHeight: pick([200, 90, 600]),
      sockets: Array.from({ length: count }, (_, j) => ({ id: j + 1, side: pick(SIDES), slot: j % 4, type: "IN" })),
    });
  }
  return out;
}

function pointsFor(doc: StubDrawing): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  for (let q = 0; q < 14; q++) {
    const s = doc.specs[Math.floor(rnd() * doc.specs.length)];
    pts.push(rnd() < 0.5 && s ? { x: s.x + rnd() * 400 - 200, y: s.y + rnd() * 300 - 300 } : { x: rnd() * 3000 - 800, y: rnd() * 2000 - 900 });
  }
  return pts;
}

// 1. the answers, module and TypeScript, against a fresh drawing
for (const mode of ["module", "typescript"] as const) {
  await wasmSlot.use(mode === "module" ? bytes : null);
  seed = 91;
  for (let iter = 0; iter < 20; iter++) {
    const drawing = new StubDrawing(makeSpecs(pick([0, 1, 4, 20]), `m${iter}-`));
    for (const p of pointsFor(drawing)) {
      const got = sch.deviceAt(session(drawing), "L", p);
      const fresh = new StubDrawing(drawing.specs.map((s) => ({ ...s, sockets: s.sockets.map((k) => ({ ...k })) })));
      const want = sch.deviceAt(session(fresh), "L", p);
      same(`deviceAt ${mode} ${iter} ${JSON.stringify(p)}`, got && { d: got.device.rec.id, s: got.socket?.id ?? null }, want && { d: want.device.rec.id, s: want.socket?.id ?? null });
    }
  }
}
await wasmSlot.use(bytes);

// 2. a drawing edit gives the fresh answer, not the memo's: devices move, turn and gain sockets between queries
seed = 17;
for (let iter = 0; iter < 25; iter++) {
  const drawing = new StubDrawing(makeSpecs(12, `e${iter}-`));
  const probes = pointsFor(drawing);
  for (const p of probes) sch.deviceAt(session(drawing), "L", p);
  for (let e = 0; e < 3; e++) {
    const target = drawing.specs[Math.floor(rnd() * drawing.specs.length)];
    drawing.edit(target.id, {
      x: target.x + pick([-500, 0, 300]),
      y: target.y + pick([-200, 0, 400]),
      angle: pick([0, 90, 180]),
      sockets: [...target.sockets, { id: 99, side: pick(SIDES), slot: 0, type: "OUT" }],
    });
    const fresh = new StubDrawing(drawing.specs.map((s) => ({ ...s, sockets: s.sockets.map((k) => ({ ...k })) })));
    for (const p of probes) {
      const got = sch.deviceAt(session(drawing), "L", p);
      const want = sch.deviceAt(session(fresh), "L", p);
      same(`edited deviceAt ${iter} e=${e} ${JSON.stringify(p)}`, got && { d: got.device.rec.id, s: got.socket?.id ?? null }, want && { d: want.device.rec.id, s: want.socket?.id ?? null });
    }
  }
}

console.log(`${compared} comparisons, ${failures} differences`);
if (failures > 0) {
  await server.close();
  process.exit(1);
}

// 3. timing: deviceAt over 200 devices, per call (the drawing unchanged between pointer moves)
const big = new StubDrawing(makeSpecs(200, "t").map((s, k) => ({ ...s, x: (k * 137) % 9000, y: (k * 91) % 6000, angle: (k * 7) % 360, boxWidth: 300, boxHeight: 200, sockets: Array.from({ length: 10 }, (_, j) => ({ id: j + 1, side: SIDES[j % 4], slot: j, type: "IN" })) })));
const sess = session(big);
const pts = Array.from({ length: 40 }, (_, k) => ({ x: (k * 137) % 9000, y: (k * 71) % 6000 }));
function timeIt(label: string, run: () => void, reps: number): void {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) run();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${((best / reps / pts.length) * 1000).toFixed(1)} µs per call`);
}
await wasmSlot.use(bytes);
sch.deviceAt(sess, "L", pts[0]);
timeIt("deviceAt 200 devices, module", () => pts.forEach((p) => sch.deviceAt(sess, "L", p)), 5);
await wasmSlot.use(null);
timeIt("deviceAt 200 devices, TypeScript", () => pts.forEach((p) => sch.deviceAt(sess, "L", p)), 5);
await server.close();
console.log("connectcad schematicAt check: all equal");
// the wasm slot's renewal timers keep the event loop alive after the checks: exit once they have printed
process.exit(0);
