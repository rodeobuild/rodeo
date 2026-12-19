// Checks raster.wasm (rust/src/figure_outline.rs, module 17, op 1701) against figureGeometryTs in figure/geometry.ts:
// every view, pose, build and guide option, whole, with every point and landmark compared bit for bit (Object.is, so
// -0 and 0 are told apart). The routed figureGeometry runs with wasm.strict, so a trap or a hand-off fails here. The
// TypeScript answer is computed with wasm.use(null), so curve and visible are TypeScript too.
// The figure's geometry depends only on view, pose, build and guides, so there are 24 figures in all, and each is
// compared whole. Run with `npx tsx src/figure/figureOutlineWasm.check.ts` from packages/raster.
import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { figureGeometry, figureGeometryTs, type FigureGeometry } from "./geometry.ts";
import type { FigureBody, FigurePose, FigureView } from "./types.ts";

let failures = 0;
let compared = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for op 1701 and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 1701 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

/** Where two figures first differ, or null when every point and landmark is the same to the bit. */
function firstDifference(a: FigureGeometry, b: FigureGeometry): string | null {
  if (a.paths.length !== b.paths.length) return `path count ${a.paths.length} vs ${b.paths.length}`;
  for (let i = 0; i < a.paths.length; i++) {
    const p = a.paths[i];
    const q = b.paths[i];
    if (p.closed !== q.closed || p.kind !== q.kind) return `path ${i} flags`;
    if (p.points.length !== q.points.length) return `path ${i} length ${p.points.length} vs ${q.points.length}`;
    for (let j = 0; j < p.points.length; j++) {
      if (!Object.is(p.points[j].x, q.points[j].x) || !Object.is(p.points[j].y, q.points[j].y)) return `path ${i} point ${j}`;
      compared++;
    }
  }
  const ka = Object.keys(a.landmarks);
  const kb = Object.keys(b.landmarks);
  if (ka.join(",") !== kb.join(",")) return `landmark keys ${ka.join(",")} vs ${kb.join(",")}`;
  for (const k of ka) {
    const p = a.landmarks[k];
    const q = b.landmarks[k];
    if (!Object.is(p.x, q.x) || !Object.is(p.y, q.y)) return `landmark ${k}`;
    compared++;
  }
  return null;
}

const VIEWS: FigureView[] = ["front", "back", "side"];
const POSES: FigurePose[] = ["standing", "walking"];
const BODIES: FigureBody[] = ["woman", "man"];
let figures = 0;
for (const view of VIEWS) {
  for (const pose of POSES) {
    for (const body of BODIES) {
      for (const guides of [false, true]) {
        const label = `${view}/${pose}/${body} guides=${guides}`;
        await wasm.use(null);
        const ts = figureGeometryTs(view, pose, body, guides);
        await wasm.use(bytes);
        const before = moduleCalls;
        const routed = figureGeometry(view, pose, body, guides);
        check(moduleCalls === before + 1, `${label} reached the module once`);
        const diff = firstDifference(routed, ts);
        check(diff === null, `${label} matches the TypeScript${diff ? `: ${diff}` : ""}`);
        const want = view === "side" ? 27 : 21;
        check(Object.keys(routed.landmarks).length === want, `${label} has ${want} landmarks`);
        figures++;
      }
    }
  }
}
check(figures === 24, "24 figures");
check(compared >= 1000, `at least 1,000 points compared (${compared})`);
console.log(`whole figures: ${figures} compared, ${compared.toLocaleString("en")} points and landmarks compared bit for bit`);

// ---- timing: one standing woman, front view, guides, best of three, warm ------------------------------------------
function best(fn: () => unknown): number {
  fn();
  let b = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const moduleMs = best(() => figureGeometry("front", "standing", "woman", true));
await wasm.use(null);
const tsMs = best(() => figureGeometryTs("front", "standing", "woman", true));
await wasm.use(bytes);
console.log(`figureGeometry, standing woman, front, guides: TS ${tsMs.toFixed(3)} ms, module ${moduleMs.toFixed(3)} ms`);

check(moduleCalls > 0, "op 1701 reached the module");
check(failures === 0, "no failures");
console.log(failures === 0 ? "figure outline checks: all passed" : `figure outline checks: ${failures} failure(s)`);
