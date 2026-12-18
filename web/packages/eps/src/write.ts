// Encapsulated PostScript (EPSF 3.0), as File > Export > Export EPSF writes it: one page drawn by
// the PDF writer (pdf.ts layersPage), its content operators translated to PostScript's. Paths,
// fills, strokes, dashes, clipping and the graphics state map one for one. PostScript has one
// colour where PDF keeps a fill and a stroke colour, so this keeps both and sets the one a paint
// uses. Level 2 has no transparency: a colour drawn see-through is mixed with the white page by its
// opacity, as it shows on paper when nothing lies under it, unless the interpreter has the Level 3
// constant-alpha operators (then they are used, guarded). Text is set in Helvetica (re-encoded
// to Latin-1, as pdf.ts writes its strings), its glyph outlines stroked where the text render mode
// strokes them. Pictures are written as image data (epsPicture.ts). The file opens with an EPSI
// preview of the page (epsPreview.ts) in its header comments, so a layout program shows the drawing
// before it runs the PostScript. The caller is told how many images were left out.

import type { DrawnPage } from "@rodeo.build/pdf/write";
import { type FontSpec } from "@rodeo.build/pdf/pdfText";
import { LATIN1_NAMES } from "@rodeo.build/pdf/pdfTextData";
import { onWhite, stateAlpha, stringText, tokens, type Token } from "@rodeo.build/pdf/pageOps";
import { joinParts } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { ascii85, psPicture } from "./epsPicture.ts";
import { epsiPreview, pagePreview } from "./epsPreview.ts";
import { wasm } from "./wasm.ts";

/** PostScript Level 2 name for each font pdf.ts uses. */
const FONTS: Readonly<Record<string, string>> = {
  F1: "Helvetica",
  F2: "Helvetica-Bold",
  F3: "Helvetica-Oblique",
  F4: "Helvetica-BoldOblique",
};

function num(v: number): string {
  const s = (Math.abs(v) < 5e-7 ? 0 : v).toFixed(4).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
}

interface State {
  fill: number[];
  stroke: number[];
  fillAlpha: number;
  strokeAlpha: number;
  font: string;
  size: number;
  hscale: number;
  render: number;
}

export interface Eps {
  /** the file in pieces, which join to `text` */
  readonly parts: string[];
  readonly text: string;
  /** images in the drawing that the file leaves out */
  readonly imagesLeftOut: number;
  /** characters the page sets that no font has: written as ? (pdfText.ts) */
  readonly charactersLeftOut: number;
}

/**
 * An EPS file of the page: in eps.wasm once a program hands it the module (pageEps there takes the page, the title and
 * the file's date), else in TypeScript (pageEpsTs). The same file either way.
 */
/**
 * eps.wasm's writer warm-up (format's WasmSlot.warmWith; the editor runs it when File > Export opens, formatWarm.ts's
 * warmExports): a small made-up page written as EPS (operation 4), so the writer's code is compiled before the first
 * Export EPSF. Without it the first export of a small page lost to the TypeScript (8.7 against 4.6 ms, a 40-object page
 * 10.0 against 7.1); after one warm call the module wins at every size (fresh processes, the first call after it: 1
 * object 0.64 to 0.76 against 0.89 to 1.1 ms, 40 objects 1.23 to 1.28 against 2.03, 2,000 objects 14.4 to 16.3 against 20 to 21).
 */
const WARM_EPS_PAGE: DrawnPage = {
  width: 120,
  height: 90,
  content: "q 0.2 0.4 0.6 rg 10 10 40 30 re f Q 0 0 0 RG 2 w 5 5 m 100 70 l S",
  states: new Map(),
  images: 0,
};
wasm.warmWith(() => [[4, [WARM_EPS_PAGE, "warm", "2026-01-01"]]]);
export { wasm };

export function pageEps(page: DrawnPage, title: string): Eps {
  const date = new Date().toISOString().slice(0, 10);
  const r = wasm.call(4, [page, title, date]);
  if (r === NO_WASM) return pageEpsTs(page, title, date);
  const got = r as { parts: string[]; imagesLeftOut: number; charactersLeftOut: number };
  return epsOf(got.parts, got.imagesLeftOut, got.charactersLeftOut);
}

/** An Eps from its pieces: `text` joins them. */
function epsOf(parts: string[], imagesLeftOut: number, charactersLeftOut: number): Eps {
  return {
    parts,
    get text() {
      return parts.join("");
    },
    imagesLeftOut,
    charactersLeftOut,
  };
}

/** An EPS file of the page, in TypeScript (see pageEps). `date` is the file's %%CreationDate (YYYY-MM-DD). */
export function pageEpsTs(page: DrawnPage, title: string, date: string = new Date().toISOString().slice(0, 10)): Eps {
  const out: string[] = [];
  const w = Math.max(1, page.width);
  const h = Math.max(1, page.height);
  // the states the page sets an opacity in; when there are none, the file is written as it was before
  const alphaOn = [...page.states.values()].some((d) => {
    const al = stateAlpha(d);
    return al.fill < 1 || al.stroke < 1;
  });
  out.push(
    "%!PS-Adobe-3.0 EPSF-3.0",
    `%%BoundingBox: 0 0 ${Math.ceil(w)} ${Math.ceil(h)}`,
    `%%HiResBoundingBox: 0 0 ${num(w)} ${num(h)}`,
    // a DSC line is at most 255 characters, so a long name is cut short; the comments are ASCII, so other characters become ?
    `%%Title: (${title.replace(/[^\x20-\x7e]/g, "?").replace(/[()\\]/g, "").slice(0, 200)})`,
    "%%Creator: Rodeo (File > Export > Export EPSF)",
    `%%CreationDate: (${date})`,
    "%%DocumentNeededResources: font Helvetica Helvetica-Bold Helvetica-Oblique Helvetica-BoldOblique",
    "%%LanguageLevel: 2",
    "%%Pages: 1",
    // the EPSI preview is part of the header comments, so it comes before %%EndComments
    ...epsiPreview(pagePreview(page)),
    "%%EndComments",
    "%%BeginProlog",
    "/RodeoDict 16 dict def",
    "RodeoDict begin",
    "/re { 4 2 roll moveto 1 index 0 rlineto 0 exch rlineto neg 0 rlineto closepath } bind def",
    // the encoding the base strings are written in: Latin-1, with cp1252's own characters at 0x80 to 0x9F
    `/RodeoLatin [${LATIN1_NAMES.map((n) => `/${n}`).join(" ")}] def`,
    // a copy of a font with that encoding
    "/latin1 { findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall /Encoding RodeoDict /RodeoLatin get def currentdict end definefont pop } bind def",
    ...Object.entries(FONTS).map(([k, name]) => `/Rodeo${k} /${name} latin1`),
    // the extra fonts pdfText.ts made: a Latin Extended, Greek or Cyrillic font with its glyph names by code
    ...extraFontDefs(page.fonts ?? new Map()),
    // Level 3 constant alpha, when the interpreter has it: a test made once, so every paint can use it
    ...(alphaOn ? ["/RodeoL3 /.setfillconstantalpha where { pop /.setstrokeconstantalpha where { pop true } { false } ifelse } { false } ifelse def"] : []),
    "end",
    "%%EndProlog",
    "%%Page: 1 1",
    "RodeoDict begin",
    "save",
    // PostScript's own defaults, set here so the page never depends on the state the printer left
    "0 setlinecap 0 setlinejoin 10 setmiterlimit",
  );

  let st: State = { fill: [0, 0, 0], stroke: [0, 0, 0], fillAlpha: 1, strokeAlpha: 1, font: "F1", size: 12, hscale: 100, render: 0 };
  const stack: State[] = [];
  let clipNext: "clip" | "eoclip" | null = null;
  let tm: string | null = null;
  // a run of fill-mode strings after one Tm shares one gsave: its pieces in different fonts follow on from each other
  let textOpen = false;
  // CJK characters left out, which are counted with the page's characters no font has
  let cidLeft = 0;
  const closeText = (): void => {
    if (textOpen) out.push("grestore");
    textOpen = false;
  };
  const args: Token[] = [];
  const nums = (): number[] => args.filter((t): t is Extract<Token, { kind: "num" }> => t.kind === "num").map((t) => t.v);
  /** a colour for a paint: as Level 2 mixes it onto white, or, on an interpreter with the Level 3 operator, set raw with its alpha */
  const colour = (rgb: number[], alpha: number, op: "fill" | "stroke"): string => {
    const mixed = `${onWhite(rgb, alpha).map(num).join(" ")} setrgbcolor`;
    if (!alphaOn) return mixed;
    const raw = `${rgb.map(num).join(" ")} setrgbcolor ${num(alpha)} .set${op}constantalpha`;
    return `RodeoL3 { ${raw} } { ${mixed} } ifelse`;
  };
  const fillColour = (): string => colour(st.fill, st.fillAlpha, "fill");
  const strokeColour = (): string => colour(st.stroke, st.strokeAlpha, "stroke");
  // pictures written so far, by XObject name, with their PostScript (each name's data is written once)
  const pictures = new Map<string, string[] | null>();
  const written = new Set<string>();
  const pictureOps = (name: string): string[] | null => {
    if (pictures.has(name)) return pictures.get(name) ?? null;
    const bytes = page.pictures?.get(name);
    const pic = bytes ? psPicture(bytes) : null;
    let ops: string[] | null = null;
    if (pic) {
      const dims = `${pic.width} ${pic.height} 8 [${pic.width} 0 0 -${pic.height} 0 ${pic.height}]`;
      // a JPEG is decoded by DCTDecode from the file; raw samples are read from the file through ASCII85
      const filter = pic.jpeg ? "currentfile /ASCII85Decode filter /DCTDecode filter" : "currentfile /ASCII85Decode filter";
      const op = pic.comps === 1 ? `${dims} ${filter} image` : `${dims} ${filter} false 3 colorimage`;
      ops = [op, ascii85(pic.data)];
    }
    pictures.set(name, ops);
    return ops;
  };
  /** paints the current path, then makes it the clip when W came before */
  const paint = (ops: string): void => {
    if (clipNext) {
      out.push(ops === "newpath" ? `${clipNext} newpath` : `gsave ${ops} grestore ${clipNext} newpath`);
      clipNext = null;
    } else out.push(ops);
  };

  for (const t of tokens(page.content)) {
    if (t.kind !== "op") {
      args.push(t);
      continue;
    }
    const a = nums();
    switch (t.v) {
      case "q":
        stack.push({ ...st, fill: [...st.fill], stroke: [...st.stroke] });
        out.push("gsave");
        break;
      case "Q":
        st = stack.pop() ?? st;
        out.push("grestore");
        break;
      case "cm":
        if (a.length === 6) out.push(`[${a.map(num).join(" ")}] concat`);
        break;
      case "w":
        out.push(`${num(a[0] ?? 1)} setlinewidth`);
        break;
      case "J":
        out.push(`${a[0] ?? 0} setlinecap`);
        break;
      case "j":
        out.push(`${a[0] ?? 0} setlinejoin`);
        break;
      case "M":
        out.push(`${num(a[0] ?? 10)} setmiterlimit`);
        break;
      case "d": {
        const arr = args.find((x) => x.kind === "arr");
        out.push(`${arr && arr.kind === "arr" ? arr.raw : "[]"} ${num(a[a.length - 1] ?? 0)} setdash`);
        break;
      }
      case "rg":
        st.fill = a.slice(0, 3);
        break;
      case "RG":
        st.stroke = a.slice(0, 3);
        break;
      case "gs": {
        const name = args.find((x) => x.kind === "name");
        const al = stateAlpha(name && name.kind === "name" ? page.states.get(name.v) : undefined);
        st.fillAlpha = al.fill;
        st.strokeAlpha = al.stroke;
        break;
      }
      case "m":
        out.push(`${num(a[0])} ${num(a[1])} moveto`);
        break;
      case "l":
        out.push(`${num(a[0])} ${num(a[1])} lineto`);
        break;
      case "c":
        out.push(`${a.slice(0, 6).map(num).join(" ")} curveto`);
        break;
      case "h":
        out.push("closepath");
        break;
      case "re":
        out.push(`${a.slice(0, 4).map(num).join(" ")} re`);
        break;
      case "W":
        clipNext = "clip";
        break;
      case "W*":
        clipNext = "eoclip";
        break;
      case "n":
        paint("newpath");
        break;
      case "S":
        paint(`${strokeColour()} stroke`);
        break;
      case "f":
      case "F":
        paint(`${fillColour()} fill`);
        break;
      case "f*":
        paint(`${fillColour()} eofill`);
        break;
      case "B":
        paint(`gsave ${fillColour()} fill grestore ${strokeColour()} stroke`);
        break;
      case "B*":
        paint(`gsave ${fillColour()} eofill grestore ${strokeColour()} stroke`);
        break;
      case "BT":
        tm = null;
        break;
      case "ET":
        closeText();
        tm = null;
        break;
      case "Tf": {
        const name = args.find((x) => x.kind === "name");
        if (name && name.kind === "name") st.font = name.v;
        st.size = a[0] ?? st.size;
        break;
      }
      case "Tz":
        st.hscale = a[0] ?? 100;
        break;
      case "Tr":
        st.render = a[0] ?? 0;
        break;
      case "Tm":
        closeText();
        if (a.length === 6) tm = `[${a.map(num).join(" ")}]`;
        break;
      case "Tj": {
        const s = args.find((x) => x.kind === "str");
        if (!s || s.kind !== "str") break;
        // a CID (CJK) font is not written: its characters are left out and counted, as an image is
        if (page.fonts?.get(st.font)?.kind === "cid") {
          cidLeft += Math.floor(stringText(s.raw).length / 2);
          break;
        }
        // an own key only: FONTS["constructor"] is Object's function, not a font (the Rust port gives F1 there too)
        const known = Object.hasOwn(FONTS, st.font) || page.fonts?.has(st.font) ? st.font : "F1";
        const font = `/Rodeo${known} findfont [${num((st.size * st.hscale) / 100)} 0 0 ${num(st.size)} 0 0] makefont setfont`;
        if (st.render === 0) {
          if (!textOpen) out.push(`gsave ${tm ?? "[1 0 0 1 0 0]"} concat 0 0 moveto`);
          textOpen = true;
          out.push(`${font} ${fillColour()} ${s.raw} show`);
          break;
        }
        closeText();
        const at = `gsave ${tm ?? "[1 0 0 1 0 0]"} concat 0 0 moveto ${font}`;
        if (st.render === 1) out.push(`${at} ${s.raw} false charpath ${strokeColour()} stroke grestore`);
        else if (st.render === 2) out.push(`${at} ${s.raw} false charpath gsave ${fillColour()} fill grestore ${strokeColour()} stroke grestore`);
        break;
      }
      case "Do": {
        // a picture is drawn in the unit square the cm before it maps; a name with no writable picture is left out
        const name = args.find((x) => x.kind === "name");
        const ops = name && name.kind === "name" ? pictureOps(name.v) : null;
        if (name && name.kind === "name" && ops) {
          out.push(...ops);
          written.add(name.v);
        }
        break;
      }
      // anything else pdf.ts doesn't write is left out
      default:
        break;
    }
    args.length = 0;
  }
  closeText();
  out.push("restore", "end", "showpage", "%%Trailer", "%%EOF");
  // the last piece ends with the newline the file ends with
  const parts = joinParts([...out, ""], "\n");
  return {
    parts,
    get text() {
      return parts.join("");
    },
    imagesLeftOut: Math.max(0, page.images - written.size),
    charactersLeftOut: (page.unwritten ?? 0) + cidLeft,
  };
}

/**
 * PostScript that defines each extra font of the page under its resource name (RodeoX1 and so on): a copy of
 * Helvetica in the face, with the glyph name of each code the font sets, and a copy of Symbol for the arrows and
 * maths signs. CID fonts (CJK) are not written yet:
 * their text is left out of the file's fonts (see the Eps type's charactersLeftOut).
 */
function extraFontDefs(fonts: ReadonlyMap<string, FontSpec>): string[] {
  const out: string[] = [];
  for (const [name, spec] of fonts) {
    if (spec.kind === "symbol") {
      // Symbol in its own encoding, under the page's name for it
      out.push(`/Rodeo${name} /Symbol findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall currentdict end definefont pop`);
      continue;
    }
    if (spec.kind !== "simple") continue;
    const base = FONTS[spec.face];
    const names = Array.from({ length: 256 }, (_, code) => (spec.names[code] ? `/${spec.names[code]}` : "/.notdef"));
    out.push(
      `/Rodeo${name} /${base} findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall /Encoding [${names.join(" ")}] def currentdict end definefont pop`,
    );
  }
  return out;
}
