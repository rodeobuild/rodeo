// Text for the PDF writer (pdf.ts) and the EPS writer (eps.ts): the font each character is set in and
// the bytes it is written as. Characters WinAnsi has go in the four Helvetica faces as before, with
// cp1252's own characters at 0x80 to 0x9F (euro, dashes, curly quotes, bullet, ellipsis, trademark).
// Latin Extended, Greek and Cyrillic go in extra simple fonts: Helvetica with an /Encoding whose
// /Differences name each glyph by its Adobe Glyph List name (uniXXXX where the list has none), up to 224
// characters per font, as many fonts per face as the text needs. Japanese, Chinese (Traditional) and
// Korean go in Type0 fonts over non-embedded CID fonts, with the predefined UTF-16 CMaps. Each extra
// font has a ToUnicode CMap so copy and search give the text back. Anything else is written as "?" and
// counted, so the caller can say how many characters were not drawn as they are.

import { GLYPH_NAMES, HELVETICA_BOLD_WIDTH_PAIRS, HELVETICA_WIDTH_PAIRS, WIN_ANSI_EXTRA } from "./pdfTextData.ts";

/** A base face pdf.ts writes: F1 Helvetica, F2 Helvetica-Bold, F3 Helvetica-Oblique, F4 Helvetica-BoldOblique. */
export type Face = "F1" | "F2" | "F3" | "F4";

/**
 * A predefined CJK collection: JP Adobe-Japan1 (kana, Han, Japanese punctuation, full and half width forms),
 * KR Adobe-Korea1 (hangul), TW Adobe-CNS1 (bopomofo, Traditional). CN, Adobe-GB1 (Simplified), is defined
 * here but never chosen by the characters: Han alone reads as Japanese (see collectionOf).
 */
export type Collection = "JP" | "KR" | "TW" | "CN";

/** The width of a character no Helvetica AFM names, in 1/1000 em: Helvetica's width for n. */
export const FALLBACK_WIDTH = 556;

/** A piece of a line set in one font: the font's resource name, its PDF string (with parentheses) and its width in ems. */
export interface Piece {
  readonly font: string;
  readonly bytes: string;
  readonly em: number;
}

/** What a writer needs to set an extra font: a simple font's glyph name for each code, or a CID font's collection. */
export type FontSpec = { readonly kind: "simple"; readonly face: Face; readonly names: readonly (string | null)[] } | { readonly kind: "cid"; readonly collection: Collection };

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
  CN: { base: "STSong-Light", cmap: "UniGB-UTF16-H", ordering: "GB1", supplement: 5 },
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
 * line), or null when it is not a CJK character. Kana and Japanese punctuation and forms: JP; hangul: KR;
 * bopomofo: TW.
 */
function collectionOf(u: number): Collection | "han" | null {
  if ((u >= 0x3000 && u <= 0x30ff) || (u >= 0x31f0 && u <= 0x31ff) || (u >= 0xff01 && u <= 0xffee)) return "JP";
  if ((u >= 0x1100 && u <= 0x11ff) || (u >= 0x3130 && u <= 0x318f) || (u >= 0xa960 && u <= 0xa97f) || (u >= 0xac00 && u <= 0xd7ff)) return "KR";
  if ((u >= 0x3100 && u <= 0x312f) || (u >= 0x31a0 && u <= 0x31bf)) return "TW";
  if ((u >= 0x3400 && u <= 0x4dbf) || (u >= 0x4e00 && u <= 0x9fff) || (u >= 0xf900 && u <= 0xfaff)) return "han";
  return null;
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
  return GLYPH_NAMES.get(u) ?? `uni${hex4(u)}`;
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
  /** a CJK character's collection, or "han" for an ideograph until its line's context resolves it */
  cjk?: Collection | "han";
  u: number;
}

/**
 * The fonts a PDF or EPS page sets its text in beyond the four base faces. A writer makes one per
 * drawing: pieces() gives a line's pieces as the pages draw it, and begin() starts a page's list of the
 * fonts it uses; finish() gives the font objects for the file.
 */
export class PdfText {
  private readonly simple: SimpleFont[] = [];
  private readonly cjkChars = new Map<Collection, Set<number>>();
  private readonly specs = new Map<string, FontSpec>();
  private page = new Set<string>();
  /** characters written as "?" because no font Rodeo writes has them */
  unwritten = 0;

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
   * (Arabic, Hebrew, emoji and the like) is written as "?" and, when `counted`, added to `unwritten`.
   */
  pieces(line: string, face: Face, counted = true): Piece[] {
    const isBold = face === "F2" || face === "F4";
    const units: Unit[] = [];
    const base = (code: number, u: number): void => {
      units.push({ font: face, inner: escapeByte(code), em: glyphWidth(u, isBold) / 1000, u });
    };
    for (const ch of line) {
      const u = ch.codePointAt(0) ?? 0;
      if (u === 0x09) base(0x20, 0x20);
      else if (u < 0x20 || (u >= 0x7f && u <= 0x9f)) continue;
      else if ((u >= 0x20 && u <= 0x7e) || (u >= 0xa0 && u <= 0xff)) base(u, u);
      else if (winByUnicode.has(u)) base(winByUnicode.get(u) ?? 0x3f, u);
      else if (u >= 0x10000) this.unwrit(units, face, counted);
      else {
        const coll = collectionOf(u);
        if (coll) {
          // a CJK character: two bytes, the UTF-16 code the predefined CMap maps
          const hi = (u >> 8) & 0xff;
          const lo = u & 0xff;
          units.push({ font: "", inner: escapeByte(hi) + escapeByte(lo), em: cjkEm(u), cjk: coll, u });
        } else if (extraCapable(u)) {
          const slot = this.slotFor(face, u);
          units.push({ font: slot.name, inner: escapeByte(slot.code), em: glyphWidth(u, isBold) / 1000, u });
        } else this.unwrit(units, face, counted);
      }
    }
    this.resolveHan(units);
    return this.merge(units);
  }

  /** A character no font has: a "?" in the face, counted unless the caller is drawing it again (a shadow's copy). */
  private unwrit(units: Unit[], face: Face, counted: boolean): void {
    if (counted) this.unwritten++;
    const isBold = face === "F2" || face === "F4";
    units.push({ font: face, inner: escapeByte(0x3f), em: glyphWidth(0x3f, isBold) / 1000, u: 0x3f });
  }

  /**
   * Ideographs take the collection of the nearest CJK character in their line that is not an ideograph (kana
   * before or after, hangul, bopomofo), and Japanese when there is none: Han alone reads as Japanese.
   */
  private resolveHan(units: Unit[]): void {
    const pick = (i: number): Collection | null => {
      for (let j = i - 1; j >= 0; j--) if (units[j].cjk && units[j].cjk !== "han") return units[j].cjk as Collection;
      for (let j = i + 1; j < units.length; j++) if (units[j].cjk && units[j].cjk !== "han") return units[j].cjk as Collection;
      return null;
    };
    units.forEach((unit, i) => {
      if (unit.cjk === undefined) return;
      const coll = unit.cjk === "han" ? (pick(i) ?? "JP") : unit.cjk;
      unit.font = coll;
      if (!this.cjkChars.has(coll)) this.cjkChars.set(coll, new Set());
      this.cjkChars.get(coll)?.add(unit.u);
      this.specs.set(coll, { kind: "cid", collection: coll });
    });
  }

  /** Joins neighbouring units in the same font into one piece each. */
  private merge(units: Unit[]): Piece[] {
    const out: { font: string; inner: string; em: number }[] = [];
    for (const u of units) {
      const last = out[out.length - 1];
      if (last && last.font === u.font) {
        last.inner += u.inner;
        last.em += u.em;
      } else out.push({ font: u.font, inner: u.inner, em: u.em });
      if (!/^F[1-4]$/.test(u.font)) this.page.add(u.font);
    }
    return out.map((p) => ({ font: p.font, bytes: `(${p.inner})`, em: p.em }));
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
    const objects: (string | { data: string })[] = [];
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
    return { objects, roots };
  }
}

/** The font objects of a file (PdfText.finish): see there for the %%k%% references. */
export interface TextFonts {
  readonly objects: (string | { readonly data: string })[];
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
function toUnicode(entries: readonly (readonly [number, number])[], bytes: 1 | 2): string {
  const width = bytes === 1 ? 2 : 4;
  const codespace = bytes === 1 ? "<00> <FF>" : "<0000> <FFFF>";
  const rows: string[] = [];
  for (let i = 0; i < entries.length; i += BLOCK) {
    const block = entries.slice(i, i + BLOCK);
    rows.push(`${block.length} beginbfchar`);
    for (const [code, u] of block) rows.push(`<${code.toString(16).toUpperCase().padStart(width, "0")}> <${hex4(u)}>`);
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
