// Checks the MicroStation V8 design file reader (dgnV8.ts, through cadkit-wasm) under Node. Run from web/:
//   npx tsx packages/dgn/src/dgnV8.check.ts
// Without any environment variable it checks what needs no real file: a V8 file is recognised by its
// compound-file signature, a damaged one is refused with an error (cadkit's, not a crash), a V7 file is not
// taken for a V8 one, and the V7 reader points a V8 file at the V8 reader. Nothing is read from disk.
//
// With DGN_SAMPLES set to a folder, it also walks the .dgn, .cel and .dgnlib files in it that are V8 and
// prints one row per file: cadkit's application, units, models, levels and top-level elements; the leaf
// entities by kind as cadkit holds them (inserts opened, groups emptied) and as the DXF route gives them;
// the extent of each; the texts each holds; the skipped counts; and the time and wasm memory the read takes.
// The walk needs files and prints, it never fails: where the two routes disagree (the texts, say) the row
// says DIFFER, and the DXF route is expected to lose what the ledger names, not to invent anything.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDgn } from "./read.ts";
import { deflateSync } from "node:zlib";
import { cellNameOf, isDgnV8, loadCadkit, readDgnV8 } from "./dgnV8.ts";
import { headerOf, sheetHeadersOf } from "./dgnV8Sheet.ts";
import { inflateZlibHead, readDgnV8Revision, revisionOfInflated } from "./dgnV8Header.ts";
import { matrixTagOf, meshStyleOf, readV8MeshSurfaces, STYLE_FACE_LOOPS, TAG_FACE_LOOPS, TAG_VERTICES, type V8MatrixList, type V8MeshElement } from "./dgnV8Mesh.ts";
import { parseDxf, type DxfDrawing, type DxfEntity } from "@rodeo.build/dxf/read";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A compound file's header (the signature and zeros): recognised as one, with no streams to read. */
function emptyCompound(): Uint8Array {
  const b = new Uint8Array(1024);
  b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  return b;
}

// ---- what needs no file ----------------------------------------------------------------------------

{
  const v7Like = new Uint8Array(1536);
  v7Like[0] = 0x00;
  check(!isDgnV8(v7Like), "a V7 element stream is not taken for a V8 file");
  check(!isDgnV8(new Uint8Array(100)), "a file too short for a compound header is not a V8 file");
  check(isDgnV8(emptyCompound()), "a compound-file signature is recognised as a V8 file");
}

{
  const cad = await loadCadkit();
  check(cad.detect(emptyCompound()) === undefined, "cadkit does not recognise an empty compound file as a DGN");
  let msg = "";
  try {
    await readDgnV8(emptyCompound());
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }
  check(msg.length > 0 && msg.includes("not a MicroStation V8 design file"), `an empty compound file is refused with a message (${msg.slice(0, 80)})`);
}

{
  let msg = "";
  try {
    parseDgn(emptyCompound());
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }
  check(msg.includes("readDgnV8"), "the V7 reader names the V8 reader for a V8 file");
}

{
  // the revision sits at byte 280 of the inflated Dgn~H stream, as a little-endian u32
  const inflated = new Uint8Array(1576);
  new DataView(inflated.buffer).setUint32(280, 104, true);
  check(revisionOfInflated(inflated) === 104, "the revision is the u32 at byte 280 of the inflated Dgn~H stream");
  check(revisionOfInflated(new Uint8Array(200)) === null, "a Dgn~H stream too short to hold a revision gives none");
  // a Dgn~H stream is zlib data followed by padding: the head reads, and the padding is not an error
  const zlib = deflateSync(inflated);
  const padded = new Uint8Array(zlib.length + 64);
  padded.set(zlib, 0);
  padded.fill(0xa5, zlib.length);
  const head = await inflateZlibHead(padded, 284);
  check(head.length >= 284 && revisionOfInflated(head) === 104, "a zlib stream followed by padding inflates to at least its head, with the revision");
  let damaged = false;
  try {
    await inflateZlibHead(new Uint8Array([0x78, 0x9c, 0x01, 0x02]), 284);
  } catch {
    damaged = true;
  }
  check(damaged, "damaged zlib data is refused, not read as a revision");
  check((await readDgnV8Revision(emptyCompound())) === null, "a compound file with no Dgn~H stream states no revision");
}

// ---- mesh records (types 102 and 103), built in code ------------------------------------------------

/** A matrix data element's bytes as the file holds them: a 120-byte header (its u32 at 104 counts the values), the values, 4 spare bytes. */
function matrixData(type: 102 | 103, values: readonly number[]): Uint8Array {
  const width = type === 103 ? 8 : 4;
  const bytes = new Uint8Array(120 + values.length * width + 4);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, type, true);
  view.setUint32(104, values.length, true);
  values.forEach((v, i) => (width === 8 ? view.setFloat64(120 + i * 8, v, true) : view.setInt32(120 + i * 4, v, true)));
  return bytes;
}
/** A list with its matrix header's tag: 2 vertex coordinates, 1 face loops, 4 normals, 3 their loops. */
const list = (tag: number | null, type: 102 | 103, values: readonly number[]): V8MatrixList => ({ tag, type, bytes: matrixData(type, values) });
const vertices = (...xyz: number[]): V8MatrixList => list(TAG_VERTICES, 103, xyz);
const loops = (...ints: number[]): V8MatrixList => list(TAG_FACE_LOOPS, 102, ints);
const mesh = (...lists: V8MatrixList[]): V8MeshElement => ({ style: STYLE_FACE_LOOPS, lists });
const near = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

{
  // the header fields the reader takes: a mesh header's style at 108, a matrix header's tag at 116
  const header = new Uint8Array(128);
  new DataView(header.buffer).setUint32(116, 4, true);
  new DataView(header.buffer).setUint32(108, 1, true);
  check(matrixTagOf(header) === 4 && meshStyleOf(header) === 1 && matrixTagOf(new Uint8Array(100)) === null, "a matrix header's tag is its u32 at 116, a mesh header's style its u32 at 108; a short record has none");

  // a square of four vertices in UORs (10000 to a metre), one quad face
  const square = [10000, 0, 0, 20000, 0, 0, 20000, 10000, 0, 10000, 10000, 0];
  const quad = readV8MeshSurfaces([mesh(vertices(...square), loops(1, 2, 3, 4, 0))], 10000);
  check(quad.surfaces.length === 1 && quad.surfaces[0].faces.length === 1, "vertex coordinates and their face loops make one surface of one face");
  check(quad.surfaces[0] !== undefined && near(quad.surfaces[0].faces[0], [1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0]), "the face's corners are the vertices in master units (UORs over 10000)");
  check(quad.skipped === 0, "a clean mesh skips nothing");

  // a hidden edge is a negative index; it still names its vertex
  const hidden = readV8MeshSurfaces([mesh(vertices(...square), loops(-1, -2, -3, 0))], 10000);
  check(hidden.surfaces.length === 1 && hidden.surfaces[0].faces.length === 1, "a negative index (a hidden edge) names its vertex as the positive one does");

  // the lists are told apart by their tags, not their values or order: normals first, and vertices within 1.25 UORs
  const unit = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
  const tagged = readV8MeshSurfaces([mesh(list(4, 103, [0, 0, 1, 0, 0, 1, 0, 0, 1]), list(3, 102, [1, 2, 3, 0]), vertices(...unit), loops(1, 2, 3, 4, 0))], 1);
  check(tagged.surfaces.length === 1 && tagged.skipped === 0 && near(tagged.surfaces[0].faces[0], unit), "normals and their loops are read past by tag, and small vertex coordinates are still vertices");

  // a face that names a vertex the list does not hold is left out, and the rest of its list is kept
  const badIndex = readV8MeshSurfaces([mesh(vertices(...square), loops(1, 2, 9, 0, 1, 2, 3, 0))], 10000);
  check(badIndex.skipped === 1 && badIndex.surfaces[0]?.faces.length === 1, "a face naming a missing vertex is skipped and the next face kept");

  // a face of fewer than three corners is left out
  const short = readV8MeshSurfaces([mesh(vertices(...square), loops(1, 2, 0, 1, 2, 3, 0))], 10000);
  check(short.skipped === 1 && short.surfaces[0]?.faces.length === 1, "a two-corner face is skipped");

  // a vertex list whose size does not match its count is refused, not read
  const torn: V8MatrixList = { ...vertices(...square), bytes: vertices(...square).bytes.slice(0, 120 + 8 * 11 + 4) };
  const tornRead = readV8MeshSurfaces([mesh(torn, loops(1, 2, 3, 0))], 10000);
  check(tornRead.surfaces.length === 0 && tornRead.skipped === 1, "a mesh whose vertex list is cut short is skipped, not read");

  // a mesh missing its vertices or its loops, untagged lists, and another style are each skipped
  check(readV8MeshSurfaces([mesh(loops(1, 2, 3, 0))], 10000).skipped === 1 && readV8MeshSurfaces([mesh(vertices(...square))], 10000).skipped === 1, "a mesh without vertex coordinates or without face loops is skipped");
  check(readV8MeshSurfaces([mesh(list(null, 103, square), list(null, 102, [1, 2, 3, 0]))], 10000).skipped === 1, "lists with no matrix header (no tag) make no surface");
  check(readV8MeshSurfaces([{ style: 6, lists: [vertices(...square), loops(1, 2, 3, 0)] }], 10000).skipped === 1, "a mesh of another style (a grid) is skipped");

  // without a UOR scale nothing is read
  const noScale = readV8MeshSurfaces([mesh(vertices(...square), loops(1, 2, 3, 4, 0))], 0);
  check(noScale.surfaces.length === 0 && noScale.skipped === 1, "a model with no UOR scale reads no mesh");
}

// ---- sheet definitions (the model header's paper name and candidate doubles), built in code --------

{
  // a sheet's header: its paper name as MicroStation writes it, a plot-area pair and four scale doubles, placed as the TxDOT ones are
  const b = new Uint8Array(512);
  const dv = new DataView(b.buffer);
  const name = new TextEncoder().encode("ANSI B (Cut Sheet)");
  b.set(name, 300);
  dv.setFloat64(40, 1374.99725, true);
  dv.setFloat64(48, 874.99825, true);
  for (const off of [200, 208, 216, 224]) dv.setFloat64(off, 1000 / 48, true);
  const h = headerOf("#000002", b);
  check(h.paper === "ANSI B (Cut Sheet)", "a sheet header's paper name is read from its text");
  check(h.plotArea.length === 2 && h.plotArea[0].offset === 40 && h.plotArea[1].offset === 48, "the plot-area pair is found at its offsets");
  check(h.scale.length === 4 && h.scale[0].offset === 200, "the four scale doubles are found at their offsets");
  check(headerOf("#000001", new Uint8Array(64)).paper === null, "a header with no paper name has none (an empty model)");
  let refused = false;
  try {
    await sheetHeadersOf(emptyCompound());
  } catch {
    refused = true;
  }
  check(refused, "a damaged compound file is refused by the sheet reader, not read as having no sheets");
}

// ---- placed cell names (XDATA CADKIT_GROUP on the exploded copy's entities), built in code ----------

{
  // a DXF entity carrying cadkit's CADKIT_GROUP record: its label is the name the entity is read under
  const dxf = [
    "0", "SECTION", "2", "ENTITIES",
    "0", "LINE", "8", "0", "10", "0", "20", "0", "11", "1", "21", "0",
    "1001", "CADKIT_GROUP", "1000", "ADTI_TEST",
    "0", "LINE", "8", "0", "10", "0", "20", "1", "11", "1", "21", "1",
    "0", "ENDSEC", "0", "EOF",
  ].join("\n");
  const d = parseDxf(dxf);
  check(d.entities.length === 2, "a DXF of two lines reads both");
  check(cellNameOf(d.entities[0]) === "ADTI_TEST", "an entity with the CADKIT_GROUP record is read under its cell's name");
  check(cellNameOf(d.entities[1]) === null, "an entity with no record is in no named cell");
}

// ---- real files, when a folder is given ------------------------------------------------------------

type Kinds = Record<string, number>;
/** A cadkit entity as the walk reads it: its kind (with its own fields), its colour and its layer. */
interface Leaf {
  readonly kind: { type: string } & Record<string, unknown>;
  readonly color: { type: string; r?: number; g?: number; b?: number };
  readonly layer?: string | null;
}
const add = (m: Kinds, k: string, n = 1): void => {
  m[k] = (m[k] ?? 0) + n;
};
const fmtKinds = (m: Kinds): string =>
  Object.entries(m)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, n]) => `${k}:${n}`)
    .join(" ") || "none";

/** DXF entity types grouped the way cadkit's kinds are. */
function dxfKind(e: DxfEntity): string {
  switch (e.type) {
    case "POINT":
      return "point";
    case "LINE":
      return "line";
    case "LWPOLYLINE":
    case "POLYLINE":
    case "SPLINE":
      return "polyline";
    case "CIRCLE":
      return "circle";
    case "ARC":
      return "arc";
    case "ELLIPSE":
      return "ellipse";
    case "TEXT":
    case "MTEXT":
      return "text";
    default:
      return e.type.toLowerCase();
  }
}

/** A bounding box of the drawing's points, from its entities' own coordinates (arcs by their centre and radius). */
function dxfExtent(d: DxfDrawing): string {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const put = (x: number, y: number, z = 0): void => {
    for (const [i, v] of [x, y, z].entries()) {
      if (v < lo[i]) lo[i] = v;
      if (v > hi[i]) hi[i] = v;
    }
  };
  for (const e of d.entities) {
    const s = e.shape;
    switch (s.kind) {
      case "point":
        put(s.at.x, s.at.y, s.z ?? 0);
        break;
      case "line":
        put(s.a.x, s.a.y, s.z?.[0] ?? 0);
        put(s.b.x, s.b.y, s.z?.[1] ?? 0);
        break;
      case "polyline":
        s.points.forEach((p, i) => put(p.x, p.y, s.z?.[i] ?? 0));
        break;
      case "text":
        put(s.at.x, s.at.y);
        break;
      case "arc":
        put(s.center.x - s.radius, s.center.y - s.radius);
        put(s.center.x + s.radius, s.center.y + s.radius);
        break;
      default:
        break;
    }
  }
  if (!Number.isFinite(lo[0])) return "empty";
  return `${lo.map((v) => v.toFixed(2)).join(",")} .. ${hi.map((v) => v.toFixed(2)).join(",")}`;
}

/** The 3D surfaces the reader made from mesh records: their count, their faces, and the faces' bounds in master units. */
function meshInfo(d: DxfDrawing): { surfaces: number; faces: number; box: string } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let surfaces = 0;
  let count = 0;
  for (const m of d.meshes) {
    if (m.type !== "DGN MESH") continue;
    surfaces++;
    for (const f of m.faces) {
      count++;
      for (let i = 0; i < f.length; i += 3)
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], f[i + k]);
          hi[k] = Math.max(hi[k], f[i + k]);
        }
    }
  }
  const box = count === 0 ? "none" : `${lo.map((v) => v.toFixed(2)).join(",")} .. ${hi.map((v) => v.toFixed(2)).join(",")}`;
  return { surfaces, faces: count, box };
}

/** A colour's hex from its channels. */
const hex = (r: number, g: number, b: number): string => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** A set's members, sorted and joined, for a row (at most a few, then a count). */
const listed = (set: Set<string>): string => {
  const a = [...set].sort();
  return a.length <= 6 ? a.join(" ") : `${a.slice(0, 6).join(" ")} (+${a.length - 6})`;
};

const samples = process.env.DGN_SAMPLES;
if (samples) {
  const cad = await loadCadkit();
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.(dgn|cel|dgnlib)$/i.test(n) ? [p] : [];
    });
  for (const file of walk(samples).sort()) {
    const name = file.slice(samples.length + 1);
    const bytes = new Uint8Array(readFileSync(file));
    if (!isDgnV8(bytes)) continue;
    try {
      const t0 = performance.now();
      const { drawing: d, info } = await readDgnV8(bytes);
      const ms = Math.round(performance.now() - t0);
      const mem = (cad.memoryBytes() / (1024 * 1024)).toFixed(0);

      // cadkit's own leaves: inserts opened into their parts, groups and text nodes emptied to their members
      const doc = cad.read(bytes);
      const leaves: Kinds = {};
      const texts: string[] = [];
      const cadColours = new Set<string>();
      const cadLayers = new Set<string>();
      let cadExtent = "";
      try {
        const flat = doc.clone();
        flat.explodeInserts();
        const walkEntities = (list: readonly Leaf[]): void => {
          for (const ent of list) {
            const k = ent.kind;
            if (k.type === "group") {
              walkEntities((k.children as unknown as Leaf[]) ?? []);
              continue;
            }
            add(leaves, k.type);
            if (ent.color.type === "rgb") cadColours.add(hex(ent.color.r ?? 0, ent.color.g ?? 0, ent.color.b ?? 0));
            else cadColours.add(ent.color.type);
            cadLayers.add(ent.layer ?? "0");
            if (k.type === "text") texts.push(String(k.value));
            if (k.type === "m_text") texts.push(String(k.plain));
          }
        };
        // a model's entities come in pages (cadkit's output limit per page), so every page is read
        for (const m of flat.models()) {
          let offset: number | null = 0;
          while (offset !== null) {
            const page = flat.entities(m.index, { offset, limit: 20000, maxOutputBytes: 64 << 20 });
            walkEntities(page.entities.map((p) => p.entity as unknown as Leaf));
            offset = page.next;
          }
        }
        const bb = flat.bbox(0);
        cadExtent = bb ? `${bb.min.map((v: number) => v.toFixed(2)).join(",")} .. ${bb.max.map((v: number) => v.toFixed(2)).join(",")}` : "empty";
        flat.free();
      } finally {
        doc.free();
      }

      // the named cells as cadkit places them (each placement's name, and its leaves, nested cells counted in their own),
      // and how many entities of the DXF route carry each name (cellNameOf: the innermost named group's label)
      const cellRows = new Map<string, { placements: number; leaves: number }>();
      {
        const doc3 = cad.read(bytes);
        try {
          const flat3 = doc3.clone();
          flat3.explodeInserts();
          const leavesIn = (list: readonly Leaf[]): number => list.reduce((n, ent) => n + (ent.kind.type === "group" ? leavesIn((ent.kind.children as unknown as Leaf[]) ?? []) : ent.kind.type === "unknown" ? 0 : 1), 0);
          const visitCells = (list: readonly Leaf[]): void => {
            for (const ent of list) {
              if (ent.kind.type !== "group") continue;
              if (ent.kind.group_kind === "cell" && typeof ent.kind.name === "string" && ent.kind.name !== "") {
                const row = cellRows.get(ent.kind.name) ?? { placements: 0, leaves: 0 };
                row.placements++;
                row.leaves += leavesIn((ent.kind.children as unknown as Leaf[]) ?? []);
                cellRows.set(ent.kind.name, row);
              }
              visitCells((ent.kind.children as unknown as Leaf[]) ?? []);
            }
          };
          let off3: number | null = 0;
          while (off3 !== null) {
            const page = flat3.entities(0, { offset: off3, limit: 20000, maxOutputBytes: 64 << 20 });
            visitCells(page.entities.map((p) => p.entity as unknown as Leaf));
            off3 = page.next;
          }
          flat3.free();
        } finally {
          doc3.free();
        }
      }
      // the sheet headers: each model with entities past model 0 is a sheet whose header names its paper, and each
      // empty model has none (on the TxDOT files; the probe reads the candidates and does not size a layout)
      if (info.models > 1) {
        const headers = new Map((await sheetHeadersOf(bytes)).map((h) => [h.storage, h]));
        const doc4 = cad.read(bytes);
        try {
          for (const m of doc4.models()) {
            if (m.index === 0) continue;
            const storage = String(m.props["dgn.storage"] ?? "");
            const h = headers.get(storage);
            if (!h) continue;
            const isSheet = m.entities > 0;
            console.log(`sheet ${name} | model ${m.index} ${m.name} | ${storage} | ${m.entities} top | paper ${h.paper ?? "none"} | plot ${h.plotArea.map((x) => `${x.offset}=${x.value.toFixed(5)}`).join(" ") || "none"} | scale ${h.scale.map((x) => `${x.offset}=${x.value.toFixed(5)}`).join(" ") || "none"} | header ${h.length} bytes`);
            if (name.endsWith("txdot-matt23.dgn") || name.endsWith("txdot-bb-b20-12.dgn") || name.endsWith("txdot-bb-afl-24.dgn") || name.endsWith("txdot-cd-pb-20.dgn")) {
              check(isSheet ? h.paper === "ANSI B (Cut Sheet)" && h.plotArea.length === 2 && h.scale.length === 4 : h.paper === null, `${name}: model ${m.index} (${m.entities} top) ${isSheet ? "is a sheet: its header names ANSI B with the plot pair and four scale doubles" : "is empty: its header names no paper"}`);
            }
          }
        } finally {
          doc4.free();
        }
      }
      const carried = new Map<string, number>();
      for (const e of d.entities) {
        const n = cellNameOf(e);
        if (n !== null) carried.set(n, (carried.get(n) ?? 0) + 1);
      }
      if (cellRows.size > 0) {
        const parts = [...cellRows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([n, r]) => `${n} ${r.placements}x/${r.leaves} leaves/${carried.get(n) ?? 0} entities`);
        console.log(`cells ${name} | ${parts.slice(0, 12).join(" ; ")}${parts.length > 12 ? ` ; (+${parts.length - 12} more)` : ""}`);
      }
      if (name.endsWith("dgnv8-writer/T06_cell_named.dgn")) {
        // the one placed cell of T06: its two polylines carry its name (the other labels are cadkit's point strings)
        check(cellRows.size === 1 && cellRows.get("ADTI_TEST")?.placements === 1 && carried.get("ADTI_TEST") === 2, `T06_cell_named.dgn: the one placed cell ADTI_TEST names its 2 entities (${[...carried.entries()].map(([n, c]) => `${n} ${c}`).join(", ")})`);
      }
      if (name.endsWith("txdot-matt23.dgn")) {
        // matt23's placed cells with a plain count of leaves: each one's entities carry its name, as many as cadkit places in it
        for (const [cell, want] of [["ARW", 440], ["GFB1", 17], ["GFB2", 30], ["GFN1", 34], ["GN Option 2", 3]] as const) {
          check(carried.get(cell) === want && cellRows.get(cell)?.leaves === want, `txdot-matt23.dgn: the placed cells ${cell} name ${want} entities, as cadkit places ${want} leaves in them (${carried.get(cell) ?? 0} and ${cellRows.get(cell)?.leaves ?? 0})`);
        }
      }
      // the DXF route: its entities by kind, and its texts
      const dxfKinds: Kinds = {};
      const dxfTexts: string[] = [];
      const dxfColours = new Set<string>();
      const dxfLayers = new Set<string>();
      for (const e of d.entities) {
        add(dxfKinds, dxfKind(e));
        dxfColours.add(`#${e.style.color.toString(16).padStart(6, "0")}`);
        dxfLayers.add(e.layer);
        if (e.shape.kind === "text") dxfTexts.push(e.shape.text);
      }
      // a blank text draws nothing and the DXF route leaves it out, so the comparison is of the texts that have a string
      const drawn = texts.filter((t) => t.trim() !== "");
      const sameTexts = JSON.stringify([...drawn].sort()) === JSON.stringify([...dxfTexts].sort());
      const leafTotal = Object.entries(leaves).filter(([k]) => k !== "group" && k !== "unknown").reduce((n, [, v]) => n + v, 0);
      const dxfTotal = d.entities.length;
      const skipped = JSON.stringify(d.skipped);
      const meshes = meshInfo(d);
      if (name.endsWith("v8_meshdata.dgn")) {
        // the public file with mesh elements: 9 meshes, each a vertex list with 24 quad faces
        check(meshes.surfaces === 9 && meshes.faces === 216, `v8_meshdata.dgn reads 9 surfaces of 216 faces (${meshes.surfaces} and ${meshes.faces})`);
      }
      console.log(
        `row ${name} | ${info.application ?? "no application"} | revision ${info.revision ?? "none"} | ${info.metersPerUnit ?? "no"} m/unit | ${info.is3d ? "3D" : "2D"} | models ${info.models} levels ${info.levels} top ${info.elements} | cadkit leaves ${leafTotal} [${fmtKinds(leaves)}] | DXF ${dxfTotal} [${fmtKinds(dxfKinds)}] meshes ${d.meshes.length} | texts ${texts.length} (blank ${texts.length - drawn.length}) / DXF ${dxfTexts.length} ${sameTexts ? "same" : "DIFFER"} | extent cadkit ${cadExtent} | DXF ${dxfExtent(d)} | colours cadkit ${listed(cadColours)} DXF ${listed(dxfColours)} | layers cadkit ${listed(cadLayers)} DXF ${listed(dxfLayers)} | skipped ${skipped} | cadkit warnings ${info.warnings.length} | mesh surfaces ${meshes.surfaces} faces ${meshes.faces} box ${meshes.box} | ${ms} ms, wasm ${mem} MB`,
      );
      // the file's models, one row each: cadkit's own list (every model is kind "model" there, so the sheets are told
      // by their names and their contents). Each model past model 0 that holds anything must come out as a DXF layout
      // (cadkit writes them so), with the same number of leaves on its paper; an empty one is left out
      if (info.models > 1) {
        const doc2 = cad.read(bytes);
        try {
          const modelRows: string[] = [];
          const modelLeaves: number[] = [];
          for (const m of doc2.models()) {
            let leavesOf = 0;
            const count = (list: readonly Leaf[]): void => {
              for (const ent of list) {
                if (ent.kind.type === "group") count((ent.kind.children as unknown as Leaf[]) ?? []);
                else if (ent.kind.type !== "unknown") leavesOf++;
              }
            };
            let offset: number | null = 0;
            while (offset !== null) {
              const page = doc2.entities(m.index, { offset, limit: 20000, maxOutputBytes: 64 << 20 });
              count(page.entities.map((p) => p.entity as unknown as Leaf));
              offset = page.next;
            }
            modelRows.push(`${m.index} ${m.name} ${m.entities} top ${leavesOf} leaves`);
            if (m.index > 0 && leavesOf > 0) modelLeaves.push(leavesOf);
          }
          const paper = (d.layouts ?? []).map((l) => l.paper.entities.length).sort((a, b) => a - b);
          console.log(`models ${name} | ${modelRows.join(" ; ")} | DXF layouts ${paper.length} paper leaves [${paper.join(", ")}] | skipped LAYOUT (empty) ${d.skipped["LAYOUT (empty)"] ?? 0}`);
          if (name.endsWith("txdot-matt23.dgn") || name.endsWith("txdot-bb-b20-12.dgn") || name.endsWith("txdot-bb-afl-24.dgn") || name.endsWith("txdot-cd-pb-20.dgn")) {
            // the four TxDOT files: every non-empty sheet model is a layout whose paper holds the model's leaves
            const want = [...modelLeaves].sort((a, b) => a - b);
            check(JSON.stringify(want) === JSON.stringify(paper), `${name}: each non-empty sheet model is a DXF layout with its leaves on the paper (${want.join(",")} and ${paper.join(",")})`);
          }
        } finally {
          doc2.free();
        }
      }
    } catch (e) {
      console.log(`row ${name} | ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures === 0 ? "all dgn V8 checks passed" : `${failures} dgn V8 check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
