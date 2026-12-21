// The sums behind Stage > Lighting > DMX Patch…, Spotlight's patch dialog (the dialog stays in the editor, dmxPatchDialog.ts).
// Each lighting device's patch problems as Vectorworks names them: an overlap (another device takes some of
// the same addresses from a different start), an identical patch (another starts at the same address with
// the same channel, which isn't always wrong), a patch conflict (the same start, a different channel), and
// out of universe (running past address 512). What each address of a universe holds for the diagnostic
// diagram, Find Next Conflict's order, Patch's run down the selected rows (the channel by the increment, the
// address by each device's footprint, the next universe when one won't fit), the devices that run lands on,
// Unpatch, and the first free addresses a device fits. Pure. The module (stage.wasm module 54, ops 5401 to 5405,
// rust/src/dmx_patch.rs) takes the numbers: the strings (ids, channels) stay here as codes, and the sorts stay in
// TypeScript (patchOrder compares channels with localeCompare). The ...Ts functions are the bodies that run without it.

import { NO_WASM } from "@rodeo.build/format";
import { naturalCompare, type Fixture } from "./fixture.ts";
import { wasm } from "./wasm.ts";

/** Addresses in one DMX universe. */
export const UNIVERSE_SIZE = 512;

/** Addresses an instrument takes: its footprint, and 1 where it has none. */
export function spanOf(f: Pick<Fixture, "footprint">): number {
  return Math.max(1, Math.round(f.footprint));
}

/** Whether an instrument is patched: a universe and an address, neither 0. */
export function isPatched(f: Pick<Fixture, "universe" | "address">): boolean {
  return f.universe > 0 && f.address > 0;
}

/** Natural order of two texts, with a blank one after any other: unnamed things go last. */
export function compareText(a: string, b: string): number {
  const x = a.trim();
  const y = b.trim();
  if (x === "" || y === "") return x === y ? 0 : x === "" ? 1 : -1;
  return naturalCompare(x, y);
}

export type PatchIssue = "overlap" | "identical" | "multi" | "outside";

/** The problems in the order the dialog's legend gives them, with their names. */
export const PATCH_ISSUES: readonly { readonly id: PatchIssue; readonly label: string }[] = [
  { id: "overlap", label: "Patch overlap" },
  { id: "identical", label: "Identical patch" },
  { id: "multi", label: "Patch conflict" },
  { id: "outside", label: "Out of universe" },
];

/** A row of the dialog: one device's patch. Channel is text, as the device holds it; 0 is unpatched. */
export interface PatchRow {
  readonly id: string;
  readonly channel: string;
  readonly universe: number;
  readonly address: number;
  readonly footprint: number;
}

/** What Patch and Unpatch change: the channel, the universe and address, or all three. */
export type PatchFields = "channel" | "address" | "all";

export interface PatchSettings {
  readonly fields: PatchFields;
  /** the first device's channel, and each next one's more by the increment */
  readonly channel: number;
  readonly increment: number;
  /** the first device's universe and start address */
  readonly universe: number;
  readonly address: number;
}

/** A Patch run: the selected rows with their new patch, the other devices it lands on, and those too wide to patch. */
export interface PatchRun {
  readonly rows: readonly PatchRow[];
  readonly hits: readonly string[];
  readonly left: readonly string[];
}

/** What a diagram cell shows: nothing there, one device, a problem, more than one problem. */
export type CellState = "free" | "ok" | PatchIssue | "several";

/** A universe's addresses for the diagram, from 1 (index 0 unused): each one's state and the devices on it. */
export interface UniverseCells {
  readonly universe: number;
  readonly state: readonly CellState[];
  readonly ids: readonly (readonly string[])[];
}

/** The issues in the module's codes (dmx_patch.rs): 0 overlap, 1 identical, 2 multi, 3 outside. */
const ISSUE_BY_CODE: readonly PatchIssue[] = ["overlap", "identical", "multi", "outside"];
/** The cell states in the module's codes: 0 free, 1 ok, 2 to 5 the issues, 6 several. */
const CELL_BY_CODE: readonly CellState[] = ["free", "ok", "overlap", "identical", "multi", "outside", "several"];

const lastOf = (r: PatchRow): number => r.address + spanOf(r) - 1;
const sameChannel = (a: PatchRow, b: PatchRow): boolean => a.channel.trim() === b.channel.trim();

/** A code for each distinct text (equal codes are equal texts). */
function codeOf(codes: Map<string, number>, key: string): number {
  let c = codes.get(key);
  if (c === undefined) {
    c = codes.size;
    codes.set(key, c);
  }
  return c;
}

/** What two devices sharing addresses are to each other. */
function pairIssue(a: PatchRow, b: PatchRow): PatchIssue {
  if (a.address !== b.address) return "overlap";
  return sameChannel(a, b) ? "identical" : "multi";
}

/** Whether two patched rows share a universe and an address (the rows a problem can pair). */
const sameSpot = (a: PatchRow, b: PatchRow): boolean => a.universe === b.universe && a.address === b.address;

/** Each patched device's problems; a device without any isn't in the map. */
export function patchIssues(rows: readonly PatchRow[]): Map<string, Set<PatchIssue>> {
  const spans = rows.filter(isPatched).sort((a, b) => a.universe - b.universe || a.address - b.address);
  const channels = new Map<string, number>();
  // the spans' four numbers written in place (no array of four made per span, 2026-12-21)
  if (PATCH_ISSUES_IN.length < 4 * spans.length) PATCH_ISSUES_IN = new Float64Array(4 * spans.length);
  const table = PATCH_ISSUES_IN.subarray(0, 4 * spans.length);
  for (let i = 0; i < spans.length; i++) {
    const r = spans[i];
    table[4 * i] = r.universe;
    table[4 * i + 1] = r.address;
    table[4 * i + 2] = spanOf(r);
    // a channel is only compared with a row on the same address, and those rows are a run in the sorted list: only rows
    // in such a run need a code (the others keep 0, which the module never reads)
    const shared = (i > 0 && sameSpot(spans[i - 1], r)) || (i + 1 < spans.length && sameSpot(r, spans[i + 1]));
    table[4 * i + 3] = shared ? codeOf(channels, r.channel.trim()) : 0;
  }
  // the fast lane into the kept answer (grown once when a list has more problems than it holds)
  let k = wasm.fastInto(5401, table, PATCH_ISSUES_OUT);
  if (k < 0) return patchIssuesTs(rows);
  if (k > PATCH_ISSUES_OUT.length) {
    PATCH_ISSUES_OUT = new Float64Array(k);
    k = wasm.fastInto(5401, table, PATCH_ISSUES_OUT);
    if (k < 0) return patchIssuesTs(rows);
  }
  const out = new Map<string, Set<PatchIssue>>();
  const f = PATCH_ISSUES_OUT;
  for (let e = 0; e < k; e += 2) add(out, spans[f[e]!]!.id, ISSUE_BY_CODE[f[e + 1]!]!);
  return out;
}

/** patchIssues' input and answer, kept from call to call (see the fast lane in the module, dmx_patch.rs). */
let PATCH_ISSUES_IN = new Float64Array(64);
let PATCH_ISSUES_OUT = new Float64Array(256);

function add(out: Map<string, Set<PatchIssue>>, id: string, issue: PatchIssue): void {
  const set = out.get(id) ?? new Set<PatchIssue>();
  set.add(issue);
  out.set(id, set);
}

export function patchIssuesTs(rows: readonly PatchRow[]): Map<string, Set<PatchIssue>> {
  const out = new Map<string, Set<PatchIssue>>();
  const spans = rows.filter(isPatched).sort((a, b) => a.universe - b.universe || a.address - b.address);
  for (let i = 0; i < spans.length; i++) {
    const a = spans[i];
    if (lastOf(a) > UNIVERSE_SIZE) add(out, a.id, "outside");
    for (let j = i + 1; j < spans.length && spans[j].universe === a.universe && spans[j].address <= lastOf(a); j++) {
      const issue = pairIssue(a, spans[j]);
      add(out, a.id, issue);
      add(out, spans[j].id, issue);
    }
  }
  return out;
}

/**
 * A universe's addresses as the diagnostic diagram colours them: free, one device, or the problem between the
 * devices sharing it ("several" when they have more than one). Addresses past 512 that a device runs into are
 * there too, out of universe.
 */
export function universeCells(rows: readonly PatchRow[], universe: number): UniverseCells {
  const here = rows.filter((r) => isPatched(r) && r.universe === universe);
  const end = Math.max(UNIVERSE_SIZE, ...here.map(lastOf));
  // the devices on each address; the free ones share one frozen empty list (the type is read-only, and the dialog reads
  // these on every pointer move, so 513 new arrays a call were most of its cost)
  const ids: (readonly string[])[] = new Array<readonly string[]>(end + 1).fill(NO_IDS);
  for (const r of here) {
    for (let a = r.address; a <= lastOf(r); a++) {
      const on = ids[a]!;
      if (on === NO_IDS) ids[a] = [r.id];
      else (on as string[]).push(r.id);
    }
  }
  const channels = new Map<string, number>();
  const idCodes = new Map<string, number>();
  // the fast lane (op 5402): the end, then 4 numbers a row, into kept arrays; a code per address back
  const n = 1 + 4 * here.length;
  if (CELLS_IN.length !== n) CELLS_IN = new Float64Array(n);
  CELLS_IN[0] = end;
  for (let i = 0; i < here.length; i++) {
    const r = here[i]!;
    const o = 1 + 4 * i;
    CELLS_IN[o] = r.address;
    CELLS_IN[o + 1] = spanOf(r);
    CELLS_IN[o + 2] = codeOf(channels, r.channel.trim());
    CELLS_IN[o + 3] = codeOf(idCodes, r.id);
  }
  if (CELLS_OUT.length < end + 1) CELLS_OUT = new Float64Array(end + 1);
  const k = wasm.fastInto(5402, CELLS_IN, CELLS_OUT);
  if (k < 0 || k > CELLS_OUT.length) return universeCellsTs(rows, universe);
  const state: CellState[] = new Array(k);
  for (let a = 0; a < k; a++) state[a] = CELL_BY_CODE[CELLS_OUT[a]!]!;
  return { universe, state, ids };
}

let CELLS_IN = new Float64Array(1);
const NO_IDS: readonly string[] = Object.freeze([]);
let CELLS_OUT = new Float64Array(UNIVERSE_SIZE + 1);

export function universeCellsTs(rows: readonly PatchRow[], universe: number): UniverseCells {
  const here = rows.filter((r) => isPatched(r) && r.universe === universe);
  const end = Math.max(UNIVERSE_SIZE, ...here.map(lastOf));
  const ids: string[][] = Array.from({ length: end + 1 }, () => []);
  for (const r of here) for (let a = r.address; a <= lastOf(r); a++) ids[a].push(r.id);
  const byId = new Map(here.map((r) => [r.id, r] as const));
  const state = ids.map((on, a): CellState => {
    if (a === 0 || on.length === 0) return "free";
    if (a > UNIVERSE_SIZE) return "outside";
    if (on.length === 1) return "ok";
    const kinds = new Set<PatchIssue>();
    for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) kinds.add(pairIssue(byId.get(on[i])!, byId.get(on[j])!));
    return kinds.size > 1 ? "several" : [...kinds][0];
  });
  return { universe, state, ids };
}

/** The rows in patch order: by universe and address, unpatched ones last, then by channel. */
export function patchOrder(rows: readonly PatchRow[]): PatchRow[] {
  const key = (r: PatchRow): number => (isPatched(r) ? r.universe * (UNIVERSE_SIZE + 1) + r.address : Infinity);
  return [...rows].sort((a, b) => key(a) - key(b) || compareText(a.channel, b.channel));
}

/** Find Next Conflict: the first device with a problem after `after` in patch order, round to the start; null when none has one. */
export function nextConflict(rows: readonly PatchRow[], issues: ReadonlyMap<string, ReadonlySet<PatchIssue>>, after: string | null): string | null {
  const order = patchOrder(rows);
  const from = after === null ? -1 : order.findIndex((r) => r.id === after);
  const flags = new Float64Array(order.length);
  order.forEach((r, i) => {
    flags[i] = issues.has(r.id) ? 1 : 0;
  });
  const got = wasm.call(5405, [flags, Float64Array.of(from)]);
  if (got === NO_WASM) return nextConflictTs(rows, issues, after);
  const k = got as number;
  return k < 0 ? null : order[k].id;
}

export function nextConflictTs(rows: readonly PatchRow[], issues: ReadonlyMap<string, ReadonlySet<PatchIssue>>, after: string | null): string | null {
  const order = patchOrder(rows);
  const from = after === null ? -1 : order.findIndex((r) => r.id === after);
  for (let k = 1; k <= order.length; k++) {
    const r = order[(from + k + order.length) % order.length];
    if (issues.has(r.id)) return r.id;
  }
  return null;
}

/**
 * Patch: the rows `ids` names, in that order, given channels from `s.channel` up by the increment and
 * addresses from `s.universe`/`s.address` along by each footprint, a device that won't fit before 512 starting
 * the next universe. Only the fields `s.fields` names change. `hits` are the other devices whose addresses the
 * new ones land on, which the dialog asks about before unpatching them; a device wider than a universe is left.
 */
export function patchRun(all: readonly PatchRow[], ids: readonly string[], s: PatchSettings): PatchRun {
  const byId = new Map(all.map((r) => [r.id, r] as const));
  const channels = s.fields !== "address";
  const addresses = s.fields !== "channel";
  const found: { id: string; row: PatchRow }[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (row) found.push({ id, row });
  }
  const codes = new Map<string, number>();
  const entries = new Float64Array(2 * found.length);
  found.forEach(({ row }, i) => {
    entries.set([spanOf(row), codeOf(codes, row.id)], 2 * i);
  });
  const table = new Float64Array(5 * all.length);
  all.forEach((o, i) => {
    table.set([o.universe, o.address, spanOf(o), isPatched(o) ? 1 : 0, codeOf(codes, o.id)], 5 * i);
  });
  const settings = Float64Array.of(channels ? 1 : 0, addresses ? 1 : 0, s.channel, s.increment, s.universe, s.address);
  const got = wasm.call(5403, [settings, entries, table]);
  if (got === NO_WASM) return patchRunTs(all, ids, s);
  const f = got as Float64Array;
  const rows: PatchRow[] = [];
  const left: string[] = [];
  found.forEach(({ id, row }, i) => {
    const o = 4 * i;
    if (f[o] === 1) {
      left.push(id);
      return;
    }
    let next: PatchRow = channels ? { ...row, channel: String(f[o + 1]) } : row;
    if (addresses) next = { ...next, universe: f[o + 2], address: f[o + 3] };
    rows.push(next);
  });
  const hits = addresses ? Array.from(f.subarray(4 * found.length), (k) => all[k].id) : [];
  return { rows, hits, left };
}

export function patchRunTs(all: readonly PatchRow[], ids: readonly string[], s: PatchSettings): PatchRun {
  const byId = new Map(all.map((r) => [r.id, r] as const));
  const channels = s.fields !== "address";
  const addresses = s.fields !== "channel";
  let universe = Math.max(1, Math.floor(s.universe));
  let address = Math.min(UNIVERSE_SIZE, Math.max(1, Math.floor(s.address)));
  const rows: PatchRow[] = [];
  const left: string[] = [];
  let n = 0;
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) continue;
    const span = spanOf(r);
    if (addresses && span > UNIVERSE_SIZE) {
      left.push(id);
      continue;
    }
    let next: PatchRow = channels ? { ...r, channel: String(Math.floor(s.channel) + n * Math.floor(s.increment)) } : r;
    if (addresses) {
      if (address + span - 1 > UNIVERSE_SIZE) {
        universe += 1;
        address = 1;
      }
      next = { ...next, universe, address };
      address += span;
    }
    rows.push(next);
    n++;
  }
  const moving = new Set(rows.map((r) => r.id));
  const hits = addresses
    ? all.filter((o) => !moving.has(o.id) && isPatched(o) && rows.some((r) => r.universe === o.universe && r.address <= lastOf(o) && o.address <= lastOf(r))).map((o) => o.id)
    : [];
  return { rows, hits, left };
}

/** Unpatch: the row without its channel, its universe and address, or all three. */
export function unpatched(r: PatchRow, fields: PatchFields): PatchRow {
  const noChannel = fields === "address" ? r : { ...r, channel: "" };
  return fields === "channel" ? noChannel : { ...noChannel, universe: 0, address: 0 };
}

/** The first addresses a footprint of `span` fits in, universe by universe from 1, the rows `skip` names left out. */
// freeStart's fast lane: the span, then the rows as five numbers each, in one kept array (regrown only when the row count
// changes); the answer is the universe and address, in a kept array too.
let FREE_IN = new Float64Array(1);
const FREE_OUT = new Float64Array(2);

export function freeStart(rows: readonly PatchRow[], span: number, skip: ReadonlySet<string> = new Set()): { universe: number; address: number } {
  const n = 1 + 5 * rows.length;
  if (FREE_IN.length !== n) FREE_IN = new Float64Array(n);
  FREE_IN[0] = span;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const o = 1 + 5 * i;
    FREE_IN[o] = r.universe;
    FREE_IN[o + 1] = r.address;
    FREE_IN[o + 2] = spanOf(r);
    FREE_IN[o + 3] = isPatched(r) ? 1 : 0;
    FREE_IN[o + 4] = skip.has(r.id) ? 1 : 0;
  }
  if (wasm.fastInto(5404, FREE_IN, FREE_OUT) !== 2) return freeStartTs(rows, span, skip);
  return { universe: FREE_OUT[0]!, address: FREE_OUT[1]! };
}

export function freeStartTs(rows: readonly PatchRow[], span: number, skip: ReadonlySet<string> = new Set()): { universe: number; address: number } {
  const need = Math.min(UNIVERSE_SIZE, Math.max(1, Math.round(span)));
  const patched = rows.filter((r) => isPatched(r) && !skip.has(r.id));
  const top = Math.max(0, ...patched.map((r) => r.universe));
  for (let universe = 1; universe <= top + 1; universe++) {
    const taken = new Uint8Array(UNIVERSE_SIZE + 2);
    for (const r of patched) if (r.universe === universe) for (let a = r.address; a <= Math.min(lastOf(r), UNIVERSE_SIZE); a++) taken[a] = 1;
    let run = 0;
    for (let a = 1; a <= UNIVERSE_SIZE; a++) {
      run = taken[a] ? 0 : run + 1;
      if (run === need) return { universe, address: a - need + 1 };
    }
  }
  return { universe: top + 1, address: 1 };
}

/** The channel after the highest numbered one, 1 when none is a number. */
export function nextChannel(rows: readonly PatchRow[], skip: ReadonlySet<string> = new Set()): number {
  const numbers = rows.filter((r) => !skip.has(r.id) && /^\d+$/.test(r.channel.trim())).map((r) => Number(r.channel.trim()));
  return numbers.length ? Math.max(...numbers) + 1 : 1;
}
