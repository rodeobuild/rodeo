// Which files fbxRecords sends to fbx.wasm (operation 2): how much of a file is work the module does faster than
// read.ts, judged from a glance rather than a reading. The module's first call costs about 1.5 ms more than read.ts's
// before any work, and then reads records, properties, zlib arrays and ASCII numbers two to seven times as fast
// (fbxRecordsRoute.check.ts has the numbers); once warm, far less work wins (the WARM constants). Three kinds of bytes it is no faster on, or slower:
// - an embedded picture (a binary file's Video records, whose Content is raw bytes read.ts copies whole): the module
//   only copies it in and out;
// - long quoted text (an ASCII file's base64 Content, which read.ts finds with one indexOf);
// - a binary array stored raw (not zlib): the module copies it where read.ts reads it element by element, about four
//   times as fast, so a quarter of it counts.
// A binary file goes to the module when what is left is BINARY_WORK_BYTES or more and at least an eighth of its Video
// records; an ASCII file when what is left (estimated by sampling) is ASCII_WORK_BYTES or more and at least an eighth
// of the rest.

/** A binary file goes to the module from this many bytes of work (see the header). */
export const BINARY_WORK_BYTES = 128 * 1024;
/** An ASCII file goes to the module from this many bytes outside long words and quoted texts (estimated). */
export const ASCII_WORK_BYTES = 32 * 1024;
/**
 * BINARY_WORK_BYTES once operation 2 has run on the module (`wasm.warm(2)`: fbx's warm-up in index.ts, which the editor
 * runs while a file is chosen). Plain node, warm, records made (2026-12-17, fbxRecordsRoute.check.ts's warm column):
 * every public binary sample wins, 1.4 to 3 times as fast (1.6 KB 0.007 ms against 0.011, 109 KB 0.24 against 0.61);
 * a made-up file of one quad, 0.8 KB, is level (0.005 against 0.005) and its zlib form loses (0.012 against 0.010).
 */
export const BINARY_WARM_WORK_BYTES = 1024;
/**
 * ASCII_WORK_BYTES once operation 2 has run on the module: every ASCII file, as far as its share of long texts allows
 * (an embedded picture's base64, which read.ts finds with one indexOf). Warm, every public ASCII sample wins, 1.2 to 6.5
 * times as fast, and made-up files from 0.4 KB 1.4 to 2.5 times. The 5.5 KB sample of short texts and 400 bytes that
 * aren't UTF-8 that lost (0.049 against 0.043 ms) wins since flat.rs sends an ASCII file's texts as where they are in
 * the file's text, its records write their children in place, and lossy decoding resumes where validation stopped
 * (0.036 against 0.044).
 */
export const ASCII_WARM_WORK_BYTES = 0;

const BINARY_START = "Kaydara FBX Binary  ";
/** records smaller than this are not looked into for raw arrays */
const BIG = 4096;
/** windows sampled in an ASCII file, and their length */
const WINDOWS = 64;
const WINDOW = 32;
/** DELIMITERS in read.ts, by byte */
const DELIMITER = new Uint8Array(256);
for (const c of " \t\r\n{}:,*\";") DELIMITER[c.charCodeAt(0)] = 1;
/** the scalar property types, by code, and the bytes each takes */
const SCALAR = new Uint8Array(256);
for (const [c, n] of [["Z", 1], ["C", 1], ["B", 1], ["Y", 2], ["I", 4], ["F", 4], ["D", 8], ["L", 8]] as const) SCALAR[c.charCodeAt(0)] = n;

function isBinary(b: Uint8Array): boolean {
  if (b.length < BINARY_START.length) return false;
  for (let i = 0; i < BINARY_START.length; i++) if (b[i] !== BINARY_START.charCodeAt(i)) return false;
  return true;
}

/**
 * A binary file's Video records (those under a top-level record, an object under Objects) and raw arrays (in records
 * of BIG bytes or more), in bytes, from the records' headers and the big records' property headers alone. A header
 * that doesn't fit stops the count where it is.
 */
function skimmedBytes(b: Uint8Array): { video: number; raw: number } {
  const out = { video: 0, raw: 0 };
  if (b.length < 27) return out;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const wide = dv.getUint32(23, true) >= 7500;
  const word = wide ? 8 : 4;
  const meta = 3 * word;
  const field = (at: number, i: number): number => (wide ? dv.getUint32(at + i * word, true) + dv.getUint32(at + i * word + 4, true) * 2 ** 32 : dv.getUint32(at + i * word, true));
  const props = (from: number, to: number, count: number): void => {
    let p = from;
    for (let k = 0; k < count && p < to; k++) {
      const code = b[p]!;
      if (SCALAR[code]) p += 1 + SCALAR[code]!;
      else if (code === 83 || code === 82) {
        if (p + 5 > to) return;
        p += 5 + dv.getUint32(p + 1, true);
      } else {
        if (p + 13 > to) return;
        const len = dv.getUint32(p + 9, true);
        if (dv.getUint32(p + 5, true) === 0) out.raw += 13 + len;
        p += 13 + len;
      }
    }
  };
  const walk = (from: number, to: number, depth: number): void => {
    for (let at = from; at + meta + 1 <= to; ) {
      const end = field(at, 0);
      if (end <= at || end > to) return;
      if (end - at >= BIG) {
        const n = b[at + meta]!;
        const propsStart = at + meta + 1 + n;
        const propsEnd = propsStart + field(at, 2);
        // "Video" under a top-level record
        if (depth === 2 && n === 5 && b[at + meta + 1] === 86 && b[at + meta + 2] === 105 && b[at + meta + 3] === 100 && b[at + meta + 4] === 101 && b[at + meta + 5] === 111) out.video += end - at;
        else {
          if (propsEnd - propsStart >= BIG && propsEnd <= end) props(propsStart, propsEnd, field(at, 1));
          if (depth < 8) walk(propsEnd, end, depth + 1);
        }
      }
      at = end;
    }
  };
  walk(27, b.length, 1);
  return out;
}

/** The bytes of an ASCII file outside long words and quoted texts, estimated from WINDOWS windows spread over it: a window with no delimiter in it is inside one. */
function asciiWork(b: Uint8Array): number {
  if (b.length <= WINDOWS * WINDOW) return b.length;
  const step = Math.floor((b.length - WINDOW) / (WINDOWS - 1));
  let bare = 0;
  for (let w = 0; w < WINDOWS; w++) {
    const from = w * step;
    let any = 0;
    for (let i = from; i < from + WINDOW; i++) any |= DELIMITER[b[i]!]!;
    if (!any) bare++;
  }
  return Math.round((b.length * (WINDOWS - bare)) / WINDOWS);
}

/**
 * Whether operation 2 reads these bytes faster than read.ts, as far as the gate can tell without reading them: `warm`
 * once operation 2 has run on the module (the first call's own cost paid), when far less work wins.
 */
export function moduleReadsRecords(b: Uint8Array, warm = false): boolean {
  if (isBinary(b)) {
    // a big-endian file (byte 22): read.ts reads it
    if (b[22] === 1) return false;
    const least = warm ? BINARY_WARM_WORK_BYTES : BINARY_WORK_BYTES;
    if (b.length < least) return false;
    const { video, raw } = skimmedBytes(b);
    const work = b.length - video - raw + raw / 4;
    return work >= least && work * 8 >= video;
  }
  const least = warm ? ASCII_WARM_WORK_BYTES : ASCII_WORK_BYTES;
  if (b.length < least) return false;
  const work = asciiWork(b);
  return work >= least && work * 8 >= b.length - work;
}
