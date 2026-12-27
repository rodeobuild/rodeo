// AutoCAD's hatch pattern files (.pat, which Revit and most CAD programs share) and line type files
// (.lin), read into what a Rodeo hatch and line type are made of. Both are text: a "*NAME, description"
// line, then for a hatch a line for each family of parallel lines (angle, a point it passes through,
// the step to the next line along and across it, then its dashes), and for a line type one line
// "A," and its dashes. In both a dash is positive, a gap negative and a dot 0. No DOM (patternFile.check.ts).

import { decodeLatin1, decodeText } from "@rodeo.build/format";
import { paperDashes } from "@rodeo.build/vwx/dashes";
import type { HatchFill, HatchLine } from "@rodeo.build/vwx";

/** One family of a hatch pattern, in the file's units: its angle in degrees, a point, the step along and across to the next line, its dashes. */
export interface PatternFamily {
  readonly angle: number;
  readonly x: number;
  readonly y: number;
  readonly along: number;
  readonly across: number;
  readonly dashes: readonly number[];
}

export interface FilePattern {
  readonly name: string;
  readonly families: readonly PatternFamily[];
  /** sized in the world, not on the page: Revit's model patterns, and AutoCAD's building materials (AR-…) */
  readonly model: boolean;
}

export interface FileLineType {
  readonly name: string;
  readonly dashes: readonly number[];
  /** it has text or shapes along it, which a line type's dashes can't hold */
  readonly drawn: boolean;
}

export type PatternUnit = "mm" | "in";

export interface PatternFile {
  readonly hatches: readonly FilePattern[];
  readonly lineTypes: readonly FileLineType[];
  /** what the file's sizes are in: as it says, else as its sizes suggest */
  readonly unit: PatternUnit;
}

export function isPatternFile(name: string): boolean {
  return /\.(pat|lin)$/i.test(name);
}

/** A hatch step below this (mm) would draw solid. */
const MIN_STEP = 1e-4;
/** The most dashes a Rodeo line type repeats (writeLineType). */
const MAX_DASHES = 5;

/** The hatches and line types of a .pat or .lin file; none when it is something else (Photoshop's .pat, say). */
export function readPatternFile(bytes: Uint8Array): PatternFile {
  // a 0 byte is in no text file but a UTF-16 one, which starts with its mark
  const wide = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  if (!wide && bytes.subarray(0, 512).includes(0)) return { hatches: [], lineTypes: [], unit: "mm" };
  let text = decodeText(bytes);
  if (text.includes("\ufffd")) text = decodeLatin1(bytes);

  const hatches: { name: string; families: PatternFamily[]; model: boolean }[] = [];
  const lineTypes: FileLineType[] = [];
  let said: PatternUnit | null = null;
  let name = "";
  let hatch: (typeof hatches)[number] | null = null;
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.trim();
    // Revit writes the units, and whether a pattern is a model one, as comments
    const units = /^;\s*%UNITS\s*=\s*(\w+)/i.exec(line);
    if (units) said = /^(mm|millim)/i.test(units[1]) ? "mm" : /^in/i.test(units[1]) ? "in" : said;
    const type = /^;\s*%TYPE\s*=\s*(\w+)/i.exec(line);
    if (type && hatch) hatch.model = /^model$/i.test(type[1]);
    const data = line.replace(/;.*$/, "").trim();
    if (!data) continue;
    if (data.startsWith("*")) {
      name = data.slice(1).split(",")[0].trim();
      hatch = name ? { name, families: [], model: /^AR-/i.test(name) } : null;
      if (hatch) hatches.push(hatch);
      continue;
    }
    if (!name) continue;
    const drawn = data.includes("[");
    const parts = data.replace(/\[[^\]]*\]?/g, "").split(",").map((p) => p.trim());
    if (/^A$/i.test(parts[0])) {
      const dashes = parts.slice(1).filter((p) => p).map(Number);
      if (dashes.length && dashes.every(Number.isFinite)) lineTypes.push({ name, dashes, drawn });
      continue;
    }
    const v = parts.filter((p, i) => p || i < 5).map((p) => (p ? Number(p) : NaN));
    if (!hatch || v.length < 5 || !v.every(Number.isFinite)) continue;
    hatch.families.push({ angle: v[0], x: v[1], y: v[2], along: v[3], across: v[4], dashes: v.slice(5) });
  }
  // SOLID is AutoCAD's name for a plain fill: its one line isn't what it draws
  const kept = hatches.filter((p) => p.families.length && p.name.toUpperCase() !== "SOLID");
  return { hatches: kept, lineTypes, unit: said ?? likelyUnit(kept, lineTypes) };
}

/** AutoCAD's ISO patterns and line types are in millimetres in its inch files too. */
const isIso = (name: string): boolean => /^ACAD_ISO/i.test(name);

/** A file that doesn't say: the same patterns are 25.4 times larger in AutoCAD's millimetre files than in its inch ones. */
function likelyUnit(hatches: readonly FilePattern[], lineTypes: readonly FileLineType[]): PatternUnit {
  const median = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1];
  const steps = hatches.filter((p) => !isIso(p.name)).map((p) => Math.min(...p.families.map((f) => Math.abs(f.across))));
  const repeats = lineTypes.filter((t) => !isIso(t.name)).map((t) => t.dashes.reduce((sum, d) => sum + Math.abs(d), 0));
  if (steps.length) return median(steps) < 1 ? "in" : "mm";
  if (repeats.length) return median(repeats) < 5 ? "in" : "mm";
  return "mm";
}

const mmPer = (name: string, unit: PatternUnit): number => (unit === "in" && !isIso(name) ? 25.4 : 1);

/**
 * A pattern as a hatch in `color` on `background`, `weight` mils thick. A family with several dashes
 * is a hatch line for each. Null when none of its lines can be drawn.
 */
export function hatchOfPattern(p: FilePattern, unit: PatternUnit, color: number, background: number, weight: number): HatchFill | null {
  const k = mmPer(p.name, unit);
  const lines: HatchLine[] = [];
  for (const f of p.families) {
    if (!(Math.abs(f.across * k) > MIN_STEP)) continue;
    const a = (f.angle * Math.PI) / 180;
    const u = { x: Math.cos(a), y: Math.sin(a) };
    const offset = { x: (f.along * u.x - f.across * u.y) * k, y: (f.along * u.y + f.across * u.x) * k };
    const repeat = f.dashes.reduce((sum, d) => sum + Math.abs(d), 0);
    if (!(repeat > 0) || !f.dashes.some((d) => d < 0)) {
      const step = Math.hypot(offset.x, offset.y);
      lines.push({ base: { x: f.x * k, y: f.y * k }, period: { x: u.x * step, y: u.y * step }, offset, dash: 1, color, weight });
      continue;
    }
    let at = 0;
    for (const d of f.dashes) {
      // a dot is a short dash, as in a DXF hatch
      const long = d === 0 ? repeat / 50 : d;
      if (long > 0) {
        lines.push({
          base: { x: (f.x + u.x * at) * k, y: (f.y + u.y * at) * k },
          period: { x: u.x * repeat * k, y: u.y * repeat * k },
          offset,
          dash: Math.min(1, long / repeat),
          color,
          weight,
        });
      }
      at += Math.abs(d);
    }
  }
  return lines.length ? { lines, page: !p.model, background } : null;
}

/** A line type's dashes and gaps in paper inches, as createLineType takes them; null when it has no gap. */
export function dashesOfLineType(t: FileLineType, unit: PatternUnit): number[] | null {
  return paperDashes(t.dashes, mmPer(t.name, unit) / 25.4);
}

/** Why a line type of the file can't come in; "" when it can. */
export function lineTypeProblem(t: FileLineType): string {
  if (t.drawn) return "it has text or symbols along it";
  if (!dashesOfLineType(t, "mm")) return "it has no gaps";
  if (t.dashes.filter((d) => d >= 0).length > MAX_DASHES) return `it repeats more than ${MAX_DASHES} dashes`;
  return "";
}
