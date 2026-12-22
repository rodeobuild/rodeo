// The drawings Archicad places on its layouts (the plans, sections, elevations, details, schedules a sheet shows): the
// Drawing element (class 528cbe2d…), the settings it links (e30734ba…) and the view settings those link (9ac5e679…), which
// say what the drawing shows. Checked on the 921 of fourteen public samples and a private one, Archicad 23 to
// 30 (docs/formats/pln.md, "Placed drawing on a layout").
//
// The element. Its header is the drawn elements' (drafting.ts's headerOf: order, layer, sequence); its class's own part starts
// at c, and every offset below is the same in the 25 and the 27 chains:
//   c+16    two f64: where the drawing's anchor stands on the paper, metres
//   c+32    02 01, a u32 length, then that many bytes: 01 1f 00, the paper box (x0, y0, x1, y1 at +9) and the clip polygon
//           (+41, laid as a fill's: drafting.ts's polygonAt), both on the paper, the turn already in them
//   B       (after the block) a u32, then a u32 n; at B + 19 + 8n the drawing's own name (01 00, u32, UTF-16; empty when it
//           takes its view's), two bytes, its own number, two bytes (the second 1 or 0: not known)
//   R       after those: the magnification (f64), the turn (f64, radians, anticlockwise), at R+17 the anchor point (u8, 1 to 9,
//           by rows from the top left); at R+16 and R+29 a u8 each, either of them 1 where the drawing is anchored by its
//           view's own origin instead (what tells the two apart isn't known)
//   E-97    (E: where the links start) the scale (f64: 0.01 for 1:100); at E-73 the part of the view it shows (four f64: x0, y0,
//           x1, y1 in the view's metres, before the clip)
// So a point m of the view lands on the paper at position + scale * magnification * turn(m - anchor), the anchor being the
// view's origin, or that point of the box at E-73. (Every drawing anchored by a point of its box has a frame that is that box
// on the paper; the frame of every one anchored by the origin lies over its box so placed.)
//
// The view settings: at 62 (or 66) six strings, one after another: the view's ID, its name, its path in the view map (it starts
// with a backslash), its layer combination, a name not known, its dimension standard. Then u32 the view's scale, and a four
// letter kind, stored back to front: STOR a story's plan, SECT, ELEV, INTE, DEDR a detail, DRAF a worksheet, DF3D a 3D
// document, PERS and AXON 3D views, IESV a schedule, TOCV an index, APIM one an add-on makes, by its name (its picture is a table
// drawn at the view's scale in the one sample that has them). At the kind + 44 the GUID of the
// database it shows (a section, elevation, interior elevation, detail, worksheet or 3D document; zeros for the others); at the
// kind + 66 the GUID of the navigator's item: for STOR the story's, which leads to the story by three links (918a8d05…,
// 67acb625…, EDB::Floor), for IESV the schedule's, which leads to its definition (docs/formats/pln.md, "Schedule").
//
// The settings also link the picture Archicad keeps of the drawing as it last drew it, by one of two kinds (K_PICTURES).
//
// A drawing placed from a file (a picture, a PDF, a DWG) links settings of a class of their own by the same kind
// (FILE_SETTINGS_CLASSES: Archicad 27's, then 28's and 29's), which link its picture as the others do, no view, and the file's
// record (FILE_CLASS, by K_FILES): from OBJECT_DATA 03 00 00 01 00 01 03, u32 length, u32, then its path (+15: 01 00, u32, UTF-16),
// and after that its name again. Checked on the 97 of six public samples.

import { DATABASE_CLASSES, DRAFTING_LINKS, headerOf, linksOf, polygonAt, View, type DatabaseKind, type Polygon } from "./drafting.ts";
import { hex, OBJECT_DATA, u32, utf16At, type ArchicadObject, type ObjectsByClass } from "./objects.ts";

export const PLACED_DRAWING_CLASS = "528cbe2db393b546a0a92492c45c2ab3";
const DRAWING_SETTINGS_CLASS = "e30734bafd8ab74e9f53f197ff35c20e";
const FILE_SETTINGS_CLASSES: readonly string[] = ["0ddd7bb48148924eb30f1cbb17d2ca05", "891072ae462a2d4e884c35f6c167e177"];
const FILE_CLASS = "ce3f224974b14842bf2ac1cfaf536cbf";
const VIEW_SETTINGS_CLASS = "9ac5e679eea35f41bb0e20f2930f9405";
const STORY_ITEM_CLASS = "e49c0035c5183347a0163315aaa3ea70";
const NAVIGATOR_NODE_CLASS = "918a8d050b97e54eb8082c7aaae75328";
const STORY_NODE_CLASS = "67acb6252b597048912d3fd0d55006c9";

/** The classes of the pictures Archicad keeps of the placed drawings (drawingPictures.ts reads them). */
export const DRAWING_PICTURE_CLASSES: readonly string[] = ["4a793f7f092ff24aa19ff99210247ae2", "7cc2b17fb8efa845aeb442ab893ac81f"];

/** The classes the placed drawings read (gathered with the other decoders' classes; the databases are the drafting's). */
export const PLACED_DRAWING_CLASSES: ReadonlySet<string> = new Set([PLACED_DRAWING_CLASS, DRAWING_SETTINGS_CLASS, ...FILE_SETTINGS_CLASSES, FILE_CLASS, VIEW_SETTINGS_CLASS, STORY_ITEM_CLASS, NAVIGATOR_NODE_CLASS, STORY_NODE_CLASS, ...DRAWING_PICTURE_CLASSES]);

const K_SETTINGS = "48a34c00da048b4fbf9422d0e313040b";
const K_VIEW = "ab1c2077f6664749831dc851ba54217d";
/** the settings' link to the drawing's stored picture: a drawing has one of the two */
const K_PICTURES: readonly string[] = ["651fa73e7a62eb458b976b8dd46504ef", "8b409c30f5e0cb40b5770d9433f62500"];
const K_FILES: readonly string[] = ["a38ab47d11cbcf41a384ec3761c72405", "25634bbc27f32e40b7f19e74c59831c5"];
const K_ITEM_NODE = "b49a2580d8ba1e468ade1da4d0109d58";
const K_NODE_STORY = "ec6808ba1df0cb4b8bc75f7afec473be";
const K_STORY_FLOOR = "8d60593130591049a501006c623ad668";

/** What a placed drawing shows, as its view's settings say. */
export interface DrawingView {
  readonly name: string;
  /** the layer combination the view is shown with, by name ("" for one of its own) */
  readonly layerCombination: string;
  /** the four letters: STOR, SECT, ELEV, INTE, DEDR, DRAF, DF3D, PERS, AXON, IESV, TOCV, APIM */
  readonly kind: string;
  /** the database it shows, for every kind that has one (a schedule names none here) */
  readonly source: string | null;
  /** the story it shows (its EDB::Floor), for STOR */
  readonly floor: string | null;
}

export interface PlacedDrawing {
  readonly guid: string;
  /** the layout or master layout it is on */
  readonly owner: string | null;
  readonly ownerKind: DatabaseKind | null;
  readonly order: number;
  readonly layer: number;
  readonly sequence: number;
  /** its own name, "" when it takes its view's */
  readonly name: string;
  /** where its anchor stands, metres of paper */
  readonly x: number;
  readonly y: number;
  /** its frame on the paper: x0, y0, x1, y1, metres */
  readonly box: readonly [number, number, number, number];
  readonly clip: Polygon;
  readonly scale: number;
  readonly magnification: number;
  /** radians, anticlockwise */
  readonly angle: number;
  /** 1 to 9, by rows from the top left; 0 for the view's own origin */
  readonly anchor: number;
  /** the part of the view it shows: x0, y0, x1, y1, metres of the view */
  readonly model: readonly [number, number, number, number];
  /** the object that keeps its picture as Archicad last drew it (DRAWING_PICTURE_CLASSES) */
  readonly picture?: string | null;
  /** null when its settings lead to none this reads */
  readonly view: DrawingView | null;
  /** the name of the file it was placed from, for one that shows a file and no view */
  readonly file?: string;
}

export interface PlacedDrawings {
  readonly placed: readonly PlacedDrawing[];
  /** Drawing elements that did not decode */
  readonly problems: number;
}

const linkTo = (d: Uint8Array, kind: string): string | null => linksOf(d).links.find((l) => l.kind === kind)?.target ?? null;
/** The object `d` links by one of `kinds`. */
const linkToAny = (d: Uint8Array, kinds: readonly string[]): string | null => linksOf(d).links.find((l) => kinds.includes(l.kind))?.target ?? null;

/** The file's name in a file's record: the end of its path. */
function fileOf(d: Uint8Array): string {
  const path = utf16At(d, OBJECT_DATA + 15)?.text ?? "";
  return path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"), path.lastIndexOf(":")) + 1).trim();
}

/** The view a view settings record describes (see above), or null. `floorOf` is the story a navigator's story item leads to. */
function viewOf(d: Uint8Array, floorOf: (item: string) => string | null): DrawingView | null {
  for (const at of [62, 66]) {
    const texts: string[] = [];
    let end = at;
    while (texts.length < 6) {
      const s = utf16At(d, end);
      if (!s) break;
      texts.push(s.text);
      end = s.end;
    }
    const k = end + 4;
    if (texts.length < 6 || !texts[2]!.startsWith("\\") || k + 82 > d.length) continue;
    const kind = String.fromCharCode(d[k + 3]!, d[k + 2]!, d[k + 1]!, d[k]!);
    return { name: texts[1]!.trim(), layerCombination: texts[3]!, kind, source: kind === "STOR" || kind === "IESV" ? null : hex(d, k + 44, 16), floor: kind === "STOR" ? floorOf(hex(d, k + 66, 16)) : null };
  }
  return null;
}

/** Every drawing placed on a layout or master layout, with its place, frame, scale and the view it shows. */
export function readPlacedDrawings(objects: ObjectsByClass): PlacedDrawings {
  const list = objects.get(PLACED_DRAWING_CLASS) ?? [];
  if (!list.length) return { placed: [], problems: 0 };
  const byGuid = (cls: string): Map<string, ArchicadObject> => new Map((objects.get(cls) ?? []).map((o) => [o.guid, o]));
  const settings = new Map([DRAWING_SETTINGS_CLASS, ...FILE_SETTINGS_CLASSES].flatMap((cls) => [...byGuid(cls)]));
  const files = byGuid(FILE_CLASS);
  const views = byGuid(VIEW_SETTINGS_CLASS);
  const items = byGuid(STORY_ITEM_CLASS);
  const nodes = byGuid(NAVIGATOR_NODE_CLASS);
  const stories = byGuid(STORY_NODE_CLASS);
  /** the object of `map` that `o` links by `kind` */
  const follow = (o: ArchicadObject | undefined, kind: string, map: Map<string, ArchicadObject>): ArchicadObject | undefined => map.get((o && linkTo(o.data, kind)) ?? "");
  const floorOf = (item: string): string | null => {
    const story = follow(follow(items.get(item), K_ITEM_NODE, nodes), K_NODE_STORY, stories);
    return story ? linkTo(story.data, K_STORY_FLOOR) : null;
  };
  const ownerKind = new Map<string, DatabaseKind>();
  for (const [cls, kind] of DATABASE_CLASSES) for (const o of objects.get(cls) ?? []) ownerKind.set(o.guid, kind);
  const placed: PlacedDrawing[] = [];
  let problems = 0;
  for (const o of list) {
    const read = drawingOf(o, ownerKind);
    if (!read) {
      problems++;
      continue;
    }
    const own = follow(o, K_SETTINGS, settings);
    const picture = own ? linkToAny(own.data, K_PICTURES) : null;
    const view = follow(own, K_VIEW, views);
    const file = own && files.get(linkToAny(own.data, K_FILES) ?? "");
    placed.push({ ...read, picture, view: view ? viewOf(view.data, floorOf) : null, ...(file ? { file: fileOf(file.data) } : {}) });
  }
  return { placed, problems };
}

function drawingOf(o: ArchicadObject, ownerKind: ReadonlyMap<string, DatabaseKind>): Omit<PlacedDrawing, "picture" | "view" | "file"> | null {
  const d = o.data;
  const h = headerOf(d, (gen) => (gen === 29 ? 24 : 0));
  if (!h || h.gen === 22) return null;
  const { at: E } = linksOf(d);
  const q = h.c + 32;
  if (q + 70 > d.length || d[q] !== 2 || d[q + 1] !== 1) return null;
  const B = q + 6 + u32(d, q + 2);
  const name = utf16At(d, B + 19 + 8 * u32(d, B + 4));
  const number = name ? utf16At(d, name.end + 2) : null;
  if (!name || !number) return null;
  const R = number.end + 2;
  if (R + 30 > d.length || E - 97 < R) return null;
  const w = new View(d);
  const four = (at: number): [number, number, number, number] => [w.f(at), w.f(at + 8), w.f(at + 16), w.f(at + 24)];
  const x = w.f(q - 16);
  const y = w.f(q - 8);
  const box = four(q + 9);
  const model = four(E - 73);
  const magnification = w.f(R);
  const angle = w.f(R + 8);
  const scale = w.f(E - 97);
  if (![x, y, ...box, ...model, angle].every((n) => Number.isFinite(n) && Math.abs(n) < 1e7)) return null;
  if (!(box[2] > box[0]) || !(box[3] > box[1]) || !(scale > 1e-6 && scale < 1e6) || !(magnification > 1e-6 && magnification < 1e6)) return null;
  const anchor = d[R + 17]!;
  const own = d[R + 16] === 1 || d[R + 29] === 1;
  if (!own && !(anchor >= 1 && anchor <= 9)) return null;
  let clip: Polygon;
  try {
    clip = polygonAt(w, q + 41).shape;
  } catch {
    return null;
  }
  const owner = linkTo(d, DRAFTING_LINKS.owner);
  return {
    guid: o.guid,
    owner,
    ownerKind: owner ? (ownerKind.get(owner) ?? null) : null,
    order: h.order,
    layer: h.layer,
    sequence: u32(d, h.at + (h.gen === 25 ? 0x1b : 0x11)),
    name: name.text.trim(),
    x,
    y,
    box,
    clip,
    scale,
    magnification,
    angle,
    anchor: own ? 0 : anchor,
    model,
  };
}
