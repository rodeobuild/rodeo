// What an Archicad 17+ file holds, in counts: the version it was saved with, how many objects of each element class it has,
// how many of the classes the readers name, and whether it ends before its last block does. For a report on a file that came
// in with nothing: numbers and class GUIDs' first digits (Graphisoft's own, the same in every file), never a name or a text.

import { internals as construction } from "./construction.ts";
import { ARC, CAMERA, DIM, HATCH, LABEL, LEV_DIM, LINE, POLYLINE, ROOM, SPLINE, WORD } from "./drafting.ts";
import { LIBPART_CLASSES, LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { hex, u32 } from "./objects.ts";
import { PICTURE_CLASS } from "./pictures.ts";
import { PLACED_DRAWING_CLASS } from "./placedDrawings.ts";
import { FIRST, SYSTEM_TAG, Windowed, allocation, allocationPayload, blocksIn, decodePln, expandGroup, groupLength, isAllocation, isGroup, isRof, PLAN_META_CLASS, type ReadRange } from "./pln.ts";
import { ARCHICAD_CLASSES } from "./read.ts";
import { internals as structure } from "./structure.ts";

/** Counts and codes a report can carry. */
export type ArchicadFacts = Readonly<Record<string, string | number>>;

/** The element classes, each by the word its count goes under. */
const ELEMENTS: ReadonlyMap<string, string> = new Map([
  [construction.CLASS.wall, "walls"],
  [construction.CLASS.slab, "slabs"],
  [construction.CLASS.roof, "roofs"],
  [construction.CLASS.mesh, "meshes"],
  [construction.CLASS.morph, "morphs"],
  [construction.CLASS.shell, "shells"],
  [construction.CLASS.shell23, "shells"],
  [structure.CLASS.beam, "beams"],
  [structure.CLASS.column, "columns"],
  [structure.CLASS.curtainWall, "curtainWalls"],
  [structure.CLASS.stair, "stairs"],
  [structure.CLASS.railing, "railings"],
  ["8976f0d8fa9cbe4faeb40a60b8e667ee", "doors"],
  ["a061f1934e4cf74da1004fd0e8c4f1e1", "windows"],
  ["6ef0a954293e304888803cf85eb0ad27", "skylights"],
  ["c3ceefdbbf1b6748b8b3c4f7c859df61", "objects"],
  ["558b2a3448736a48850b1eb1bed031fc", "lamps"],
  [LINE, "lines"],
  [ARC, "arcs"],
  [POLYLINE, "polylines"],
  [SPLINE, "splines"],
  [HATCH, "fills"],
  [WORD, "texts"],
  [LABEL, "labels"],
  [DIM, "dimensions"],
  [LEV_DIM, "dimensions"],
  [ROOM, "zones"],
  [CAMERA, "cameras"],
  [PICTURE_CLASS, "pictures"],
  [PLACED_DRAWING_CLASS, "placedDrawings"],
]);

/** How many of the classes no reader names are listed, the most numerous first. */
const UNREAD_LISTED = 12;
/** A group that opens to more bytes than this is counted and not opened: a library's files, in an archive. */
const GROUP_MOST = 64 << 20;

/** How many bytes the file `b` ends short of its last block; 0 for a whole file. */
export function bytesMissing(b: Uint8Array): number {
  let end = FIRST;
  for (const block of blocksIn(b, FIRST)) end = block.at + block.bytes;
  // blocksIn stops at a block that runs past the end; a group cut short is answered with the bytes its chunks say
  while (end + 16 <= b.length && !isAllocation(b, end) && !isGroup(b, end)) end += 16;
  if (end + 16 <= b.length && isAllocation(b, end)) end += allocation(b, end).bytes;
  return Math.max(0, end - b.length);
}

/** The counts of the Archicad 17+ file of `size` bytes read by `read`. */
export async function archicadFacts(read: ReadRange, size: number): Promise<ArchicadFacts> {
  const file = new Windowed(read, size);
  const facts: Record<string, string | number> = {};
  if (!isRof(await file.at(0, 8))) return facts;
  const classes = new Map<string, number>();
  const metas: Uint8Array[] = [];
  let objects = 0;
  let groups = 0;
  let unopened = 0;
  let unreadable = 0;
  const take = (b: Uint8Array, at: number): void => {
    objects++;
    try {
      const head = allocationPayload(b, at, 16);
      if (!head || head.length < 16) return void unreadable++;
      const cls = hex(head, 0, 16);
      classes.set(cls, (classes.get(cls) ?? 0) + 1);
      if (cls === PLAN_META_CLASS) metas.push(allocationPayload(b, at) ?? new Uint8Array(0));
    } catch {
      unreadable++;
    }
  };
  let pos = FIRST;
  while (pos + 16 <= size) {
    const head = await file.at(pos, Math.min(96, size - pos));
    if (isAllocation(head, 0)) {
      const { bytes, tag } = allocation(head, 0);
      if (!bytes) break;
      if (tag < SYSTEM_TAG && pos + bytes <= size) take(await file.at(pos, bytes), 0);
      pos += bytes;
    } else if (isGroup(head, 0)) {
      groups++;
      const length = await groupLength(file, pos);
      if (u32(head, 16) > GROUP_MOST) unopened++;
      else
        try {
          const b = expandGroup(await file.at(pos, Math.min(length, size - pos)), 0);
          for (const block of blocksIn(b, 0)) if (!block.group && block.tag < SYSTEM_TAG) take(b, block.at);
        } catch {
          unopened++;
        }
      pos += length;
    } else pos += 16;
  }
  const put = (name: string, value: number | null): void => {
    if (value) facts[name] = value;
  };
  const meta = decodePln([], metas, []);
  put("archicad", meta.savedWith);
  put("startedIn", meta.startedIn);
  put("missingBytes", Math.max(0, pos - size));
  facts.objects = objects;
  put("groups", groups);
  put("groupsNotOpened", unopened);
  put("notUnpacked", unreadable);
  facts.classes = classes.size;
  const known = (cls: string): boolean => ARCHICAD_CLASSES.has(cls) || cls === LIBPART_CONTENT_CLASS || LIBPART_CLASSES.has(cls);
  facts.classesRead = [...classes.keys()].filter(known).length;
  // each element kind the file holds, by its own count
  const found = new Map<string, number>();
  for (const [cls, kind] of ELEMENTS) if (classes.has(cls)) found.set(kind, (found.get(kind) ?? 0) + classes.get(cls)!);
  facts.elements = [...found].map(([kind, n]) => `${kind} ${n}`).join(", ") || "none";
  // the classes no reader names, by their first eight digits: an element kind this version keeps in a class of its own is here
  const unread = [...classes].filter(([cls]) => !known(cls)).sort((a, b) => b[1] - a[1]);
  if (unread.length) facts.unread = unread.slice(0, UNREAD_LISTED).map(([cls, n]) => `${cls.slice(0, 8)} ${n}`).join(", ");
  return facts;
}
