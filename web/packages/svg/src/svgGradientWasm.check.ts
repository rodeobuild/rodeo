// Checks svg.wasm's gradient element (operation 45, paint.rs) against write.ts's gradientElementTs: the same element text to
// the bit for made-up gradient resources (stops in and out of order, equal positions, positions and midpoints outside the
// range, opacities above and below 1, colours that are hex, short, upper case, not colours, or hold XML's forbidden and
// special characters), linear and radial, zero and tiny lengths; then gradientPaint itself, called in sequence on one
// Paints (the same ids and defs as the TypeScript gives). A stop with a number that is not finite is not sent to the
// module (the TypeScript runs), so those are counted, not compared. Times both, warm, and prints them. Run from web/:
//   npx tsx packages/svg/src/svgGradientWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { gradientElement, gradientElementTs, gradientPaint, type Paints } from "./write.ts";

await wasm.use(readFileSync(new URL("../svg.wasm", import.meta.url)));

let seed = 45;
const rand = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)]!;

const COLOURS = ["#ff0000", "#00FF00", "#0000ff", "#abc", "#12345", "red", "", "#zzzzzz", "a&b", "<x>", "\"q'", "\u0001ctl", "#ffffff", "#000000", "é€"];
const MIDS = [0.5, 0.505, 0.51, 0.2, 0.9, 0, 1, -0.3, 1.7];
const OPS = [0, 0.5, 1, 1.5, 0.25];
const AT = [0, 1, 0.5, -0.2, 1.3, 0.25, 0.75, 0.25];

function stopsMade(): { at: number; color: string; opacity: number; midpoint: number }[] {
  const n = int(5);
  const out: { at: number; color: string; opacity: number; midpoint: number }[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      at: rand() < 0.5 ? pick(AT) : Math.round(rand() * 2000) / 1000 - 0.3,
      color: rand() < 0.8 ? pick(COLOURS.slice(0, 5)) : pick(COLOURS),
      opacity: rand() < 0.5 ? pick(OPS) : rand(),
      midpoint: rand() < 0.5 ? pick(MIDS) : rand(),
    });
  }
  return out;
}
const coord = (): number => (rand() < 0.2 ? 0 : rand() < 0.1 ? -0.0001 : Math.round(rand() * 200000) / 1000 - 100);

let compared = 0;
let differences = 0;
let handed = 0;
let skipped = 0;

// the module's element against the TypeScript's, for one made-up resource
function compareElement(id: string, linear: boolean, o: { x: number; y: number }, u: { x: number; y: number }, length: number, stops: ReturnType<typeof stopsMade>): void {
  if (!stops.every((st) => Number.isFinite(st.at) && Number.isFinite(st.opacity) && Number.isFinite(st.midpoint))) {
    skipped++;
    return;
  }
  compared++;
  const ts = gradientElementTs(id, linear, o, u, length, stops);
  let mod: unknown;
  try {
    mod = wasm.strict(45, [id, linear, o.x, o.y, u.x, u.y, length, stops.map((st) => [st.at, st.color, st.opacity, st.midpoint])]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    throw e;
  }
  if (mod !== ts) {
    differences++;
    if (differences <= 5) console.log(`DIFFERENT ${JSON.stringify({ linear, o, u, length, stops })}\n  ts  ${ts}\n  mod ${String(mod)}`);
  }
  // the public export (it routes the same way)
  if (gradientElement(id, linear, o, u, length, stops) !== ts) {
    differences++;
    console.log("DIFFERENT (gradientElement)", id);
  }
}

// made-up resources: the element for ids made here
for (let k = 0; k < 6000; k++) {
  const linear = rand() < 0.6;
  const o = { x: coord(), y: coord() };
  const u = rand() < 0.05 ? { ...o } : { x: coord(), y: coord() };
  const length = rand() < 0.05 ? 0 : Math.hypot(u.x - o.x, u.y - o.y);
  compareElement(rand() < 0.9 ? `gradient${k === 0 ? "" : `-${k}`}` : "gradient", linear, o, u, length, stopsMade());
}
// the fixed cases: no stops, one stop, two stops in order, out of order, equal positions, an uneven midpoint
const fixed = [
  { at: 0, color: "#ff0000", opacity: 1, midpoint: 0.5 },
  { at: 1, color: "#0000ff", opacity: 1, midpoint: 0.5 },
];
compareElement("gradient", true, { x: 0, y: 0 }, { x: 100, y: 0 }, 100, []);
compareElement("gradient", true, { x: 0, y: 0 }, { x: 100, y: 0 }, 100, [fixed[0]!]);
compareElement("gradient", true, { x: 0, y: 0 }, { x: 100, y: 0 }, 100, fixed);
compareElement("gradient", true, { x: 0, y: 0 }, { x: 100, y: 0 }, 100, [...fixed].reverse());
compareElement("gradient", true, { x: 0, y: 0 }, { x: 100, y: 0 }, 100, [{ ...fixed[0]!, midpoint: 0.2 }, { ...fixed[1]!, at: 0.6 }]);
compareElement("gradient", false, { x: 3, y: -4 }, { x: 3, y: 9.0004 }, 13.0004, [{ at: 0.1, color: "#102030", opacity: 0.4, midpoint: 0.8 }, { at: 0.9, color: "#405060", opacity: 0.6, midpoint: 0.3 }]);
compareElement("gradient", true, { x: 0, y: 0 }, { x: 1, y: 0 }, 1, [{ at: 0.5, color: "a&b<", opacity: 1, midpoint: 0.5 }]);

// gradientPaint in sequence: the same key gives the same id, a new layout a new one, the defs in the order they were made
const paints: Paints = { ids: new Map(), defs: [], used: new Set(), stops: new Map([[0, stopsMade().concat(fixed)], [1, fixed]]) };
const mapOf = (shape: number, x: number, y: number) => ({ origin: { x, y }, u: { x: x + 50, y }, v: { x, y: y + 20 }, shape }) as Parameters<typeof gradientPaint>[2];
const calls: [number, number, number, number][] = [[0, 0, 0, 2], [0, 0, 0, 1], [1, 0, 0, 1], [0, 5, 5, 1], [0, 0, 0, 2], [0, 7, 7, 2]];
const expectDefs: string[] = [];
for (const [index, x, y, shape] of calls) {
  const got = gradientPaint(paints, index, mapOf(shape, x, y));
  compared++;
  if (got === null) continue;
  const id = got.slice(5, -1);
  // the element the TypeScript would have pushed for this id, if it was made by this call
  if (!expectDefs.some((d) => d.includes(`id="${id}"`))) {
    const stops = paints.stops.get(index)!;
    const map = mapOf(shape, x, y);
    expectDefs.push(gradientElementTs(id, shape !== 2, map.origin, map.u, Math.hypot(map.u.x - map.origin.x, map.u.y - map.origin.y), stops));
  }
}
if (JSON.stringify(paints.defs) !== JSON.stringify(expectDefs)) {
  differences++;
  console.log("DIFFERENT defs in gradientPaint's sequence");
}

// timings, warm: a typical resource (three stops, two uneven) the TypeScript against the module
const typical = [{ at: 0, color: "#ff8800", opacity: 1, midpoint: 0.5 }, { at: 0.4, color: "#00aaff", opacity: 0.8, midpoint: 0.3 }, { at: 1, color: "#001122", opacity: 1, midpoint: 0.5 }];
const time = (f: () => unknown, reps: number): number => {
  for (let i = 0; i < 200; i++) f();
  const t: number[] = [];
  for (let r = 0; r < 5; r++) {
    const s = performance.now();
    for (let i = 0; i < reps; i++) f();
    t.push((performance.now() - s) / reps);
  }
  t.sort((a, b) => a - b);
  return t[2]!;
};
const tsMs = time(() => gradientElementTs("gradient", true, { x: 0, y: 0 }, { x: 100, y: 0 }, 100, typical), 20000);
const modMs = time(() => wasm.call(45, ["gradient", true, 0, 0, 100, 0, 100, typical.map((st) => [st.at, st.color, st.opacity, st.midpoint])]), 20000);

console.log(`compared ${compared} inputs, ${differences} differences, ${handed} handed back to the TypeScript, ${skipped} not sent (a stop with a number that is not finite)`);
console.log(`typical resource (3 stops): TypeScript ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us`);
if (differences) process.exit(1);
