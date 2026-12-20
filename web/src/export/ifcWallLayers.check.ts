// Checks the IFC writer's component layers of a wall and a slab (WallInfo.layers, SlabInfo.layers). Run from web/:
//   npx tsx src/export/ifcWallLayers.check.ts
// With ROSETTA_DIR set to the vwx-rosetta folder, it also opens the named wall style's walls (the 2023 save and the 2027
// source) and compares Rodeo's IFC2X3 and IFC4 layer sets with Vectorworks' own IFC of the same case, value by value.
//
// Built here, in code: two walls with two components each (one with its components named, one not), a flat slab of
// two components, and a sloped slab that must keep its one layer. The walls are read back through Rodeo's reader, so
// their faces must come back where the walls are in the drawing (the local frame of a layered wall is checked by that).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import type { IfcAPI } from "web-ifc";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { guidOf, type Model } from "@rodeo.build/vwx/model";
import type { BuildLayer, Mesh3D, VwxDocument } from "@rodeo.build/vwx/types";
import { parseIfc } from "@rodeo.build/ifc/read";
import { exportIfc } from "@rodeo.build/ifc/write";
import { validationResult } from "./ifcValidate.ts";
import { facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type Usage = { axis: string; sense: string; offset: number; layers: { material: string; thickness: number }[] };

/** Every IfcMaterialLayerSetUsage of a text: its direction, sense and offset, and its layer set's materials and thicknesses. */
function usagesOf(text: string): Usage[] {
  const out: Usage[] = [];
  for (const m of text.matchAll(/IFCMATERIALLAYERSETUSAGE\((#\d+),\.(\w+)\.,\.(\w+)\.,(-?[\d.E+-]+)/g)) {
    const set = new RegExp(`${m[1]}=\\s*IFCMATERIALLAYERSET\\(\\(([^)]*)\\)`).exec(text);
    if (!set) continue;
    const layers = set[1].split(",").map((id) => {
      const layer = new RegExp(`${id}=\\s*IFCMATERIALLAYER\\((#\\d+),(-?[\\d.E+-]+)`).exec(text);
      const material = layer ? new RegExp(`${layer[1]}=\\s*IFCMATERIAL\\('([^']*)'`).exec(text) : null;
      return { material: material ? material[1] : "?", thickness: layer ? Number(layer[2]) : NaN };
    });
    out.push({ axis: m[2], sense: m[3], offset: Number(m[4]), layers });
  }
  return out;
}

/** A box's 12 triangles from its min and max corners, mm (z up). */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array {
  const c = (i: number, j: number, k: number) => [i ? x1 : x0, j ? y1 : y0, k ? z1 : z0];
  const sides: [number, number, number][][] = [
    [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]],
    [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]],
    [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]],
  ];
  const out: number[] = [];
  for (const [a, b, d, e] of sides) for (const t of [[a, b, d], [a, d, e]]) for (const p of t) out.push(...c(...p));
  return Float32Array.from(out);
}

/** A part's bounds in metres as Rodeo's reader gives them, which is (x, up, -y): [minX, maxX, min(-y), max(-y)]. */
function boundsOf(faces: readonly number[][]): number[] {
  const b = [Infinity, -Infinity, Infinity, -Infinity];
  for (const f of faces)
    for (let k = 0; k < 9; k += 3) {
      b[0] = Math.min(b[0], f[k]);
      b[1] = Math.max(b[1], f[k]);
      b[2] = Math.min(b[2], f[k + 2]);
      b[3] = Math.max(b[3], f[k + 2]);
    }
  return b;
}

// ---- two walls and two slabs built in code ----------------------------------

const s = openVwx(blankDrawing("mm"), "ifc-wall-layers-check.vwx");
const layer = s.doc.layers()[0].id;
s.addPlainWalls(layer, [
  // along +x: its left (AXIS2) is +y, so its first component (120 mm) is the one on the left, from 150 to 50
  { start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, thickness: 300, bottom: 0, top: 3000 },
  // along +y: its left is -x, so its first component sits at x from 120 to 70 and it runs from y 6000 to 10000
  { start: { x: 0, y: 6000 }, end: { x: 0, y: 10000 }, thickness: 300, bottom: 0, top: 3000 },
]);
const walls = (s.doc as unknown as Model).recs.filter((r) => r.type === 68).map((r) => guidOf(r));
check(walls.length === 2, `two plain walls built (${walls.length})`);
const [wallA, wallB] = walls;
const layersA: BuildLayer[] = [
  { name: "", thickness: 100, start: 150, end: 50 },
  { name: "Brick", thickness: 200, start: 50, end: -150 },
];
const layersB: BuildLayer[] = [
  { name: "Render", thickness: 50, start: 120, end: 70 },
  { name: "", thickness: 250, start: 70, end: -180 },
];
// a flat slab of 200 mm whose top is at 3000 mm, and a sloped one of the same thickness that must keep its one layer
const slabFlat = s.addObject(layer, { kind: "rect", x0: 0, y0: 12000, x1: 4000, y1: 14000 });
const slabSloped = s.addObject(layer, { kind: "rect", x0: 0, y0: 16000, x1: 4000, y1: 18000 });
const slabLayers: BuildLayer[] = [
  { name: "", thickness: 120, start: 100, end: -20 },
  { name: "Screed", thickness: 80, start: -20, end: -100 },
];
const flatMesh: Mesh3D = { objectId: slabFlat, layerId: layer, classIndex: 0, triangles: box(0, 12000, 2800, 4000, 14000, 3000), edges: new Float32Array(0), color: "#999999", opacity: 1, texture: -1 };
const slopedTriangles = box(0, 16000, 2800, 4000, 18000, 3000);
for (let i = 0; i < slopedTriangles.length; i += 3) if (slopedTriangles[i + 2] === 3000) slopedTriangles[i + 2] = 3000 + slopedTriangles[i] * 0.05;
const slopedMesh: Mesh3D = { objectId: slabSloped, layerId: layer, classIndex: 0, triangles: slopedTriangles, edges: new Float32Array(0), color: "#999999", opacity: 1, texture: -1 };

const doc = new Proxy(s.doc, {
  get(target, key) {
    if (key === "model3d") return () => [flatMesh, slopedMesh, ...target.model3d()];
    if (key === "wall") return (id: string) => {
      const w = target.wall(id);
      if (!w) return w;
      return id === wallA ? { ...w, layers: layersA } : id === wallB ? { ...w, layers: layersB } : w;
    };
    if (key === "slab") return (id: string) =>
      id === slabFlat ? { thickness: 200, style: null, layers: slabLayers } : id === slabSloped ? { thickness: 200, style: null, layers: slabLayers } : target.slab(id);
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

const when = new Date(Date.UTC(2026, 11, 7, 9, 0, 0));
const dir = join(tmpdir(), "rodeo-ifc-wall-layers-check");
mkdirSync(dir, { recursive: true });
const lib = await import("web-ifc");
const api: IfcAPI = new lib.IfcAPI();
await api.Init();

for (const version of ["2x3", "4"] as const) {
  console.log(`IFC ${version}`);
  const text = exportIfc(doc, new Set([layer]), "ifc-wall-layers-check.vwx", when, version);
  writeFileSync(join(dir, `ifc-wall-layers-${version}.ifc`), text);
  const validated = validationResult(text, `ifc-wall-layers-${version}.ifc`);
  if (validated) check(validated.ok, validated.what);

  const usages = usagesOf(text);
  const want = [
    { axis: "AXIS2", sense: "NEGATIVE", offset: 150, layers: [["Component 0", 100], ["Brick", 200]] },
    { axis: "AXIS2", sense: "NEGATIVE", offset: 120, layers: [["Render", 50], ["Component 1", 250]] },
    { axis: "AXIS3", sense: "NEGATIVE", offset: 3000, layers: [["Component 0", 120], ["Screed", 80]] },
  ];
  for (const w of want) {
    const got = usages.find((u) => u.axis === w.axis && u.offset === w.offset);
    const layersOk = !!got && got.sense === w.sense && got.layers.length === w.layers.length && got.layers.every((l, i) => l.material === w.layers[i][0] && Math.abs(l.thickness - (w.layers[i][1] as number)) < 1e-9);
    check(layersOk, `${w.axis} ${w.sense} from ${w.offset}: ${w.layers.map((l) => `${l[0]} ${l[1]}`).join(", ")} (${got ? `got ${got.layers.map((l) => `${l.material} ${l.thickness}`).join(", ")}` : "no such usage"})`);
  }
  const sloped = usages.filter((u) => u.axis === "AXIS2" && u.offset === 0 && u.sense === "POSITIVE");
  check(sloped.length === 1 && sloped[0].layers.length === 1 && sloped[0].layers[0].thickness === 200, `the sloped slab keeps one 200 mm layer, as before (${sloped.length} such usage)`);
  check(/IFCDIRECTION\(\(0\.,1\.,0\.\)\)/.test(text), `IFC ${version}: the wall along +y has its local x along +y`);

  // read back: each wall's faces are where the walls are: wall A x 0 to 4 m, y -0.15 to 0.15 m; wall B x -0.15 to 0.15 m, y 6 to 10 m (so -y -10 to -6)
  const mf = parseIfc(new TextEncoder().encode(text), { lib, api });
  const wallParts = mf.parts.filter((p) => (p.extras as { ifc?: { type?: string } } | undefined)?.ifc?.type?.toUpperCase().startsWith("IFCWALL"));
  const boxes = wallParts.map((p) => boundsOf(facesOf(p)));
  const near = (b: number[], want: number[]) => b.every((v, i) => Math.abs(v - want[i]) < 1e-6);
  check(boxes.some((b) => near(b, [0, 4, -0.15, 0.15])), `wall A reads back where it stands (${boxes.map((b) => b.map((v) => v.toFixed(3)).join(" ")).join(" | ")})`);
  check(boxes.some((b) => near(b, [-0.15, 0.15, -10, -6])), `wall B reads back where it stands`);
  const layered = wallParts.map((p) => (p.extras as { ifc: { layers?: { material: string; thickness: number }[] } }).ifc.layers ?? []);
  check(layered.length === 2 && layered.every((l) => l.length === 2), `each wall reads back with its two layers (${layered.map((l) => l.map((x) => `${x.material} ${x.thickness}`).join(" | ")).join(" ; ")})`);
}

/** The door and window parts an IFC file writes for its first door and window, as their values, or null when absent. */
interface OpeningParts {
  /** IfcDoorLiningProperties' LiningDepth and LiningThickness */
  doorLining: string[] | null;
  /** IfcDoorPanelProperties' PanelDepth, PanelOperation and PanelPosition */
  doorPanel: string[] | null;
  /** the door style's (2x3) or type's (4) OperationType */
  doorOperation: string[] | null;
  /** IfcWindowLiningProperties' LiningDepth and LiningThickness */
  windowLining: string[] | null;
  /** IfcWindowPanelProperties' OperationType and PanelPosition */
  windowPanel: string[] | null;
  /** the window style's (2x3) or type's (4) partitioning */
  windowPartitioning: string[] | null;
}

/** An entity line's arguments, split at the top level (no nested lists or quoted commas split). */
function argsOf(line: string): string[] {
  const body = line.slice(line.indexOf("(") + 1, line.lastIndexOf(")"));
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let at = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "'") quoted = !quoted;
    else if (!quoted && c === "(") depth++;
    else if (!quoted && c === ")") depth--;
    else if (!quoted && depth === 0 && c === ",") {
      out.push(body.slice(at, i).trim());
      at = i + 1;
    }
  }
  out.push(body.slice(at).trim());
  return out;
}

function openingPartsOf(text: string): OpeningParts {
  const lines = text.split(/\r?\n/);
  const first = (entity: string): string[] | null => {
    const line = lines.find((l) => new RegExp(`=\\s*${entity}\\(`).test(l));
    return line ? argsOf(line) : null;
  };
  const number = (v: string): string => (/^-?[\d.]+(E-?\d+)?$/i.test(v) ? String(Number(v)) : v);
  const pick = (args: string[] | null, at: number[]): string[] | null => (args ? at.map((i) => number(args[i])) : null);
  const doorStyle = first("IFCDOORSTYLE");
  const doorType = first("IFCDOORTYPE");
  const windowStyle = first("IFCWINDOWSTYLE");
  const windowType = first("IFCWINDOWTYPE");
  return {
    doorLining: pick(first("IFCDOORLININGPROPERTIES"), [4, 5]),
    doorPanel: pick(first("IFCDOORPANELPROPERTIES"), [4, 5, 7]),
    doorOperation: doorStyle ? pick(doorStyle, [8]) : pick(doorType, [10]),
    windowLining: pick(first("IFCWINDOWLININGPROPERTIES"), [4, 5]),
    windowPanel: pick(first("IFCWINDOWPANELPROPERTIES"), [4, 5]),
    windowPartitioning: windowStyle ? pick(windowStyle, [9]) : pick(windowType, [10]),
  };
}

// ---- Vectorworks' own IFC of the named wall style: the same layer set, value by value -----------------------------

const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  console.log("Vectorworks' own IFC of resource.wall_style.named (2027 build)");
  const VW = readFileSync(`${rosetta}/files/resource.wall_style.named/resource.wall_style.named.ifc`, "utf8");
  // the first usage of Vectorworks' file: direction, sense, offset and layers, with their names ("Component 0", "Component 1")
  const vw = usagesOf(VW)[0] ?? null;
  check(vw !== null && vw.layers.length === 2, `Vectorworks' file has one usage of two layers (${vw?.layers.length ?? 0})`);
  console.log(`  Vectorworks: ${vw?.axis} ${vw?.sense} ${vw?.offset}; ${vw?.layers.map((l) => `${l.material} ${l.thickness}`).join(", ")}`);
  for (const [label, file] of [
    ["2023 save", `${rosetta}/files/resource.wall_style.named/resource.wall_style.named.v2023.vwx`],
    ["2027 source", `${rosetta}/sources/resource.wall_style.named.vwx`],
  ] as const) {
    const sess = openVwx(new Uint8Array(readFileSync(file)), basename(file));
    const named = (sess.doc as unknown as Model).recs.filter((r) => r.type === 68).map((r) => guidOf(r)).find((id) => sess.doc.wall(id)?.style === "Rosetta-WallStyle");
    check(!!named, `${label}: the wall that names Rosetta-WallStyle is found`);
    const info = named ? sess.doc.wall(named) : null;
    check(!!info?.layers && info.layers.map((l) => l.thickness).join(",") === "60,140" && info.layers[0].start === 100, `${label}: its layers read as 60 then 140 from 100 (${info?.layers?.map((l) => `${l.thickness} from ${l.start}`).join(", ")})`);
    const layers = new Set(sess.doc.layers().map((l) => l.id));
    for (const version of ["2x3", "4"] as const) {
      const text = exportIfc(sess.doc, layers, basename(file), when, version);
      const validated = validationResult(text, `${basename(file)}-${version}.ifc`);
      if (validated) check(validated.ok, validated.what);
      const rodeo = usagesOf(text).find((u) => u.axis === "AXIS2" && u.offset === 100);
      check(!!rodeo && rodeo.sense === vw?.sense && rodeo.offset === vw?.offset && rodeo.layers.map((l) => l.thickness).join(",") === vw?.layers.map((l) => l.thickness).join(","), `${label}, IFC ${version}: AXIS2 ${rodeo?.sense} ${rodeo?.offset}, ${rodeo?.layers.map((l) => l.thickness).join(" then ")} mm: the same as Vectorworks (${vw?.sense} ${vw?.offset}, ${vw?.layers.map((l) => l.thickness).join(" then ")} mm)`);
      check(!!rodeo && rodeo.layers.map((l) => l.material).join(",") === vw?.layers.map((l) => l.material).join(","), `${label}, IFC ${version}: components named ${rodeo?.layers.map((l) => l.material).join(" and ")}, as Vectorworks names them (${vw?.layers.map((l) => l.material).join(" and ")})`);
    }
  }
  // the named slab style's slab (2026-12-07): a Slab plug-in whose layers are its own type-69 child. Vectorworks writes
  // one 250 mm layer, AXIS3 NEGATIVE from 0 (the slab's top, its mesh -250 to 0), and the type its style names
  console.log("Vectorworks' own IFC of resource.slab_style.named (2027 build)");
  const VWS = readFileSync(`${rosetta}/files/resource.slab_style.named/resource.slab_style.named.ifc`, "utf8");
  const vws = usagesOf(VWS)[0] ?? null;
  check(vws !== null && vws.axis === "AXIS3" && vws.layers.length === 1, `Vectorworks' file has one AXIS3 usage of one layer (${vws?.axis} ${vws?.sense} ${vws?.offset}, ${vws?.layers.map((l) => l.thickness).join(", ")})`);
  for (const [label, file] of [
    ["2023 save", `${rosetta}/files/resource.slab_style.named/resource.slab_style.named.v2023.vwx`],
    ["2027 source", `${rosetta}/sources/resource.slab_style.named.vwx`],
  ] as const) {
    const sess = openVwx(new Uint8Array(readFileSync(file)), basename(file));
    const slab = (sess.doc as unknown as Model).recs.filter((r) => r.type === 86).map((r) => guidOf(r)).map((id) => sess.doc.slab(id)).find((x) => x !== null) ?? null;
    check(!!slab && slab.thickness === 250 && slab.style === "Rosetta-SlabStyle" && slab.layers?.length === 1, `${label}: its Slab plug-in reads as 250 mm of Rosetta-SlabStyle in one layer (${slab?.thickness} ${slab?.style} ${slab?.layers?.length})`);
    const layers = new Set(sess.doc.layers().map((l) => l.id));
    for (const version of ["2x3", "4"] as const) {
      const text = exportIfc(sess.doc, layers, basename(file), when, version);
      const rodeo = usagesOf(text).find((u) => u.axis === "AXIS3");
      check(
        !!rodeo && !!vws && rodeo.sense === vws.sense && rodeo.offset === vws.offset && rodeo.layers.map((l) => l.thickness).join(",") === vws.layers.map((l) => l.thickness).join(","),
        `${label}, IFC ${version}: AXIS3 ${rodeo?.sense} ${rodeo?.offset}, ${rodeo?.layers.map((l) => l.thickness).join(" then ")} mm: the same as Vectorworks (${vws?.sense} ${vws?.offset}, ${vws?.layers.map((l) => l.thickness).join(" then ")} mm)`,
      );
      check(/IFCSLABTYPE\('[^']*',(#\d+|\$),'Rosetta-SlabStyle'/.test(text), `${label}, IFC ${version}: the slab's type is named Rosetta-SlabStyle, as Vectorworks names it`);
    }
  }
  // the Vectorworks door and window drawings (2026-12-07): each one's writer output in all three schemas, through the
  // validator (IFC_PYTHON) and read back for its door, window and wall parts
  // the drawing's door and window objects (with_door_window is a wall cut for them, with no door objects of its own)
  const doorsOf: [string, number][] = [
    ["building.wall.with_door_window", 0],
    ["building.wall.with_door_window_plugins", 2],
    ["building.door.free", 1],
    ["building.window.free", 1],
  ];
  for (const [name, want] of doorsOf) {
    const sess = openVwx(new Uint8Array(readFileSync(`${rosetta}/sources/${name}.vwx`)), `${name}.vwx`);
    const layers = new Set(sess.doc.layers().map((l) => l.id));
    // Vectorworks' own IFC2X3 of the drawing, when the folder has one: its door and window parts, which Rodeo's should match
    const vwFile = `${rosetta}/files/${name}/${name}.ifc`;
    const vw = want > 0 && existsSync(vwFile) ? openingPartsOf(readFileSync(vwFile, "utf8")) : null;
    for (const version of ["2x3", "4", "4x3"] as const) {
      const text = exportIfc(sess.doc, layers, `${name}.ifc`, when, version);
      const validated = validationResult(text, `${name}-${version}.ifc`);
      if (validated) check(validated.ok, validated.what);
      const doors = text.split("\n").filter((l) => /=IFC(DOOR|WINDOW)\(/.test(l)).length;
      check(doors === want, `${name}, IFC ${version}: ${want} door and window object(s) written (${doors})`);
      if (!vw) continue;
      const rodeo = openingPartsOf(text);
      for (const part of Object.keys(vw) as (keyof OpeningParts)[]) {
        const a = rodeo[part];
        const b = vw[part];
        if (b === null) continue;
        // the panel depth: Vectorworks writes the door's 44.45 mm thickness as 44
        const same = a !== null && a.length === b.length && a.every((x, i) => x === b[i] || (part === "doorPanel" && i === 0 && Math.abs(Number(x) - Number(b[i])) < 1));
        check(same, `${name}, IFC ${version}: ${part} ${a?.join(" ")}, as Vectorworks writes it (${b.join(" ")})`);
      }
    }
  }
} else {
  console.log("ROSETTA_DIR not set: Vectorworks' own IFC not compared");
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
