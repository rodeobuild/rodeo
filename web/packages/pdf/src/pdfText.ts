// Text for the PDF writer (pdf.ts) and the EPS writer (eps.ts): the font each character is set in and
// the bytes it is written as. Characters WinAnsi has go in the four Helvetica faces as before, with
// cp1252's own characters at 0x80 to 0x9F (euro, dashes, curly quotes, bullet, ellipsis, trademark).
// Latin Extended, Greek and Cyrillic go in extra simple fonts: Helvetica with an /Encoding whose
// /Differences name each glyph by its Adobe Glyph List name (uniXXXX where the list has none), up to 224
// characters per font, as many fonts per face as the text needs. Japanese, Chinese (Simplified and
// Traditional) and Korean go in Type0 fonts over non-embedded CID fonts, with the predefined UTF-16 CMaps. Each extra
// font has a ToUnicode CMap so copy and search give the text back. Anything else is written as "?" and
// counted, so the caller can say how many characters were not drawn as they are. Given ScriptFonts
// (pdfScripts.ts), the scripts it holds fonts for are embedded instead: a subset of each font, drawn as glyphs.

import { GLYPH_NAMES, HELVETICA_BOLD_WIDTH_PAIRS, HELVETICA_WIDTH_PAIRS, WIN_ANSI_EXTRA } from "./pdfTextData.ts";
import { GB1_NOT_JAPAN1, GB1_UNMAPPED } from "./pdfTextGb.ts";
import { scriptOf, type ScriptKey } from "./pdfScriptOf.ts";
import type { Glyph, ScriptFonts } from "./pdfScripts.ts";
import { deflate } from "@rodeo.build/codecs";

/** A base face pdf.ts writes: F1 Helvetica, F2 Helvetica-Bold, F3 Helvetica-Oblique, F4 Helvetica-BoldOblique. */
export type Face = "F1" | "F2" | "F3" | "F4";

/**
 * A predefined CJK collection: JP Adobe-Japan1 (kana, Han, Japanese punctuation, full and half width forms),
 * KR Adobe-Korea1 (hangul), TW Adobe-CNS1 (bopomofo, Traditional), CN Adobe-GB1 (Simplified). A line with no
 * kana, hangul or bopomofo takes CN when it holds a character only GB1 maps, else JP (see resolveHan).
 */
export type Collection = "JP" | "KR" | "TW" | "CN";

/** The width of a character no Helvetica AFM names, in 1/1000 em: Helvetica's width for n. */
export const FALLBACK_WIDTH = 556;

/** A piece of a line set in one font: the font's resource name, its PDF string (with parentheses) and its width in ems. */
export interface Piece {
  readonly font: string;
  readonly bytes: string;
  readonly em: number;
  /** a run of an embedded font, set as glyphs with `bytes` empty: each where HarfBuzz puts it, and the text it says */
  readonly glyphs?: readonly Glyph[];
  readonly says?: string;
}

/** What a writer needs to set an extra font: a simple font's glyph name for each code, or a CID font's collection. */
export type FontSpec =
  | { readonly kind: "simple"; readonly face: Face; readonly names: readonly (string | null)[] }
  | { readonly kind: "cid"; readonly collection: Collection }
  | { readonly kind: "symbol" }
  | { readonly kind: "embedded"; readonly key: ScriptKey };

/** The resource name of the Symbol font, one of the standard 14 every PDF viewer and PostScript printer has. */
export const SYMBOL_FONT_NAME = "SY";

/** The base faces' PostScript and PDF names. */
export const BASE_FONT: Readonly<Record<Face, string>> = {
  F1: "Helvetica",
  F2: "Helvetica-Bold",
  F3: "Helvetica-Oblique",
  F4: "Helvetica-BoldOblique",
};

const CJK: Readonly<Record<Collection, { base: string; cmap: string; ordering: string; supplement: number }>> = {
  JP: { base: "KozMinPr6N-Regular", cmap: "UniJIS-UTF16-H", ordering: "Japan1", supplement: 7 },
  KR: { base: "HYSMyeongJo-Medium", cmap: "UniKS-UTF16-H", ordering: "Korea1", supplement: 1 },
  TW: { base: "MSung-Light", cmap: "UniCNS-UTF16-H", ordering: "CNS1", supplement: 7 },
  CN: { base: "STSong-Light", cmap: "UniGB-UTF16-H", ordering: "GB1", supplement: 6 },
};

/** Codes an extra simple font uses: 0x20 to 0xFF. */
const FIRST_CODE = 0x20;
const SLOTS = 0x100 - FIRST_CODE;
/** Entries per ToUnicode bfchar block (the most a CMap block takes). */
const BLOCK = 100;

const regular = pairMap(HELVETICA_WIDTH_PAIRS);
const bold = pairMap(HELVETICA_BOLD_WIDTH_PAIRS);
/** cp1252's characters at 0x80 to 0x9F, by Unicode: the byte each is written as. */
const winByUnicode = new Map<number, number>(WIN_ANSI_EXTRA.map(([code, u]) => [u, code]));

function pairMap(pairs: readonly number[]): Map<number, number> {
  const m = new Map<number, number>();
  for (let i = 0; i + 1 < pairs.length; i += 2) m.set(pairs[i], pairs[i + 1]);
  return m;
}

/** Helvetica's advance width of a Unicode character, in 1/1000 em (FALLBACK_WIDTH where the AFM names no glyph). */
export function glyphWidth(u: number, isBold: boolean): number {
  return (isBold ? bold : regular).get(u) ?? FALLBACK_WIDTH;
}

/** The glyph names of the cp1252 characters at 0x80 to 0x9F, by code (null where cp1252 has none): for EPS's encodings. */
export function winAnsiExtraNames(): (string | null)[] {
  const names: (string | null)[] = new Array(256).fill(null);
  for (const [code, , name] of WIN_ANSI_EXTRA) names[code] = name;
  return names;
}

/** Whether a character is in one of the Unicode blocks the extra simple fonts take: Latin Extended, Greek, Cyrillic, Latin Extended Additional. */
function extraCapable(u: number): boolean {
  return (u >= 0x0100 && u <= 0x024f) || (u >= 0x0370 && u <= 0x03ff) || (u >= 0x0400 && u <= 0x04ff) || (u >= 0x1e00 && u <= 0x1eff);
}

/**
 * The CJK collection a character is set in, or "han" for an ideograph (whose collection is taken from its
 * line), "weak" for ideographic and fullwidth punctuation (JP unless its line has a collection of its own, see
 * resolveHan), or null when it is not a CJK character. Kana and the rest of the Japanese punctuation and forms: JP;
 * hangul: KR; bopomofo: TW.
 */
function collectionOf(u: number): Collection | "han" | "weak" | null {
  if ((u >= 0x3000 && u <= 0x303f) || (u >= 0xff01 && u <= 0xff60)) return "weak";
  if ((u >= 0x3040 && u <= 0x30ff) || (u >= 0x31f0 && u <= 0x31ff) || (u >= 0xff61 && u <= 0xffee)) return "JP";
  if ((u >= 0x1100 && u <= 0x11ff) || (u >= 0x3130 && u <= 0x318f) || (u >= 0xa960 && u <= 0xa97f) || (u >= 0xac00 && u <= 0xd7ff)) return "KR";
  if ((u >= 0x3100 && u <= 0x312f) || (u >= 0x31a0 && u <= 0x31bf)) return "TW";
  if ((u >= 0x3400 && u <= 0x4dbf) || (u >= 0x4e00 && u <= 0x9fff) || (u >= 0xf900 && u <= 0xfaff)) return "han";
  return null;
}

/**
 * The characters set in the Symbol font, by Unicode: [code in Symbol's built-in encoding, width from its AFM].
 * Arrows, maths signs and the card suits, which no Helvetica has. Greek stays in the extra simple fonts.
 */
const SYMBOL_GLYPHS: ReadonlyMap<number, readonly [number, number]> = new Map<number, readonly [number, number]>([
  [0x2190, [0xac, 987]], [0x2191, [0xad, 603]], [0x2192, [0xae, 987]], [0x2193, [0xaf, 603]], [0x2194, [0xab, 1042]], [0x21b5, [0xbf, 658]],
  [0x21d0, [0xdc, 987]], [0x21d1, [0xdd, 603]], [0x21d2, [0xde, 987]], [0x21d3, [0xdf, 603]], [0x21d4, [0xdb, 1042]],
  [0x2032, [0xa2, 247]], [0x2033, [0xb2, 411]], [0x2111, [0xc1, 686]], [0x2118, [0xc3, 987]], [0x211c, [0xc2, 795]], [0x2135, [0xc0, 823]],
  [0x2200, [0x22, 713]], [0x2202, [0xb6, 494]], [0x2203, [0x24, 549]], [0x2205, [0xc6, 823]], [0x2207, [0xd1, 713]], [0x2208, [0xce, 713]],
  [0x2209, [0xcf, 713]], [0x220b, [0x27, 439]], [0x220f, [0xd5, 823]], [0x2211, [0xe5, 713]], [0x2212, [0x2d, 549]], [0x2217, [0x2a, 500]],
  [0x221a, [0xd6, 549]], [0x221d, [0xb5, 713]], [0x221e, [0xa5, 713]], [0x2220, [0xd0, 768]], [0x2227, [0xd9, 603]], [0x2228, [0xda, 603]],
  [0x2229, [0xc7, 768]], [0x222a, [0xc8, 768]], [0x222b, [0xf2, 274]], [0x2234, [0x5c, 863]], [0x223c, [0x7e, 549]], [0x2245, [0x40, 549]],
  [0x2248, [0xbb, 549]], [0x2260, [0xb9, 549]], [0x2261, [0xba, 549]], [0x2264, [0xa3, 549]], [0x2265, [0xb3, 549]], [0x2282, [0xcc, 713]],
  [0x2283, [0xc9, 713]], [0x2284, [0xcb, 713]], [0x2286, [0xcd, 713]], [0x2287, [0xca, 713]], [0x2295, [0xc5, 768]], [0x2297, [0xc4, 768]],
  [0x22a5, [0x5e, 658]], [0x22c5, [0xd7, 250]], [0x2329, [0xe1, 329]], [0x232a, [0xf1, 329]], [0x25ca, [0xe0, 494]],
  [0x2660, [0xaa, 753]], [0x2663, [0xa7, 753]], [0x2665, [0xa9, 753]], [0x2666, [0xa8, 753]],
]);

/**
 * Symbols the CJK collections have (every one of them is in the national standards their CMaps map: JIS X 0208,
 * KS X 1001, GB 2312, CNS 11643) and the simple fonts don't: arrows, the reference mark, circled numbers, Roman
 * numerals, the shapes, stars and maths signs of CJK text, and the squared units. In a line with CJK text they are
 * set in its collection, so they match it; in a line without, those the Symbol font has (arrows, maths signs) are
 * set in Symbol, and the rest (※, ①, ㎡) in the Japanese collection, as Han alone is.
 */
const CJK_SYMBOLS: ReadonlySet<number> = new Set<number>([
  ...range(0x2190, 0x2199), 0x21d2, 0x21d4, // arrows, ⇒ ⇔
  0x2025, 0x2032, 0x2033, 0x203b, // ‥ ′ ″ ※
  0x2103, 0x2116, 0x2121, ...range(0x2160, 0x216b), ...range(0x2170, 0x217b), // ℃ № ℡, Roman numerals
  0x2200, 0x2202, 0x2203, 0x2207, 0x2208, 0x220b, 0x221a, 0x221d, 0x221e, 0x2220, 0x2227, 0x2228, 0x2229, 0x222a, 0x222b, 0x222c, 0x2234, 0x2235, 0x223d,
  0x2252, 0x2260, 0x2261, 0x2266, 0x2267, 0x226a, 0x226b, 0x2282, 0x2283, 0x2286, 0x2287, 0x22a5, 0x2312, // ∀ ∂ … ⊥ ⌒
  ...range(0x2460, 0x2473), // ① to ⑳
  0x25a0, 0x25a1, 0x25b2, 0x25b3, 0x25bc, 0x25bd, 0x25c6, 0x25c7, 0x25cb, 0x25ce, 0x25cf, 0x25ef, // ■ □ ▲ △ ▼ ▽ ◆ ◇ ○ ◎ ● ◯
  0x2605, 0x2606, 0x2640, 0x2642, 0x266a, // ★ ☆ ♀ ♂ ♪
  0x338e, 0x338f, 0x339c, 0x339d, 0x339e, 0x33a1, 0x33c4, // ㎎ ㎏ ㎜ ㎝ ㎞ ㎡ ㏄
]);

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** Whether a code point is in a table of inclusive [from, to, from, to, ...] ranges (a binary search; pdfTextGb.ts has the tables). */
function inRanges(table: readonly number[], u: number): boolean {
  let lo = 0;
  let hi = table.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const from = table[mid * 2];
    const to = table[mid * 2 + 1];
    if (u < from) hi = mid - 1;
    else if (u > to) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * Whether a line with no kana, hangul or bopomofo holds a character that only GB1 maps (UniGB-UTF16-H maps it and
 * UniJIS-UTF16-H does not): its ideographs, CJK symbols and punctuation are then set in CN. Such a line's ordinary
 * Han (or Japanese kanji) stays JP.
 */
function cjkOnlyGb1(units: readonly Unit[]): boolean {
  return units.some((unit) => (unit.cjk === "han" || unit.cjk === "symbol" || unit.cjk === "weak") && inRanges(GB1_NOT_JAPAN1, unit.u));
}

/** Whether the writer's own fonts set a character (no embedded font is needed for it). */
function ownFont(u: number): boolean {
  if (u < 0x100 || winByUnicode.has(u)) return true;
  return u < 0x10000 && (collectionOf(u) !== null || CJK_SYMBOLS.has(u) || SYMBOL_GLYPHS.has(u) || extraCapable(u));
}

/** A PDF literal string's byte: the character itself when printable ASCII, else its octal escape. */
function escapeByte(b: number): string {
  if (b === 0x28 || b === 0x29 || b === 0x5c) return `\\${String.fromCharCode(b)}`;
  if (b >= 0x20 && b < 0x7f) return String.fromCharCode(b);
  return `\\${b.toString(8).padStart(3, "0")}`;
}

function hex4(u: number): string {
  return u.toString(16).toUpperCase().padStart(4, "0");
}

/** The glyph name of an extra font's character: its Adobe Glyph List name, else uniXXXX. */
function glyphName(u: number): string {
  return GLYPH_NAMES.get(u) ?? cyrillicName(u) ?? `uni${hex4(u)}`;
}

/**
 * A Cyrillic letter's name in the Adobe Glyph List's afii series (afii10017 for А), the names Adobe's Cyrillic Type 1
 * fonts and Ghostscript's Helvetica (URW's Nimbus Sans) give their glyphs: they have no uni0410. Undefined for the
 * Cyrillic characters the list doesn't name.
 */
export function cyrillicName(u: number): string | undefined {
  let n: number | undefined;
  if (u >= 0x410 && u <= 0x415) n = 10017 + (u - 0x410);
  else if (u >= 0x416 && u <= 0x42f) n = 10024 + (u - 0x416);
  else if (u >= 0x430 && u <= 0x435) n = 10065 + (u - 0x430);
  else if (u >= 0x436 && u <= 0x44f) n = 10072 + (u - 0x436);
  else if (u >= 0x402 && u <= 0x40c) n = 10051 + (u - 0x402);
  else if (u >= 0x452 && u <= 0x45c) n = 10099 + (u - 0x452);
  else n = ({ 0x401: 10023, 0x451: 10071, 0x40e: 10062, 0x45e: 10110, 0x40f: 10145, 0x45f: 10193, 0x490: 10050, 0x491: 10098 } as Record<number, number>)[u];
  return n === undefined ? undefined : `afii${n}`;
}

/** An extra simple font: Helvetica in one face, with a code per character of its set. */
interface SimpleFont {
  readonly name: string;
  readonly face: Face;
  /** Unicode -> code */
  readonly codes: Map<number, number>;
  /** glyph name by code (0 to 255) */
  readonly names: (string | null)[];
  /** Unicode by code (0 to 255) */
  readonly unicodes: (number | null)[];
}

/** One line's unit: a character's font, its bytes (without parentheses) and its width in ems. */
interface Unit {
  font: string;
  inner: string;
  em: number;
  /**
   * a CJK character's collection; "han" for an ideograph, "symbol" for one of CJK_SYMBOLS and "weak" for Japanese
   * punctuation and fullwidth Latin, which name no collection of their own, until its line's context resolves it
   */
  cjk?: Collection | "han" | "symbol" | "weak";
  u: number;
  glyphs?: readonly Glyph[];
  says?: string;
}

/**
 * The fonts a PDF or EPS page sets its text in beyond the four base faces. A writer makes one per
 * drawing: pieces() gives a line's pieces as the pages draw it, and begin() starts a page's list of the
 * fonts it uses; finish() gives the font objects for the file.
 */
export class PdfText {
  private readonly simple: SimpleFont[] = [];
  private readonly cjkChars = new Map<Collection, Set<number>>();
  /** the characters set in the Symbol font */
  private readonly symbols = new Set<number>();
  /**
   * each embedded script's resource name and its CIDs: one for each glyph and what it stands for, as the same glyph (an
   * Arabic letter's shape without its dots) stands for different letters, and ToUnicode gives one CID one text
   */
  private readonly embedded = new Map<ScriptKey, { name: string; cids: Map<string, number>; glyphs: { gid: number; says: string }[] }>();
  /** the scripts whose characters went unwritten: what a program fetches fonts for */
  readonly needs = new Set<ScriptKey>();
  private readonly specs = new Map<string, FontSpec>();
  private page = new Set<string>();
  /** characters written as "?" because no font Rodeo writes has them */
  unwritten = 0;
  /** lines with a character only GB1 maps, lines of Han left JP, and whether any line had kana, hangul or bopomofo */
  private gbLines = 0;
  private jpHanLines = 0;
  private named = false;

  /**
   * `han` is the collection of a line of Han with no kana, hangul or bopomofo: JP (as before), or CN for a drawing
   * whose text wantsCn.
   */
  constructor(
    private readonly han: "JP" | "CN" = "JP",
    private readonly scripts?: ScriptFonts,
  ) {}

  /**
   * Whether the drawing's text reads as Chinese: some line holds a character only GB1 maps, another Han line went
   * to JP, and no line has kana, hangul or bopomofo. A writer then sets its text again with a PdfText("CN"), so every
   * Han-only line takes one collection.
   */
  get wantsCn(): boolean {
    return this.han === "JP" && this.gbLines > 0 && this.jpHanLines > 0 && !this.named;
  }

  /** Starts a page: the fonts it sets text in are collected from here. */
  begin(): void {
    this.page = new Set<string>();
  }

  /** The names of the fonts the current page uses, beyond the base faces. */
  get used(): ReadonlySet<string> {
    return this.page;
  }

  /** How a writer sets the font with this resource name (not a base face), or undefined. */
  spec(name: string): FontSpec | undefined {
    return this.specs.get(name);
  }

  /**
   * A line set in `face` as pieces: each a font and the PDF string for the characters it sets, with their
   * widths. Tabs become spaces; other control characters are dropped. Each character that no font has
   * (Arabic, Hebrew, emoji and the like, and CJK symbols in a line with no CJK text) is written as "?" and,
   * when `counted`, added to `unwritten`.
   */
  pieces(line: string, face: Face, counted = true): Piece[] {
    const units: Unit[] = [];
    const runs = this.scripts?.runs(line, ownFont);
    if (!runs) this.set(line, face, counted, units);
    else
      for (const run of runs) {
        if (run.key === null) this.set(run.text, face, counted, units);
        else units.push(this.glyphRun(run.key, run.text, run.rtl, counted));
      }
    this.resolveSymbols(units);
    this.resolveHan(units);
    return this.merge(units);
  }

  /** A script's run as one unit: its glyphs in the embedded font. Glyphs HarfBuzz has none for count as unwritten. */
  private glyphRun(key: ScriptKey, text: string, rtl: boolean, counted: boolean): Unit {
    const shaped = this.scripts!.shape(key, text, rtl);
    let font = this.embedded.get(key);
    if (!font) {
      font = { name: `U${this.embedded.size + 1}`, cids: new Map(), glyphs: [{ gid: 0, says: "" }] };
      this.embedded.set(key, font);
      this.specs.set(font.name, { kind: "embedded", key });
    }
    const glyphs = shaped.map((g) => {
      if (g.gid === 0 && counted) this.unwritten++;
      const id = `${g.gid} ${g.says}`;
      let cid = font.cids.get(id);
      if (cid === undefined) {
        cid = font.glyphs.push({ gid: g.gid, says: g.says }) - 1;
        font.cids.set(id, cid);
      }
      // from here on a glyph is named by its CID
      return { ...g, gid: cid };
    });
    // a right-to-left run says nothing of its own: poppler turns such a text round again, so its glyphs' characters serve
    return { font: font.name, inner: "", em: glyphs.reduce((sum, g) => sum + g.adv, 0), u: 0, glyphs, says: rtl ? undefined : text };
  }

  /** `line`'s characters in the writer's own fonts, onto `units`. */
  private set(line: string, face: Face, counted: boolean, units: Unit[]): void {
    const isBold = face === "F2" || face === "F4";
    const base = (code: number, u: number): void => {
      units.push({ font: face, inner: escapeByte(code), em: glyphWidth(u, isBold) / 1000, u });
    };
    for (const ch of line) {
      const u = ch.codePointAt(0) ?? 0;
      if (u === 0x09) base(0x20, 0x20);
      else if (u < 0x20 || (u >= 0x7f && u <= 0x9f)) continue;
      else if ((u >= 0x20 && u <= 0x7e) || (u >= 0xa0 && u <= 0xff)) base(u, u);
      else if (winByUnicode.has(u)) base(winByUnicode.get(u) ?? 0x3f, u);
      else if (u >= 0x10000) this.unwrit(units, face, counted, u);
      else {
        const coll = collectionOf(u);
        if (coll) {
          // a CJK character: two bytes, the UTF-16 code the predefined CMap maps
          const hi = (u >> 8) & 0xff;
          const lo = u & 0xff;
          units.push({ font: "", inner: escapeByte(hi) + escapeByte(lo), em: cjkEm(u), cjk: coll, u });
        } else if (CJK_SYMBOLS.has(u) || SYMBOL_GLYPHS.has(u)) {
          units.push({ font: "", inner: "", em: 0, cjk: "symbol", u });
        } else if (extraCapable(u)) {
          const slot = this.slotFor(face, u);
          units.push({ font: slot.name, inner: escapeByte(slot.code), em: glyphWidth(u, isBold) / 1000, u });
        } else this.unwrit(units, face, counted, u);
      }
    }
  }

  /** A character no font has: a "?" in the face, counted unless the caller is drawing it again (a shadow's copy). */
  private unwrit(units: Unit[], face: Face, counted: boolean, u: number): void {
    const script = scriptOf(u);
    if (script) this.needs.add(script);
    if (counted) this.unwritten++;
    const isBold = face === "F2" || face === "F4";
    units.push({ font: face, inner: escapeByte(0x3f), em: glyphWidth(0x3f, isBold) / 1000, u: 0x3f });
  }

  /**
   * A symbol is set in Symbol when Symbol has it, unless its line has CJK text and its collection has it too;
   * else it is a CJK character of two bytes, whose collection resolveHan gives as an ideograph's.
   */
  private resolveSymbols(units: Unit[]): void {
    const cjkLine = units.some((unit) => unit.cjk !== undefined && unit.cjk !== "symbol");
    units.forEach((unit, i) => {
      if (unit.cjk !== "symbol") return;
      const glyph = SYMBOL_GLYPHS.get(unit.u);
      if (glyph && !(cjkLine && CJK_SYMBOLS.has(unit.u))) {
        units[i] = { font: SYMBOL_FONT_NAME, inner: escapeByte(glyph[0]), em: glyph[1] / 1000, u: unit.u };
        this.symbols.add(unit.u);
        this.specs.set(SYMBOL_FONT_NAME, { kind: "symbol" });
        return;
      }
      unit.inner = escapeByte((unit.u >> 8) & 0xff) + escapeByte(unit.u & 0xff);
      unit.em = 1;
    });
  }

  /**
   * Ideographs and CJK symbols take the collection of the nearest CJK character in their line that names one
   * (kana, hangul or bopomofo; Japanese punctuation is JP when it stands in such a line). A line with none of
   * those is a Han-only stretch: it is CN when it holds a character only GB1 maps (cjkOnlyGb1) or the drawing is
   * set in CN (wantsCn), else JP, so Han alone reads as Japanese as before. Its punctuation takes the same collection.
   */
  private resolveHan(units: Unit[]): void {
    // the collection a unit names: a weak mark names JP, as it always did
    const nameOf = (c: Unit["cjk"]): Collection | null => (c === undefined || c === "han" || c === "symbol" ? null : c === "weak" ? "JP" : c);
    const pick = (i: number): Collection | null => {
      for (let j = i - 1; j >= 0; j--) if (nameOf(units[j].cjk)) return nameOf(units[j].cjk);
      for (let j = i + 1; j < units.length; j++) if (nameOf(units[j].cjk)) return nameOf(units[j].cjk);
      return null;
    };
    const hasName = units.some((unit) => nameOf(unit.cjk) !== null && unit.cjk !== "weak");
    const gbLine = !hasName && cjkOnlyGb1(units);
    const cnLine = !hasName && (gbLine || this.han === "CN");
    if (hasName) this.named = true;
    else if (gbLine) this.gbLines++;
    else if (units.some((unit) => unit.cjk === "han")) this.jpHanLines++;
    units.forEach((unit, i) => {
      if (unit.cjk === undefined) return;
      // in a CN line a character UniGB-UTF16-H does not map (a few symbols, rare Han) keeps the JP collection it had
      const coll = hasName ? (nameOf(unit.cjk) ?? pick(i) ?? "JP") : cnLine && !inRanges(GB1_UNMAPPED, unit.u) ? "CN" : "JP";
      unit.font = coll;
      if (!this.cjkChars.has(coll)) this.cjkChars.set(coll, new Set());
      this.cjkChars.get(coll)?.add(unit.u);
      this.specs.set(coll, { kind: "cid", collection: coll });
    });
  }

  /** Joins neighbouring units in the same font into one piece each. */
  private merge(units: Unit[]): Piece[] {
    const out: { font: string; inner: string; em: number; glyphs?: readonly Glyph[]; says?: string }[] = [];
    for (const u of units) {
      const last = out[out.length - 1];
      if (last && last.font === u.font && !u.glyphs && !last.glyphs) {
        last.inner += u.inner;
        last.em += u.em;
      } else out.push({ font: u.font, inner: u.inner, em: u.em, ...(u.glyphs ? { glyphs: u.glyphs, says: u.says } : {}) });
      if (!/^F[1-4]$/.test(u.font)) this.page.add(u.font);
    }
    // the keys in the order the Rust gives them (pdfTextWasm.check.ts compares)
    return out.map((p) => ({ font: p.font, bytes: `(${p.inner})`, em: p.em, ...(p.glyphs ? { glyphs: p.glyphs, says: p.says } : {}) }));
  }

  /** The simple font and code that set a character of `face`: the first font of the face with it, else a free code in one, else a new font. */
  private slotFor(face: Face, u: number): { name: string; code: number } {
    for (const f of this.simple) {
      if (f.face !== face) continue;
      const code = f.codes.get(u);
      if (code !== undefined) return { name: f.name, code };
    }
    let font = this.simple.find((f) => f.face === face && f.codes.size < SLOTS);
    if (!font) {
      font = { name: `X${this.simple.length + 1}`, face, codes: new Map(), names: new Array(256).fill(null), unicodes: new Array(256).fill(null) };
      this.simple.push(font);
      this.specs.set(font.name, { kind: "simple", face, names: font.names });
    }
    const code = FIRST_CODE + font.codes.size;
    font.codes.set(u, code);
    font.names[code] = glyphName(u);
    font.unicodes[code] = u;
    return { name: font.name, code };
  }

  /**
   * The font objects of the file: each simple font's dictionary and ToUnicode stream, each collection's Type0
   * font, CIDFont, descriptor and ToUnicode stream. Dictionaries name their objects as %%k%%, the k-th object
   * of this list, which the writer replaces with the file's object number. `roots` gives each font's
   * dictionary by its resource name.
   */
  finish(): TextFonts {
    const objects: TextFonts["objects"] = [];
    const roots = new Map<string, number>();
    for (const f of this.simple) {
      const root = objects.length;
      roots.set(f.name, root);
      const widths: number[] = [];
      const diffs: string[] = [];
      for (let code = FIRST_CODE; code <= 0xff; code++) {
        const u = f.unicodes[code];
        widths.push(u === null ? 0 : glyphWidth(u, f.face === "F2" || f.face === "F4"));
        diffs.push(f.names[code] ? `/${f.names[code]}` : "/.notdef");
      }
      objects.push(
        `<< /Type /Font /Subtype /Type1 /BaseFont /${BASE_FONT[f.face]} /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [${FIRST_CODE} ${diffs.join(" ")}] >> ` +
          `/FirstChar ${FIRST_CODE} /LastChar 255 /Widths [${widths.join(" ")}] /ToUnicode %%${root + 1}%% 0 R >>`,
      );
      objects.push({ data: toUnicode(f.unicodes.flatMap((u, code) => (u === null ? [] : [[code, u] as const])), 1) });
    }
    if (this.symbols.size > 0) {
      // a standard 14 font in its built-in encoding: nothing to embed or encode, a ToUnicode for text extraction
      const root = objects.length;
      roots.set(SYMBOL_FONT_NAME, root);
      objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Symbol /ToUnicode %%${root + 1}%% 0 R >>`);
      objects.push({ data: toUnicode([...this.symbols].map((u) => [SYMBOL_GLYPHS.get(u)?.[0] ?? 0, u] as const).sort((a, b) => a[0] - b[0]), 1) });
    }
    for (const coll of this.cjkChars.keys()) {
      const c = CJK[coll];
      const root = objects.length;
      roots.set(coll, root);
      const widths = coll === "JP" ? "327 389 500" : "";
      objects.push(
        `<< /Type /Font /Subtype /Type0 /BaseFont /${c.base}-${c.cmap} /Encoding /${c.cmap} /DescendantFonts [%%${root + 1}%% 0 R] /ToUnicode %%${root + 3}%% 0 R >>`,
      );
      objects.push(
        `<< /Type /Font /Subtype /CIDFontType0 /BaseFont /${c.base} /CIDSystemInfo << /Registry (Adobe) /Ordering (${c.ordering}) /Supplement ${c.supplement} >> ` +
          `/FontDescriptor %%${root + 2}%% 0 R /DW 1000 /W [${widths}] >>`,
      );
      objects.push(`<< /Type /FontDescriptor /FontName /${c.base} /Flags 4 /FontBBox [0 -200 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>`);
      const chars = [...(this.cjkChars.get(coll) ?? [])].sort((a, b) => a - b);
      objects.push({ data: toUnicode(chars.map((u) => [u, u] as const), 2) });
    }
    for (const [key, { name, glyphs }] of this.embedded) {
      const { name: fontName, font, subset } = this.scripts!.font(key);
      const root = objects.length;
      roots.set(name, root);
      const used = [...new Set(glyphs.map((g) => g.gid))].sort((a, b) => a - b);
      const em = (v: number): number => Math.round((v * 1000) / font.unitsPerEm);
      const file = subset(used);
      // a subset's name starts with six capitals that tell it from another subset of the same font
      let hash = used.reduce((h, gid) => (Math.imul(h, 31) + gid) >>> 0, 7);
      const tag = Array.from({ length: 6 }, () => {
        const c = String.fromCharCode(65 + (hash % 26));
        hash = Math.floor(hash / 26);
        return c;
      }).join("");
      const base = `${tag}+${fontName}`;
      objects.push(`<< /Type /Font /Subtype /Type0 /BaseFont /${base} /Encoding /Identity-H /DescendantFonts [%%${root + 1}%% 0 R] /ToUnicode %%${root + 4}%% 0 R >>`);
      objects.push(
        `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${base} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
          `/FontDescriptor %%${root + 2}%% 0 R /CIDToGIDMap %%${root + 5}%% 0 R /W [0 [${glyphs.map((g) => em(font.width(g.gid))).join(" ")}]] >>`,
      );
      objects.push(
        `<< /Type /FontDescriptor /FontName /${base} /Flags 4 /FontBBox [${font.bbox.map(em).join(" ")}] /ItalicAngle 0 /Ascent ${em(font.ascent)} /Descent ${em(font.descent)} ` +
          `/CapHeight ${em(font.ascent)} /StemV 80 /FontFile2 %%${root + 3}%% 0 R >>`,
      );
      objects.push({ dict: `/Filter /FlateDecode /Length1 ${file.length}`, bytes: deflate(file) });
      objects.push({ data: toUnicode(glyphs.flatMap((g, cid) => (g.says ? [[cid, g.says] as const] : [])), 2) });
      // each CID's glyph, two bytes each
      objects.push({ dict: "/Filter /FlateDecode", bytes: deflate(Uint8Array.from(glyphs.flatMap((g) => [g.gid >> 8, g.gid & 0xff]))) });
    }
    return { objects, roots };
  }
}

/** The font objects of a file (PdfText.finish): see there for the %%k%% references. */
export interface TextFonts {
  readonly objects: (string | { readonly data: string } | { readonly dict: string; readonly bytes: Uint8Array })[];
  /** each font's dictionary, by resource name, as an index into objects */
  readonly roots: ReadonlyMap<string, number>;
}

/** Width in ems of a CJK character: half width for the halfwidth katakana, else a full em. */
function cjkEm(u: number): number {
  return u >= 0xff61 && u <= 0xff9f ? 0.5 : 1;
}

/**
 * A ToUnicode CMap: each [code, Unicode] entry maps a code of `bytes` bytes (one for a simple font, two for
 * a CJK font) to its Unicode. Entries are written in blocks of BLOCK.
 */
function toUnicode(entries: readonly (readonly [number, number | string])[], bytes: 1 | 2): string {
  const width = bytes === 1 ? 2 : 4;
  const codespace = bytes === 1 ? "<00> <FF>" : "<0000> <FFFF>";
  const rows: string[] = [];
  for (let i = 0; i < entries.length; i += BLOCK) {
    const block = entries.slice(i, i + BLOCK);
    rows.push(`${block.length} beginbfchar`);
    for (const [code, u] of block) rows.push(`<${code.toString(16).toUpperCase().padStart(width, "0")}> <${typeof u === "number" ? hex4(u) : utf16(u)}>`);
    rows.push("endbfchar");
  }
  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    `${codespace}`,
    "endcodespacerange",
    ...rows,
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
    "",
  ].join("\n");
}

/** A text's UTF-16BE code units in hex (no byte-order mark). */
export function utf16(s: string): string {
  let hex = "";
  for (let i = 0; i < s.length; i++) hex += hex4(s.charCodeAt(i));
  return hex;
}

/** A PDF text string for the document information (the title): Latin-1 literal, or UTF-16BE with its byte-order mark beyond Latin-1. */
export function infoString(s: string): string {
  if ([...s].every((ch) => (ch.codePointAt(0) ?? 0) <= 0xff)) {
    const out: string[] = ["("];
    for (const ch of s) {
      const c = ch.codePointAt(0) ?? 0;
      if (c === 0x09) out.push(" ");
      else if (c < 0x20 || c === 0x7f) continue;
      else out.push(escapeByte(c));
    }
    out.push(")");
    return out.join("");
  }
  let hex = "FEFF";
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c >= 0x10000 || (c >= 0xd800 && c <= 0xdfff)) hex += "FFFD";
    else hex += hex4(c);
  }
  return `<${hex}>`;
}
