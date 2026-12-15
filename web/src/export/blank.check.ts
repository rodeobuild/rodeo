// Checks the blank drawing and the built-in templates under Node. Run from web/:
//   npx tsx src/export/blank.check.ts
// For each unit system the drawing is a Vectorworks 2026 file (format 228, the version text and fixed bytes of
// Export Vectorworks 2026, every record type a 2026 file has, its own GUIDs) and opens with one design layer,
// class None and no objects, in its units; with ROSETTA_DIR set, its header and record types are compared with
// Vectorworks' own 2026 file. Every object kind (and a mesh) is added and reads back with its geometry, named meshes keep
// their names in 3D exports, two objects group, and a PNG and a JPEG picture are added and read back
// with their bounds, bytes and pixel sizes, and the file saves and reopens with the same objects. Layers,
// classes and units can be added and changed. A model with symbols comes in from a file as definitions
// placed many times and goes out to 3DM, Collada and FBX the same way. A 2D outline grouped with a mesh is
// that mesh's plan drawing and stays out of the 3DM's flat linework; one alone or in a 2D-only group goes in.
// Nothing is drawn.

import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import rhino3dm from "rhino3dm";
import { concat, crc32, setU32be, u32 } from "@rodeo.build/vwx/bytes";
import { exportCollada } from "@rodeo.build/collada";
import { exportFbx } from "@rodeo.build/fbx/write";
import { export3dm } from "@rodeo.build/rhino/write";
import { flatOf, modelOf, type ModelObject } from "@rodeo.build/vwx/scene3d";
import { parseCollada } from "@rodeo.build/collada";
import { parseFbx } from "@rodeo.build/fbx/read";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { parse3dm, type Rhino } from "@rodeo.build/rhino/read";
import { checkSymbolTrip, LEGS, MIRRORED, SYMBOL_MODEL, TURNED } from "../import/symbols.fixture.ts";
import { builtinTemplates } from "@rodeo.build/vwx/builtins";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { readContainer } from "@rodeo.build/vwx/container";
import { splitRecords } from "@rodeo.build/vwx/records";
import { fileYear } from "@rodeo.build/vwx/yearExport";
import { openVwx } from "@rodeo.build/vwx";
import { Model } from "@rodeo.build/vwx/model";
import { unitsName } from "@rodeo.build/vwx/settings";
import type { MeshModel, MeshNode, NewShape } from "@rodeo.build/vwx/types";
import { facesOf } from "@rodeo.build/format";

const rhino: Rhino = await rhino3dm();

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const at = (p: { x: number; y: number } | undefined, x: number, y: number): boolean => !!p && near(p.x, x) && near(p.y, y);

const SHAPES: NewShape[] = [
  { kind: "line", a: { x: 0, y: 0 }, b: { x: 10, y: 20 } },
  { kind: "rect", x0: 0, y0: 0, x1: 30, y1: 40 },
  { kind: "roundrect", x0: 50, y0: 0, x1: 100, y1: 30, rx: 5, ry: 5 },
  { kind: "polygon", points: [{ x: 0, y: 60 }, { x: 30, y: 60 }, { x: 15, y: 90 }], closed: true },
  { kind: "polyline", points: [{ x: 50, y: 60 }, { x: 80, y: 60 }, { x: 80, y: 90 }], closed: false },
  { kind: "arc", center: { x: 120, y: 20 }, radius: 20, startAngle: 0, sweepAngle: 90 },
  { kind: "text", at: { x: 5, y: 110 }, text: "Hello", height: 10 },
];

const UNITS = { mm: { name: "Millimeters", scale: 100 }, ftin: { name: "Feet & Inches", scale: 48 } } as const;

/**
 * The record types in every Vectorworks 2026 file measured: six saved by Vectorworks 2026 (31.1 to 31.5) and
 * four of Rosetta's written by Export Vectorworks 2026, a blank one among them. A new drawing has each.
 */
const EVERY_2026_FILE = [0, 26, 27, 28, 31, 33, 43, 44, 47, 48, 54, 55, 57, 65, 69, 70, 74, 76, 77, 78, 79, 80, 88, 94, 102, 107, 112, 119, 124, 127];

const sameMatrix = (a: readonly number[] | undefined, b: readonly number[]): boolean => !!a && a.length === 12 && a.every((v, k) => Math.abs(v - b[k]) < (k >= 9 ? 1e-3 : 1e-9));

/** A file's tree as File > Import makes it (importTree in app/meshImport.ts): in mm, its colours exactly, its parts named. */
function meshModelOf(session: ReturnType<typeof openVwx>, file: MeshFile): MeshModel {
  const mm = file.frame?.mm ?? 1;
  const hex = (c: { r: number; g: number; b: number }): string => "#" + [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
  const node = (n: MeshTreeNode): MeshNode => ({
    parts: n.parts.map((p) => facesOf(p).map((f) => f.map((v) => v * mm))),
    attrs: n.parts.map((p) => {
      if (!p.color) return undefined;
      const c = session.addColors([hex(p.color)])[0];
      return { fillPattern: 1, fillFore: c, fillBack: c };
    }),
    names: n.parts.map((p) => p.name),
    groups: n.groups.map((g) => ({ ...node(g), name: g.name })),
    instances: n.instances.map((i) => ({ symbol: i.symbol, matrix: i.matrix.map((v, k) => (k >= 9 ? v * mm : v)), ...(i.name ? { name: i.name } : {}) })),
  });
  return { symbols: (file.tree?.symbols ?? []).map((x) => ({ name: x.name, content: node(x.content) })), top: node(file.tree?.top ?? { parts: [], groups: [], instances: [] }) };
}

/** A PNG of width by height pixels, rgb one triple per pixel row by row: its signature, IHDR, IDAT and IEND chunks. */
function pngOf(width: number, height: number, rgb: readonly number[]): Uint8Array {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    setU32be(out, 0, data.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    setU32be(out, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  setU32be(head, 0, width);
  setU32be(head, 4, height);
  head.set([8, 2, 0, 0, 0], 8); // 8-bit RGB, deflate, filter method 0, no interlace
  // each row is a filter type byte (0, none) and its pixels
  const row = 1 + 3 * width;
  const raw = new Uint8Array(height * row);
  for (let y = 0; y < height; y++) raw.set(rgb.slice(3 * width * y, 3 * width * (y + 1)), y * row + 1);
  return concat([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}

/** A 2 by 2 PNG: red and green, then blue and white. */
const PNG_2X2 = pngOf(2, 2, [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);

/** A 2 by 2 JPEG, a JFIF file as cjpeg writes one at quality 75, made for this check (no sample picture). */
const JPEG_2X2 = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08,
  0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
  0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20,
  0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27,
  0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xdb, 0x00, 0x43, 0x01, 0x09, 0x09,
  0x09, 0x0c, 0x0b, 0x0c, 0x18, 0x0d, 0x0d, 0x18, 0x32, 0x21, 0x1c, 0x21, 0x32, 0x32, 0x32, 0x32,
  0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32,
  0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32,
  0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0x32, 0xff, 0xc0,
  0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x02, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11,
  0x01, 0xff, 0xc4, 0x00, 0x15, 0x00, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x07, 0xff, 0xc4, 0x00, 0x1c, 0x10, 0x00, 0x02, 0x02,
  0x03, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x00,
  0x03, 0x04, 0x05, 0x06, 0x11, 0x21, 0xff, 0xc4, 0x00, 0x14, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x06, 0xff, 0xc4, 0x00, 0x1b,
  0x11, 0x00, 0x01, 0x04, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x01, 0x02, 0x33, 0x71, 0x03, 0x04, 0xb1, 0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00,
  0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00, 0xac, 0x71, 0xfa, 0xbd, 0x7d, 0xdc, 0x4e, 0x86, 0xdb,
  0x70, 0x71, 0x5e, 0xc7, 0xd7, 0x63, 0xb3, 0x3b, 0x52, 0xa4, 0xb1, 0x35, 0xaf, 0xa4, 0x9f, 0x3e,
  0x98, 0x88, 0x87, 0xb3, 0x4a, 0xeb, 0x50, 0xae, 0xc4, 0xcf, 0xb5, 0xe9, 0xff, 0xd9,
]);

for (const units of ["mm", "ftin"] as const) {
  const { name, scale } = UNITS[units];
  const label = units === "mm" ? "millimetres" : "feet and inches";
  const bytes = blankDrawing(units);
  const header = bytes.subarray(0, 2676);
  // a Vectorworks 2026 file as Export Vectorworks 2026 writes one: format 228, "VectorWorks 228", no build
  check(new TextDecoder().decode(bytes.subarray(0x0e, 0x1d)) === "VectorWorks 228" && bytes.subarray(0x1d, 0x20).every((b) => b === 0), `${label}: version text VectorWorks 228`);
  check(((bytes[0x36] << 8) | bytes[0x37]) === 228 && fileYear(bytes) === 2026, `${label}: format 228, Vectorworks 2026`);
  check(bytes.subarray(0x60, 0x90).every((b) => b === 0), `${label}: no BUILD text, as in an exported file`);
  check(bytes[0xa58] === 7, `${label}: the 2026 settings byte`);
  check(new TextDecoder().decode(bytes.subarray(0x3a, 0x45)) === "VectorWorks", `${label}: signature`);
  check(new TextDecoder().decode(header.subarray(0x20, 0x2d)) === "000000-000000", `${label}: no one's serial in the licence block`);
  check(unitsName(header) === name, `${label}: units ${name}`);
  const types = new Set(splitRecords(readContainer(bytes).raw).map((r) => r.data[0x19]));
  const missing = EVERY_2026_FILE.filter((t) => !types.has(t));
  check(missing.length === 0, `${label}: every record type a Vectorworks 2026 file has${missing.length ? ` (missing ${missing.join(", ")})` : ""}`);
  check(splitRecords(readContainer(blankDrawing(units)).raw).find((r) => r.data[0x19] === 31)!.guid !== splitRecords(readContainer(bytes).raw).find((r) => r.data[0x19] === 31)!.guid, `${label}: each new drawing's records have GUIDs of their own`);

  const s = openVwx(bytes, `blank-${units}.vwx`);
  const layers = s.doc.layers();
  check(layers.length === 1, `${label}: one layer`);
  const layer = layers[0];
  check(layer.name === "Design Layer-1" && layer.kind === "design", `${label}: design layer named Design Layer-1`);
  check(layer.scale === scale, `${label}: scale 1:${scale}`);
  check(s.doc.classes().some((c) => c.name === "None"), `${label}: class None`);
  check(s.doc.objects(layer.id).length === 0, `${label}: no objects`);
  check(s.canAdd("image"), `${label}: can add pictures with no picture to copy`);

  const ids = s.addObjects(layer.id, SHAPES);
  check(ids.length === SHAPES.length, `${label}: ${SHAPES.length} objects added`);
  const [line, rect, roundrect, polygon, polyline, arc, text] = ids.map((id) => s.doc.object(id)!);

  check(line.kind === "line" && at(line.shape!.points[0], 0, 0) && at(line.shape!.points[1], 10, 20), `${label}: line geometry`);
  check(rect.kind === "rect" && at(rect.shape!.points[2], 30, 40), `${label}: rect geometry`);
  const rb = roundrect.shape!.bbox!;
  // reads back as type 13 with its corners flattened to points (kind "polygon")
  check(roundrect.type === 13 && roundrect.shape!.points.length > 4 && near(rb.x0, 50) && near(rb.y0, 0) && near(rb.x1, 100) && near(rb.y1, 30), `${label}: roundrect geometry`);
  check(polygon.kind === "polygon" && polygon.shape!.points.length === 3 && at(polygon.shape!.points[2], 15, 90), `${label}: polygon geometry`);
  check(polyline.kind === "polyline" && polyline.shape!.points.length === 3 && at(polyline.shape!.points[2], 80, 90), `${label}: polyline geometry`);
  check(arc.kind === "arc" && at(arc.shape!.center, 120, 20) && near(arc.shape!.rx!, 20) && near(arc.shape!.sweepAngle!, 90), `${label}: arc geometry`);
  check(text.kind === "text" && text.shape!.text === "Hello", `${label}: text reads back`);
  // its size sits after its line table: one line, whatever its length
  check(near(text.shape!.textSize!, 10), `${label}: text keeps its size`);

  const group = s.groupObjects(ids.slice(0, 2));
  check(s.doc.object(group)?.kind === "group" && s.doc.object(ids[0])?.parentId === group, `${label}: two objects group`);

  // a mesh (the 3D imports), from the built-in shell: a 1 m box's six square faces
  check(s.canAddMeshes(), `${label}: can add meshes with no mesh to copy`);
  const box = [
    [0, 0, 0, 0, 1000, 0, 1000, 1000, 0, 1000, 0, 0],
    [0, 0, 1000, 1000, 0, 1000, 1000, 1000, 1000, 0, 1000, 1000],
    [0, 0, 0, 1000, 0, 0, 1000, 0, 1000, 0, 0, 1000],
    [1000, 0, 0, 1000, 1000, 0, 1000, 1000, 1000, 1000, 0, 1000],
    [1000, 1000, 0, 0, 1000, 0, 0, 1000, 1000, 1000, 1000, 1000],
    [0, 1000, 0, 0, 0, 0, 0, 0, 1000, 0, 1000, 1000],
  ];
  const [mesh] = s.addMeshes(layer.id, [box]);
  const tris = (session: typeof s): number =>
    session.doc.model3d().filter((m) => m.objectId === mesh).reduce((n, m) => n + m.triangles.length / 9, 0);
  check(s.doc.object(mesh)?.type === 40 && tris(s) === 12, `${label}: a mesh added (12 triangles in 3D)`);

  // a mesh's plan drawing (an outline grouped with it, as an imported site's roads and water are) is left out of
  // the 3DM's flat linework; an outline alone or grouped only with other 2D goes in
  {
    const n = openVwx(blankDrawing(units), `blank-${units}-plans.vwx`);
    const on = n.doc.layers()[0].id;
    const outline = (x: number): NewShape => ({ kind: "polygon", points: [{ x, y: 0 }, { x: x + 1000, y: 0 }, { x: x + 1000, y: 1000 }], closed: true });
    const [m] = n.addMeshes(on, [box]);
    n.groupObjects([n.addObject(on, outline(0)), m]);
    n.addObject(on, outline(3000));
    n.groupObjects([n.addObject(on, outline(6000)), n.addObject(on, outline(9000))]);
    const xs = flatOf(n.doc, new Set([on])).map((f) => f.shape.points[0]?.x).sort((p, q) => (p ?? 0) - (q ?? 0));
    check(xs.join() === "3000,6000,9000", `${label}: a mesh's plan drawing stays out of the flat linework, other outlines go in (${xs})`);
  }

  // meshes named after a file's objects, unique as the drawing's names are; in groups, each exports as an object of its own
  {
    const n = openVwx(s.doc.toBytes(), `blank-${units}-named.vwx`);
    const [sink, sink2, hob] = n.addMeshes(layer.id, [box, box, box], undefined, undefined, ["Sink", "Sink", undefined]);
    const nameOf = (id: string): string | undefined => n.doc.object(id)?.name;
    check(nameOf(sink) === "Sink" && nameOf(sink2) === "Sink 2" && nameOf(hob) === undefined, `${label}: meshes take the names given, made unique (${[sink, sink2, hob].map(nameOf)})`);
    const inner = n.groupObjects([sink2, hob]);
    n.setObjectName(inner, "Cooking");
    const outer = n.groupObjects([sink, inner]);
    n.setObjectName(outer, "Kitchen");
    const faces = n.doc.model3d().filter((m) => m.objectId === outer);
    check(faces.length > 0 && [sink, sink2, hob].every((id) => faces.some((m) => m.partId === id)) && faces.every((m) => m.partId !== inner), `${label}: a group's faces say which object in it they belong to`);
    const objs = modelOf(n.doc, new Set([layer.id])).layers.flatMap((l) => l.objects).filter((o) => o.groups?.[0]?.id === outer);
    const path = (o: ModelObject): string => [...(o.groups ?? []).map((g) => g.name), o.name].join("/");
    check(objs.map(path).join() === "Kitchen/Sink,Kitchen/Cooking/Sink 2,Kitchen/Cooking/mesh", `${label}: grouped meshes export by their own names in their groups (${objs.map(path)})`);
  }

  // a PNG and a JPEG picture: each reads back with its bounds, bytes, type and pixel size, and they save and reopen
  {
    const n = openVwx(blankDrawing(units), `blank-${units}-pictures.vwx`);
    const pictureLayer = n.doc.layers()[0];
    const [png, jpeg] = n.addObjects(pictureLayer.id, [
      { kind: "image", x0: 0, y0: 0, x1: 50, y1: 40, bytes: PNG_2X2, mime: "image/png", width: 2, height: 2 },
      { kind: "image", x0: 60, y0: 0, x1: 120, y1: 40, bytes: JPEG_2X2, mime: "image/jpeg", width: 2, height: 2 },
    ]);
    // a picture's bytes are its stream, which may end with one pad byte; its pixel size is in its record
    const pictureOk = (session: typeof n, id: string, bytes: Uint8Array, mime: string, box: readonly number[]): boolean => {
      const o = session.doc.object(id);
      const b = o?.shape?.bbox;
      const img = o?.shape?.image ?? new Uint8Array(0);
      const rec = new Model(session.doc.toBytes(), "picture.vwx").recs.find((r) => r.type === 14 && r.guid === id);
      return (
        o?.kind === "image" &&
        !!b && near(b.x0, box[0]) && near(b.y0, box[1]) && near(b.x1, box[2]) && near(b.y1, box[3]) &&
        o.shape?.imageMime === mime &&
        img.length >= bytes.length && img.length <= bytes.length + 1 && bytes.every((v, k) => img[k] === v) &&
        !!rec && u32(rec.data, 0x128) === 2 && u32(rec.data, 0x12c) === 2
      );
    };
    check(pictureOk(n, png, PNG_2X2, "image/png", [0, 0, 50, 40]) && pictureOk(n, jpeg, JPEG_2X2, "image/jpeg", [60, 0, 120, 40]), `${label}: a PNG and a JPEG picture read back with their bounds, bytes, type and pixel size`);
    const back = openVwx(n.doc.toBytes(), `blank-${units}-pictures-saved.vwx`);
    check(pictureOk(back, png, PNG_2X2, "image/png", [0, 0, 50, 40]) && pictureOk(back, jpeg, JPEG_2X2, "image/jpeg", [60, 0, 120, 40]), `${label}: the pictures save and reopen with their bytes`);
  }

  // symbols through the drawing: a file's Chair placed twice comes in as one definition placed twice, and each format writes it so
  {
    const n = openVwx(blankDrawing(units), `blank-${units}-symbols.vwx`);
    const ground = n.doc.layers()[0];
    const made = n.addMeshModel(ground.id, meshModelOf(n, parseCollada(exportCollada(SYMBOL_MODEL))));
    check(made.symbols.length === 2 && made.instances === 4, `${label}: a Leg and a Chair defined, the Legs placed in the Chair, the Chair twice (${made.symbols.length}, ${made.instances})`);
    const back = openVwx(n.doc.toBytes(), `blank-${units}-symbols-saved.vwx`);
    const model = modelOf(back.doc, new Set([ground.id]), true);
    const syms = model.symbols ?? [];
    const chair = syms.findIndex((x) => x.name === "Chair");
    const leg = syms.findIndex((x) => x.name === "Leg");
    check(syms.length === 2 && leg >= 0 && leg < chair, `${label}: saved and reopened, the 3D model holds the Leg, then the Chair (${syms.map((x) => x.name)})`);
    const placed = model.layers.flatMap((l) => l.objects).filter((o) => o.instance?.symbol === chair);
    const turned = placed.find((o) => sameMatrix(o.instance?.matrix, TURNED));
    const mirrored = placed.find((o) => sameMatrix(o.instance?.matrix, MIRRORED));
    check(placed.length === 2 && !!turned && !!mirrored && placed.every((o) => o.pieces.length === 0), `${label}: the Chair placed twice, turned and mirrored, as instances with no faces of their own`);
    check(turned?.name === "Chair" && mirrored?.name === "Window chair", `${label}: the instances named (${placed.map((o) => o.name)})`);
    const inside = syms[chair]?.objects ?? [];
    const legs = inside.filter((o) => o.instance?.symbol === leg);
    check(
      inside.some((o) => o.name === "Seat" && o.pieces[0]?.color === "#d62828") && legs.length === 2 && LEGS.every((m) => legs.some((o) => sameMatrix(o.instance?.matrix, m))),
      `${label}: the Chair holds its red Seat and places the Leg twice (${inside.map((o) => o.name)})`,
    );
    checkSymbolTrip(`${label} to 3DM`, parse3dm(export3dm(model, [], new Map([[ground.id, ground.name]]), rhino), rhino), check);
    checkSymbolTrip(`${label} to Collada`, parseCollada(exportCollada(model)), check);
    checkSymbolTrip(`${label} to FBX`, parseFbx(exportFbx(model)), check);
  }

  const saved = s.doc.toBytes();
  const again = openVwx(saved, `blank-${units}-saved.vwx`);
  const same = [...ids, group, mesh].every((id) => again.doc.object(id)?.kind === s.doc.object(id)?.kind);
  check(again.doc.objects(layer.id).length === s.doc.objects(layer.id).length && same, `${label}: saved file reopens with the same objects`);
  check(tris(again) === 12, `${label}: the mesh reopens with its faces`);

  // colours of their own (the 3D imports): new ones take the table's spare slots, and it grows by 32 when none is left
  const before = s.doc.colors().length;
  const wanted = ["#12a4c7", "#FFFFFF", "#12a4c7", "#000000", "#7f3300"];
  const got = s.addColors(wanted);
  check(got[1] === 256 && got[3] === 257 && got[0] === got[2] && got[0] > 257 && got[4] > 257 && got[4] !== got[0], `${label}: addColors keeps white and black, adds two new colours once each (${got})`);
  check(got.every((i, k) => s.doc.color(i) === wanted[k].toLowerCase()), `${label}: each colour index is exactly its colour`);
  const many = Array.from({ length: 40 }, (_, i) => `#${(0x10305 * (i + 7) + 0x2a0000 * i).toString(16).padStart(6, "0").slice(-6)}`);
  const more = s.addColors(many);
  check(more.every((i, k) => s.doc.color(i) === many[k]), `${label}: 40 more colours exact, across the spare slots and another growth`);
  const grown = s.doc.colors().length;
  check(grown > before && (grown - before) % 32 === 0, `${label}: the table grew by 32 slots at a time (${before} to ${grown})`);
  check(s.addColors([wanted[0]])[0] === got[0] && s.doc.colors().length === grown, `${label}: a colour it has is not added again`);
  const tinted = s.doc.objects(layer.id)[0].id;
  s.setAttributes([tinted], { fillPattern: 1, fillFore: got[4], fillBack: got[4] });
  const tintedCopy = openVwx(s.doc.toBytes(), `blank-${units}-colours.vwx`);
  check(more.every((i, k) => tintedCopy.doc.color(i) === many[k]) && tintedCopy.doc.color(got[0]) === wanted[0], `${label}: added colours save and reopen`);
  check(tintedCopy.doc.object(tinted)?.attrs?.fillBack === got[4], `${label}: an object keeps an added colour`);
  // every 24-bit colour comes back exactly through the table's float32 C, M, Y, K
  const exact = Array.from({ length: 4096 }, (_, i) => `#${((i * 2654435761) >>> 8).toString(16).padStart(6, "0").slice(-6)}`);
  const sweep = openVwx(s.doc.toBytes(), "sweep.vwx");
  const swept = sweep.addColors(exact);
  check(swept.every((i, k) => sweep.doc.color(i) === exact[k]), `${label}: 4096 scattered colours read back exactly`);
  s.undo();
  s.undo();
  s.undo();
  check(s.doc.colors().length === before && s.doc.color(got[0]) !== wanted[0], `${label}: undo takes the added colours out again`);

  // plain walls: none to copy, so the plain sizes are offered, and they join, save and reopen
  const kinds = s.wallTemplates();
  check(kinds.length === 4 && kinds.every((k) => k.style === null && k.id.startsWith("plain-wall:")), `${label}: four plain wall sizes`);
  const kind = kinds[0];
  const room: [number, number][] = [[0, 0], [5000, 0], [5000, 4000], [0, 4000]];
  const walls: string[] = [];
  room.forEach(([x, y], i) => {
    const [nx, ny] = room[(i + 1) % 4];
    const joins = { ...(walls.length ? { before: walls[walls.length - 1] } : {}), ...(i === 3 ? { after: walls[0] } : {}) };
    walls.push(s.addWall(layer.id, { x, y }, { x: nx, y: ny }, kind.id, undefined, joins));
  });
  const w0 = s.doc.wall(walls[0]);
  check(!!w0 && at(w0.start, 0, 0) && at(w0.end, 5000, 0), `${label}: a plain wall lies on its line`);
  check(!!w0 && near(w0.thickness, kind.thickness) && near(w0.top - w0.bottom, kind.height), `${label}: a plain wall has its size`);
  check(s.wallTemplates().length >= 4, `${label}: sizes still offered with walls drawn`);
  const net = s.wallFootprints(walls);
  check(net.length === 4, `${label}: footprints of four walls`);
  const tee = s.addWall(layer.id, { x: 2500, y: 0 }, { x: 2500, y: 4000 }, kinds[1].id, undefined, { before: walls[0], after: walls[2] });
  check(!!s.doc.wall(tee), `${label}: a plain wall of another size tees between two`);
  const restyled = s.setWallStyle(tee, kinds[2].id);
  check(near(s.doc.wall(restyled)!.thickness, kinds[2].thickness), `${label}: a wall takes a plain size`);
  const reopened = openVwx(s.doc.toBytes());
  check(!!reopened.doc.wall(walls[1]) && near(reopened.doc.wall(walls[1])!.thickness, kind.thickness), `${label}: plain walls save and reopen`);
  check(reopened.wallTemplates().every((k) => k.style === null), `${label}: reopened walls are unstyled`);
  // a record format with none to copy
  const format = s.createRecordFormat("Blank Data", [
    { name: "Label", kind: "text", value: "" },
    { name: "Count", kind: "integer", value: 0 },
    { name: "Size", kind: "dimension", value: 0 },
    { name: "Share", kind: "number", value: 0 },
  ]);
  s.attachRecord([walls[0]], format);
  s.setRecordFields(format, [{ id: walls[0], fields: { Label: "North", Count: 3, Size: 1200, Share: 0.25 } }]);
  const back = openVwx(s.doc.toBytes()).doc;
  const field = (name: string) => back.records(walls[0]).find((r) => r.format === format)?.fields.find((f) => f.name === name)?.value;
  check(back.recordFormats().some((f) => f.format === format && f.name === "Blank Data"), `${label}: a new record format saves`);
  check(field("Label") === "North" && field("Count") === 3 && field("Size") === 1200 && field("Share") === 0.25, `${label}: its values save and reopen`);
  const second = s.createLayer("Second", "design", 50);
  check(s.doc.layers().length === 2 && s.doc.layers().some((l) => l.id === second), `${label}: createLayer`);
  check(s.doc.stories().length === 0, `${label}: no stories to begin with`);
  const story = s.createStory("Level 2", "L2", 3000);
  s.setLayerStory(second, story);
  s.setLayerElevation(second, 3000);
  const storied = openVwx(s.doc.toBytes()).doc;
  const level2 = storied.stories().find((t) => t.index === story);
  check(level2?.name === "Level 2" && level2.suffix === "L2" && level2.elevation === 3000, `${label}: createStory saves and reopens`);
  check(storied.layers().find((l) => l.id === second)?.story === story, `${label}: a layer on the new story`);
  const cls = s.createClass("Walls");
  check(s.doc.classes().some((c) => c.name === "Walls") && cls > 0, `${label}: createClass`);
  {
    // one add with a class per shape, none given being None, as a DWG import places its layers
    const none = s.doc.classes().find((c) => c.name === "None")!.index;
    const line = (x: number): NewShape => ({ kind: "line", a: { x, y: 0 }, b: { x, y: 10 } });
    const made = s.addObjects(second, [line(1), line(2), line(3)], [cls, undefined, cls]);
    check(JSON.stringify(made.map((id) => s.doc.object(id)?.classIndex)) === JSON.stringify([cls, none, cls]), `${label}: addObjects takes a class per shape`);
    let refused = false;
    try {
      s.addObjects(second, [line(4), line(5)], [cls]);
    } catch {
      refused = true;
    }
    check(refused, `${label}: addObjects refuses a class list of the wrong length`);
  }
  const other = units === "mm" ? "Feet & Inches" : "Millimeters";
  s.setUnits(other);
  check(unitsName(s.doc.toBytes().subarray(0, 2676)) === other, `${label}: setUnits to ${other}`);
}

const tpls = builtinTemplates();
check(
  [2, 3, 13, 5, 21, 6, 10, 11, 14].every((t) => tpls.has(t) && tpls.get(t)!.recs[0][0x19] === t),
  "built-in templates for line, rect, roundrect, polygon, polyline, arc, text, group and image",
);
const shell = tpls.get(11)!;
check(shell.recs.length === 2 && shell.parent[1] === 0 && shell.recs[1][0x19] === 0, "group template: group with its terminator");
const fresh = builtinTemplates().get(2)!;
fresh.recs[0][0x50] = 99;
check(builtinTemplates().get(2)!.recs[0][0x50] !== 99, "built-in templates are fresh copies");

// against Vectorworks' own 2026 file, when a Rosetta checkout is given (ROSETTA_DIR): its one-rectangle drawing as
// Export Vectorworks 2026 wrote it has the new drawing's header fields and record types, but for the rectangle and its aux record
const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  const real = new Uint8Array(readFileSync(`${rosetta}/files/planar.rect.asym/planar.rect.asym.v2026.vwx`));
  const ours = blankDrawing("mm");
  const fields: [number, number][] = [[0x0e, 0x20], [0x2f, 0x30], [0x36, 0x39], [0x3a, 0x45], [0x4a, 0x4b], [0x60, 0x90], [0xa58, 0xa59]];
  const differ = fields.filter(([a, b]) => !ours.subarray(a, b).every((v, i) => v === real[a + i]));
  check(differ.length === 0, `Rosetta: the header's version, format and fixed bytes are Vectorworks' own 2026 file's${differ.length ? ` (differ at ${differ.map(([a]) => "0x" + a.toString(16))})` : ""}`);
  const tally = (b: Uint8Array): Map<number, number> => {
    const t = new Map<number, number>();
    for (const r of splitRecords(readContainer(b).raw)) t.set(r.data[0x19], (t.get(r.data[0x19]) ?? 0) + 1);
    return t;
  };
  const a = tally(ours);
  const b = tally(real);
  b.delete(3);
  b.set(76, (b.get(76) ?? 0) - 1);
  const off = [...new Set([...a.keys(), ...b.keys()])].filter((t) => a.get(t) !== b.get(t));
  check(off.length === 0, `Rosetta: the same records, type by type, as Vectorworks' own 2026 file but its rectangle${off.length ? ` (types ${off.join(", ")} differ)` : ""}`);
} else console.log("skip Rosetta comparison: set ROSETTA_DIR to a checkout of github.com/lkraider/vwx-rosetta");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
