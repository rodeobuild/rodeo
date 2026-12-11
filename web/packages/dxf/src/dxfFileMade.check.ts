// Made-up DxfGathers for the file checks (dxfFileWasm.check.ts). The base is a real gather (a blank drawing's, in the
// options given), so every field keeps its real shape; the layers, classes, symbol definitions, objects, symbol instances
// and placements are replaced by seeded ones: odd names (case collisions, non-ASCII, 300 characters, empty), objects of every
// shape kind with degenerate and odd numbers, symbols nested one in another and one that places itself, and mirrored or
// skewed placements. makeGather(seed, opts, size) puts `size` objects over the design layers.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { Affine, Attributes, ClassInfo, LayerInfo, ObjectInfo, Pt, Shape, ShapeKind, SymbolInfo } from "@rodeo.build/vwx/types";
import { type DxfGather, type DxfOptions, gatherDxf } from "./dxfGather.ts";

/** A seeded generator (mulberry32): the same seed gives the same numbers on every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LAYER_NAMES = [
  "Walls", "walls", "WALLS", "Doors & Windows", "Furniture: chairs", 'Dims "quoted"', "a",
  "Layer with a very long name that goes past thirty one characters for sure", "x".repeat(300), "",
  "Lumière", "Ünïcode Ω", "tab\tname", "semi;colon", "  spaced  ", "0",
];
const CLASS_NAMES = ["Walls", "walls", "Doors", "None", 'Odd "class"', "x".repeat(40), "Ψ-class", "Plant", "Hardscape"];
const SYMBOL_NAMES = ["Chair", "chair", "CHAIR", "", "Table with a name that is well past thirty one characters", "y".repeat(260), "Desk", "Sofa 2", "Lamp"];
const KINDS: ShapeKind[] = ["line", "rect", "polygon", "polyline", "arc", "text", "locus", "light"];

// plain: ASCII names of a sane length only (a non-ASCII name, as the module hands over for modern versions, would be timed in TypeScript)
export function makeGather(seed: number, opts: DxfOptions, size: number, plain = false): DxfGather {
  const ok = (xs: string[]): string[] => (plain ? xs.filter((x) => /^[\x20-\x7e]{1,30}$/.test(x) && x.trim() === x) : xs);
  const layerNames = ok(LAYER_NAMES);
  const symbolNames = ok(SYMBOL_NAMES);
  const base = gatherDxf(openVwx(blankDrawing("mm"), "made.vwx").doc, opts);
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
  const num = (): number => (r() < 0.05 ? pick([0, -0, 1e21, 1e-7, -1e-7, 0.1, 1 / 3]) : (r() - 0.5) * 2000);
  const pt = (): Pt => ({ x: num(), y: num() });
  const attrs = (): Attributes =>
    ({
      lineStyle: pick([0, 2, -1, -2]),
      lineWeight: pick([0, 0.25, 1, 2.5, 13]),
      fillPattern: pick([0, 0, 1, 5]),
      fillFore: pick([0, 7, 255, 256, 257]),
      fillBack: pick([256, 257, 1, 12]),
      penFore: pick([0, 7, 1, 2, 250, 256, 257]),
    }) as unknown as Attributes;

  const layers: LayerInfo[] = [];
  for (let i = 0; i < int(2, 6); i++) {
    layers.push({
      id: `L${seed}-${i}`,
      name: pick(layerNames.length ? layerNames : ["Layer"]),
      title: "",
      kind: "design",
      scale: pick([1, 20, 50, 100]),
      visibility: i % 4 === 3 ? "hidden" : "visible",
      objectCount: 0,
    });
  }
  const classes: ClassInfo[] = ok(CLASS_NAMES).map((name, i) => ({
    index: 1000 + i,
    name,
    visibility: i % 3 === 2 ? "hidden" : "visible",
    objectCount: 0,
    attrs: i % 2 === 0 ? attrs() : null,
    texture: 0,
    textStyle: 0,
  }));
  const defs: SymbolInfo[] = (symbolNames.length ? symbolNames : ["Sym"]).map((name, i) => ({ index: 500 + i, name, folder: "", bbox: null }));

  let next = 0;
  const make = (layer: string, cls: ClassInfo, symbol: number | null): ObjectInfo => {
    const id = `o${seed}-${next++}`;
    const o = {
      id,
      type: 1,
      typeName: "obj",
      kind: symbol === null ? pick(KINDS) : "symbol",
      layerId: layer,
      parentId: null,
      classIndex: cls.index,
      className: cls.name,
      shape: symbol === null ? shape(pt, r, int) : null,
      attrs: attrs(),
      wireframe: r() < 0.05,
    } as unknown as ObjectInfo;
    if (symbol !== null) {
      (o as unknown as { symbol: number }).symbol = symbol;
      (o as unknown as { insertion: Pt }).insertion = pt();
    }
    return o;
  };

  // symbol definitions: some objects each, some instances of the previous definition, and one that places itself
  const symbolLists = new Map<number, ObjectInfo[]>();
  defs.forEach((d, i) => {
    const list: ObjectInfo[] = [];
    for (let k = int(0, 6); k > 0; k--) list.push(make("0", pick(classes), null));
    if (i > 0 && r() < 0.6) list.push(make("0", pick(classes), defs[i - 1].index));
    if (i === 2) list.push(make("0", pick(classes), d.index));
    symbolLists.set(d.index, list);
  });
  const symbols = defs.map((d) => {
    const objects = symbolLists.get(d.index)!;
    return { index: d.index, objects, shapes: objects.filter((o) => o.shape).length };
  });

  // the layers' objects, a fraction of them symbol instances
  const perLayer = new Map<string, ObjectInfo[]>(layers.map((l) => [l.id, []]));
  const placements: DxfGather["placements"][number][] = [];
  const design = layers.filter((l) => l.kind === "design");
  for (let k = 0; k < size; k++) {
    const layer = pick(design).id;
    const cls = pick(classes);
    const instance = r() < 0.15 ? pick(defs).index : null;
    const o = make(layer, cls, instance);
    if (instance !== null) {
      const ins = (o as unknown as { insertion: Pt }).insertion;
      const a = r() * 6.3;
      const s = 0.5 + r() * 2;
      const at: Affine = r() < 0.1
        ? { a: s, b: 0.3, c: 0, d: s, e: ins.x, f: ins.y }
        : { a: s * Math.cos(a), b: s * Math.sin(a), c: -s * Math.sin(a), d: (r() < 0.3 ? -1 : 1) * s * Math.cos(a), e: ins.x, f: ins.y };
      placements.push({ symbol: null, id: o.id, at });
    }
    perLayer.get(layer)!.push(o);
  }
  for (const s of symbols) {
    for (const o of s.objects) {
      if (o.kind === "symbol") {
        const a = r() * 6.3;
        const ins = (o as unknown as { insertion: Pt }).insertion;
        placements.push({ symbol: s.index, id: o.id, at: { a: Math.cos(a), b: Math.sin(a), c: -Math.sin(a), d: Math.cos(a), e: ins.x, f: ins.y } });
      }
    }
  }

  return {
    ...base,
    layers: [...layers, ...base.layers.filter((l) => l.kind === "sheet")],
    classes,
    symbolDefs: defs,
    objects: layers.map((l) => ({ layer: l.id, list: perLayer.get(l.id)! })),
    symbols,
    placements,
  };
}

/** A shape of a kind, with the fields its writer reads, odd numbers now and then. */
function shape(pt: () => Pt, r: () => number, int: (lo: number, hi: number) => number): Shape {
  const kind = KINDS[Math.floor(r() * KINDS.length)];
  const count = kind === "line" ? 2 : int(1, 5);
  const s: Shape = { kind, points: Array.from({ length: count }, pt), closed: r() < 0.5, bbox: null };
  if (kind === "arc") {
    s.center = pt();
    s.rx = 10 + r() * 90;
    s.ry = r() < 0.2 ? s.rx : 5 + r() * 90;
    s.startAngle = r() * 360 - 180;
    s.sweepAngle = r() < 0.2 ? 360 : r() * 400 - 200;
  }
  if (kind === "text") {
    s.text = ["Hello", "two\nlines", "ünï", "", "<&>\"'", "a".repeat(260)][int(0, 5)];
    s.anchor = pt();
    s.textSize = 1 + r() * 20;
    s.textAngle = r() * 90;
    s.hAlign = int(0, 3);
    s.vAlign = int(0, 3);
  }
  if (kind === "light") s.light = { kind: "point", on: true, aim: pt() };
  return s;
}
