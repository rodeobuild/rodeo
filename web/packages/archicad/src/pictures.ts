// Archicad's placed pictures (a logo pasted or placed on a worksheet, layout or plan): the placed record (class db598755…)
// and the picture's data record (class 057dc524…) that holds its bytes. Checked on public samples of Archicad 25 to 30, and on
// Archicad 23 (a private sample).
//
// The placed record: its header H is the drawn elements' (drafting.ts), at D (frameOf), 24 bytes after it in the 29 chain: the
// drawing order u8 at H, the layer i32 at H+3, the story i16 at H+7, the sequence u32 at H+0x1b (the 25 chain) or H+0x11.
// The box is four f64 (metres of the owner's paper or plan): x0, y0, x1, y1 (the picture's lower-left and upper-right
// corners), at H+39 in the 25 chain (Archicad 23 is the 25 chain too) and H+29 in the 27 and 29 chains. The picture's width and
// height are x1-x0 and y1-y0; on the public Archicad 25 and 27 samples the box keeps the image's aspect (512x512 in a
// 24 mm square; 2511x433 in 0.0566 by 0.0098). Not decoded: rotation and mirroring (no value in the samples varies with
// them; the box is never turned); the f64 at 304 in the private sample (-758.16; unknown).
// The owner is the record's link of kind DRAFTING_LINKS.owner (a layout, master layout or worksheet, or a floor plan).
//
// The data record: its class GUID, then the header, and the image from offset 48 (a u32 at 0x2c holds the image's length):
// a PNG (89 50 4E 47) to its IEND chunk's end, or a JPEG (FF D8 FF) to its FF D9. The record's tail is the placed records'
// GUIDs (the users), not the image.

import { DATABASE_CLASSES, DRAFTING_LINKS, frameOf, linksOf, type DatabaseKind } from "./drafting.ts";
import { i32, u16, u32, type ArchicadLayout, type ObjectsByClass } from "./objects.ts";

export const PICTURE_CLASS = "db598755ea6a804bb47ffcd070b825cd";
export const PICTURE_DATA_CLASS = "057dc524136d20458ffae7542785ab12";

/** The classes the pictures read (gathered with the other decoders' classes). */
export const PICTURE_CLASSES: ReadonlySet<string> = new Set([PICTURE_CLASS, PICTURE_DATA_CLASS]);

/** The header's offset from D, and the box's and the sequence's from the header, by the chain's generation; others are not placed. */
const PLACED_AT: Partial<Record<ArchicadLayout, { head: number; box: number; sequence: number }>> = {
  25: { head: 0, box: 39, sequence: 0x1b },
  27: { head: 0, box: 29, sequence: 0x11 },
  29: { head: 24, box: 29, sequence: 0x11 },
};
/** The furthest a box's corner stands from the origin, m: a picture pasted on a worksheet can be a metre to a pixel. */
const FURTHEST = 100_000;

export interface PictureImage {
  readonly mime: "image/png" | "image/jpeg";
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface PlacedPicture {
  readonly guid: string;
  /** the owner database's GUID and kind (null when the owner is not a database this file holds) */
  readonly owner: string | null;
  readonly ownerKind: DatabaseKind | null;
  /** the header: drawing order, layer, story and sequence */
  readonly order: number;
  readonly layer: number;
  /** the story number, kept for a floor plan's picture and for one without an owner (null otherwise, as drafting.ts's placements) */
  readonly story: number | null;
  readonly floor: null;
  readonly group: null;
  readonly sequence: number;
  /** the box in the owner's units (metres): lower-left (x0, y0), upper-right (x1, y1) */
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** the picture's data record (by its GUID) and its image */
  readonly data: string | null;
  readonly image: PictureImage | null;
}

export interface Pictures {
  readonly placed: readonly PlacedPicture[];
  /** placed records that did not decode: a generation whose box is not known, a box that is not a box, no owner */
  readonly problems: number;
}

/** A PNG's image: from its signature to the end of its IEND chunk; its size from IHDR. */
export function pngImage(d: Uint8Array): PictureImage | null {
  for (let p = 0; p < Math.min(d.length - 24, 200); p++) {
    if (d[p] !== 0x89 || d[p + 1] !== 0x50 || d[p + 2] !== 0x4e || d[p + 3] !== 0x47) continue;
    if (u32(d, p + 12) !== 0x52444849) return null;
    // IHDR's width and height are big-endian
    const be = (o: number): number => ((d[o]! << 24) | (d[o + 1]! << 16) | (d[o + 2]! << 8) | d[o + 3]!) >>> 0;
    const width = be(p + 16);
    const height = be(p + 20);
    for (let q = d.length - 8; q > p; q--) {
      if (d[q] === 0x49 && d[q + 1] === 0x45 && d[q + 2] === 0x4e && d[q + 3] === 0x44) return { mime: "image/png", bytes: d.subarray(p, q + 8), width, height };
    }
    return null;
  }
  return null;
}

/** A JPEG's image: from its SOI marker (FF D8 FF) to its last EOI (FF D9). Pixel sizes come from its SOF marker. */
export function jpegImage(d: Uint8Array): PictureImage | null {
  for (let p = 0; p < Math.min(d.length - 3, 200); p++) {
    if (d[p] !== 0xff || d[p + 1] !== 0xd8 || d[p + 2] !== 0xff) continue;
    let end = -1;
    for (let q = d.length - 2; q > p; q--) if (d[q] === 0xff && d[q + 1] === 0xd9) { end = q + 2; break; }
    if (end < 0) return null;
    for (let q = p + 2; q + 9 < end; q++) {
      if (d[q] !== 0xff || d[q + 1] < 0xc0 || d[q + 1] > 0xcf || d[q + 1] === 0xc4 || d[q + 1] === 0xc8 || d[q + 1] === 0xcc) continue;
      const height = (d[q + 5] << 8) | d[q + 6];
      const width = (d[q + 7] << 8) | d[q + 8];
      return { mime: "image/jpeg", bytes: d.subarray(p, end), width, height };
    }
    return null;
  }
  return null;
}

/** The image a picture data record holds (PNG or JPEG by its magic bytes), or null. */
export function pictureImageOf(d: Uint8Array): PictureImage | null {
  return pngImage(d) ?? jpegImage(d);
}

/** Every placed picture of a file, with its box and the image it shows (its data record's bytes). */
export function readPictures(objects: ObjectsByClass): Pictures {
  const placedList = objects.get(PICTURE_CLASS) ?? [];
  if (!placedList.length) return { placed: [], problems: 0 };
  const dataByGuid = new Map<string, Uint8Array>();
  for (const o of objects.get(PICTURE_DATA_CLASS) ?? []) dataByGuid.set(o.guid, o.data);
  const ownerKind = new Map<string, DatabaseKind>();
  for (const [cls, kind] of DATABASE_CLASSES) for (const o of objects.get(cls) ?? []) ownerKind.set(o.guid, kind);
  const placed: PlacedPicture[] = [];
  let problems = 0;
  for (const o of placedList) {
    const d = o.data;
    const frame = frameOf(d);
    const at = frame ? PLACED_AT[frame.gen] : undefined;
    if (!frame || !at || frame.D + at.head + at.box + 32 > d.length) {
      problems++;
      continue;
    }
    const H = frame.D + at.head;
    const box0 = H + at.box;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const x0 = v.getFloat64(box0, true);
    const y0 = v.getFloat64(box0 + 8, true);
    const x1 = v.getFloat64(box0 + 16, true);
    const y1 = v.getFloat64(box0 + 24, true);
    const box = [x0, y0, x1, y1];
    if (!box.every((n) => Number.isFinite(n) && Math.abs(n) < FURTHEST) || !(x1 > x0) || !(y1 > y0)) {
      problems++;
      continue;
    }
    const { links } = linksOf(d);
    const owner = links.find((l) => l.kind === DRAFTING_LINKS.owner && l.tag !== 0x01 && l.tag !== 0x02)?.target ?? null;
    const data = links.map((l) => l.target).find((t) => dataByGuid.has(t)) ?? null;
    const image = data ? pictureImageOf(dataByGuid.get(data)!) : null;
    placed.push({
      guid: o.guid,
      owner,
      ownerKind: owner ? ownerKind.get(owner) ?? null : null,
      order: d[H]!,
      layer: i32(d, H + 3),
      story: owner === null || ownerKind.get(owner) === "floorPlan" ? (u16(d, H + 7) << 16) >> 16 : null,
      floor: null,
      group: null,
      sequence: u32(d, H + at.sequence),
      x0,
      y0,
      x1,
      y1,
      data,
      image,
    });
  }
  return { placed, problems };
}
