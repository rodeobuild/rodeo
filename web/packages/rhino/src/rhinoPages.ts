// What a Rhino .3dm file says about its layouts that rhino3dm doesn't give: each layout's paper size, margins and page
// number, each detail's camera (where it looks from, which way, how much of the model it shows) and its scale, and the
// cameras of the model's viewports and named views. rhino3dm lists the views by name and gives a detail object only
// its rectangle on the page, so this reads those records from the file's own chunks (openNURBS' archive format)
// without opening it a second time in rhino3dm. The chunk walk and the settings records (grid, page settings, fonts,
// viewport locks) are in rhinoSettings.ts.
//
// The format, as openNURBS writes it: a 32-byte header ("3D Geometry File Format " and an 8-character
// version), then chunks, each a 4-byte type code and a length (4 bytes before version 50, 8 after); a
// code with the short bit carries its value in the length and has no body, and one with the CRC bit
// ends its body with a 4-byte checksum. The settings table holds the view lists and the settings attributes (the
// linetype display scale); the object table holds one record per object, a detail's being an ON_DetailView class
// record holding its ON_3dmView.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  chunkReader,
  constructionPlane,
  fontRecord,
  gridDefaults,
  guarded,
  pageSettings,
  viewportLocks,
  type Chunk,
  type RhinoConstructionPlane,
  type RhinoFont,
  type RhinoGridDefaults,
  type RhinoPageSettings,
  type RhinoViewportLocks,
} from "./rhinoSettings.ts";

export type { RhinoConstructionPlane, RhinoFont, RhinoGridDefaults, RhinoPageSettings, RhinoViewportLocks };

/** A camera as the file saves it, in the file's model units: Rhino's ON_Viewport. */
export interface RhinoCamera {
  readonly projection: "parallel" | "perspective";
  readonly location: readonly [number, number, number];
  /** the way it looks, and its up and right; unit vectors */
  readonly direction: readonly [number, number, number];
  readonly up: readonly [number, number, number];
  readonly right: readonly [number, number, number];
  /** the view's edges on its near plane, across and up from the camera's axis, and the near and far distances */
  readonly frustum: { readonly left: number; readonly right: number; readonly bottom: number; readonly top: number; readonly near: number; readonly far: number };
  /** the point it turns about, when the file has one */
  readonly target: readonly [number, number, number] | null;
  /** the camera locks and symmetries (ON_Viewport version 1.2 and later), null in older files */
  readonly locks: RhinoViewportLocks | null;
}

/** A view of the file's view lists: a model viewport, a layout's page, or a named view. */
export interface RhinoView {
  readonly name: string;
  readonly camera: RhinoCamera | null;
  /** the viewport's id: a layout's, which its page-space objects name as their viewport */
  readonly id: string | null;
  /** what the view is: a model viewport, a layout ("page") or a detail */
  readonly kind: "model" | "page" | "detail";
  /** a layout's paper, mm, and its page number (from 0), when the file gives them */
  readonly page: { readonly width: number; readonly height: number; readonly number: number } | null;
  /** the view's page settings (its paper, margins and printer), for any view whose file has them (version 1.2 of the view attributes) */
  readonly setup: RhinoPageSettings | null;
  /** the view's construction plane and grid, null when the file has none for it */
  readonly plane: RhinoConstructionPlane | null;
  /** whether the view shows its construction grid, its grid axes and the world axes; null when the file doesn't say */
  readonly showGrid: boolean | null;
  readonly showGridAxes: boolean | null;
  readonly showWorldAxes: boolean | null;
}

/** A detail object: its camera and name, in the order the file's details come in its object table. */
export interface RhinoDetail {
  readonly view: RhinoView;
  /** page units per model unit, as Rhino keeps the detail's scale; null before Rhino 5 */
  readonly pagePerModel: number | null;
}

export interface RhinoPages {
  /** the model viewports and the layouts' pages, in the file's order */
  readonly views: readonly RhinoView[];
  readonly named: readonly RhinoView[];
  readonly details: readonly RhinoDetail[];
  /**
   * the model's linetype display scale (ON_3dmSettings' m_linetype_display_scale), the first field of the settings
   * attributes chunk that Rhino 4 and later write; null when the file has no such chunk (Rhino 3 and before)
   */
  readonly linetypeScale: number | null;
  /** the document's grid defaults (the settings table's grid chunk), null when the file has none */
  readonly grid: RhinoGridDefaults | null;
  /** the font table's records (archives before 60; empty from 60, where the text styles are the dimension styles') */
  readonly fonts: readonly RhinoFont[];
  /** the named construction planes (TCODE_SETTINGS_NAMED_CPLANE_LIST), in the file's order; none in any public file */
  readonly namedPlanes: readonly RhinoConstructionPlane[];
}

const OBJECT_TABLE = 0x10000013;
const SETTINGS_TABLE = 0x10000015;
const FONT_TABLE = 0x10000019;
const VIEW_LIST = 0x20008037;
const NAMED_VIEW_LIST = 0x20008036;
const GRID_DEFAULTS = 0x2000803f;
const FONT_RECORD = 0x20008074;
const VIEW_CPLANE = 0x2000813b;
const VIEW_VIEWPORT = 0x2000823b;
const VIEW_SHOWCONGRID = 0xa000033b;
const VIEW_SHOWCONAXES = 0xa000043b;
const VIEW_SHOWWORLDAXES = 0xa000053b;
const VIEW_TARGET = 0x2000883b;
const VIEW_NAME = 0x20008a3b;
const VIEW_ATTRIBUTES = 0x20008c3b;
/** TCODE_SETTINGS_ATTRIBUTES: a version byte (1.6 from Rhino 4 and 5, 1.7 from Rhino 6), then the linetype display scale */
const SETTINGS_ATTRIBUTES = 0x20008134;
/** TCODE_SETTINGS_NAMED_CPLANE_LIST: a count, then a TCODE_VIEW_CPLANE chunk per named plane */
const NAMED_CPLANE_LIST = 0x20008035;
const OBJECT_RECORD_TYPE = 0x82000071;
const OPENNURBS_CLASS = 0x00027ffa;
const CLASS_DATA = 0x0002fffc;
/** ObjectType::Detail, the value of a detail's record type chunk */
const DETAIL_TYPE = 0x8000;

/**
 * The layouts, details and views of a .3dm file, or null when its chunks don't read as expected (an old
 * or damaged file): the caller then goes on without them. A setting that is short or damaged is left out alone.
 */
export function readRhinoPages(bytes: Uint8Array, withDetails = true): RhinoPages | null {
  const out = wasm.call(0, [bytes, withDetails]);
  return out === NO_WASM ? readRhinoPagesTs(bytes, withDetails) : (out as RhinoPages | null);
}

/** The TypeScript reader behind readRhinoPages (pages.rs gives the same to the bit once the module is handed over). */
export function readRhinoPagesTs(bytes: Uint8Array, withDetails = true): RhinoPages | null {
  try {
    return read(bytes, withDetails);
  } catch {
    return null;
  }
}

/** `withDetails` false skips the object table, which a file with no details needn't have walked. */
function read(b: Uint8Array, withDetails: boolean): RhinoPages | null {
  if (b.length < 40 || String.fromCharCode(...b.subarray(0, 24)) !== "3D Geometry File Format ") return null;
  const version = parseInt(String.fromCharCode(...b.subarray(24, 32)).trim(), 10);
  if (!Number.isFinite(version)) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const { chunk, kids, reader } = chunkReader(b, version);

  /** ON_Viewport: a camera, its id and, from version 1.2, its locks */
  const viewport = (c: Chunk): { camera: RhinoCamera | null; id: string | null } => {
    const r = reader(c.start, c.body);
    const minor = r.u8() & 15;
    const validCamera = r.i32();
    const validFrustum = r.i32();
    r.i32();
    const projection = r.i32();
    const location = r.v3();
    const direction = r.v3();
    r.v3(); // the up it was given, which need not be square to the direction
    // the camera's own frame: the frustum's edges run along its x (right) and y (up)
    const right = r.v3();
    const up = r.v3();
    r.v3();
    const [left, rightEdge, bottom, top, near, far] = [r.f64(), r.f64(), r.f64(), r.f64(), r.f64(), r.f64()];
    for (let i = 0; i < 6; i++) r.i32();
    const id = minor >= 1 ? r.uuid() : null;
    // the locks and symmetries are version 1.2 fields, so they come from minor 2 on; the target point from minor 3
    const locks = minor >= 2 ? viewportLocks(r) : null;
    let target: [number, number, number] | null = null;
    if (minor >= 3) target = r.v3();
    const camera: RhinoCamera | null =
      validCamera && validFrustum
        ? {
            projection: projection === 2 ? "perspective" : "parallel",
            location,
            direction: unit(direction),
            up: unit(up),
            right: unit(right),
            frustum: { left, right: rightEdge, bottom, top, near, far },
            target,
            locks,
          }
        : null;
    return { camera, id };
  };

  /** ON_3dmView's attributes: whether it is a model view, a layout or a detail, a layout's paper, and its page settings */
  const attributes = (c: Chunk): Pick<RhinoView, "kind" | "page" | "setup"> => {
    const r = reader(c.start, c.body);
    const minor = r.u8() & 15;
    if (minor < 1) return { kind: "model", page: null, setup: null };
    const type = r.i32();
    const width = r.f64();
    const height = r.f64();
    const kind = type === 1 ? "page" : type === 2 ? "detail" : "model";
    let number = 0;
    let setup: RhinoPageSettings | null = null;
    if (minor >= 2) {
      r.uuid(); // the view's id again
      r.v3(); // its page's bounding box
      r.v3();
      r.uuid(); // its display mode
      // the page settings are a chunk inside these attributes: none when the body ends here
      const settings = r.at < c.body ? chunk(r.at) : null;
      if (settings && settings.end <= c.body) setup = guarded(() => pageSettings(reader(settings.start, settings.body)));
      number = setup?.number ?? 0;
    }
    return { kind, page: kind === "page" && width > 0 && height > 0 ? { width, height, number } : null, setup };
  };

  /** ON_3dmView: its chunks up to the end of its table */
  const view = (start: number, end: number): RhinoView => {
    let name = "";
    let camera: RhinoCamera | null = null;
    let id: string | null = null;
    let target: [number, number, number] | null = null;
    let kind: RhinoView["kind"] = "model";
    let page: RhinoView["page"] = null;
    let setup: RhinoPageSettings | null = null;
    let plane: RhinoConstructionPlane | null = null;
    let showGrid: boolean | null = null;
    let showGridAxes: boolean | null = null;
    let showWorldAxes: boolean | null = null;
    for (const c of kids(start, end)) {
      if (c.code === VIEW_VIEWPORT) {
        const vp = guarded(() => viewport(c));
        if (vp) ({ camera, id } = vp);
      }
      else if (c.code === VIEW_NAME) name = guarded(() => reader(c.start, c.body).wideText()) ?? "";
      else if (c.code === VIEW_TARGET) target = guarded(() => reader(c.start, c.body).v3()) ?? null;
      else if (c.code === VIEW_ATTRIBUTES) ({ kind, page, setup } = guarded(() => attributes(c)) ?? { kind, page, setup });
      else if (c.code === VIEW_CPLANE) plane = guarded(() => constructionPlane(reader(c.start, c.body)));
      else if (c.code === VIEW_SHOWCONGRID) showGrid = c.value !== 0;
      else if (c.code === VIEW_SHOWCONAXES) showGridAxes = c.value !== 0;
      else if (c.code === VIEW_SHOWWORLDAXES) showWorldAxes = c.value !== 0;
    }
    // files before Rhino 6 keep the target point in the view rather than its viewport
    const cam = camera as RhinoCamera | null;
    if (cam && !cam.target && target) camera = { ...cam, target };
    return { name, camera, id, kind, page, setup, plane, showGrid, showGridAxes, showWorldAxes };
  };

  const views: RhinoView[] = [];
  const named: RhinoView[] = [];
  const details: RhinoDetail[] = [];
  const fonts: RhinoFont[] = [];
  const namedPlanes: RhinoConstructionPlane[] = [];
  let linetypeScale: number | null = null;
  let grid: RhinoGridDefaults | null = null;
  for (const table of kids(32, b.length)) {
    if (table.code === SETTINGS_TABLE) {
      for (const c of kids(table.start, table.body)) {
        if (c.code === SETTINGS_ATTRIBUTES && c.body - c.start >= 9 && dv.getUint8(c.start) >> 4 === 1) {
          const scale = dv.getFloat64(c.start + 1, true);
          if (Number.isFinite(scale) && scale > 0) linetypeScale = scale;
        }
        if (c.code === GRID_DEFAULTS) grid = guarded(() => gridDefaults(reader(c.start, c.body)));
        if (c.code === NAMED_CPLANE_LIST) {
          // a count, then a plane chunk for each named plane (the same body as a view's plane)
          const count = guarded(() => reader(c.start, c.body).i32()) ?? 0;
          let n = 0;
          for (const plane of kids(c.start + 4, c.body)) {
            if (n++ >= count) break;
            const plan = guarded(() => constructionPlane(reader(plane.start, plane.body)));
            if (plan) namedPlanes.push(plan);
          }
        }
        if (c.code !== VIEW_LIST && c.code !== NAMED_VIEW_LIST) continue;
        // the list's count, then a record per view
        const into = c.code === VIEW_LIST ? views : named;
        for (const record of kids(c.start + 4, c.body)) into.push(view(record.start, record.body));
      }
    } else if (table.code === FONT_TABLE) {
      for (const record of kids(table.start, table.body)) {
        if (record.code !== FONT_RECORD) continue;
        // the record holds the font as a class: its class data is ON_Font::WriteV5
        const cls = [...kids(record.start, record.body)].find((x) => x.code === OPENNURBS_CLASS);
        const data = cls ? [...kids(cls.start, cls.body)].find((x) => x.code === CLASS_DATA) : undefined;
        const font = data ? guarded(() => fontRecord(reader(data.start, data.body))) : null;
        if (font) fonts.push(font);
      }
    } else if (table.code === OBJECT_TABLE && withDetails) {
      for (const record of kids(table.start, table.body)) {
        const parts = [...kids(record.start, record.body)];
        if (parts.find((x) => x.code === OBJECT_RECORD_TYPE)?.value !== DETAIL_TYPE) continue;
        const cls = parts.find((x) => x.code === OPENNURBS_CLASS);
        const data = cls ? [...kids(cls.start, cls.body)].find((x) => x.code === CLASS_DATA) : undefined;
        if (!data) continue;
        // ON_DetailView: { major, minor, { its ON_3dmView }, { its boundary curve }, minor ≥ 1: page per model ratio }
        const found = guarded(() => {
          const outer = chunk(data.start);
          const r = reader(outer.start, outer.body);
          r.i32();
          const minor = r.i32();
          const inner = chunk(r.at);
          const v = reader(inner.start, inner.body);
          v.i32();
          v.i32();
          const detail = view(v.at, inner.body);
          const boundary = chunk(inner.end);
          const ratio = minor >= 1 ? dv.getFloat64(boundary.end, true) : null;
          return { detail, ratio };
        });
        if (found) details.push({ view: found.detail, pagePerModel: found.ratio !== null && Number.isFinite(found.ratio) && found.ratio > 0 ? found.ratio : null });
      }
    }
  }
  return { views, named, details, linetypeScale, grid, fonts, namedPlanes };
}

function unit(v: readonly number[]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
