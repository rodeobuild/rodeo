// The table a placed schedule or index shows, made of the marks of its picture (drawingPictures.ts): its columns, its rows, the
// texts in its cells and the cells that span several. Checked on the 60 placed schedules and 4 placed indexes of the public
// samples, Archicad 27 to 30.
//
// A schedule too long for its layout is drawn in parts 2 mm apart, each with the title and headings again: one with an element to
// a row in parts beside each other, one with an element to a column (a turned table) in parts below each other. The table read
// here is whole again, as the schedule is.

import type { Justify } from "./drafting.ts";
import type { DrawingPicture, PictureMark, PictureText } from "./drawingPictures.ts";

export interface ScheduleCell {
  readonly text: string;
  readonly justify: Justify;
}

/** A schedule's table: its columns' widths and rows' heights (mm of paper), its cells by row, null where there is no text. */
export interface ScheduleTable {
  readonly widths: readonly number[];
  readonly heights: readonly number[];
  readonly rows: readonly (readonly (ScheduleCell | null)[])[];
  /** the cells that span several, 0-based: first row and column, last row and column; the text is in the first */
  readonly merges: readonly (readonly [number, number, number, number])[];
}

/** Edges closer than this (metres) are one: a hundredth of a millimetre and the file's rounding. */
const SAME_EDGE = 2e-5;
/** A cell's text stands this far in from the cell's sides (metres), its box as wide as what is left… */
const CELL_INSET = 0.001;
/** …to within this; one with neither side there, or only its first (wider than its cell), spans the columns no line parts. */
const INSET_SLACK = 1e-4;
/** Lines drawn in a smaller box than this (metres) are a mark in a cell (a check mark and its box), not the table's. */
const LEAST_RULING = 0.02;
/** The parts of a table too long for its layout stand this far apart (metres), to within INSET_SLACK. */
const PART_GAP = 0.002;

/** The values in order, each once (SAME_EDGE). */
function edges(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) if (!out.length || v - out[out.length - 1]! > SAME_EDGE) out.push(v);
  return out;
}

/** The number of the edge nearest `v`. */
function nearest(list: readonly number[], v: number): number {
  let best = 0;
  for (let i = 1; i < list.length; i++) if (Math.abs(list[i]! - v) < Math.abs(list[best]! - v)) best = i;
  return best;
}

/** The space between two edges that `v` is in (the one after an edge it is on), or -1. */
function between(list: readonly number[], v: number): number {
  for (let i = 0; i + 1 < list.length; i++) if (v >= list[i]! && v < list[i + 1]!) return i;
  return -1;
}

/** Marks each place of a grid `across` by `down` whose edge a ruling runs along: `lines` are the edges it can stand on, `spaces` those it runs past. */
function walls(rulings: readonly Ruling[], lines: readonly number[], spaces: readonly number[]): Uint8Array {
  const across = lines.length;
  const out = new Uint8Array(across * Math.max(0, spaces.length - 1));
  for (const r of rulings) {
    const edge = nearest(lines, r.at);
    for (let k = 0; k + 1 < spaces.length; k++) {
      const middle = (spaces[k]! + spaces[k + 1]!) / 2;
      if (middle > r.from && middle < r.to) out[k * across + edge] = 1;
    }
  }
  return out;
}

/** A straight piece of a table's lines: where it stands, and from where to where it runs. */
interface Ruling {
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

/** The table's lines among its own marks, y down, as rows go: the upright ones and the level ones. */
function rulingsOf(marks: readonly PictureMark[], record: readonly number[]): { upright: Ruling[]; level: Ruling[] } {
  const upright: Ruling[] = [];
  const level: Ruling[] = [];
  for (let i = 0; i < marks.length; ) {
    // a record's lines together: a check mark's are small, and may be slanted
    const from = i;
    let straight = record[i]! > 0;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (; i < marks.length && record[i] === record[from]; i++) {
      const mark = marks[i]!;
      if (mark.kind !== "path") {
        straight = false;
        continue;
      }
      const p = mark.points;
      for (let k = 0; k < p.length; k += 2) {
        x0 = Math.min(x0, p[k]!);
        x1 = Math.max(x1, p[k]!);
        y0 = Math.min(y0, p[k + 1]!);
        y1 = Math.max(y1, p[k + 1]!);
        if (k && Math.abs(p[k]! - p[k - 2]!) >= 1e-9 && Math.abs(p[k + 1]! - p[k - 1]!) >= 1e-9) straight = false;
      }
    }
    if (!straight || (x1 - x0 < LEAST_RULING && y1 - y0 < LEAST_RULING)) continue;
    for (let j = from; j < i; j++) {
      const p = (marks[j] as Extract<PictureMark, { kind: "path" }>).points;
      for (let k = 2; k < p.length; k += 2) {
        const [ax, ay, bx, by] = [p[k - 2]!, -p[k - 1]!, p[k]!, -p[k + 1]!];
        if (Math.abs(ax - bx) < 1e-9) {
          if (ay !== by) upright.push({ at: ax, from: Math.min(ay, by), to: Math.max(ay, by) });
        } else level.push({ at: ay, from: Math.min(ax, bx), to: Math.max(ax, bx) });
      }
    }
  }
  return { upright, level };
}

/** A text of the table's own, its cell's sides by its box, and the point of it that is in its cell whatever its length; y down. */
interface CellText {
  readonly text: PictureText;
  readonly x0: number;
  readonly x1: number;
  readonly x: number;
  readonly y: number;
}

/** The cells of a table, or of one of its parts: its columns' and rows' sizes (metres), its texts, and the cells that span several. */
interface Grid {
  widths: number[];
  heights: number[];
  rows: (ScheduleCell | null)[][];
  merges: [number, number, number, number][];
  /** where each row starts, and each column */
  ys: number[];
  xs: number[];
}

/**
 * The cells the lines make: the rows are between the level ones, and the columns between the upright ones, or, where there are
 * none, between the sides of the texts' boxes. A text's cell is as wide as its box says, and as high as the lines above and below
 * it leave; texts in one cell are one text, a space between them. Null with no lines to tell the rows by.
 */
function gridOf(upright: readonly Ruling[], level: readonly Ruling[], texts: readonly CellText[]): Grid | null {
  const ys = edges(level.map((r) => r.at));
  if (ys.length < 2) return null;
  const ruled = edges(upright.map((r) => r.at));
  let xs = ruled;
  if (ruled.length < 3) {
    // the sides more than one text has, and the ends of the level lines
    const sides = texts.flatMap((t) => [t.x0, t.x1]).sort((a, b) => a - b);
    const shared = sides.filter((v, i) => (i > 0 && v - sides[i - 1]! <= SAME_EDGE) || (i + 1 < sides.length && sides[i + 1]! - v <= SAME_EDGE));
    xs = edges([...ruled, ...shared, level.reduce((v, r) => Math.min(v, r.from), Infinity), level.reduce((v, r) => Math.max(v, r.to), -Infinity)]);
  }
  const cols = xs.length - 1;
  const count = ys.length - 1;
  if (cols < 1) return null;
  const sideWalls = walls(upright, xs, ys);
  const floorWalls = walls(level, ys, xs);
  /** whether a line stands on edge `edge` of the columns beside row `row`, and on edge `edge` of the rows beside column `col` */
  const beside = (edge: number, row: number): boolean => sideWalls[row * xs.length + edge] === 1;
  const under = (edge: number, col: number): boolean => floorWalls[col * ys.length + edge] === 1;
  const rows: (ScheduleCell | null)[][] = Array.from({ length: count }, () => new Array<ScheduleCell | null>(cols).fill(null));
  const merges: [number, number, number, number][] = [];
  const taken = new Uint8Array(cols * count);
  for (const t of texts) {
    const row = between(ys, t.y);
    const col = between(xs, t.x);
    if (row < 0 || col < 0) continue;
    let r0 = row;
    let r1 = row;
    let c0 = nearest(xs, t.x0);
    let c1 = nearest(xs, t.x1) - 1;
    const starts = Math.abs(xs[c0]! - t.x0) <= INSET_SLACK;
    const ends = c1 >= 0 && Math.abs(xs[c1 + 1]! - t.x1) <= INSET_SLACK;
    if (ends && !starts) {
      // indented, or a sum, its box as wide as its letters: its column is the one it ends in
      const at = between(xs, t.x0 + CELL_INSET);
      c0 = at < 0 || at > c1 ? c1 : at;
    } else if (c1 < c0 || !starts || !ends) {
      c0 = c1 = col;
      while (c0 > 0 && !beside(c0, row)) c0--;
      while (c1 + 1 < cols && !beside(c1 + 1, row)) c1++;
    }
    while (r0 > 0 && !under(r0, col)) r0--;
    while (r1 + 1 < count && !under(r1 + 1, col)) r1++;
    const already = rows[r0]![c0];
    if (already) {
      rows[r0]![c0] = { text: `${already.text} ${t.text.text}`, justify: already.justify };
      continue;
    }
    rows[r0]![c0] = { text: t.text.text, justify: t.text.justify };
    if (r0 === r1 && c0 === c1) continue;
    let free = true;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (taken[r * cols + c]) free = false;
    if (!free) continue;
    for (let r = r0; r <= r1; r++) taken.fill(1, r * cols + c0, r * cols + c1 + 1);
    merges.push([r0, c0, r1, c1]);
  }
  const sizes = (list: readonly number[]): number[] => list.slice(1).map((v, i) => v - list[i]!);
  return { widths: sizes(xs), heights: sizes(ys), rows, merges, ys, xs };
}

/** Where a table's parts are along one way, first to last: `along` the lines that run that way, `across` the ones they meet. */
function partsAlong(along: readonly Ruling[], across: readonly Ruling[]): [number, number][] {
  const spans = [...along.map((r): [number, number] => [r.from, r.to]), ...across.map((r): [number, number] => [r.at, r.at])].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [from, to] of spans) {
    const last = out.at(-1);
    if (last && Math.abs(from - last[1] - PART_GAP) > INSET_SLACK) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

const turned = (g: Grid): Grid => ({ widths: g.heights, heights: g.widths, rows: g.widths.map((_, c) => g.rows.map((r) => r[c]!)), merges: g.merges.map(([r0, c0, r1, c1]) => [c0, r0, c1, r1]), ys: g.xs, xs: g.ys });

/**
 * The parts of a table under each other, as one: a part's first rows are left out where the first part has the same and no
 * element is in them yet (`starts`: where the first element is in each part). Null when their columns aren't as many.
 */
function joined(parts: readonly Grid[], starts: readonly number[]): Grid | null {
  const [first] = parts;
  if (!first || parts.some((g) => g.widths.length !== first.widths.length)) return null;
  const same = (a: readonly (ScheduleCell | null)[], b: readonly (ScheduleCell | null)[]): boolean => a.every((c, i) => c?.text === b[i]?.text);
  const out: Grid = { ...first, widths: [...first.widths], heights: [...first.heights], rows: [...first.rows], merges: first.merges.map((m) => [...m]) };
  parts.forEach((g, i) => {
    if (!i) return;
    let heads = 0;
    while (heads < Math.min(g.rows.length, first.rows.length) && (g.ys[heads]! + g.ys[heads + 1]!) / 2 < starts[i]! && same(g.rows[heads]!, first.rows[heads]!)) heads++;
    const shift = out.rows.length - heads;
    g.widths.forEach((w, c) => (out.widths[c] = Math.max(out.widths[c]!, w)));
    out.heights.push(...g.heights.slice(heads));
    out.rows.push(...g.rows.slice(heads));
    for (const [r0, c0, r1, c1] of g.merges) {
      if (r0 >= heads) out.merges.push([r0 + shift, c0, r1 + shift, c1]);
      else if (r1 >= heads) {
        // a heading that runs on along the rows does so over this part's too
        const whole = out.merges.find((m) => m[0] === r0 && m[1] === c0 && m[3] === c1 && m[2] === heads + shift - 1);
        if (whole) whole[2] = r1 + shift;
      }
    }
  });
  return out;
}

/** The table a picture's own marks make, whole where it is drawn in parts; null when it has no lines to tell its rows by. */
export function tableOf({ marks, record, boxes }: DrawingPicture): ScheduleTable | null {
  const { upright, level } = rulingsOf(marks, record);
  const texts: CellText[] = [];
  marks.forEach((m, i) => {
    if (m.kind !== "text" || !record[i]) return;
    const x = m.corner[0] + m.along[0];
    const [left, right] = [Math.min(m.corner[0], x), Math.max(m.corner[0], x)];
    texts.push({ text: m, x0: left - CELL_INSET, x1: right + CELL_INSET, x: m.justify === "center" ? (left + right) / 2 : m.justify === "right" ? right : left, y: -(m.corner[1] + m.up[1] / 2) });
  });
  const beside = partsAlong(level, upright);
  const below = beside.length > 1 ? [] : partsAlong(upright, level);
  const parts = beside.length > 1 ? beside : below;
  let grid: Grid | null = null;
  if (parts.length > 1) {
    const turn = parts === below;
    const on = (v: number, [from, to]: readonly [number, number]): boolean => v > from - PART_GAP / 2 && v < to + PART_GAP / 2;
    const middle = (r: Ruling): number => (r.from + r.to) / 2;
    const grids = parts.map((part) => {
      const g = turn
        ? gridOf(upright.filter((r) => on(middle(r), part)), level.filter((r) => on(r.at, part)), texts.filter((t) => on(t.y, part)))
        : gridOf(upright.filter((r) => on(r.at, part)), level.filter((r) => on(middle(r), part)), texts.filter((t) => on(t.x, part)));
      return g && turn ? turned(g) : g;
    });
    const starts = parts.map((part) => {
      let at = Infinity;
      for (let k = 0; k < boxes.length; k += 4) {
        const [x, y] = [(boxes[k]! + boxes[k + 2]!) / 2, -(boxes[k + 1]! + boxes[k + 3]!) / 2];
        if (on(turn ? y : x, part)) at = Math.min(at, turn ? Math.min(boxes[k]!, boxes[k + 2]!) : -Math.max(boxes[k + 1]!, boxes[k + 3]!));
      }
      return at === Infinity ? -Infinity : at;
    });
    if (grids.every((g) => g !== null)) grid = joined(grids, starts);
    if (grid && turn) grid = turned(grid);
  }
  grid ??= gridOf(upright, level, texts);
  if (!grid) return null;
  const mm = (list: readonly number[]): number[] => list.map((v) => v * 1000);
  return { widths: mm(grid.widths), heights: mm(grid.heights), rows: grid.rows, merges: grid.merges };
}
