// Checks the Painter's font cache, colour spaces, pictures, stencil masks, tint spaces and JPEG 2000 splits in Rust
// (rust/src/painter_pictures.rs, probes 125 to 129 of painter_pictures_probes.rs) against read.ts's class Painter, to
// the bit. Run from web/:
//   PDF_SAMPLE_STRIDE=10 npx tsx packages/pdf/src/pdfPainterPicturesWasm.check.ts
// Made-up input: PDF files holding image XObjects of every colour space (gray, RGB, CMYK, Indexed, Separation and
// DeviceN directly and by a name in the resources, Lab, an unknown name, none), depths of 1, 2, 4, 8 and 16 bits,
// Decode arrays (default, flipped, ranges, the wrong length), stencil masks (ImageMask with either Decode), colour keys,
// stencil and gray soft masks, flate, hex, DCT and JPEG 2000 data (valid starts and junk), data cut short or changed,
// and matrices of every kind (scaled, mirrored, turned, zero), under clips that are rectangles, outlines or missing.
// Fonts: simple and Type 3 fonts, and colour spaces with components. Public samples: every picture of every
// PDF_SAMPLE_STRIDE-th file under ~/Desktop/openvwx-scratch/version-samples/pdf (recursively).
// A trap or a difference is a failure. Not covered: JPEG and JPEG 2000 that decode (no made-up file of those), and
// the picture's pixels of a JPEG 2000 file (only the public samples have them).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { Name, Painter, Ref, Reader, Stream } from "./read.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
let cases = 0;
let compared = 0;
let failures = 0;
let handed = 0;
const handedOps: Record<number, number> = {};
const tally: Record<string, number> = {};
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function tsOutcome(f: () => unknown): Promise<Outcome> {
  try {
    return { ok: true, value: await f() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** The module's outcome, or null when it handed the input to the TypeScript (counted). */
async function rustOutcome(op: number, input: unknown): Promise<Outcome | null> {
  try {
    return { ok: true, value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      handedOps[op] = (handedOps[op] ?? 0) + 1;
      if (handedOps[op]! <= 2) console.log(`  handed op ${op}: ${(e as Error).message}`);
      return null;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      failures++;
      console.log(`FAIL trap in op ${op}: ${(e as Error).message}`);
      while (!wasm.inUse()) await sleep(2);
      return { ok: false, error: "trap" };
    }
    return { ok: false, error: (e as Error).message };
  }
}

async function check(what: string, ts: () => unknown, op: number, input: unknown): Promise<void> {
  cases++;
  const t = await tsOutcome(ts);
  const r = await rustOutcome(op, input);
  if (r === null) {
    if (process.env.SHOW_HANDED) console.log(`  handed: ${what}`);
    return;
  }
  compared++;
  let diff: string | null = null;
  if (t.ok !== r.ok) diff = `${t.ok ? "value" : `error ${t.error}`} is not ${r.ok ? "value" : `error ${r.error}`}`;
  else if (t.ok && r.ok) diff = differ(normalize(t.value), normalize(r.value));
  else if (!t.ok && !r.ok && t.error !== r.error) diff = `error ${t.error} is not ${r.error}`;
  if (diff) {
    failures++;
    if (failures <= 40) console.log(`FAIL ${what}: ${diff}`);
  }
}

// ---- made-up files ------------------------------------------------------------------------------

const bytesOf = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const latin1 = (b: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};

type Obj = { num: number; body: string } | { num: number; dict: string; data: Uint8Array };

/** A PDF file holding the given objects: a body, or a stream's dictionary and its data. */
function pdfFile(defs: Obj[]): Uint8Array {
  const parts: string[] = ["%PDF-1.4\n"];
  for (const d of defs) {
    if ("body" in d) parts.push(`${d.num} 0 obj\n${d.body}\nendobj\n`);
    else parts.push(`${d.num} 0 obj\n${d.dict.replace(/>>$/, `/Length ${d.data.length} >>`)}\nstream\n${latin1(d.data)}\nendstream\nendobj\n`);
  }
  parts.push(`trailer\n<< /Size ${defs.length + 1} >>\n%%EOF\n`);
  return bytesOf(parts.join(""));
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const randomBytes = (r: () => number, n: number): Uint8Array => Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

// ---- picture cases ------------------------------------------------------------------------------

type Pic = {
  file: Uint8Array;
  stream: number;
  res: number | null;
  ctm: number[];
  clip: { rect: number[] | null; shaped: boolean; shape?: { points: number[]; closed: boolean }[] | null } | null;
  fill: number[];
  desc: string;
};

const COMPS: Record<string, number> = { gray: 1, rgb: 3, cmyk: 4, indexed: 1, sep: 1, sepd: 1, devn: 2, lab: 3, unknown: 1, none: 1 };

/** A picture XObject of a made-up file: its colour space, depth, Decode, masks, filter and data. */
function pictureCase(seed: number): Pic {
  const r = rng(seed * 2971 + 17);
  const w = pick(r, [1, 2, 3, 4, 5, 7, 8, 16]);
  const h = pick(r, [1, 2, 3, 4, 6]);
  const space = pick(r, ["gray", "rgb", "cmyk", "indexed", "sep", "sepd", "devn", "lab", "unknown", "none"]);
  const comps = COMPS[space]!;
  const bpc = space === "none" ? 1 : pick(r, [1, 1, 2, 4, 8, 8, 8, 16]);
  const stencil = space === "none" && r() < 0.7;
  const rowBytes = Math.ceil((w * comps * bpc) / 8);
  const want = rowBytes * h;
  let data = randomBytes(r, Math.max(0, want + pick(r, [0, 0, 0, -1, -rowBytes, 3])));
  const defs: Obj[] = [];
  let resNum: number | null = null;
  let csEntry = "";
  switch (space) {
    case "gray":
      csEntry = "/DeviceGray";
      break;
    case "rgb":
      csEntry = "/DeviceRGB";
      break;
    case "cmyk":
      csEntry = "/DeviceCMYK";
      break;
    case "indexed": {
      const hival = pick(r, [0, 1, 3, 255]);
      const palette = randomBytes(r, 3 * (hival + 1) + pick(r, [0, 0, -3]));
      csEntry = `[/Indexed /DeviceRGB ${hival} <${hex(palette.length ? palette : new Uint8Array(3))}>]`;
      break;
    }
    case "sep":
      resNum = 9;
      csEntry = "/CS0";
      defs.push({ num: 9, body: "<< /ColorSpace << /CS0 [/Separation /Spot /DeviceRGB 10 0 R] >> >>" });
      break;
    case "sepd":
      csEntry = "[/Separation /Spot /DeviceGray 10 0 R]";
      break;
    case "devn":
      csEntry = "[/DeviceN [/A /B] /DeviceRGB 10 0 R]";
      break;
    case "lab":
      csEntry = pick(r, ["[/Lab << /WhitePoint [0.9505 1 1.089] /Range [-100 100 -100 100] >>]", "[/Lab << /WhitePoint [0.9505 1 1.089] >>]"]);
      break;
    case "unknown":
      csEntry = "/CSX";
      break;
    default:
      csEntry = "";
  }
  if (space === "sepd" || space === "devn" || space === "sep") {
    defs.push({ num: 10, body: "<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 0.5 0.2] /N 1 >>" });
  }
  if (space === "devn" && r() < 0.5) csEntry = "[/DeviceN [/A /B] /DeviceRGB 10 0 R]";
  if (space === "sepd") csEntry = "[/Separation /Spot /DeviceGray 10 0 R]";

  // a stencil is one bit with no colour space; its Decode [1 0] paints the samples that are 1
  let dict = "<< /Type /XObject /Subtype /Image";
  if (stencil) {
    dict += " /ImageMask true";
    data = randomBytes(r, Math.ceil(w / 8) * h + pick(r, [0, 0, -1]));
  } else if (space !== "none") {
    dict += ` /ColorSpace ${csEntry}`;
  }
  dict += ` /Width ${w} /Height ${h}`;
  if (!stencil) dict += ` /BitsPerComponent ${bpc}`;
  if (stencil ? r() < 0.4 : r() < 0.3) dict += ` /Decode [${pick(r, [[1, 0], [0, 1]])[0]} ${stencil ? 0 : 1}]`;
  if (!stencil && r() < 0.25) {
    const dec: number[] = [];
    for (let i = 0; i < 2 * comps + pick(r, [0, 0, -2]); i++) dec.push(pick(r, [0, 1, 1, 0.5, 0, 2, -1]));
    dict += ` /Decode [${dec.join(" ")}]`;
  }
  // a mask: a colour key, a stencil mask stream, or junk
  const mk = r();
  if (!stencil && mk < 0.15) {
    const key: number[] = [];
    for (let i = 0; i < 2 * comps; i++) key.push(Math.floor(r() * 4));
    dict += ` /Mask [${key.join(" ")}]`;
  } else if (!stencil && mk < 0.3) {
    dict += " /Mask 11 0 R";
    defs.push({ num: 11, dict: `<< /Type /XObject /Subtype /Image /ImageMask true /Width ${w} /Height ${h}${r() < 0.5 ? " /Decode [1 0]" : ""} >>`, data: randomBytes(r, Math.ceil(w / 8) * h) });
  } else if (!stencil && mk < 0.35) {
    dict += " /Mask 99";
  }
  // a soft mask stream (8 bits, its own size sometimes)
  if (!stencil && r() < 0.25) {
    const sw = r() < 0.8 ? w : w + 1;
    dict += " /SMask 12 0 R";
    defs.push({ num: 12, dict: `<< /Type /XObject /Subtype /Image /Width ${sw} /Height ${h} /BitsPerComponent ${r() < 0.9 ? 8 : 4} /ColorSpace /DeviceGray${r() < 0.2 ? " /Decode [1 0]" : ""} >>`, data: randomBytes(r, sw * h + pick(r, [0, 0, -2])) });
  }
  // the filter: none, flate, hex, DCT (a JPEG start or junk), JPEG 2000 (junk)
  const f = r();
  if (f < 0.4) {
    /* raw */
  } else if (f < 0.6) {
    data = Uint8Array.from(deflateSync(data));
    dict += " /Filter /FlateDecode";
  } else if (f < 0.7) {
    dict += " /Filter /ASCIIHexDecode";
    data = bytesOf(`${hex(data)}>`);
  } else if (f < 0.85) {
    dict += " /Filter /DCTDecode";
    data = r() < 0.6 ? Uint8Array.from([0xff, 0xd8, ...randomBytes(r, 40)]) : randomBytes(r, 40);
  } else {
    dict += " /Filter /JPXDecode";
    data = randomBytes(r, 30);
  }
  dict += " >>";
  defs.unshift({ num: 5, dict, data });

  // the matrix: scaled, mirrored, turned, zero; and the clip
  const kind = r();
  let ctm: number[];
  if (kind < 0.5) {
    ctm = [pick(r, [1, 50, 30.5, -40, 200]), 0, 0, pick(r, [1, 40, -25, 0]), pick(r, [0, 10, -5]), pick(r, [0, 7, 20])];
  } else if (kind < 0.85) {
    ctm = [pick(r, [60, 30]), pick(r, [0, 0, 10, -15]), pick(r, [0, 0, -12, 25]), pick(r, [45, 60, -30]), pick(r, [0, 10]), pick(r, [0, 15])];
  } else {
    ctm = [1e-12, 0, 0, 1, 0, 0];
  }
  const ck = r();
  let clip: Pic["clip"] = null;
  if (ck < 0.35) {
    clip = { rect: null, shaped: false };
  } else if (ck < 0.6) {
    const x0 = pick(r, [-10, 0, 3, 20]);
    clip = { rect: [x0, pick(r, [-5, 0, 2]), x0 + pick(r, [10, 40, 200]), pick(r, [10, 40, 200])], shaped: false };
  } else if (ck < 0.7) {
    clip = { rect: [500, 500, 600, 600], shaped: false };
  } else if (ck < 0.9) {
    const sq = pick(r, [[0, 0, 40, 0, 40, 40, 0, 40], [0, 0, 30, 5, 10, 30], [-5, -5, 80, -5, 80, 80, -5, 80]]);
    clip = { rect: [-100, -100, 200, 200], shaped: true, shape: [{ points: sq, closed: true }] };
  } else {
    clip = { rect: null, shaped: true, shape: r() < 0.5 ? null : [] };
  }
  const fill = [r(), r(), r()];
  return { file: pdfFile(defs), stream: 5, res: resNum, ctm, clip, fill, desc: `${space} bpc${bpc} ${w}x${h} stencil=${stencil} filter=${f.toFixed(2)} ctm=${ctm.join(",")} clip=${ck.toFixed(2)} dict=${dict.slice(0, 160)}` };
}

/** The TypeScript's clip from a case's clip. */
function clipOf(c: Pic["clip"]): { rect: { x0: number; y0: number; x1: number; y1: number } | null; shaped: boolean; shape?: { points: { x: number; y: number }[]; closed: boolean }[] } {
  if (c === null) return { rect: null, shaped: false };
  const rect = c.rect === null ? null : { x0: c.rect[0]!, y0: c.rect[1]!, x1: c.rect[2]!, y1: c.rect[3]! };
  const out: { rect: typeof rect; shaped: boolean; shape?: { points: { x: number; y: number }[]; closed: boolean }[] } = { rect, shaped: c.shaped };
  if (c.shape) {
    out.shape = c.shape.map((s) => ({
      points: Array.from({ length: s.points.length / 2 }, (_, i) => ({ x: s.points[2 * i]!, y: s.points[2 * i + 1]! })),
      closed: s.closed,
    }));
  }
  return out;
}

/** A picture's result as the probe gives it: the pictures and what was skipped. */
async function runPictureTs(p: Pic, pdf: Uint8Array): Promise<unknown> {
  const rd = new Reader(pdf);
  await rd.open();
  const painter = new Painter(rd, { names: new Map(), off: new Set() }, true);
  const s = rd.get(new Ref(p.stream, 0)) as Stream;
  const res = p.res === null ? null : (rd.get(new Ref(p.res, 0)) as Map<string, unknown>);
  await (painter as unknown as { picture(s: Stream, ctm: number[], res: unknown, clip: unknown, fill: unknown): Promise<void> }).picture(
    s,
    p.ctm,
    res,
    clipOf(p.clip),
    { r: p.fill[0], g: p.fill[1], b: p.fill[2] },
  );
  for (const pic of painter.pictures) tally[`picture ${pic.mime}${Object.keys(pic)[1] === "x1" ? " cutbox" : ""}${pic.alpha ? " alpha" : ""}${pic.corners ? " turned" : ""}`] = (tally[`picture ${pic.mime}${Object.keys(pic)[1] === "x1" ? " cutbox" : ""}${pic.alpha ? " alpha" : ""}${pic.corners ? " turned" : ""}`] ?? 0) + 1;
  for (const [k, n] of Object.entries(painter.skipped)) tally[`skipped: ${k}`] = (tally[`skipped: ${k}`] ?? 0) + n;
  return { pictures: painter.pictures, skipped: Object.entries(painter.skipped) };
}

async function pictureCases(seeds: number): Promise<void> {
  for (let seed = 1; seed <= seeds; seed++) {
    const p = pictureCase(seed);
    await check(`picture ${seed} ${p.desc}`, () => runPictureTs(p, p.file), 126, [
      p.file,
      p.stream,
      p.ctm,
      p.res,
      p.clip === null ? null : p.clip,
      p.fill,
    ]);
  }
}

// ---- masks, tint spaces and JPEG 2000 splits ----------------------------------------------------

async function maskCases(seeds: number): Promise<void> {
  for (let seed = 1; seed <= seeds; seed++) {
    const p = pictureCase(seed + 5000);
    for (const which of [0, 1]) {
      await check(`${which ? "gray" : "stencilMask"} ${seed}`, async () => {
        const rd = new Reader(p.file);
        await rd.open();
        const painter = new Painter(rd, { names: new Map(), off: new Set() }, true);
        const s = rd.get(new Ref(p.stream, 0)) as Stream;
        const q = painter as unknown as { stencilMask(s: Stream): Promise<unknown>; gray(s: Stream): Promise<unknown> };
        const plane = which ? await q.gray(s) : await q.stencilMask(s);
        return { plane: plane ?? null, skipped: Object.entries(painter.skipped) };
      }, 127, [p.file, p.stream, which]);
    }
  }
}

/** A tint space from a made-up file: a Separation or DeviceN by a reference, a name in the resources, or a junk one. */
function tintCase(seed: number): { file: Uint8Array; space: unknown; res: number | null; tints: number[][] } {
  const r = rng(seed * 7717 + 3);
  const kind = pick(r, ["sep", "devn", "sep", "name", "gray", "junk", "wide"]);
  const defs: Obj[] = [{ num: 10, body: "<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 0.5 0.2] /N 1 >>" }];
  let space: unknown;
  let res: number | null = null;
  if (kind === "sep") {
    defs.push({ num: 9, body: "[/Separation /Spot /DeviceRGB 10 0 R]" });
    space = { ref: 9 };
  } else if (kind === "devn") {
    defs.push({ num: 9, body: "[/DeviceN [/A /B] /DeviceCMYK 10 0 R]" });
    space = { ref: 9 };
  } else if (kind === "name") {
    defs.push({ num: 9, body: "<< /ColorSpace << /CS0 [/Separation /Spot /DeviceGray 10 0 R] >> >>" });
    space = { name: "CS0" };
    res = 9;
  } else if (kind === "gray") {
    defs.push({ num: 9, body: "[/Separation /None /DeviceGray 10 0 R]" });
    space = { ref: 9 };
  } else if (kind === "wide") {
    defs.push({ num: 9, body: `[/DeviceN [${Array.from({ length: pick(r, [8, 9]) }, (_, i) => `/C${i}`).join(" ")}] /DeviceRGB 10 0 R]` });
    space = { ref: 9 };
  } else {
    defs.push({ num: 9, body: "[/Pattern]" });
    space = { ref: 9 };
  }
  const n = kind === "devn" ? 4 : kind === "wide" ? 9 : 1;
  const tints = Array.from({ length: 1 + Math.floor(r() * 4) }, () => Array.from({ length: n }, () => pick(r, [0, 1, 0.5, 0.25, 0.999])));
  return { file: pdfFile(defs), space, res, tints };
}

async function tintCases(seeds: number): Promise<void> {
  for (let seed = 1; seed <= seeds; seed++) {
    const c = tintCase(seed);
    await check(`tintSpace ${seed}`, async () => {
      const rd = new Reader(c.file);
      await rd.open();
      const painter = new Painter(rd, { names: new Map(), off: new Set() }, true);
      const sp = c.space as { ref?: number; name?: string };
      const o = sp.ref !== undefined ? new Ref(sp.ref, 0) : new Name(sp.name!);
      const res = c.res === null ? null : (rd.get(new Ref(c.res, 0)) as Map<string, unknown>);
      const found = (await (painter as unknown as { tintSpace(o: unknown, res: unknown): Promise<{ channels: number; tint?: (t: number[]) => unknown } | null> }).tintSpace(o, res));
      if (!found) return null;
      return {
        channels: found.channels,
        colours: c.tints.map((t) => found.tint!(t) ?? null),
      };
    }, 128, [c.file, c.space, c.res, c.tints]);
  }
}

/** A JPEG 2000 picture of junk: the split reads it as another format or a damaged stream. */
async function jpxCases(seeds: number): Promise<void> {
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed * 4241 + 9);
    const w = pick(r, [1, 2, 4]);
    const h = pick(r, [1, 3]);
    const data = randomBytes(r, pick(r, [0, 8, 40, 200]));
    const defs: Obj[] = [{ num: 5, dict: `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /Filter /JPXDecode >>`, data }];
    const file = pdfFile(defs);
    const index = r() < 0.3;
    await check(`jpxSplit ${seed}`, async () => {
      const rd = new Reader(file);
      await rd.open();
      const painter = new Painter(rd, { names: new Map(), off: new Set() }, true);
      const s = rd.get(new Ref(5, 0)) as Stream;
      const j = (await (painter as unknown as { jpxSplit(s: Stream, w: number, h: number, index: boolean): Promise<Record<string, unknown> | null> }).jpxSplit(s, w, h, index));
      const split = j === null ? null : { width: j.width, height: j.height, colour: j.colour, channels: j.channels, samples: j.samples, alpha: j.alpha ?? null, premultiplied: j.premultiplied };
      return { split, skipped: Object.entries(painter.skipped) };
    }, 129, [file, 5, w, h, index]);
  }
}

// ---- fonts and colour spaces --------------------------------------------------------------------

async function fontCases(seeds: number): Promise<void> {
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed * 31337 + 1);
    const kind = pick(r, ["helv", "widths", "type3"]);
    const defs: Obj[] = [];
    if (kind === "helv") defs.push({ num: 5, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>" });
    else if (kind === "widths") defs.push({ num: 5, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Foo /FirstChar 60 /LastChar 70 /Widths [500 600 700 250 300 400 450 500 550 600 650] /FontDescriptor << >> >>" });
    else {
      defs.push({ num: 5, body: "<< /Type /Font /Subtype /Type3 /FontMatrix [0.001 0 0 0.001 0 0] /FontBBox [0 0 1000 1000] /FirstChar 65 /LastChar 66 /Widths [500 600] /Encoding << /Differences [65 /a /b] >> /CharProcs << /a 6 0 R /b 7 0 R >> /Resources << >> >>" });
      defs.push({ num: 6, dict: "<< >>", data: bytesOf("1000 0 d0 0 0 m 500 500 l f") });
      defs.push({ num: 7, dict: "<< >>", data: bytesOf("500 0 d0 0 0 1 rg 0 0 m 10 10 l f") });
    }
    const file = pdfFile(defs);
    const codes = [0, 32, 60, 61, 65, 66, 70, 255];
    await check(`font and colour space ${seed}`, async () => {
      const rd = new Reader(file);
      await rd.open();
      const painter = new Painter(rd, { names: new Map(), off: new Set() }, true);
      const d = rd.get(new Ref(5, 0)) as Map<string, unknown>;
      const q = painter as unknown as { font(d: unknown): Promise<{ width(c: number): number; text(c: number): string }>; colorSpace(o: unknown, res: unknown): Promise<unknown> };
      const f1 = await q.font(d);
      const f2 = await q.font(d);
      const text = (s: string): number[] => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i));
      return {
        fonts: [{ width: codes.map((c) => f1.width(c)), text: codes.map((c) => text(f1.text(c))) }],
        same: [f1 === f2],
        cached: (painter as unknown as { fonts: Map<unknown, unknown> }).fonts.size,
        colour: null,
      };
    }, 125, [file, null, [5], codes, null, null, []]);
  }
}

// ---- the public samples ------------------------------------------------------------------------

const SAMPLES = join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/pdf");
const STRIDE = Math.max(1, Number(process.env.PDF_SAMPLE_STRIDE ?? 10));

function samplesIn(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) samplesIn(path, out);
    else if (name.toLowerCase().endsWith(".pdf")) out.push(path);
  }
  return out;
}

/** The image XObjects of a file (found by its objects' "n g obj" lines; objects inside object streams are not looked at). */
function imageNumbers(file: Uint8Array): number[] {
  const text = latin1(file);
  const nums = new Set<number>();
  for (const m of text.matchAll(/(\d+)\s+(\d+)\s+obj\b/g)) nums.add(Number(m[1]));
  return [...nums].sort((a, b) => a - b);
}

async function sampleCases(): Promise<{ tsMs: number; rustMs: number; largest: { path: string; bytes: number; images: number } | null }> {
  const files = samplesIn(SAMPLES, []);
  const picked = files.filter((_, i) => i % STRIDE === 0);
  let largest: { path: string; bytes: number; images: number; ctmSet: number[][] } | null = null;
  for (const path of picked) {
    const file = new Uint8Array(readFileSync(path));
    const rd = new Reader(file);
    // a password-protected file is not read by either side
    if (await rd.open().then(() => false, () => true)) continue;
    const images: { num: number; w: number }[] = [];
    for (const n of imageNumbers(file)) {
      let o: unknown;
      try {
        o = rd.get(new Ref(n, 0));
      } catch {
        continue;
      }
      if (!(o instanceof Stream)) continue;
      const subtype = o.dict.get("Subtype");
      if (subtype instanceof Name && subtype.v === "Image") images.push({ num: n, w: 0 });
    }
    if (images.length === 0) continue;
    if (!largest || file.length > largest.bytes) largest = { path, bytes: file.length, images: images.length, ctmSet: [[1, 0, 0, 1, 0, 0]] };
    for (const img of images) {
      const p: Pic = { file, stream: img.num, res: null, ctm: [120, 0, 0, 90, 10, 10], clip: null, fill: [0, 0, 0], desc: "" };
      await check(`sample ${path} image ${img.num}`, () => runPictureTs(p, file), 126, [file, img.num, p.ctm, null, null, p.fill]);

    }
  }
  // time the TypeScript and the module on the largest sample's pictures
  let timing: { tsMs: number; rustMs: number; largest: { path: string; bytes: number; images: number } | null } = { tsMs: 0, rustMs: 0, largest: null };
  if (largest) {
    const file = new Uint8Array(readFileSync(largest.path));
    const rd = new Reader(file);
    await rd.open();
    const nums = imageNumbers(file).filter((n) => {
      try {
        const o = rd.get(new Ref(n, 0));
        return o instanceof Stream && o.dict.get("Subtype") instanceof Name && (o.dict.get("Subtype") as Name).v === "Image";
      } catch {
        return false;
      }
    });
    const a = performance.now();
    for (const n of nums) await runPictureTs({ file, stream: n, res: null, ctm: [120, 0, 0, 90, 10, 10], clip: null, fill: [0, 0, 0], desc: "" }, file);
    const b = performance.now();
    for (const n of nums) wasm.strict(126, [file, n, [120, 0, 0, 90, 10, 10], null, null, [0, 0, 0]]);
    const c = performance.now();
    timing = { tsMs: b - a, rustMs: c - b, largest: { path: largest.path, bytes: largest.bytes, images: nums.length } };
  }
  return timing;
}

// ---- run ------------------------------------------------------------------------------------------
// A PNG's deflate bytes differ between engines (read.ts's zlib uses the browser's, the module's png_of uses codecs' Rust),
// so the check compares each PNG's header and its image data inflated: the pixels as the PNG holds them.
function pngPixels(png: Uint8Array): Uint8Array {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = 8;
  const idat: Uint8Array[] = [];
  let ihdr = new Uint8Array(0);
  while (at + 8 <= png.length) {
    const len = dv.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === "IDAT") idat.push(png.subarray(at + 8, at + 8 + len));
    if (type === "IHDR") ihdr = png.slice(at + 8, at + 8 + len);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(ihdr.length + raw.length);
  out.set(ihdr, 0);
  out.set(raw, ihdr.length);
  return out;
}

/** A value with each picture's PNG replaced by its pixels (keys keep their order). */
function normalize(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(normalize);
  if (v !== null && typeof v === "object" && !ArrayBuffer.isView(v)) {
    const o = v as Record<string, unknown>;
    const isPng = o.mime === "image/png" && o.bytes instanceof Uint8Array;
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, isPng && k === "bytes" ? pngPixels(x as Uint8Array) : normalize(x)]));
  }
  return v;
}


const t0 = performance.now();
await pictureCases(2400);
await maskCases(600);
await tintCases(200);
await jpxCases(150);
await fontCases(120);
const sample = await sampleCases();
const seconds = ((performance.now() - t0) / 1000).toFixed(1);

console.log(`largest sample ${sample.largest?.path ?? "none"} (${sample.largest?.bytes ?? 0} bytes, ${sample.largest?.images ?? 0} images)`);
console.log(`pictures on the largest sample: TypeScript ${sample.tsMs.toFixed(1)} ms, module ${sample.rustMs.toFixed(1)} ms`);
console.log(`made-up and sample results: ${JSON.stringify(tally)}`);
console.log(`handed to the TypeScript by operation: ${JSON.stringify(handedOps)}`);
console.log(`${cases} cases, ${compared} compared, ${handed} handed to the TypeScript, ${failures} failures, ${seconds} s`);
if (failures > 0) process.exit(1);
