// What people call a thing, when the drawing's name for it is a trade's word or another trade's. Search Everything
// adds these after the names: a phrase found in the query (whole words; a plural is the same word) lifts its targets
// to SYNONYM_SCORE, which is below a name's own match (a word, a run, an exact name), so a real name still comes
// first. Pure: no DOM and no app code at run time, so check.ts runs it in node.
//
// A tool target is a tool's id (state.ts). A command target is the last part of its menu path as built ("Sun Path…"
// for "Studies › Sun › Sun Path…"), so a menu moved to another submenu is still found; a command is only a name the
// menus show, so a renamed row must be changed here too.

import type { ToolId } from "../../app/state.ts";

export type SynonymTarget = { readonly tool: ToolId } | { readonly command: string };

/** The score a synonym match gets: under a word match (4000) and an initials match (3500), over a scattered one. */
export const SYNONYM_SCORE = 3200;

const tool = (id: ToolId): SynonymTarget => ({ tool: id });
const command = (last: string): SynonymTarget => ({ command: last });

/** Each phrase and its targets, in the order people reach for them. */
export const SYNONYMS: readonly { readonly phrase: string; readonly targets: readonly SynonymTarget[] }[] = [
  // electrical: the engineer's words
  { phrase: "outlet", targets: [tool("receptacle")] },
  { phrase: "socket", targets: [tool("receptacle")] },
  { phrase: "power point", targets: [tool("receptacle")] },
  { phrase: "breaker", targets: [tool("distributor")] },
  { phrase: "distribution board", targets: [tool("distributor")] },
  { phrase: "distribution panel", targets: [tool("distributor")] },
  { phrase: "consumer unit", targets: [tool("distributor")] },
  { phrase: "panelboard", targets: [tool("distributor")] },
  { phrase: "fuse box", targets: [tool("distributor")] },
  { phrase: "electrical", targets: [tool("receptacle"), tool("switch"), tool("incandescent"), tool("eleccomponent"), tool("distributor"), tool("ccdevice")] },
  { phrase: "electric", targets: [tool("eleccomponent"), tool("receptacle"), tool("switch")] },
  { phrase: "power", targets: [tool("receptacle"), tool("distributor"), tool("eleccomponent"), tool("cable")] },
  { phrase: "wiring", targets: [tool("cable"), tool("cablepath"), tool("ccconnect"), tool("cccableroute")] },
  { phrase: "wire", targets: [tool("cable"), tool("cablepath"), tool("ccconnect"), tool("cccableroute")] },
  { phrase: "circuit", targets: [tool("ccconnect"), tool("cable"), tool("cccableroute"), command("Number Cables…"), command("Check Drawing…")] },
  { phrase: "conduit", targets: [tool("cable"), tool("cablepath")] },
  // furniture and fittings
  { phrase: "sofa", targets: [tool("furniture")] },
  { phrase: "couch", targets: [tool("furniture")] },
  { phrase: "armchair", targets: [tool("furniture")] },
  { phrase: "chair", targets: [tool("furniture"), tool("tablechairs")] },
  { phrase: "toilet", targets: [tool("sanitary"), tool("toiletstall")] },
  { phrase: "sink", targets: [tool("sanitary")] },
  { phrase: "basin", targets: [tool("sanitary")] },
  { phrase: "bath", targets: [tool("sanitary"), tool("bathshower")] },
  { phrase: "shower", targets: [tool("bathshower"), tool("sanitary")] },
  // architecture
  { phrase: "floor", targets: [tool("slab")] },
  { phrase: "room", targets: [tool("space")] },
  { phrase: "area", targets: [tool("space")] },
  { phrase: "lamp", targets: [tool("incandescent"), tool("light")] },
  { phrase: "luminaire", targets: [tool("incandescent"), tool("lightdevice")] },
  { phrase: "fixture", targets: [tool("incandescent"), tool("lightdevice"), tool("light")] },
  { phrase: "fitting", targets: [tool("incandescent"), tool("lightdevice")] },
  // theatre
  { phrase: "curtain", targets: [tool("softgoods")] },
  { phrase: "drape", targets: [tool("softgoods")] },
  { phrase: "masking", targets: [tool("softgoods")] },
  { phrase: "leg", targets: [tool("softgoods")] },
  { phrase: "gel", targets: [command("Paperwork…")] },
  { phrase: "stage deck", targets: [tool("stagedeck")] },
  { phrase: "deck", targets: [tool("stagedeck")] },
  { phrase: "seat", targets: [tool("seating")] },
  { phrase: "batten", targets: [tool("lightingpipe")] },
  { phrase: "stanchion", targets: [tool("ropestanchion")] },
  { phrase: "truss", targets: [tool("trussstraight")] },
  { phrase: "motor", targets: [tool("hoist")] },
  { phrase: "chain hoist", targets: [tool("hoist")] },
  // 3D modelling
  { phrase: "box", targets: [tool("extrect")] },
  { phrase: "cube", targets: [tool("extrect")] },
  { phrase: "bevel", targets: [tool("chamferedge")] },
  { phrase: "round corner", targets: [tool("filletedge"), tool("fillet")] },
  { phrase: "push pull", targets: [tool("pushpull")] },
  { phrase: "extrude", targets: [tool("pushpull"), command("Extrude…")] },
  // site
  { phrase: "tree", targets: [tool("plant"), tool("existingtree")] },
  { phrase: "garden", targets: [tool("landscape"), tool("plant")] },
  { phrase: "parking", targets: [tool("parkingspaces"), tool("parkingarea")] },
  { phrase: "car park", targets: [tool("parkingspaces")] },
  { phrase: "road", targets: [tool("roadstraight"), tool("roadcurved")] },
  { phrase: "terrain", targets: [tool("sitemodifier"), tool("grade")] },
  { phrase: "sprinkler", targets: [tool("irrpipe"), tool("syscomponent")] },
  // materials, light and sun
  { phrase: "texture", targets: [tool("paintmaterial"), command("Texture Building Materials")] },
  { phrase: "material", targets: [tool("paintmaterial"), command("Texture Building Materials")] },
  { phrase: "shadow", targets: [command("Shadow Plan…"), command("Set Sun Position…")] },
  { phrase: "sun", targets: [command("Sun Path…"), command("Set Sun Position…"), command("Shadow Plan…")] },
  { phrase: "daylight", targets: [command("Set Sun Position…"), command("Sun Path…")] },
  // pictures, sections and schedules
  { phrase: "screenshot", targets: [command("Export Image File…")] },
  { phrase: "export image", targets: [command("Export Image File…")] },
  { phrase: "export picture", targets: [command("Export Image File…")] },
  { phrase: "section", targets: [tool("secline"), tool("secmarker"), tool("intelev")] },
  { phrase: "elevation", targets: [tool("secmarker"), tool("intelev")] },
  { phrase: "schedule", targets: [command("Create Schedule…")] },
  { phrase: "bom", targets: [command("Create Schedule…")] },
  { phrase: "bill of materials", targets: [command("Create Schedule…")] },
];

/** A query or phrase as words, a trailing s dropped so "legs" is "leg": the same words match. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0)
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

/** Whether `phrase` is in `query` as whole words, in order. */
function containsWords(query: readonly string[], phrase: readonly string[]): boolean {
  if (phrase.length === 0 || phrase.length > query.length) return false;
  for (let at = 0; at + phrase.length <= query.length; at++) {
    if (phrase.every((w, i) => query[at + i] === w)) return true;
  }
  return false;
}

/** The synonym targets a query calls for: each phrase it contains, its targets once each. */
export function synonymTargetsFor(query: string): SynonymTarget[] {
  const q = wordsOf(query);
  const out: SynonymTarget[] = [];
  const seen = new Set<string>();
  for (const entry of SYNONYMS) {
    if (!containsWords(q, wordsOf(entry.phrase))) continue;
    for (const t of entry.targets) {
      const key = "tool" in t ? `tool:${t.tool}` : `command:${t.command}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

/** The last part of a menu path as built: "Stage › ConnectCAD › Number Cables…" is "Number Cables…". */
export function lastPart(label: string): string {
  const at = label.lastIndexOf(" › ");
  return at < 0 ? label : label.slice(at + 3);
}

/** The shape search needs of an item: its id, its group and its label. */
export interface SynonymItem {
  readonly id: string;
  readonly group: string;
  readonly label: string;
}

/** Whether an item is one of the targets. A tool is its item `tool:<id>`; a command is a Commands item whose last part is the name. */
export function isSynonymOf(item: SynonymItem, target: SynonymTarget): boolean {
  if ("tool" in target) return item.id === `tool:${target.tool}`;
  return item.group === "Commands" && lastPart(item.label) === target.command;
}

/** A hit as search ranks it: an item with its score (ranges are the label's highlight). */
export interface RankedHit<T extends SynonymItem> {
  readonly item: T;
  readonly score: number;
  readonly ranges: readonly (readonly [number, number])[];
}

/**
 * The hits with the synonyms of the query added. `hits[i]` is the fuzzy hit of `items[i]` (null for none). An item that
 * is a synonym target scores at least SYNONYM_SCORE, and keeps its own score when that is higher, so a name always
 * beats a synonym it could have been found by.
 */
export function withSynonyms<T extends SynonymItem>(query: string, items: readonly T[], hits: readonly ({ score: number; ranges: readonly (readonly [number, number])[] } | null)[]): RankedHit<T>[] {
  const targets = synonymTargetsFor(query);
  const out: RankedHit<T>[] = [];
  items.forEach((item, i) => {
    const hit = hits[i] ?? null;
    const isTarget = targets.some((t) => isSynonymOf(item, t));
    if (!isTarget) {
      if (hit) out.push({ item, score: hit.score, ranges: hit.ranges });
      return;
    }
    if (hit && hit.score >= SYNONYM_SCORE) out.push({ item, score: hit.score, ranges: hit.ranges });
    else out.push({ item, score: SYNONYM_SCORE, ranges: [] });
  });
  return out;
}
