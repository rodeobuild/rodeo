// What an edit changed in a drawing's records, so the model can keep what it read from the rest.
// Records are immutable once in the list, and bytes that stay in a drawing keep their Rec
// (Model.rebuild), so the changed records are the window between the common prefix and suffix of the lists before and
// after the edit. A move on a drawing of a few hundred thousand objects changes a handful.

import type { Rec } from "./records.ts";
import { type ListOf, itemAt } from "./chunked.ts";

/** A record list: a Chunked (the drawing's list) or a flat array (a check's). */
type RecList = ListOf<Rec>;

/** Past this share of the records changed, everything counts as changed. */
export const MOST = 0.25;

export class RecChange {
  /** the changed records, as they were and as they are; null when everything changed */
  private changed: readonly Rec[] | null = null;
  /** the changed records and what holds them, found so far */
  private readonly held = new Set<Rec>();
  /** the top-level records among them (a layer, the name table, a resource or its folder ...) */
  private readonly tops = new Set<Rec>();
  /** the changed records as they are, whose holders are found once the tree is built */
  private fresh: readonly Rec[] = [];
  private readonly after: RecList;
  /** how many of `changed` are the records as they were */
  private goneCount = 0;

  /**
   * Made before the tree of `after` is built: what held the old records is read from the old tree.
   * `diff` gives the changed records where the caller found them: those that left their place in
   * `before` and those that took one in `after` (a record moved is in both). Without it, they are
   * the window between the lists' common start and end.
   */
  constructor(before: RecList, after: RecList, diff?: { readonly gone: readonly Rec[]; readonly fresh: readonly Rec[] }) {
    this.after = after;
    let was: readonly Rec[];
    let fresh: readonly Rec[];
    if (diff) {
      if (before.length === 0 || diff.gone.length + diff.fresh.length > MOST * Math.max(before.length, after.length)) return;
      was = diff.gone;
      fresh = diff.fresh;
    } else {
      const n = Math.min(before.length, after.length);
      let s = 0;
      while (s < n && itemAt(before, s) === itemAt(after, s)) s++;
      let eb = before.length;
      let ea = after.length;
      while (eb > s && ea > s && itemAt(before, eb - 1) === itemAt(after, ea - 1)) {
        eb--;
        ea--;
      }
      if (before.length === 0 || eb - s + (ea - s) > MOST * Math.max(before.length, after.length)) return;
      was = before.slice(s, eb);
      fresh = after.slice(s, ea);
    }
    // each drawing hangs its own Recs, so an old record is where `before` has it; should one not
    // be, what held it can't be read from it: then all changed
    if (!this.hold(was, before)) return;
    this.fresh = fresh;
    this.goneCount = was.length;
    this.changed = was.concat(fresh);
  }

  /** Adds `recs` and what holds them in the tree of `list` as it is now; false when one is not where `list` has it. */
  private hold(recs: readonly Rec[], list: RecList): boolean {
    // each tree is walked on its own: a record kept across the edit can have another parent after it
    const seen = new Set<Rec>();
    for (const r of recs) {
      for (let p: Rec | null = r; p && !seen.has(p); p = p.parent) {
        if (itemAt(list, p.index) !== p) return false;
        seen.add(p);
        this.held.add(p);
        if (!p.parent) this.tops.add(p);
      }
    }
    return true;
  }

  /**
   * The changed records and every record that holds one, before or after the edit; null when
   * everything changed. Asked for once the tree of the records after is built.
   */
  reached(): ReadonlySet<Rec> | null {
    if (!this.changed) return null;
    if (!this.hold(this.fresh, this.after)) this.changed = null;
    this.fresh = [];
    return this.changed && this.held;
  }

  /** The changed records as they were, then as they are: one moved is in both. Null when everything changed. */
  both(): { readonly gone: readonly Rec[]; readonly fresh: readonly Rec[] } | null {
    return this.reached() && { gone: this.changed!.slice(0, this.goneCount), fresh: this.changed!.slice(this.goneCount) };
  }

  /** Whether the edit stayed inside top-level records `is` picks (inside the layers, say), before and after. */
  within(is: (r: Rec) => boolean): boolean {
    if (!this.reached()) return false;
    for (const r of this.tops) if (!is(r)) return false;
    return true;
  }

  /** Whether a record `is` picks changed. */
  changes(is: (r: Rec) => boolean): boolean {
    return !this.changed || this.changed.some(is);
  }

  /** Whether a record `is` picks changed or holds one that did: what was read from it is out of date. */
  reaches(is: (r: Rec) => boolean): boolean {
    const held = this.reached();
    if (!held) return true;
    for (const r of held) if (is(r)) return true;
    return false;
  }
}
