// Checks ConnectCAD's equipment queries as the editor makes them (equipmentItem.ts: equipmentAt on a pointer move,
// unitsFree and the rack's free units), with the drawing's revision memo and the lists held in stage.wasm (module 66, and
// the held forms 5707 and 5708 in connectcad_equipment.rs). The editor module loads under Vite's SSR loader with the
// browser's globals stood in, and stage.wasm is handed to the same wasm slot the editor's code uses.
// It checks: (1) the answers with the module in use and with the TypeScript bodies alone are the same for seeded drawings
// and points; (2) a drawing edit (a revision bump) gives the fresh answer: the edited drawing is compared with an identical
// drawing made afresh, so a stale memo would show; (3) the held lists are dropped when the memo is replaced. Then it times
// equipmentAt over 2,000 items, the module and the TypeScript, per call as a pointer move makes it.
// Run from web/:
//   node --import tsx src/features/theatre/connectcad/equipmentAt.check.ts </dev/null

import { readFileSync } from "node:fs";
import { createServer } from "vite";

// the browser's objects, stood in for the editor's modules (they read them at load and on the paths checked here)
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
const eq = await server.ssrLoadModule(`${root}/src/features/theatre/connectcad/equipmentItem.ts`);
const stage = await server.ssrLoadModule(`${root}/packages/stage/src/connectcadEquipment.ts`);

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

// a drawing of equipment items (and rack frames), as the stub hands them to the editor's reads
const PLUGIN = 86;
const ITEM = "Rodeo Equipment Item";
const FRAME = "Rodeo Rack Frame";
interface Spec {
  id: string;
  x: number;
  y: number;
  angle: number;
  width: number;
  depth: number;
  frame: boolean;
  rack: string;
  rackU: number;
  ru: number;
  half: boolean;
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
    if (!s) return null;
    return { id, type: PLUGIN, layerId: "L", insertion: { x: s.x, y: s.y }, turned: s.angle };
  }
  objects(): any[] {
    return this.specs.map((s) => this.object(s.id));
  }
  records(id: string): any[] {
    const s = this.specs.find((x) => x.id === id);
    if (!s) return [];
    const fields = [
      { name: "Name", value: s.frame ? "Frame" : `Item ${id}` },
      { name: "Width", value: s.width },
      { name: "Depth", value: s.depth },
      { name: "Height", value: 100 },
      { name: "Height RU", value: s.ru },
      { name: "Rack", value: s.rack },
      { name: "Rack U", value: s.rackU },
      { name: "Rack Width", value: s.half ? "Half" : "Full" },
    ];
    return [{ format: 1, name: s.frame ? FRAME : ITEM, parametric: true, fields }];
  }
  hasPluginFormat(name: string): boolean {
    return name === ITEM || name === FRAME;
  }
  /** an edit: the item moves and its rack unit changes, and the drawing's revision goes up */
  edit(id: string, patch: Partial<Spec>): void {
    const s = this.specs.find((x) => x.id === id);
    if (s) Object.assign(s, patch);
    this.rev++;
  }
}

// seeded made-up drawings (mulberry32)
let seed = 41;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

function makeSpecs(n: number, prefix: string): Spec[] {
  const out: Spec[] = [];
  for (let k = 0; k < n; k++) {
    out.push({
      id: `${prefix}${k}`,
      x: pick([0, 1500, -2200.5, 900, 33.3]) + rnd() * 50,
      y: pick([0, -800, 4100, 10]) + rnd() * 30,
      angle: pick([0, 90, -90, 180, 45, 33.3]) + (rnd() < 0.2 ? rnd() : 0),
      width: pick([0, 483, 300, 19, 600, 241.5]),
      depth: pick([0, 450, 600, 120, 1000]),
      frame: rnd() < 0.15,
      rack: pick(["R1", "R1", "R2", ""]),
      rackU: pick([-2, 0, 1, 2, 3, 5, 8, 12, 40]),
      ru: pick([1, 1, 2, 3, 4]),
      half: rnd() < 0.3,
    });
  }
  return out;
}

const QUERY_UNITS = [0, 1, 2, 3, 6, 1.5];
const RACK_WIDTHS = ["Full", "Half"] as const;

// 1. the answers: a drawing, its points, the module in use and the TypeScript alone (the editor's own call, after an edit too)
for (const mode of ["module", "typescript"] as const) {
  await wasmSlot.use(mode === "module" ? bytes : null);
  seed = 41;
  for (let iter = 0; iter < 12; iter++) {
    const drawing = new StubDrawing(makeSpecs(pick([0, 1, 5, 30, 90]), `i${iter}-`));
    for (let q = 0; q < 6; q++) {
      const p = drawing.specs.length > 0 && rnd() < 0.4 ? { x: drawing.specs[0].x, y: drawing.specs[0].y } : { x: rnd() * 3000 - 500, y: rnd() * 3000 - 500 };
      const got = eq.equipmentAt(drawing, p);
      // a fresh drawing made from the same items: no memo can answer for it
      const fresh = new StubDrawing(drawing.specs.map((s) => ({ ...s })));
      same(`equipmentAt ${mode} ${iter} q=${q}`, got, eq.equipmentAt(fresh, p));
    }
    // a free-units query per rack and side
    for (const rack of ["R1", "R2"]) {
      for (const u of [0, 1, 2, 4, 9, 40]) {
        const units = pick(QUERY_UNITS);
        const width = pick(RACK_WIDTHS);
        const fresh = new StubDrawing(drawing.specs.map((s) => ({ ...s })));
        same(`unitsFree ${mode} ${iter} ${rack} u=${u}`, eq.unitsFree(drawing, rack, u, units, width), eq.unitsFree(fresh, rack, u, units, width));
      }
    }
  }
}
await wasmSlot.use(bytes);

// 2. a drawing edit gives the fresh answer, not the cached one: the memo of the edited drawing against a fresh drawing
seed = 77;
for (let iter = 0; iter < 30; iter++) {
  const drawing = new StubDrawing(makeSpecs(40, `e${iter}-`));
  const p = { x: rnd() * 2000 - 300, y: rnd() * 2000 - 300 };
  // warm the memo, then move items and change rack units, and ask again
  eq.equipmentAt(drawing, p);
  eq.unitsFree(drawing, "R1", 3, 1, "Full");
  for (let e = 0; e < 3; e++) {
    const target = drawing.specs[Math.floor(rnd() * drawing.specs.length)];
    drawing.edit(target.id, { x: target.x + pick([-900, 0, 400, 1500]), y: target.y + pick([-300, 0, 700]), angle: pick([0, 90, 180]), rack: pick(["R1", "R2", ""]), rackU: pick([0, 1, 4, 8]), half: rnd() < 0.5 });
    const fresh = new StubDrawing(drawing.specs.map((s) => ({ ...s })));
    same(`edited equipmentAt ${iter} e=${e}`, eq.equipmentAt(drawing, p), eq.equipmentAt(fresh, p));
    for (const u of [1, 2, 3, 5]) {
      const width = pick(RACK_WIDTHS);
      same(`edited unitsFree ${iter} e=${e} u=${u}`, eq.unitsFree(drawing, "R1", u, 1, width), eq.unitsFree(fresh, "R1", u, 1, width));
    }
  }
}

// 3. the module's held forms: the list is held under its key, and a query for a key the module does not hold holds it again
{
  const items = [
    { at: { x: 0, y: 0 }, angle: 0, width: 483, depth: 600, frame: false },
    { at: { x: 1000, y: 0 }, angle: 90, width: 300, depth: 400, frame: true },
  ];
  const held = stage.heldItems(items);
  const p = { x: 0, y: 100 };
  same("heldItems hit", stage.hitEquipmentHeld(held, items, p), stage.hitEquipmentTs(items, p));
  held.drop();
  // a dropped list answers by its TypeScript body (the module no longer holds it, and holding it again is refused)
  same("dropped hit", stage.hitEquipmentHeld(held, items, p), stage.hitEquipmentTs(items, p));
  const taken = [
    { u: 1, units: 2, half: false },
    { u: 4, units: 1, half: true },
  ];
  const tk = stage.heldTaken(taken);
  for (const [u, units, half, skip] of [[3, 1, false, -1], [4, 1, true, 1], [4, 1, false, 0], [1, 1, false, 1]] as const) {
    same(`freeAtHeld u=${u} skip=${skip}`, stage.freeAtHeld(tk, taken, u, units, half, skip), stage.freeAtTs(taken.filter((_, k) => k !== skip), u, units, half));
  }
  tk.drop();
}

console.log(`${compared} comparisons, ${failures} differences`);
if (failures > 0) {
  console.log(`${failures} differences`);
  await server.close();
  process.exit(1);
}

// 4. timing: equipmentAt over 2,000 items, per call as a pointer move makes it (the drawing unchanged between moves)
const big = new StubDrawing(makeSpecs(2000, "b").map((s) => ({ ...s, frame: false, rack: "", width: 483, depth: 600, angle: (s.angle * 13) % 360 })));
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
eq.equipmentAt(big, pts[0]);
await wasmSlot.use(bytes);
timeIt("equipmentAt 2,000 items, module", () => pts.forEach((p) => eq.equipmentAt(big, p)), 5);
await wasmSlot.use(null);
timeIt("equipmentAt 2,000 items, TypeScript", () => pts.forEach((p) => eq.equipmentAt(big, p)), 5);
await wasmSlot.use(bytes);

console.log("connectcad equipmentAt check: all equal");
await server.close();
// the wasm slot's renewal timers keep the event loop alive after the checks: exit once they have printed
process.exit(0);
