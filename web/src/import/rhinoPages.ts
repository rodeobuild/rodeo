// What a Rhino .3dm file says about its layouts that rhino3dm doesn't give: each layout's paper size and
// page number, each detail's camera (where it looks from, which way, how much of the model it shows) and
// its scale, and the cameras of the model's viewports and named views. rhino3dm lists the views by name
// and gives a detail object only its rectangle on the page, so this reads those records from the file's
// own chunks (openNURBS' archive format) without opening it a second time in rhino3dm.
//
// The format, as openNURBS writes it: a 32-byte header ("3D Geometry File Format " and an 8-character
// version), then chunks, each a 4-byte type code and a length (4 bytes before version 50, 8 after); a
// code with the short bit carries its value in the length and has no body, and one with the CRC bit
// ends its body with a 4-byte checksum. The settings table holds the view lists and the settings attributes (the
// linetype display scale); the object table holds one record per object, a detail's being an ON_DetailView class
// record holding its ON_3dmView.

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
}

const SHORT = 0x80000000;
const CRC = 0x8000;
const END_OF_TABLE = 0xffffffff;
const OBJECT_TABLE = 0x10000013;
const SETTINGS_TABLE = 0x10000015;
const VIEW_LIST = 0x20008037;
const NAMED_VIEW_LIST = 0x20008036;
const VIEW_VIEWPORT = 0x2000823b;
const VIEW_TARGET = 0x2000883b;
const VIEW_NAME = 0x20008a3b;
const VIEW_ATTRIBUTES = 0x20008c3b;
/** TCODE_SETTINGS_ATTRIBUTES: a version byte (1.6 from Rhino 4 and 5, 1.7 from Rhino 6), then the linetype display scale */
const SETTINGS_ATTRIBUTES = 0x20008134;
const OBJECT_RECORD_TYPE = 0x82000071;
const OPENNURBS_CLASS = 0x00027ffa;
const CLASS_DATA = 0x0002fffc;
/** ObjectType::Detail, the value of a detail's record type chunk */
const DETAIL_TYPE = 0x8000;

interface Chunk {
  readonly code: number;
  /** the length, or a short chunk's value */
  readonly value: number;
  readonly start: number;
  /** where the next chunk starts */
  readonly end: number;
  /** where the body's bytes end (before a checksum) */
  readonly body: number;
}

/**
 * The layouts, details and views of a .3dm file, or null when its chunks don't read as expected (an old
 * or damaged file): the caller then goes on without them.
 */
export function readRhinoPages(bytes: Uint8Array, withDetails = true): RhinoPages | null {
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
  const wide = version >= 50;
  const lengthSize = wide ? 8 : 4;

  const chunk = (at: number): Chunk => {
    const code = dv.getUint32(at, true);
    const value = wide ? Number(dv.getBigInt64(at + 4, true)) : dv.getInt32(at + 4, true);
    const bare = code === END_OF_TABLE || (code & SHORT) !== 0;
    const start = at + 4 + lengthSize;
    const end = bare ? start : start + value;
    return { code, value, start, end, body: bare ? start : end - ((code & CRC) !== 0 ? 4 : 0) };
  };
  function* kids(start: number, end: number): Generator<Chunk> {
    let at = start;
    while (at + 4 + lengthSize <= end) {
      const c = chunk(at);
      if (c.end > end || c.end < at) return;
      yield c;
      if (c.code === END_OF_TABLE || c.end === at) return;
      at = c.end;
    }
  }
  /** a cursor over a chunk's body */
  const cursor = (at: number) => ({
    at,
    i32(): number {
      const v = dv.getInt32(this.at, true);
      this.at += 4;
      return v;
    },
    u8(): number {
      return dv.getUint8(this.at++);
    },
    f64(): number {
      const v = dv.getFloat64(this.at, true);
      this.at += 8;
      return v;
    },
    v3(): [number, number, number] {
      return [this.f64(), this.f64(), this.f64()];
    },
    uuid(): string {
      const hex = (n: number, w: number): string => n.toString(16).padStart(w, "0");
      const d1 = dv.getUint32(this.at, true);
      const d2 = dv.getUint16(this.at + 4, true);
      const d3 = dv.getUint16(this.at + 6, true);
      const d4 = [...b.subarray(this.at + 8, this.at + 16)].map((x) => hex(x, 2)).join("");
      this.at += 16;
      return `${hex(d1, 8)}-${hex(d2, 4)}-${hex(d3, 4)}-${d4.slice(0, 4)}-${d4.slice(4)}`;
    },
    text(): string {
      const n = dv.getUint32(this.at, true);
      this.at += 4;
      let s = "";
      for (let i = 0; i < n; i++) {
        const c = dv.getUint16(this.at + 2 * i, true);
        if (c) s += String.fromCharCode(c);
      }
      this.at += 2 * n;
      return s;
    },
  });

  /** ON_Viewport: a camera and its id */
  const viewport = (c: Chunk): { camera: RhinoCamera | null; id: string | null } => {
    const r = cursor(c.start);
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
    let target: [number, number, number] | null = null;
    if (minor >= 3) {
      r.at += 5; // the locks and symmetries, a byte each
      target = r.v3();
    }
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
          }
        : null;
    return { camera, id };
  };

  /** ON_3dmView's attributes: whether it is a model view, a layout or a detail, and a layout's paper */
  const attributes = (c: Chunk): Pick<RhinoView, "kind" | "page"> => {
    const r = cursor(c.start);
    const minor = r.u8() & 15;
    if (minor < 1) return { kind: "model", page: null };
    const type = r.i32();
    const width = r.f64();
    const height = r.f64();
    const kind = type === 1 ? "page" : type === 2 ? "detail" : "model";
    let number = 0;
    if (minor >= 2) {
      r.uuid(); // the view's id again
      r.v3(); // its page's bounding box
      r.v3();
      r.uuid(); // its display mode
      const settings = chunk(r.at);
      const p = cursor(settings.start);
      p.i32(); // the page settings' version
      p.i32();
      number = p.i32();
    }
    return { kind, page: kind === "page" && width > 0 && height > 0 ? { width, height, number } : null };
  };

  /** ON_3dmView: its chunks up to the end of its table */
  const view = (start: number, end: number): RhinoView => {
    let name = "";
    let camera: RhinoCamera | null = null;
    let id: string | null = null;
    let target: [number, number, number] | null = null;
    let kind: RhinoView["kind"] = "model";
    let page: RhinoView["page"] = null;
    for (const c of kids(start, end)) {
      if (c.code === VIEW_VIEWPORT) ({ camera, id } = viewport(c));
      else if (c.code === VIEW_NAME) name = cursor(c.start).text();
      else if (c.code === VIEW_TARGET) target = cursor(c.start).v3();
      else if (c.code === VIEW_ATTRIBUTES) ({ kind, page } = attributes(c));
    }
    // files before Rhino 6 keep the target point in the view rather than its viewport
    const cam = camera as RhinoCamera | null;
    if (cam && !cam.target && target) camera = { ...cam, target };
    return { name, camera, id, kind, page };
  };

  const views: RhinoView[] = [];
  const named: RhinoView[] = [];
  const details: RhinoDetail[] = [];
  let linetypeScale: number | null = null;
  for (const table of kids(32, b.length)) {
    if (table.code === SETTINGS_TABLE) {
      for (const c of kids(table.start, table.body)) {
        if (c.code === SETTINGS_ATTRIBUTES && c.body - c.start >= 9 && dv.getUint8(c.start) >> 4 === 1) {
          const scale = dv.getFloat64(c.start + 1, true);
          if (Number.isFinite(scale) && scale > 0) linetypeScale = scale;
        }
        if (c.code !== VIEW_LIST && c.code !== NAMED_VIEW_LIST) continue;
        // the list's count, then a record per view
        const into = c.code === VIEW_LIST ? views : named;
        for (const record of kids(c.start + 4, c.body)) into.push(view(record.start, record.body));
      }
    } else if (table.code === OBJECT_TABLE && withDetails) {
      for (const record of kids(table.start, table.body)) {
        const parts = [...kids(record.start, record.body)];
        if (parts.find((x) => x.code === OBJECT_RECORD_TYPE)?.value !== DETAIL_TYPE) continue;
        const cls = parts.find((x) => x.code === OPENNURBS_CLASS);
        const data = cls ? [...kids(cls.start, cls.body)].find((x) => x.code === CLASS_DATA) : undefined;
        if (!data) continue;
        // ON_DetailView: { major, minor, { its ON_3dmView }, { its boundary curve }, minor ≥ 1: page per model ratio }
        const outer = chunk(data.start);
        const r = cursor(outer.start);
        r.i32();
        const minor = r.i32();
        const inner = chunk(r.at);
        const v = cursor(inner.start);
        v.i32();
        v.i32();
        const detail = view(v.at, inner.body);
        const boundary = chunk(inner.end);
        const ratio = minor >= 1 ? dv.getFloat64(boundary.end, true) : null;
        details.push({ view: detail, pagePerModel: ratio !== null && Number.isFinite(ratio) && ratio > 0 ? ratio : null });
      }
    }
  }
  return { views, named, details, linetypeScale };
}

function unit(v: readonly number[]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
