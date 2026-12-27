// dxf.wasm's writer warm-up (operation 151, the flat gather): a made-up gather of one object of each flat kind, a symbol
// placed once, a light and a small 3D mesh, in R12 and 2018, so the writer's code and flatDxfGather's are compiled before
// the first Export DXF that the module's held route (vwx's dxf_held.rs) does not take. Its answers are dropped. Made up
// here, from no file: a literal, so the writer's subpath does not load the Vectorworks reader to make it.

import type { Attributes, ClassInfo, LayerInfo, ObjectInfo, Shape, SymbolInfo } from "@rodeo.build/vwx/types";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import type { DxfGather, DxfVersion } from "./dxfGather.ts";

const ATTRS: Attributes = { lineStyle: 2, lineWeight: 2, fillPattern: 1, fillFore: 257, fillBack: 256, penFore: 257, penBack: 256, fillOpacity: 100, penOpacity: 100 };
const LAYER = "warm-layer";
const SYMBOL = 600;

function obj(id: string, kind: ObjectInfo["kind"], shape: Shape | null, more: Record<string, unknown> = {}): ObjectInfo {
  return { id, type: 1, typeName: "obj", kind, layerId: LAYER, parentId: null, classIndex: 2, className: "None", shape, attrs: ATTRS, ...more } as unknown as ObjectInfo;
}

const pts = (...xy: number[]): { x: number; y: number }[] => Array.from({ length: xy.length / 2 }, (_, i) => ({ x: xy[2 * i]!, y: xy[2 * i + 1]! }));

/** The made-up gather in `version`. */
export function warmDxfGather(version: DxfVersion): DxfGather {
  const layers: LayerInfo[] = [{ id: LAYER, name: "Warm", title: "", kind: "design", scale: 1, visibility: "visible", objectCount: 0, elevation: 0 }];
  const classes: ClassInfo[] = [{ index: 2, name: "None", visibility: "visible", objectCount: 0, attrs: ATTRS, texture: 0, textStyle: 0 }];
  const symbolDefs: SymbolInfo[] = [{ index: SYMBOL, name: "Warm symbol", folder: "", bbox: null }];
  const list: ObjectInfo[] = [
    obj("w1", "line", { kind: "line", points: pts(0, 0, 100, 50), closed: false, bbox: null }),
    obj("w2", "rect", { kind: "rect", points: pts(0, 0, 100, 0, 100, 50, 0, 50), closed: true, bbox: null }),
    obj("w3", "polygon", { kind: "polygon", points: pts(0, 0, 100, 0, 50, 40), closed: true, bbox: null }),
    obj("w4", "polyline", { kind: "polyline", points: pts(0, 0, 30, 40, 100, 10), closed: false, bbox: null }),
    obj("w5", "arc", { kind: "arc", points: [], closed: false, bbox: null, center: { x: 50, y: 25 }, rx: 25, ry: 25, startAngle: 0, sweepAngle: 90 }),
    obj("w6", "arc", { kind: "arc", points: [], closed: false, bbox: null, center: { x: 50, y: 25 }, rx: 30, ry: 15, startAngle: 0, sweepAngle: 360 }),
    obj("w7", "text", { kind: "text", points: [], closed: false, bbox: null, text: "Warm", anchor: { x: 0, y: 0 }, textSize: 2, textAngle: 0, hAlign: 0, vAlign: 0 }),
    obj("w8", "locus", { kind: "locus", points: pts(10, 10), closed: false, bbox: null }),
    obj("w9", "light", { kind: "light", points: pts(20, 20), closed: false, bbox: null, light: { kind: "point", on: true, aim: { x: 30, y: 30 } } }),
    obj("w10", "symbol", null, { symbol: SYMBOL, insertion: { x: 5, y: 5 } }),
  ];
  const inside: ObjectInfo[] = [obj("w11", "line", { kind: "line", points: pts(0, 0, 10, 10), closed: false, bbox: null })];
  const model: Model3D = {
    layers: [
      {
        id: LAYER,
        name: "Warm",
        elevation: 0,
        objects: [{ id: "m1", name: "Extrude", className: "None", pieces: [{ color: "#808080", opacity: 1, triangles: Float32Array.of(0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 5, 10, 0, 5, 0, 10, 5) }] }],
      },
    ],
    symbols: [],
  } as unknown as Model3D;
  return {
    options: { version, layerIds: null, layersFrom: "layers", symbols: "blocks" },
    layers,
    classes,
    lineTypes: [],
    resources: [],
    symbolDefs,
    colors: Array.from({ length: 258 }, (_, i) => ({ index: i, css: `rgb(${i % 256}, ${(i * 7) % 256}, ${(i * 13) % 256})` })),
    objects: [{ layer: LAYER, list }],
    symbols: [{ index: SYMBOL, objects: inside, shapes: inside.length }],
    placements: [{ symbol: null, id: "w10", at: { a: 1, b: 0, c: 0, d: 1, e: 5, f: 5 } }],
    dimensionsKnown: true,
    dimensions: [],
    lights: [],
    viewports: [],
    viewportInfo: [],
    shownInViewport: [],
    raised: [],
    model,
  };
}
