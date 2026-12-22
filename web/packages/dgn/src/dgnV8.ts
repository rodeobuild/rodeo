// MicroStation V8 design files (.dgn): the OLE compound file reading side, through
// cadkit-wasm (MIT OR Apache-2.0, from github.com/TNYCL/cadkit, a clean-room Rust reader built to
// WebAssembly; version 0.5.6). Rodeo's own reader (read.ts) takes V7 only: V8 keeps its elements in
// zlib-compressed pages whose layout is not public, so cadkit reads them and gives back a document.
// Rodeo takes that document the way a DXF comes in: cadkit writes it as a DXF (its levels become the
// DXF layers, its cells blocks, its colours and line styles the entity's own), and the DXF reader
// (packages/dxf/src/read.ts, parseDxf) reads the bytes, so a V8 file draws through the same path as a DXF.
//
// cadkit-wasm loads its own .wasm, so it is imported lazily: only a V8 file pays for it. In the browser
// its default export (init) fetches that .wasm; under Node the package is ready on load.

import type { CadDocument, Color, Entity, EntityPageOptions, WarningInfo } from "cadkit-wasm";
import { isCompoundFile } from "@rodeo.build/codecs";
import { parseDxf } from "@rodeo.build/dxf";
import type { DxfDrawing, DxfEntity, DxfMesh } from "@rodeo.build/dxf/read";
import { readDgnV8Revision } from "./dgnV8Header.ts";
import { matrixTagOf, meshStyleOf, readV8MeshSurfacesRouted, TAG_VERTICES, type V8MatrixList, type V8MeshElement } from "./dgnV8Mesh.ts";

/** The cadkit-wasm module, as its browser declarations give it. */
type Cadkit = typeof import("cadkit-wasm");

let loaded: Promise<Cadkit> | null = null;

/**
 * The cadkit-wasm module, loaded and initialised once. A failed load is forgotten, so a later
 * try loads it again.
 */
export function loadCadkit(): Promise<Cadkit> {
  if (!loaded) {
    loaded = (async () => {
      const mod = await import("cadkit-wasm");
      // the browser build needs its .wasm fetched; the Node build has none to fetch and no init
      if (typeof mod.default === "function") await mod.default();
      return mod;
    })();
    loaded.catch(() => {
      loaded = null;
    });
  }
  return loaded;
}

/** The facts of a V8 file that cadkit reads from its header and models, before anything is drawn. */
export interface DgnV8Info {
  /** the application that wrote the file, as its summary gives it (e.g. "Teigha DGN 4.02.2.0"); null when none */
  readonly application: string | null;
  /** the text code page the file names, when it names one */
  readonly codepage: string | null;
  /** metres per master unit, as the file's units give them; null when the file names none */
  readonly metersPerUnit: number | null;
  readonly is3d: boolean | null;
  /** the file's format revision from its Dgn~H stream (5, 9, 102, 103, 104, 202 on the public files); null when it states none (see dgnV8Header.ts) */
  readonly revision: number | null;
  /** how many models the file holds (sheets and 2D and 3D models alike) */
  readonly models: number;
  /** the number of levels (layers) in the file's level table */
  readonly levels: number;
  /** the top-level elements of the first model, before its groups and cells are opened */
  readonly elements: number;
  /** what cadkit says it could not read or did not keep, as it reports it */
  readonly warnings: readonly WarningInfo[];
}

/** A V8 file read as a DXF drawing, with what it holds in cadkit's own terms. */
export interface DgnV8Read {
  readonly drawing: DxfDrawing;
  readonly info: DgnV8Info;
}

/** Whether the bytes are a compound file, which a V8 design file is (other compound files are refused by cadkit). */
export function isDgnV8(bytes: Uint8Array): boolean {
  return isCompoundFile(bytes);
}

/**
 * A V8 design file read by cadkit and then by the DXF reader. Throws when cadkit does not read the file as
 * a DGN (a compound file of another kind, or a damaged one), with cadkit's own message.
 */
export async function readDgnV8(bytes: Uint8Array): Promise<DgnV8Read> {
  const cad = await loadCadkit();
  let summary: ReturnType<Cadkit["inspect"]>;
  try {
    summary = cad.inspect(bytes);
  } catch (err) {
    throw new Error(`not a MicroStation V8 design file: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (summary.format !== "dgn_v8") throw new Error(`not a MicroStation V8 design file (cadkit reads it as ${summary.format})`);
  const revision = await readDgnV8Revision(bytes);
  const doc = cad.read(bytes);
  try {
    const info = doc.info();
    // a drawing with a named cell is written from a copy with its inserts opened, not from the document: cadkit's
    // DXF writes a placed cell's entities flat there, each with the cell's name as an XDATA record (CADKIT_GROUP),
    // which the insert's shared definition does not carry (see cellNameOf). On matt23 the copy also draws the hatch
    // lines and ellipses cadkit holds and the insert route left out (the ledger's Cells line). A drawing with no named
    // cell keeps the insert route: the copy loses a tag that comes in as an attribute there (constructed_tags.dgn).
    const flat = doc.clone();
    try {
      flat.explodeInserts();
      const source = hasNamedCell(entitiesOf(flat, 0, ["group"])) ? flat : doc;
      const written = source.toDxfBytesWithReport();
      // the drawing's units are cadkit's own (its metres per unit), which win over the DXF header's $INSUNITS
      const drawing = parseDxf(written.bytes);
      const metersPerUnit = summary.units?.meters_per_unit ?? null;
      const skipped: Record<string, number> = { ...drawing.skipped };
      for (const w of written.warnings) {
        // the mesh elements are read here from their bytes (below), so the writer's warning for them is not a skip
        if (MESH_WARNING.test(w.message.split(":")[0] ?? "")) continue;
        const key = skippedKey(w);
        skipped[key] = (skipped[key] ?? 0) + 1;
      }
      // a text whose string is blank draws nothing, and the DXF reader counts it as a skipped TEXT: those are not
      // skips, so they come out of the count (the copy's texts are the ones the DXF route sees, cells opened)
      if ((skipped.TEXT ?? 0) > 0) {
        const blank = Math.min(blankTextsOf(source), skipped.TEXT);
        if (blank === skipped.TEXT) delete skipped.TEXT;
        else skipped.TEXT -= blank;
      }
      const unknown = doc.stats().unknownTypes;
      const hasMeshes = (unknown["dgn.type_102"] ?? 0) + (unknown["dgn.type_103"] ?? 0) > 0;
      const meshes = hasMeshes ? await meshesOf(cad, bytes) : null;
      if (meshes && meshes.skipped > 0) skipped["DGN mesh element"] = meshes.skipped;
      const warnings = doc.warnings();
      return {
        drawing: {
          ...drawing,
          meshes: meshes ? [...drawing.meshes, ...meshes.drawn] : drawing.meshes,
          skipped,
          mmPerUnit: metersPerUnit !== null ? metersPerUnit * 1000 : drawing.mmPerUnit,
        },
        info: {
          application: summary.application,
          codepage: summary.codepage,
          metersPerUnit,
          is3d: summary.is_3d,
          revision,
          models: info.models.length,
          levels: info.layerCount,
          elements: info.models[0]?.entities ?? 0,
          warnings,
        },
      };
    } finally {
      flat.free();
    }
  } finally {
    doc.free();
  }
}

/**
 * The label of the innermost named group an entity is in, as cadkit's DXF writer gives it (the XDATA record
 * CADKIT_GROUP, group 1000), or null when it is in none. For a placed cell that is the cell's name (matt23's
 * "GFB2", T06's "ADTI_TEST"); the writer gives every named group that record too, so a point string's entities
 * carry "point string" and the outer cell's name is lost where a cell sits inside another. An unnamed cell
 * has no label.
 */
export function cellNameOf(entity: DxfEntity): string | null {
  const pairs = entity.xdata?.CADKIT_GROUP;
  const name = pairs?.find((p) => p.code === 1000)?.value;
  return name === undefined || name === "" ? null : name;
}

/**
 * The name a cadkit warning that the DXF writer raised is counted under in the import's "skipped" list:
 * "dgn.type_36" becomes "DGN type 36", so the toast names the element type that was left out.
 */
export function skippedKey(w: WarningInfo): string {
  const m = /^dgn\.type_(\d+)$/.exec(w.message.split(":")[0] ?? "");
  if (m) return `DGN type ${m[1]}`;
  return w.message.split(":")[0] || w.code;
}

/** The writer's warning for a mesh element (type 102 or 103), which readDgnV8 reads from the bytes instead. */
const MESH_WARNING = /^dgn\.type_10[23]$/;

/** Whether a placed cell with a name is among `entities` or the groups in them. */
export function hasNamedCell(entities: readonly Entity[]): boolean {
  return entities.some((e) => e.kind.type === "group" && ((e.kind.group_kind === "cell" && !!e.kind.name) || hasNamedCell(e.kind.children)));
}

/**
 * The entities of one model, every page of them, as cadkit gives them (top level; groups hold their own), or only those of
 * `kinds`: each crosses as an object, so a caller names the kinds it looks at.
 */
function entitiesOf(doc: CadDocument, model: number, kinds?: EntityPageOptions["kinds"]): Entity[] {
  const out: Entity[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page = doc.entities(model, { offset, limit: 20000, maxOutputBytes: 64 << 20, ...(kinds ? { kinds } : {}) });
    for (const p of page.entities) out.push(p.entity);
    offset = page.next;
  }
  return out;
}

/**
 * How many text elements of model 0 have a blank string, counted in the copy the DXF route is written from (its
 * inserts opened, so cell contents are counted too). A blank text draws nothing.
 */
function blankTextsOf(flat: CadDocument): number {
  return blankTextCount(entitiesOf(flat, 0, ["group", "text"]));
}

/** The text elements among `entities` (groups opened) whose string is blank. */
export function blankTextCount(entities: readonly Entity[]): number {
  let blank = 0;
  const visit = (list: readonly Entity[]): void => {
    for (const e of list) {
      if (e.kind.type === "group") visit(e.kind.children);
      else if (e.kind.type === "text" && e.kind.value.trim() === "") blank++;
    }
  };
  visit(entities);
  return blank;
}

/**
 * The 3D surfaces of model 0's meshes, which cadkit keeps as unknown records: a mesh header (105) holding matrix
 * headers (101), each with its list (102 or 103), read from their raw bytes (cadkit's keepRaw read, which only a
 * file with such records pays for; dgnV8Mesh.ts has the layout). A surface takes its layer and colour from its
 * vertex list, a ByLayer colour its layer's. Meshes inside a cell are left out: a cell's own coordinates would need
 * its transform, which is not applied here. Meshes the reader cannot make a surface of are counted as skipped.
 */
/** The mesh elements of model 0, read from their raw bytes, with what the drawing needs of them (see meshesOf). */
export interface V8MeshesRead {
  /** the meshes in file order */
  readonly meshes: V8MeshElement[];
  /** each mesh's vertex list entity (its layer and colour), or the mesh's own when it has none */
  readonly owners: Entity[];
  /** the meshes inside cells, which are left out */
  readonly inCell: number;
  readonly uorPerMaster: number;
  /** whether the global origin is not zero (such a file keeps its meshes out) */
  readonly originSet: boolean;
  /** each layer's colour (a packed RGB, or null) */
  readonly layerColours: Map<string, number | null>;
}

/** A cadkit colour as a packed RGB number, or null when it is not a true colour. */
function rgbOf(c: Color | null | undefined): number | null {
  return c?.type === "rgb" ? ((c.r ?? 0) << 16) | ((c.g ?? 0) << 8) | (c.b ?? 0) : null;
}

/** The mesh elements of model 0 read from their raw bytes (cadkit's keepRaw read); see meshesOf for what they make. */
export function v8MeshesOf(cad: Cadkit, bytes: Uint8Array): V8MeshesRead {
  const raw = cad.read(bytes, { keepRaw: true });
  try {
    const model = raw.models().find((m) => m.index === 0);
    const uorPerMaster = Number(model?.props["dgn.uor_per_master"] ?? 0);
    const origin = model?.props["dgn.global_origin"];
    // the file's UORs to master units; a global origin that is not zero is not applied, so such a file keeps its meshes out
    const originSet = Array.isArray(origin) && origin.some((v) => v !== 0);
    const meshes: V8MeshElement[] = [];
    /** each mesh's vertex list entity (its layer and colour), or the mesh's own when it has none */
    const owners: Entity[] = [];
    let inCell = 0;
    /** a mesh's lists, each with the tag of the matrix header before it (a list with none before it is untagged) */
    const listsOf = (children: readonly Entity[]): { lists: V8MatrixList[]; vertexOwner: Entity | null } => {
      const lists: V8MatrixList[] = [];
      let vertexOwner: Entity | null = null;
      const take = (e: Entity, tag: number | null): void => {
        const code = e.raw?.type_code;
        if (e.kind.type !== "unknown" || (code !== 102 && code !== 103)) return;
        lists.push({ tag, type: code, bytes: new Uint8Array(e.raw?.bytes ?? []) });
        if (tag === TAG_VERTICES && code === 103) vertexOwner = e;
      };
      // each matrix header comes just before its list, beside it in the mesh (cadkit gives it as an empty group)
      let tag: number | null = null;
      for (const c of children) {
        if (c.raw?.type_code === 101) {
          tag = matrixTagOf(new Uint8Array(c.raw.bytes ?? []));
          continue;
        }
        take(c, tag);
        tag = null;
      }
      return { lists, vertexOwner };
    };
    const visit = (list: readonly Entity[], inCellGroup: boolean): void => {
      for (const e of list) {
        const k = e.kind;
        if (k.type !== "group") continue;
        if (e.raw?.type_code === 105) {
          if (inCellGroup) {
            inCell++;
            continue;
          }
          const { lists, vertexOwner } = listsOf(k.children);
          meshes.push({ style: meshStyleOf(new Uint8Array(e.raw.bytes ?? [])), lists });
          owners.push(vertexOwner ?? e);
          continue;
        }
        visit(k.children, inCellGroup || k.group_kind === "cell");
      }
    };
    visit(entitiesOf(raw, 0), false);
    const layerColours = new Map(raw.layers().map((l) => [l.name, rgbOf(l.color)]));
    return { meshes, owners, inCell, uorPerMaster, originSet, layerColours };
  } finally {
    raw.free();
  }
}

async function meshesOf(cad: Cadkit, bytes: Uint8Array): Promise<{ drawn: DxfMesh[]; skipped: number }> {
  const v = v8MeshesOf(cad, bytes);
  if (v.originSet || !(v.uorPerMaster > 0)) return { drawn: [], skipped: v.meshes.length + v.inCell };
  const read = readV8MeshSurfacesRouted(v.meshes, v.uorPerMaster);
  const drawn: DxfMesh[] = read.surfaces.map((s) => {
    const owner = v.owners[s.mesh];
    const layer = owner.layer ?? "0";
    // a true colour is its own (cadkit gives DGN's palette colours as true colours); ByLayer takes its layer's; anything else black
    const color = rgbOf(owner.color) ?? (owner.color.type === "by_layer" ? v.layerColours.get(layer) ?? 0 : 0);
    return { type: "DGN MESH", layer, style: { color, weight: null, lineType: null }, faces: s.faces };
  });
  return { drawn, skipped: read.skipped + v.inCell };
}
