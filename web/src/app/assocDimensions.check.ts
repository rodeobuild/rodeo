// Node check of dimensions that follow their objects (assocDimensions.ts) through copies, mirrors and turns.
// Run from web/: npx tsx src/app/assocDimensions.check.ts
//
// A 4000 by 2000 rectangle has a dimension on one edge, made as the Dimension tool makes it. After each edit the
// dimension must measure the edge it did, with its line on the same side of the object as before.

// assocDimensions.ts reaches style sheets, which only Vite loads, so it is loaded through Vite's SSR loader with the
// browser's globals stubbed, as the agents' checks do.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Affine, EditSession, Pt } from "@rodeo.build/vwx/types";

// browser globals for the modules' load-time code (the check never touches them)
const g = globalThis as Record<string, any>;
const noop = (): void => {};
const el = (): any => ({ style: {}, dataset: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false }, addEventListener: noop, removeEventListener: noop, appendChild: noop, setAttribute: noop, getContext: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }) });
g.window ??= Object.assign(g, { alert: noop, confirm: () => false, prompt: () => null, innerWidth: 1024, innerHeight: 768, devicePixelRatio: 1, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }), addEventListener: noop, removeEventListener: noop, requestAnimationFrame: noop });
g.document ??= Object.assign(el(), { createElement: el, body: el(), head: el(), documentElement: el(), fonts: { add: noop, ready: Promise.resolve() }, getElementById: () => null, querySelector: () => null });
g.navigator ??= { userAgent: "node", language: "en-GB", languages: ["en-GB"], platform: "MacIntel", maxTouchPoints: 0 };
g.localStorage ??= { getItem: () => null, setItem: noop, removeItem: noop };
g.sessionStorage ??= g.localStorage;
g.location ??= { href: "http://localhost/", origin: "http://localhost", search: "", hash: "", pathname: "/", protocol: "http:", host: "localhost" };

const { createServer } = await import("vite");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
// the format packages by their npm names, from their sources, as vite.config.ts maps them
const packages = resolve(root, "packages");
const alias = [
  { find: /^@rodeo\.build\/([\w-]+)\/([\w/-]+)$/, replacement: `${packages}/$1/src/$2.ts` },
  { find: /^@rodeo\.build\/([\w-]+)$/, replacement: `${packages}/$1/src/index.ts` },
];
const server = await createServer({ configFile: false, root, resolve: { alias }, logLevel: "silent", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
const load = <T>(path: string): Promise<T> => server.ssrLoadModule(path) as Promise<T>;
const { openVwx } = await load<typeof import("@rodeo.build/vwx")>("/packages/vwx/src/index.ts");
const { blankDrawing } = await load<typeof import("@rodeo.build/vwx/blank")>("/packages/vwx/src/blank.ts");
const { associateDimension, isAssociated } = await load<typeof import("./assocDimensions.ts")>("/src/app/assocDimensions.ts");
const { dimensionLayout, dimensionValue, linearDrawing } = await load<typeof import("./dimension.ts")>("/src/app/dimension.ts");
const { editMade } = await load<typeof import("./ext.ts")>("/src/app/ext.ts");
const { store } = await load<typeof import("./state.ts")>("/src/app/state.ts");
const { addDimensionDrawings } = await load<typeof import("./tools/dimension.ts")>("/src/app/tools/dimension.ts");

const settled = (): Promise<void> => new Promise((r) => setTimeout(r));

interface Case {
  s: EditSession;
  layer: string;
  rect: string;
  dim: string;
}

// a drawing with a Vectorworks dimension in it gives the tool one to copy, so its dimensions are dimension objects
// rather than lines and a text: run it on one with DIM_FILE=<file.vwx>
const file = process.env.DIM_FILE ? readFileSync(process.env.DIM_FILE) : null;

/** A drawing with the rectangle and a dimension from `a` to `b` with its line through `at`. */
function drawing(a: Pt, b: Pt, at: Pt, aligned = false): Case {
  const s = openVwx(file ?? blankDrawing("mm"));
  store.session = s;
  const layer = s.createLayer("Dimension check", "design", 50);
  const rect = s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 2000 });
  const layout = dimensionLayout(a, b, at, aligned, 50);
  assert.ok(layout, "the dimension has a layout");
  let dim = "";
  s.batch(() => {
    const d = linearDrawing(layout, dimensionValue(layout.length, s.doc.info.units));
    dim = addDimensionDrawings(s, layer, [d], s.doc.classes()[0].index);
    associateDimension(s, dim, layer, d);
  });
  s.onChange((e) => editMade(s, e, () => true));
  assert.ok(isAssociated(dim), "the tool's dimension is tied to the rectangle");
  if (file) assert.equal(s.doc.object(dim)?.type, 63, "DIM_FILE has a dimension to copy, so the tool makes a dimension object");
  return { s, layer, rect, dim };
}

/** The box of a dimension's lines (its text sits above its line whichever side that is on). */
function boxOf(s: EditSession, layer: string, id: string): number[] {
  const parts = s.doc.objects(layer).filter((o) => (o.id === id || o.parentId === id) && o.kind !== "text");
  const b = parts.map((o) => o.shape?.bbox).filter((x) => x != null);
  assert.ok(b.length, "the dimension is drawn");
  return [Math.min(...b.map((x) => x.x0)), Math.min(...b.map((x) => x.y0)), Math.max(...b.map((x) => x.x1)), Math.max(...b.map((x) => x.y1))].map(Math.round);
}

/** The linked dimensions on the layer now (a dimension drawn as pieces is drawn anew, under a new id). */
const dims = (c: Case): string[] => c.s.doc.objects(c.layer).filter((o) => o.kind !== "text" && isAssociated(o.id)).map((o) => o.id);

const flipH: Affine = { a: -1, b: 0, c: 0, d: 1, e: 4000, f: 0 };
const flipV: Affine = { a: 1, b: 0, c: 0, d: -1, e: 0, f: 2000 };
const about180: Affine = { a: -1, b: 0, c: 0, d: -1, e: 4000, f: 2000 };
const turn90: Affine = { a: 0, b: 1, c: -1, d: 0, e: 3000, f: -1000 };

/** Where a box ends up under m. */
function through(box: number[], m: Affine): number[] {
  const p = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]);
  return [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))].map(Math.round);
}
const near = (a: number[], b: number[], tol: number, what: string): void => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= tol), `${what}: ${a.join(", ")}, wanted ${b.join(", ")}`);

// every edge, level, upright and aligned: [from, to, the line's place, aligned]
const edges: [string, Pt, Pt, Pt, boolean][] = [
  ["bottom, level", { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 0, y: -600 }, false],
  ["bottom, aligned", { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 0, y: -600 }, true],
  ["left, upright", { x: 0, y: 0 }, { x: 0, y: 2000 }, { x: -700, y: 0 }, false],
  ["left, aligned", { x: 0, y: 2000 }, { x: 0, y: 0 }, { x: -700, y: 0 }, true],
];
for (const [name, a, b, at, aligned] of edges) {
  for (const [how, m] of [["Flip Horizontal", flipH], ["Flip Vertical", flipV], ["turned half round", about180]] as const) {
    // a level or upright one keeps its line on the same side when only its object turns half round
    if (m === about180 && !aligned) continue;
    // the object alone, and with its dimension
    for (const both of [false, true]) {
      const c = drawing(a, b, at, aligned);
      const was = boxOf(c.s, c.layer, c.dim);
      c.s.transformObjects(both ? [c.rect, c.dim] : [c.rect], m);
      await settled();
      const now = dims(c);
      assert.equal(now.length, 1, `${name}, ${how}: one linked dimension`);
      near(boxOf(c.s, c.layer, now[0]), through(was, m), 1, `${name}, ${how}${both ? " with its dimension" : ""}`);
      // and it goes on following: the rectangle moves, the dimension with it
      const before = boxOf(c.s, c.layer, now[0]);
      c.s.moveObjects([c.rect], 500, 300);
      await settled();
      const after = dims(c);
      assert.equal(after.length, 1, `${name}, ${how}: still linked`);
      near(boxOf(c.s, c.layer, after[0]), [before[0] + 500, before[1] + 300, before[2] + 500, before[3] + 300], 1, `${name}, ${how}, then moved`);
    }
  }
}

// a copy of both, moved: the copy's dimension follows the copy, and the first one stays
for (const [dx, dy] of [[0, -3000], [0, 0]]) {
  const c = drawing({ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 0, y: -600 });
  const was = boxOf(c.s, c.layer, c.dim);
  const made = c.s.duplicateObjects([c.rect, c.dim], dx, dy);
  await settled();
  const rect = made.find((id) => c.s.doc.object(id)?.kind === "rect")!;
  c.s.moveObjects([rect], 700, 100);
  await settled();
  const now = dims(c);
  assert.equal(now.length, 2, `a copy ${dy ? "below" : "in place"}: both dimensions are linked`);
  const boxes = now.map((id) => boxOf(c.s, c.layer, id));
  assert.ok(boxes.some((b) => b.every((v, i) => Math.abs(v - was[i]) <= 1)), "the first dimension stays with its rectangle");
  const want = [was[0] + dx + 700, was[1] + dy + 100, was[2] + dx + 700, was[3] + dy + 100];
  assert.ok(boxes.some((b) => b.every((v, i) => Math.abs(v - want[i]) <= 1)), `the copy's dimension follows the copy (${boxes.map((b) => b.join(",")).join(" | ")}, wanted ${want.join(",")})`);
  // and the first rectangle's own move leaves the copy alone
  c.s.moveObjects([c.rect], 0, 50);
  await settled();
  assert.ok(dims(c).map((id) => boxOf(c.s, c.layer, id)).some((b) => b.every((v, i) => Math.abs(v - want[i]) <= 1)), "moving the first rectangle leaves the copy's dimension");
}

// turned a quarter together, then the rectangle moved: a level dimension is upright now, and still follows
{
  const c = drawing({ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 0, y: -600 });
  c.s.transformObjects([c.rect, c.dim], turn90);
  await settled();
  const before = dims(c).map((id) => boxOf(c.s, c.layer, id));
  assert.equal(before.length, 1, "turned: still linked");
  c.s.moveObjects([c.rect], 250, 0);
  await settled();
  const after = dims(c).map((id) => boxOf(c.s, c.layer, id));
  near(after[0], [before[0][0] + 250, before[0][1], before[0][2] + 250, before[0][3]], 1, "turned with its rectangle, it follows upright");
}

// turned 30 degrees together, a level dimension is an aligned one: it keeps its value, and follows the turned edge
{
  const c = drawing({ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 0, y: -600 });
  const [cos, sin] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
  c.s.transformObjects([c.rect, c.dim], { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 });
  await settled();
  const [id, ...more] = dims(c);
  assert.ok(id && !more.length, "turned aslant: still linked");
  const before = boxOf(c.s, c.layer, id);
  assert.ok(before[1] < -500 && before[3] > 1400, `its line runs along the turned edge (${before.join(", ")})`);
  if (file) {
    // saved and opened again, the dimension object is whole: its points turned, its value and distance as they were
    const back = openVwx(c.s.doc.toBytes()).linearDimension(id);
    const near1 = (p: Pt, x: number, y: number): boolean => Math.hypot(p.x - x, p.y - y) < 1e-6;
    assert.ok(back && near1(back.a, 0, 0) && near1(back.b, 4000 * cos, 4000 * sin) && Math.abs(back.offset + 600) < 1e-6 && Math.abs(back.length - 4000) < 1e-6, `saved turned: ${JSON.stringify(back)}`);
  }
  c.s.moveObjects([c.rect], 100, 200);
  await settled();
  near(boxOf(c.s, c.layer, dims(c)[0]), [before[0] + 100, before[1] + 200, before[2] + 100, before[3] + 200], 1, "turned aslant, it follows aslant");
}

// mirrored about a diagonal alone, the rectangle's bottom edge is its left one: a level dimension goes upright with it
{
  const c = drawing({ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 0, y: -600 });
  const was = boxOf(c.s, c.layer, c.dim);
  const diagonal: Affine = { a: 0, b: 1, c: 1, d: 0, e: 0, f: 0 };
  c.s.transformObjects([c.rect], diagonal);
  await settled();
  near(boxOf(c.s, c.layer, dims(c)[0]), through(was, diagonal), 1, "mirrored about a diagonal");
}

// a dimension dragged off by itself still lets go
{
  const c = drawing({ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 0, y: -600 });
  c.s.moveObjects([c.dim], 333, 77);
  await settled();
  assert.equal(dims(c).length, 0, "moved by itself, it's no longer linked");
}

await server.close();
console.log("all passed");
process.exit(0);
