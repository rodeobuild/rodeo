// The scripts the PDF writer's own fonts don't have, set in fonts it embeds. A program hands ScriptFonts
// HarfBuzz and a Noto font file for each script a drawing has (scriptNeeds says which); without them, or without
// one, the writer puts "?" as before. A line is split into runs of one script in the order they are seen (the
// Unicode bidirectional algorithm, for Hebrew and Arabic), and HarfBuzz gives each run's glyphs and where they
// go: letters that join, marks over their letters, vowels written before their consonant.

import bidiFactory from "bidi-js";
import { type EmbedFont, embedFont, sfnt, subsetFont } from "./pdfEmbed.ts";
import { scriptName, scriptOf, type ScriptKey } from "./pdfScriptOf.ts";

export { scriptOf, type ScriptKey };

/** Characters that only change the one before them: they stay in its run. */
const joins = (u: number): boolean => u === 0x200c || u === 0x200d || u === 0xfe0e || u === 0xfe0f || u === 0x20e3 || (u >= 0x1f3fb && u <= 0x1f3ff) || (u >= 0xe0020 && u <= 0xe007f);

/** The marks that only say which way text reads (LRM, RLM, ALM, the embeddings and isolates): nothing is drawn. */
const mark = (u: number): boolean => u === 0x061c || u === 0x200e || u === 0x200f || (u >= 0x202a && u <= 0x202e) || (u >= 0x2066 && u <= 0x2069);

/** What ScriptFonts uses of harfbuzzjs: the program loads it and passes its module. */
export interface HarfBuzz {
  Blob: new (data: Uint8Array) => unknown;
  Face: new (blob: never, index: number) => { collectUnicodes(): Iterable<number> };
  Font: new (face: never) => { nominalGlyph(u: number): number | undefined };
  Buffer: new () => {
    addText(text: string): void;
    guessSegmentProperties(): void;
    setDirection(direction: never): void;
    setClusterLevel(level: never): void;
    getGlyphInfosAndPositions(): { codepoint: number; cluster: number; xAdvance?: number; xOffset?: number; yOffset?: number }[];
  };
  Direction: { LTR: unknown; RTL: unknown };
  ClusterLevel: { MONOTONE_CHARACTERS: unknown };
  shape(font: never, buffer: never): void;
}

/** One glyph of a run, in ems: where it goes from the pen and how far the pen moves on. */
export interface Glyph {
  gid: number;
  dx: number;
  dy: number;
  adv: number;
  /** how far the font's own width moves the pen, which is what a PDF viewer does */
  width: number;
  /** what the glyph stands for where it is here, for copying and searching: "" for a part of another's (an Arabic letter's dots) */
  says: string;
}

/** A font ready to set and to embed. */
export interface ScriptFont {
  readonly name: string;
  readonly font: EmbedFont;
  /** the font file with the outlines of these glyphs, to embed */
  subset(gids: Iterable<number>): Uint8Array;
  /** the characters it has */
  readonly has: ReadonlySet<number>;
}

/** A run of a line in the order it is seen: in a script's font, or (key null) in the writer's own. */
export interface Run {
  key: ScriptKey | null;
  /** a script run's text as stored; an own-font run's as seen (a right-to-left one turned round, its brackets mirrored) */
  text: string;
  rtl: boolean;
}

export class ScriptFonts {
  private readonly loaded = new Map<ScriptKey, ScriptFont & { hbFont: { nominalGlyph(u: number): number | undefined } }>();
  private readonly bidi = bidiFactory();

  /** `files` is each script's font, a WOFF or TrueType file; one that doesn't open is left out. */
  constructor(
    private readonly hb: HarfBuzz,
    files: ReadonlyMap<ScriptKey, Uint8Array>,
  ) {
    for (const [key, file] of files) {
      try {
        const font = embedFont(file);
        const face = new hb.Face(new hb.Blob(sfnt(font.tables)) as never, 0);
        this.loaded.set(key, { name: scriptName(key), subset: (gids) => subsetFont(font, gids), font, has: new Set(face.collectUnicodes()), hbFont: new hb.Font(face as never) });
      } catch {
        // its characters stay "?"
      }
    }
  }

  font(key: ScriptKey): ScriptFont {
    return this.loaded.get(key)!;
  }

  /** The run that sets a character: its script's, when that font is here and has it. */
  private keyOf(u: number): ScriptKey | null {
    const key = scriptOf(u);
    return key !== null && this.loaded.get(key)?.has.has(u) ? key : null;
  }

  /**
   * The runs of a line in the order they are seen, or null when none of it takes a script's font (the writer then
   * sets the line as it always has). `own` says which characters the writer's own fonts have.
   */
  runs(line: string, own: (u: number) => boolean): Run[] | null {
    const chars = [...line];
    const keys: (ScriptKey | null)[] = [];
    chars.forEach((ch, i) => {
      const u = ch.codePointAt(0)!;
      keys.push(mark(u) ? null : joins(u) ? (keys[i - 1] ?? null) : own(u) ? null : this.keyOf(u));
    });
    if (keys.every((k) => k === null)) return null;

    // the bidirectional level of each character (the line reads left to right, as the editor draws it)
    const unit = this.bidi.getEmbeddingLevels(line, "ltr").levels;
    const levels: number[] = [];
    for (let i = 0, at = 0; i < chars.length; at += chars[i++].length) levels.push(unit[at]);
    // rule L2: from the highest level down to 1, each stretch at that level or above is turned round
    const order = chars.map((_, i) => i);
    for (let level = Math.max(...levels); level >= 1; level--) {
      for (let i = 0; i < order.length; i++) {
        if (levels[order[i]] < level) continue;
        let j = i;
        while (j < order.length && levels[order[j]] >= level) j++;
        order.splice(i, j - i, ...order.slice(i, j).reverse());
        i = j;
      }
    }

    const runs: Run[] = [];
    for (let i = 0; i < order.length; ) {
      const key = keys[order[i]];
      const level = levels[order[i]];
      const at: number[] = [];
      while (i < order.length && keys[order[i]] === key && levels[order[i]] === level) at.push(order[i++]);
      const rtl = level % 2 === 1;
      let text: string;
      if (key === null) {
        // a variation selector after a character of the writer's own, and a direction mark, draw nothing
        text = at.filter((k) => !joins(chars[k].codePointAt(0)!) && !mark(chars[k].codePointAt(0)!)).map((k) => (rtl ? this.bidi.getMirroredCharacter(chars[k]) ?? chars[k] : chars[k])).join("");
      } else text = at.sort((a, b) => a - b).map((k) => chars[k]).join("");
      runs.push({ key, text, rtl });
    }
    return runs;
  }

  /** A script run's glyphs, left to right. */
  shape(key: ScriptKey, text: string, rtl: boolean): Glyph[] {
    const loaded = this.loaded.get(key)!;
    const buffer = new this.hb.Buffer();
    buffer.addText(text);
    buffer.setClusterLevel(this.hb.ClusterLevel.MONOTONE_CHARACTERS as never);
    buffer.guessSegmentProperties();
    buffer.setDirection((rtl ? this.hb.Direction.RTL : this.hb.Direction.LTR) as never);
    this.hb.shape(loaded.hbFont as never, buffer as never);
    const got = buffer.getGlyphInfosAndPositions();
    const clusters = [...new Set(got.map((g) => g.cluster))].sort((a, b) => a - b);
    const upem = loaded.font.unitsPerEm;
    const ends = new Map(clusters.map((c, i) => [c, clusters[i + 1] ?? text.length]));
    // what each glyph stands for: a cluster's one glyph is all of it; among several, each is the character the font
    // gives it for, and a changed shape (a joined letter) takes the next character no other glyph has
    const members = new Map<number, number[]>();
    got.forEach((g, i) => members.set(g.cluster, [...(members.get(g.cluster) ?? []), i]));
    const says: string[] = got.map(() => "");
    for (const [cluster, at] of members) {
      const own = text.slice(cluster, ends.get(cluster));
      if (at.length === 1) {
        says[at[0]] = own;
        continue;
      }
      // HarfBuzz sets Thai's sara am as its two halves
      const left = [...own.replaceAll("\u0e33", "\u0e4d\u0e32")];
      const changed = at.filter((i) => {
        const k = left.findIndex((ch) => loaded.hbFont.nominalGlyph(ch.codePointAt(0)!) === got[i].codepoint);
        if (k < 0) return true;
        says[i] = left.splice(k, 1)[0];
        return false;
      });
      // the glyphs that move the pen first: an Arabic letter's shape before its dots, which have no width
      changed.sort((a, b) => Number(loaded.font.width(got[a].codepoint) === 0) - Number(loaded.font.width(got[b].codepoint) === 0));
      for (const i of changed) says[i] = left.shift() ?? "";
    }
    return got.map((g, i) => ({
      gid: g.codepoint,
      dx: (g.xOffset ?? 0) / upem,
      dy: (g.yOffset ?? 0) / upem,
      adv: (g.xAdvance ?? 0) / upem,
      width: loaded.font.width(g.codepoint) / upem,
      says: says[i],
    }));
  }
}
