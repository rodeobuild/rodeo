// Numbers that a copy must not share with the original: a pasted or duplicated door or window takes the
// next Mark when its Mark is already on another door or window, and a pasted Space the next Number when
// its Number is already on another Space. Called in the same batch as the paste, so undo takes both.

import type { EditSession } from "@rodeo.build/vwx";
import { PLUGIN } from "@rodeo.build/vwx/space";
import { spaceOf, setSpaceValues, F, allSpaces } from "@rodeo.build/vwx/space";
import { nextMark } from "./doorWindowDraw.ts";
import { nextNumber } from "./numbering.ts";

const MARK = "IDLabel";
const KINDS = ["Door", "Window"] as const;

/** `ids` and everything inside them (a copied wall brings its doors) */
export function withinOf(s: EditSession, ids: readonly string[]): string[] {
  const out = new Set(ids);
  // a layer is walked to its end once, and again only after `out` has grown since (a scan that finds nothing new adds
  // nothing): a paste of a thousand objects on one layer scanned the layer a thousand times
  const walkedAt = new Map<string, number>();
  for (const id of ids) {
    const layerId = s.doc.object(id)?.layerId;
    if (!layerId || walkedAt.get(layerId) === out.size) continue;
    const all = s.doc.objects(layerId);
    for (let grew = true; grew; ) {
      grew = false;
      for (const o of all) if (o.parentId && out.has(o.parentId) && !out.has(o.id)) (out.add(o.id), (grew = true));
    }
    walkedAt.set(layerId, out.size);
  }
  return [...out];
}

/** Gives the doors, windows and Spaces among the new objects `ids` fresh numbers where theirs repeat another's. */
export function renumberCopies(s: EditSession, ids: readonly string[], counter: { next: string; increment: number } = { next: "1", increment: 1 }): void {
  const doc = s.doc;
  const made = new Set(withinOf(s, ids));
  for (const kind of KINDS) {
    if (!doc.hasPluginFormat(kind)) continue;
    const marks = (id: string): { format: number; mark: string } | null => {
      const o = doc.object(id);
      if (!o || o.type !== PLUGIN) return null;
      const rec = doc.records(id).find((r) => r.parametric && r.name === kind);
      const f = rec?.fields.find((x) => x.name === MARK);
      return rec && f ? { format: rec.format, mark: typeof f.value === "string" ? f.value : "" } : null;
    };
    const others: string[] = [];
    const mine: { id: string; format: number; mark: string }[] = [];
    for (const l of doc.layers()) {
      if (l.kind !== "design") continue;
      for (const o of doc.objects(l.id)) {
        const m = marks(o.id);
        if (!m) continue;
        if (made.has(o.id)) mine.push({ id: o.id, ...m });
        else if (m.mark) others.push(m.mark);
      }
    }
    for (const m of mine) {
      if (!m.mark || !others.includes(m.mark)) {
        if (m.mark) others.push(m.mark);
        continue;
      }
      const next = nextMark(others);
      s.setRecordField(m.id, m.format, MARK, next);
      others.push(next);
    }
  }
  if (!doc.hasPluginFormat("Space")) return;
  const copies = [...made].filter((id) => spaceOf(doc, id));
  if (!copies.length) return;
  const taken = new Set(allSpaces(doc).filter((sp) => !made.has(sp.id)).map((sp) => sp.text(F.number)));
  for (const id of copies) {
    const sp = spaceOf(doc, id);
    if (!sp) continue;
    const was = sp.text(F.number);
    if (!taken.has(was)) {
      taken.add(was);
      continue;
    }
    let next = counter.next;
    while (taken.has(next)) {
      const after = nextNumber(next, counter.increment || 1);
      if (after === next) break;
      next = after;
    }
    setSpaceValues(s, id, { [F.number]: next });
    taken.add(next);
    counter.next = nextNumber(next, counter.increment || 1);
  }
}
