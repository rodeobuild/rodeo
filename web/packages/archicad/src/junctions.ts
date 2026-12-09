// Archicad's junction objects, read from the objects ./objects.ts gathers: where two elements meet and
// one is cut by, or joined to, the other. A wall-slab junction says a wall and a slab meet; a beam-column
// junction, a beam segment and a column segment; an NWall, the two walls of a wall-to-wall joint, which
// group (an NWallGroup) it belongs to. Every junction also names its JunctionSet, the one object of the
// file that owns them all (link type 1e3613fe…, the same target for every junction of a file).
//
// The record layout, as measured on Graphisoft's samples in Archicad 25, 27, 29 and 30 (the same bytes in
// all of them): the class GUID, the 23-byte object header (its last u32, at byte 35, is the length of the
// first section), the first section (7 to 28 bytes for most kinds: 9 for a WallBeam, a BeamSlab and a
// SlabColumn, 7 for a BeamColumn, 13 for a ColumnWall, 28 for a BeamBeam, 23 for an NWall; a WallSlab's
// runs from 120 to over 400 bytes, and its first section holds f64 levels, see below), then a links section:
// a u32 length, u16 1, the entries (a tag byte, a link-type GUID, and one target for tag 11 or 12, a u32
// count and that many for tag 01 or 02) and a 00 byte, then a tail of bytes not read yet. The element
// links are tag 12 (one target each) except an NWall, whose walls are a tag 02 link of two to six targets.
//
// What is still not read: the joint's place along each element, the priority that says which element
// cuts which (a WallSlab's first section holds f64 levels 2.45 and 2.75 in the Villa Patio sample, not identified),
// and the meaning of the tail. Nothing is built from junctions yet: the reader returns them so the
// building model can use them, and a class it doesn't know is left out, not guessed at.

import { f64, hex, u32, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { internals as construction } from "./construction.ts";
import { internals as structure } from "./structure.ts";

/** Class GUIDs (hex as stored, the payload's first 16 bytes) of the junction classes, by kind. */
export const JUNCTION_CLASSES = {
  /** a wall and a slab (the wall cuts the slab or the slab the wall; which is not read yet) */
  wallSlab: "ff774432267a534da38e8f39f678c2b8",
  /** a wall and a beam segment */
  wallBeam: "6e03b09e992bb14db043051fb1817f47",
  /** a beam segment and a slab */
  beamSlab: "5fc45972e3974a43bc9efe3bcf980947",
  /** a slab and a column segment */
  slabColumn: "831738d5196ae84d9e522e04a3978db0",
  /** a column segment and a wall */
  columnWall: "f5dae0a932095440b976d8f207bb865a",
  /** two beam segments */
  beamBeam: "6131ee92817eb24ca403b814edb2ae37",
  /** a beam segment and a column segment */
  beamColumn: "0500f6f7d035464387ab29e087ac0bbf",
  /** a wall-to-wall joint: its walls (a tag 02 link, two to six in the samples) and the NWallGroup it belongs to */
  nWall: "4926126852d146408c2d8880dfd880bf",
  /** the one JunctionSet of a file, which owns the junctions (its link is 1e3613fe…) */
  junctionSet: "73646b94fea4a2468f54afeb94ff487e",
  /** the NWallGroup a NWall links to (its class is named by the NWall's link only; not confirmed by a name) */
  nWallGroup: "d4fb6733067fef4cbd0109c83d399855",
} as const;

/** The junction kinds that are read, as the keys of JUNCTION_CLASSES that hold one junction per record. */
export type JunctionKind = Exclude<keyof typeof JUNCTION_CLASSES, "junctionSet" | "nWallGroup">;

/** The element kinds a junction can name, found by the object class of its link target. */
export type JunctionElementKind = "wall" | "slab" | "beamSegment" | "columnSegment";

/**
 * The element kinds each junction kind names, in the order its links store them (the check holds the reader to this).
 * An NWall names two or more walls (2 to 6 in the samples: every wall meeting at its point), so its list is the least it has.
 */
export const JUNCTION_PAIRS: Readonly<Record<JunctionKind, readonly JunctionElementKind[]>> = {
  wallSlab: ["wall", "slab"],
  wallBeam: ["beamSegment", "wall"],
  beamSlab: ["beamSegment", "slab"],
  slabColumn: ["columnSegment", "slab"],
  columnWall: ["columnSegment", "wall"],
  beamBeam: ["beamSegment", "beamSegment"],
  beamColumn: ["beamSegment", "columnSegment"],
  nWall: ["wall", "wall"],
};

/** The link types (hex as stored) a junction stores its JunctionSet by, and an NWall its group by (tag 12, one target). An NWall's two walls are a tag 02 link. */
const LINK_JUNCTION_SET = "1e3613fefa07df408f0d9cea82798117";
const LINK_NWALL_GROUP = "ed57b59003581b41af47ef97d9d3e31e";

/** One link of a junction object: its tag, its link-type GUID and its targets (hex GUIDs). */
export interface JunctionLink {
  readonly tag: number;
  readonly type: string;
  readonly targets: readonly string[];
}

/** An element a junction links to, by the element kind of the object it names; `kind` is null when that object isn't in the file. */
export interface JunctionElement {
  readonly kind: JunctionElementKind | null;
  readonly guid: string;
}

/** One junction, with what it links to and the bytes around its links that aren't read yet. */
export interface Junction {
  readonly kind: JunctionKind;
  readonly guid: string;
  /** the JunctionSet it belongs to (its object's GUID), null when the record has no such link */
  readonly junctionSet: string | null;
  /** the element objects it links to, in stored order (the JunctionSet and any group are left out) */
  readonly elements: readonly JunctionElement[];
  /** every link of the record, as stored */
  readonly links: readonly JunctionLink[];
  /** the first section's bytes, as stored (its length depends on the kind; see the layout above) */
  readonly firstSection: Uint8Array;
  /** the bytes after the links' 00 byte, to the end of the links section, as stored (empty in every WallSlab and WallBeam record of Villa Patio 29) */
  readonly tail: Uint8Array;
  /**
   * NWall only: the first section's two f64 values as stored at 7 and 15 (after its 7-byte header 01 00 02 00 03 00 00),
   * null for the other kinds. They are a vertical range, not a plan point: they are never a wall end or the
   * walls' intersection (0 of 302 in Villa Patio 29), and in most records they are the highest of the walls'
   * absolute bottoms and the lowest of their absolute tops (235 of 302 in Villa Patio 29, 504 of 517 in Stacked
   * Tower 29, 140 of 300 in Hillside House 29, 98 of 113 in Gino 16), the rest lying inside the walls' ranges or outside them.
   */
  readonly joinLevels: { readonly bottom: number; readonly top: number } | null;
  /**
   * WallBeam only: byte 7 of the first section, as stored (null for the other kinds). Its meaning is not known.
   * In the samples it is 2 for every beam whose reference line lies within its wall's thickness in Villa Patio 29
   * (33 of 33) and Stacked Tower 29 (62 of 62), and in 96 of 98 such beams in the Austrian Archicad 30 demo (the two
   * others 3); beams outside the thickness take 0, 1, 2 or 3 in mixed proportions (2026-12-07).
   */
  readonly wallBeamByte7: number | null;
}

export interface JunctionsRead {
  readonly junctions: readonly Junction[];
  /** the NWall groups the NWalls link to, by their GUIDs */
  readonly groups: readonly string[];
  /** records of a junction class whose links couldn't be read, by kind */
  readonly failed: Readonly<Record<JunctionKind, number>>;
}

/** The links section of a payload: its entries and the bytes after the terminating 00 (within the section). */
export function linksSection(d: Uint8Array): { links: JunctionLink[]; tail: Uint8Array } {
  const sec = 39 + u32(d, 35);
  if (sec + 10 > d.length) throw new Error("no links section");
  const end = sec + 4 + u32(d, sec);
  if (end > d.length || u32(d, sec) < 6) throw new Error("links section past the end");
  let p = sec + 6;
  const links: JunctionLink[] = [];
  while (p < end) {
    const tag = d[p++];
    if (tag === 0) return { links, tail: d.subarray(p, end) };
    if (p + 16 > end) throw new Error("a link type runs past the links section");
    const type = hex(d, p, 16);
    p += 16;
    let n = 1;
    if (tag === 0x01 || tag === 0x02) {
      if (p + 4 > end) throw new Error("a link count runs past the links section");
      n = u32(d, p);
      p += 4;
    } else if (tag !== 0x11 && tag !== 0x12) throw new Error(`a link tag ${tag} that isn't known`);
    if (p + 16 * n > end) throw new Error("link targets run past the links section");
    const targets: string[] = [];
    for (let i = 0; i < n; i++, p += 16) targets.push(hex(d, p, 16));
    links.push({ tag, type, targets });
  }
  throw new Error("the links section has no 00 end");
}

/**
 * The junctions of the file's objects: every object of a junction class (`objects` must hold the
 * junction classes and the element classes the junctions name, as readObjects gathers them). A record
 * whose links can't be read is counted in `failed` and left out.
 */
export function readJunctions(objects: ObjectsByClass): JunctionsRead {
  const kindOf = new Map<string, JunctionKind>();
  for (const [k, guid] of Object.entries(JUNCTION_CLASSES)) if (k !== "junctionSet" && k !== "nWallGroup") kindOf.set(guid, k as JunctionKind);
  const elementKind = new Map<string, JunctionElementKind>();
  const elementClass: Record<string, JunctionElementKind> = {
    [construction.CLASS.wall]: "wall",
    [construction.CLASS.slab]: "slab",
    [structure.CLASS.beamSegment]: "beamSegment",
    [structure.CLASS.columnSegment]: "columnSegment",
  };
  for (const [cls, kind] of Object.entries(elementClass)) for (const o of objects.get(cls) ?? []) elementKind.set(o.guid, kind);

  const junctions: Junction[] = [];
  const failed: Record<JunctionKind, number> = { wallSlab: 0, wallBeam: 0, beamSlab: 0, slabColumn: 0, columnWall: 0, beamBeam: 0, beamColumn: 0, nWall: 0 };
  const groups = new Set<string>();
  for (const [cls, kind] of kindOf) {
    for (const o of objects.get(cls) ?? []) {
      let read: { links: JunctionLink[]; tail: Uint8Array };
      try {
        read = linksSection(o.data);
      } catch {
        failed[kind]++;
        continue;
      }
      junctions.push(junctionOf(o, kind, read, elementKind));
      for (const l of read.links) if (l.type === LINK_NWALL_GROUP && kind === "nWall") for (const t of l.targets) groups.add(t);
    }
  }
  return { junctions, groups: [...groups], failed };
}

function junctionOf(o: ArchicadObject, kind: JunctionKind, read: { links: JunctionLink[]; tail: Uint8Array }, elementKind: Map<string, JunctionElementKind>): Junction {
  const sec = 39 + u32(o.data, 35);
  const owner = read.links.find((l) => l.type === LINK_JUNCTION_SET)?.targets[0] ?? null;
  const elements: JunctionElement[] = [];
  for (const l of read.links) {
    if (l.type === LINK_JUNCTION_SET || l.type === LINK_NWALL_GROUP) continue;
    for (const t of l.targets) elements.push({ kind: elementKind.get(t) ?? null, guid: t });
  }
  const firstSection = o.data.subarray(39, sec);
  const joinLevels = kind === "nWall" && firstSection.length >= 23 ? { bottom: f64(firstSection, 7), top: f64(firstSection, 15) } : null;
  const wallBeamByte7 = kind === "wallBeam" && firstSection.length > 7 ? firstSection[7] : null;
  return { kind, guid: o.guid, junctionSet: owner, elements, links: read.links, firstSection, tail: read.tail, joinLevels, wallBeamByte7 };
}
