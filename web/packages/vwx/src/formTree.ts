// The record stream as the lists Vectorworks reads it as, and back.
//
// Vectorworks keeps no index and no depth: it finds each list's end by its records alone, so one wrong mark sends every
// record after it into the wrong list. The grammar, which every record of every file here that Vectorworks saved keeps to
// (600,000 of them, 2020 to 2027):
//
//   - a stream is two lists: the document's own records (up to the one whose next, +0x08, is 0), then its layers
//   - a record whose +0x10 isn't 0 is followed by its aux list (what is attached to it), which ends at a next of 0 and
//     never holds a terminator; a record whose +0x10 is 0 has none
//   - after that a record of a container type is followed by its members, up to a terminator (type 0, next 0)
//   - the low half of +0x2f says which list a record is in: 1 a member, 2 an aux record (a type-128 record, 0, and no owner)
//   - every record of a list has the same owner (+0x26), the same for a record's aux list and its members and no other
//     record's
//
// readForm reads a stream by that grammar and mends what Rodeo wrote wrongly before December 2026, by the owners;
// writeForm lays it out again with every mark right. A stream that is right already comes back as the same arrays.

import { NEXT_MARK } from "./records.ts";
import { setU32, setU64, u32 } from "./bytes.ts";

/** The types whose members follow them, up to a terminator. (A viewport, 122, isn't one: its groups are aux records.) */
export const CONTAINERS: ReadonlySet<number> = new Set([11, 16, 24, 31, 34, 38, 40, 51, 54, 57, 63, 65, 68, 71, 78, 83, 84, 86, 92]);

const TERMINATOR = 0;
const LAYER = 31;
const NEXT = 0x08;
const AUX = 0x10;
const TYPE = 0x19;
const OWNER = 0x26;
const PLACE = 0x2f;
/** a record Vectorworks leaves unmarked at PLACE and OWNER */
const UNMARKED = 128;
const MEMBER = 1;
const ATTACHED = 2;

export interface FormNode {
  data: Uint8Array;
  aux: FormNode[];
  /** a container's members, without its terminator */
  members: FormNode[];
  /** a container's terminator */
  end: Uint8Array | null;
}

export interface Form {
  document: FormNode[];
  layers: FormNode[];
  /** the terminator after the layers */
  end: Uint8Array;
}

export const typeOf = (d: Uint8Array): number => d[TYPE];
const lastOfList = (d: Uint8Array): boolean => {
  for (let i = NEXT; i < NEXT + 8; i++) if (d[i] !== 0) return false;
  return true;
};
const pointsAtAux = (d: Uint8Array): boolean => {
  for (let i = AUX; i < AUX + 8; i++) if (d[i] !== 0) return true;
  return false;
};
const sameOwner = (a: Uint8Array, b: Uint8Array): boolean => {
  for (let i = OWNER; i < OWNER + 8; i++) if (a[i] !== b[i]) return false;
  return true;
};

const NO_NODES: FormNode[] = [];

/** Whether `records` keep to the grammar above: how many departures from it, up to `most`. */
export function formFaults(records: readonly Uint8Array[], most = 1): string[] {
  const faults: string[] = [];
  let i = 0;
  const say = (at: number, what: string): void => {
    if (faults.length < most) faults.push(`record ${at} (type ${at < records.length ? typeOf(records[at]) : "none"}) ${what}`);
  };
  const list = (attached: boolean): void => {
    let like: Uint8Array | null = null;
    while (faults.length < most) {
      if (i >= records.length) return say(i, "is missing: a list has no end");
      const at = i++;
      const d = records[at];
      const type = typeOf(d);
      if (type !== UNMARKED && !sameOwner(d, (like ??= d))) say(at, "has another owner than the rest of its list");
      if (type !== UNMARKED && (d[PLACE] & 15) !== (attached ? ATTACHED : MEMBER)) say(at, `is marked ${d[PLACE] & 15} for its list, not ${attached ? ATTACHED : MEMBER}`);
      if (type === TERMINATOR && attached) say(at, "is a terminator in an aux list");
      if (type === TERMINATOR && !lastOfList(d)) say(at, "is a terminator with a next");
      if (pointsAtAux(d)) list(true);
      if (CONTAINERS.has(type)) list(false);
      if (lastOfList(d)) {
        if (!attached && type !== TERMINATOR) say(at, "ends a list of members, which only a terminator does");
        return;
      }
    }
  };
  list(true);
  list(false);
  if (i < records.length) say(i, "comes after the drawing's end");
  return faults;
}

/** The aux records a container's own list may hold by mistake: a container's aux pointer was set over no aux list. */
const ATTACHED_TO: Readonly<Record<number, (d: Uint8Array) => boolean>> = {
  // the class list's four settings records; its record formats, classes and resources are members
  57: (d) => typeOf(d) === 76 && ["OUER", "TCMB", "TMFH", "TSKS", "CSSP", "MBFO", "LIFO"].includes(tagOf(d)),
  // a layer's view, bounds and page records
  31: (d) => [44, 48, 112, 124].includes(typeOf(d)) || typeOf(d) === 76,
};

/** A type-76 record's four letters: its own, or those of the dictionary it holds ("TDMD", a u16, then the letters). */
export function tagOf(d: Uint8Array): string {
  if (d.length < 0x54) return "";
  const at = d.length >= 0x5a && d[0x50] === 0x54 && d[0x51] === 0x44 && d[0x52] === 0x4d && d[0x53] === 0x44 ? 0x56 : 0x50;
  return String.fromCharCode(d[at], d[at + 1], d[at + 2], d[at + 3]);
}

/**
 * The lists of a stream, mended: an aux pointer over no aux list, a resource's previews put after it with no pointer to
 * them, a viewport with a terminator. Null when it doesn't come out even, and the stream is best left as it is.
 */
export function readForm(records: readonly Uint8Array[]): Form | null {
  let i = 0;
  let even = true;
  /** the records whose lists are being read */
  const open: Uint8Array[] = [];
  const list = (attached: boolean, root: boolean): { nodes: FormNode[]; end: Uint8Array | null } => {
    const nodes: FormNode[] = [];
    let like: Uint8Array | null = null;
    while (even) {
      if (i >= records.length) {
        even = false;
        break;
      }
      const d = records[i];
      // the first layer starts the second list, whatever the record before it says
      if (root && nodes.length && typeOf(d) === LAYER) break;
      if (typeOf(d) !== UNMARKED && !sameOwner(d, (like ??= d))) {
        // back in the list this one hangs on, though the record before says another follows it: Vectorworks 2017's own bodies
        // end the record they carry ("CMMF") so
        if (attached && nodes.length && open.some((o) => sameOwner(d, o))) break;
        // records of another owner, straight after one that says it has none: that record's aux list
        const last = nodes[nodes.length - 1];
        // or the rest of it, where one of its records said too soon that it was the last (a colour texture before 2026-12-30)
        if (last?.aux.length && !last.end && sameOwner(last.aux[0].data, d)) last.aux = [...last.aux, ...run()];
        else if (!last || last.aux.length || last.end || attached) even = false;
        else last.aux = run();
        continue;
      }
      i++;
      if (typeOf(d) === TERMINATOR) return { nodes, end: hasAux(d) ? bare(d) : d };
      nodes.push(node(d));
      if (lastOfList(d)) {
        // a list of members ends at a terminator alone: what follows an early end goes on with it
        if (!attached && !root) continue;
        break;
      }
    }
    return { nodes, end: null };
  };
  /** whether an aux list follows `d`: a pointer over the next record of its own list, or of one it is in, points at nothing */
  const hasAux = (d: Uint8Array): boolean =>
    pointsAtAux(d) && i < records.length && (typeOf(records[i]) === UNMARKED || !(sameOwner(records[i], d) || open.some((o) => sameOwner(records[i], o))));
  /** a terminator without what one 2019 file has attached to one (how a text above it lies), which no later file has */
  const bare = (d: Uint8Array): Uint8Array => {
    list(true, false);
    const end = d.slice();
    end.fill(0, AUX, AUX + 8);
    return end;
  };
  /** every record from here with one owner, whatever its next says */
  const run = (): FormNode[] => {
    const nodes: FormNode[] = [];
    const first = records[i];
    while (even && i < records.length && sameOwner(records[i], first)) {
      const d = records[i++];
      if (typeOf(d) === TERMINATOR) even = false;
      else nodes.push(node(d));
    }
    return nodes;
  };
  const node = (d: Uint8Array): FormNode => {
    const type = typeOf(d);
    const n: FormNode = { data: d, aux: NO_NODES, members: NO_NODES, end: null };
    if (hasAux(d)) {
      open.push(d);
      const aux = list(true, false);
      open.pop();
      n.aux = aux.nodes;
      if (aux.end && CONTAINERS.has(type)) {
        // one list where there should be two: its aux records first, then its members
        const isAux = ATTACHED_TO[type] ?? (() => false);
        n.aux = aux.nodes.filter((m) => isAux(m.data));
        n.members = aux.nodes.filter((m) => !isAux(m.data));
        n.end = aux.end;
      }
    }
    if (CONTAINERS.has(type) && !n.end) {
      open.push(d);
      const members = list(false, false);
      open.pop();
      n.members = members.nodes;
      n.end = members.end;
      if (!members.end) even = false;
    }
    return n;
  };
  const document = list(true, true);
  if (!even || document.end) return null;
  const layers = list(false, false);
  if (!even || !layers.end || i !== records.length) return null;
  return { document: document.nodes, layers: layers.nodes, end: layers.end };
}

/** A u64 as a number: exact below 2^53, and alike for alike above. */
const wide = (d: Uint8Array, p: number): number => u32(d, p) + u32(d, p + 4) * 0x100000000;

/** The highest owner a stream uses, for the ones made here to be past. */
function highestOwner(form: Form): number {
  let most = 0;
  const look = (nodes: readonly FormNode[]): void => {
    if (nodes.length) most = Math.max(most, wide(nodes[0].data, OWNER));
    for (const n of nodes) {
      if (n.aux.length) look(n.aux);
      if (n.end) most = Math.max(most, wide(n.end, OWNER));
      if (n.members.length) look(n.members);
    }
  };
  look(form.document);
  look(form.layers);
  return most < 2 ** 52 ? most : 2 ** 40;
}

/**
 * The stream of `form`, each record's marks set for the list it is in. A record already right is the same array; one that
 * isn't is a copy. A record's two lists keep the owner their first record has, unless a record before it used that one.
 * `hears` is told each record and that owner, the address the record is known by; 0 for one with neither list.
 */
export function writeForm(form: Form, hears?: (d: Uint8Array, address: number) => void): Uint8Array[] {
  const out: Uint8Array[] = [];
  let made = 0;
  const used = new Set<number>();
  const fresh = (): number => {
    if (made === 0) made = Math.ceil(highestOwner(form) / 0x20) * 0x20;
    made += 0x20;
    return made;
  };
  const setWide = (d: Uint8Array, p: number, v: number): void => {
    setU32(d, p, v % 0x100000000);
    setU32(d, p + 4, Math.floor(v / 0x100000000));
  };
  /** `like` is a record whose owner is right, where the list keeps one; else `owner` is the number */
  const put = (d: Uint8Array, like: Uint8Array | null, owner: number, last: boolean, hasAux: boolean, attached: boolean): void => {
    const high = d[PLACE] & 0xf0;
    const place = (high || (d[PLACE] & 15) ? high : 0x10) | (attached ? ATTACHED : MEMBER);
    let r = d;
    const own = (): Uint8Array => (r === d ? (r = d.slice()) : r);
    if (last !== lastOfList(d)) setU64(own(), NEXT, last ? 0n : NEXT_MARK);
    if (pointsAtAux(d) !== hasAux) setWide(own(), AUX, hasAux ? fresh() : 0);
    if (typeOf(d) !== UNMARKED && (like ? !sameOwner(d, like) : wide(d, OWNER) !== owner)) {
      if (like) own().set(like.subarray(OWNER, OWNER + 8), OWNER);
      else setWide(own(), OWNER, owner);
    }
    if (d[PLACE] !== place && typeOf(d) !== UNMARKED) own()[PLACE] = place;
    out.push(r);
  };
  const lists = (aux: readonly FormNode[], members: readonly FormNode[], end: Uint8Array | null, root: boolean): number => {
    const marked = (n: FormNode): boolean => typeOf(n.data) !== UNMARKED;
    let like: Uint8Array | null = (aux.find(marked) ?? members.find(marked))?.data ?? end;
    let owner = like ? wide(like, OWNER) : 0;
    if (!root) {
      if (owner === 0 || used.has(owner)) {
        owner = fresh();
        like = null;
      }
      used.add(owner);
    }
    const each = (nodes: readonly FormNode[], attached: boolean): void => {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const holds = CONTAINERS.has(typeOf(n.data));
        put(n.data, like, owner, attached && i === nodes.length - 1, n.aux.length > 0, attached);
        const address = n.aux.length || holds ? lists(n.aux, n.members, holds ? (n.end ?? terminator()) : null, false) : 0;
        hears?.(n.data, address);
      }
    };
    each(aux, true);
    each(members, false);
    if (end) put(end, like, owner, true, false, false);
    return owner;
  };
  lists(form.document, form.layers, form.end, true);
  return out;
}

/** A terminator, as Vectorworks writes one: the header and 8 bytes. */
export function terminator(): Uint8Array {
  const d = new Uint8Array(0x58);
  d[0] = 0x58;
  d[0x1f] = 0x40;
  d[PLACE] = 0x10 | MEMBER;
  return d;
}
