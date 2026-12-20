// Checks the schematic's drawn circuit shapes (schematic.ts's drawCircuit now calls the stage package's circuitDrawn) against
// main's own drawn batch, frozen as circuitDrawnMain.ref.ts from main 8a81afc33, to the bit: the shapes, their looks in
// drawing order (main's colours as hex, its drawing attributes left out) and the path, corners and nodes for the texts. The
// made-up schematics are the ones circuitRedraw.check.ts draws (devices, circuits crossing, hopping, bus nodes, moved
// circuits, every display, numbers and cables), each circuit also given made-up number and cable texts, arrow names and a
// height. The module is run for each (the package step takes the redraw from stage.wasm, op 1517). Run from web/:
//   npx tsx src/features/theatre/connectcad/circuitDrawn.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "@rodeo.build/stage/wasm";
import { circuitDrawn, type CircuitDrawInput } from "@rodeo.build/stage/circuitDrawn";
import type { CircuitRedrawInput } from "@rodeo.build/stage/circuitRedraw";
import { NUMBER_DISPLAYS, slotEnd, type Bounds, type End, type NumberDisplay, type Side } from "@rodeo.build/stage/ccadShapes";
import type { Pt } from "@rodeo.build/vwx";
import { mainRedraw, type MainCircuit } from "./circuitRedrawMain.ref.ts";
import { mainDrawn } from "./circuitDrawnMain.ref.ts";

let failures = 0;
let cases = 0;
const seen = { circuits: 0, arrows: 0, runs: 0, numbered: 0, cabled: 0, warnings: 0, dots: 0, shapes: 0 };
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await wasm.use(readFileSync(new URL("../../../../packages/stage/stage.wasm", import.meta.url)));
check(wasm.inUse(), "stage.wasm is in use");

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

/** Equal to the bit, key by key in order (Object.is for numbers). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const PITCHES = [5, 2.5, 10];
const ANGLES = [0, 90, 180, 270, -90, 45, 30.5, -0, 135];
const SIDES: Side[] = ["L", "R", "T", "B"];
const DISPLAYS = [...NUMBER_DISPLAYS, "Bogus"];
const NUMBERS = ["", "  ", "12", "V-004"];

interface Device {
  readonly at: Pt;
  readonly angle: number;
  readonly width: number;
  readonly height: number;
  readonly sockets: readonly { readonly side: Side; readonly slot: number }[];
}

/** A made-up schematic: devices and circuits, every circuit's stored corners, nodes and last run in its own frame. */
function schematic(seed: number) {
  const rnd = prng(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
  const pitch = pick(PITCHES);
  const rot = (p: Pt, deg: number): Pt => {
    const t = (deg * Math.PI) / 180;
    return { x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) };
  };
  const devices: Device[] = Array.from({ length: 3 + Math.floor(rnd() * 4) }, () => ({
    at: { x: between(-300, 300), y: between(-300, 300) },
    angle: pick(ANGLES),
    width: pick([4, 8, 12]) * pitch,
    height: pick([3, 6, 9]) * pitch,
    sockets: Array.from({ length: 2 + Math.floor(rnd() * 4) }, () => ({ side: pick(SIDES), slot: Math.floor(rnd() * 4) })),
  }));
  const layers = [0, 0, 0, 1];
  const world = (d: Device, p: Pt): Pt => {
    const q = rot(p, d.angle);
    return { x: d.at.x + q.x, y: d.at.y + q.y };
  };
  const bounds = (d: Device): Bounds => {
    const c = [world(d, { x: 0, y: -d.height }), world(d, { x: d.width, y: -d.height }), world(d, { x: d.width, y: 0 }), world(d, { x: 0, y: 0 })];
    return { lo: { x: Math.min(...c.map((p) => p.x)), y: Math.min(...c.map((p) => p.y)) }, hi: { x: Math.max(...c.map((p) => p.x)), y: Math.max(...c.map((p) => p.y)) } };
  };
  const endOf = (d: Device, k: { side: Side; slot: number }): End => {
    const e = slotEnd({ width: d.width, height: d.height }, k.side, k.slot, pitch);
    return { tip: world(d, e.tip), out: rot(e.out, d.angle) };
  };
  const circuits = Array.from({ length: 6 + Math.floor(rnd() * 9) }, () => {
    const a = Math.floor(rnd() * devices.length);
    const b = rnd() < 0.15 ? a : Math.floor(rnd() * devices.length);
    const ka = Math.floor(rnd() * devices[a]!.sockets.length);
    const kb = Math.floor(rnd() * devices[b]!.sockets.length);
    const at = { x: between(-300, 300), y: between(-300, 300) };
    const angle = pick(ANGLES);
    const local = (n: number, spread: number): Pt[] => Array.from({ length: n }, () => ({ x: between(-spread, spread), y: between(-spread, spread) }));
    const toWorld = (ps: readonly Pt[]): Pt[] =>
      ps.map((p) => {
        const q = rot(p, angle);
        return { x: at.x + q.x, y: at.y + q.y };
      });
    const bus = rnd() < 0.25;
    return {
      arrow: rnd() < 0.15,
      layer: pick(layers),
      at,
      angle,
      moved: rnd() < 0.3 ? { x: between(-20, 20), y: between(-20, 20) } : null,
      sourceOff: rnd() < 0.08,
      destOff: rnd() < 0.08,
      a,
      b,
      ka,
      kb,
      displayText: pick(DISPLAYS),
      numberText: pick(NUMBERS),
      cableText: pick(["", " ", "C1"]),
      corners: toWorld(local(Math.floor(rnd() * 4), 80)),
      nodes: toWorld(bus ? local(1 + Math.floor(rnd() * 2), 40) : []),
      lastLocal: rnd() < 0.5 ? local(2 + Math.floor(rnd() * 4), 120) : [],
      hopCount: rnd() < 0.4 ? 1 + Math.floor(rnd() * 2) : 0,
      hopPick: [rnd(), rnd()],
      hopRadius: [pitch * between(0.2, 1.5), pitch * between(0.2, 1.5)],
      hopDown: [rnd() < 0.5, rnd() < 0.5],
      toWorld,
    };
  });
  return { pitch, devices, circuits, endOf, bounds };
}

const TEXT_NUMBERS = ["R1", "SDI-12", "x".repeat(40), "line\rtwo"];
const TEXT_CABLES = ["C1", "MAIN FEED LOOM 4 CORE 16 AWG SCREENED"];
const NAMES = ["", "DMX1-A", "AMP 2 OUT", "PSU-3"];
const INKS = ["#2a6df4", "#1f2328", "#f2c94c", "#c0392b"];
const HEIGHTS = [1.5, 2, 5];

/** Runs the seeded schematic's circuits: main's drawn batch and the package step, both circuit by circuit. */
function runSeed(seed: number): void {
  const { pitch, devices, circuits, endOf, bounds } = schematic(seed);
  const storedRun = (c: (typeof circuits)[number]): Pt[] => c.lastLocal.map((p) => {
    const t = (c.angle * Math.PI) / 180;
    return { x: c.at.x + (p.x * Math.cos(t) - p.y * Math.sin(t)), y: c.at.y + (p.x * Math.sin(t) + p.y * Math.cos(t)) };
  });
  for (const [i, c] of circuits.entries()) {
    cases++;
    seen.circuits++;
    const pick = <T,>(list: readonly T[]): T => list[(seed * 31 + i * 7) % list.length]!;
    const da = devices[c.a]!;
    const db = devices[c.b]!;
    const source = c.sourceOff ? null : endOf(da, da.sockets[c.ka]!);
    const destination = c.destOff ? null : endOf(db, db.sockets[c.kb]!);
    const boxes = source && destination && !c.arrow ? ([bounds(da), bounds(db)] as const) : null;
    const hops = [];
    for (let h = 0; h < c.hopCount; h++) {
      const j = Math.floor(c.hopPick[h]! * circuits.length);
      if (j === i) continue;
      const other = circuits[j]!;
      hops.push({ radius: c.hopRadius[h]!, down: c.hopDown[h]!, run: other.layer === c.layer ? storedRun(other) : null });
    }
    const hereAt = c.moved ? { x: c.at.x + c.moved.x, y: c.at.y + c.moved.y } : c.at;
    const last = c.toWorld(c.lastLocal);
    const main: MainCircuit = {
      arrow: c.arrow,
      pitch,
      at: c.at,
      hereAt,
      hereAngle: c.angle,
      displayText: c.displayText,
      numberText: c.numberText,
      cableText: c.cableText,
      source,
      destination,
      boxes,
      corners: c.corners,
      nodes: c.nodes,
      last,
      hops,
    };
    const redraw: CircuitRedrawInput = {
      arrow: c.arrow,
      pitch,
      origin: c.at,
      frame: { at: hereAt, angle: c.angle },
      display: (NUMBER_DISPLAYS as readonly string[]).includes(c.displayText) ? (c.displayText as NumberDisplay) : "Auto",
      number: c.numberText.trim() !== "",
      cable: c.cableText.trim() !== "",
      source,
      destination,
      boxes: boxes ? [...boxes] : [],
      corners: c.corners,
      nodes: c.nodes,
      last,
      hops: hops.map((h) => ({ radius: h.radius, down: h.down, run: h.run ?? [] })),
    };
    // the texts the editor writes: the circuit's number and cable when it has them (made-up text in place of the generator's)
    const number = c.numberText.trim() === "" ? "" : pick(TEXT_NUMBERS);
    const cable = c.cableText.trim() === "" ? "" : pick(TEXT_CABLES);
    const sourceName = pick(NAMES);
    const destinationName = pick(NAMES.slice().reverse());
    const height = pick(HEIGHTS);
    const signal = pick(INKS);
    const input: CircuitDrawInput = { redraw, number, cable, arrowNames: { source: sourceName, destination: destinationName }, height, ink: signal };

    const geometry = mainRedraw(main);
    const drawnMain = mainDrawn(geometry, { arrow: c.arrow, pitch, number, cable, sourceName, destinationName, height, signal });
    const got = circuitDrawn(input);
    check(got.looks.every((l) => typeof l.base === "boolean"), "every look says whether the drawing attributes come first");
    const gotLooks = got.looks.map(({ base, ...rest }) => rest);
    const expected = { shapes: drawnMain.shapes, looks: drawnMain.looks, path: geometry.path, corners: geometry.corners, nodes: geometry.nodes };
    const actual = { shapes: got.shapes, looks: gotLooks, path: got.path, corners: got.corners, nodes: got.nodes };
    check(same(expected, actual), `seed ${seed} circuit ${i}: the drawn shapes equal main's drawn batch`);
    if (c.arrow) seen.arrows++;
    if (geometry.run) seen.runs++;
    if (number) seen.numbered++;
    if (cable && !c.arrow && geometry.cable) seen.cabled++;
    if (geometry.warnings.length) seen.warnings++;
    if (geometry.dots.length) seen.dots++;
    seen.shapes += got.shapes.length;
  }
}

for (let seed = 1; seed <= 400; seed++) runSeed(seed);
check(seen.circuits > 3000 && seen.arrows > 40 && seen.runs > 1000 && seen.warnings > 80 && seen.dots > 100, `the seeded schematics cover arrows, runs, warnings and dots (${JSON.stringify(seen)})`);

console.log(`${cases} circuits (${seen.shapes} shapes): ${seen.arrows} arrows, ${seen.runs} runs, ${seen.numbered} numbered, ${seen.cabled} cabled, ${seen.warnings} with warnings, ${seen.dots} with dots`);
console.log(failures ? `${failures} FAILED` : "all checks pass");
process.exitCode = failures ? 1 : 0;
