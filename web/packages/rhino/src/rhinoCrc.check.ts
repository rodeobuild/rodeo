// Checks the rule for a .3dm chunk's checksum, as openNURBS writes it (ON_BinaryArchive: BeginWrite3dmBigChunk turns
// the checksum off while it writes a chunk's header, and UpdateCRC adds bytes only to the innermost open chunk): the 4
// bytes at the end of a chunk with the CRC bit (0x8000) are the CRC-32 (zlib's, from 0) of its body's own bytes, leaving
// out every chunk nested in it whole, its header, body and checksum, and the header of a short chunk. Run from web/:
//   npx tsx packages/rhino/src/rhinoCrc.check.ts
// Built bytes prove the cutting of nested chunks found by their headers. With RHINO_SAMPLES naming the folder of public
// files, every CRC chunk of every Rhino 2 to 9 file at table and record level is checked by the rule (Rhino 1 files
// have 16-bit checksums and are left out). The nested chunks of a body are found by their headers (a known typecode and
// a length that fits), not by reading the body's fields, so a header-like run inside data could be taken for a chunk;
// four ways of finding them are tried (every known typecode, anonymous chunks only, a count followed by records, and a
// few own bytes followed by chunks to the body's end).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const CRC_BIT = 0x8000;
const SHORT = 0x80000000;
const END = 0xffffffff;
const ANONYMOUS = 0x40008000;

interface Head {
  readonly code: number;
  readonly at: number;
  readonly start: number;
  readonly end: number;
  readonly bare: boolean;
}

/** A file's chunk reader: archive 50 and later have 8-byte lengths. */
function reader(b: Uint8Array, archive: number) {
  const wide = archive >= 50;
  const size = wide ? 8 : 4;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const head = (at: number, end: number): Head | null => {
    if (at + 4 + size > end) return null;
    const code = dv.getUint32(at, true);
    const value = wide ? Number(dv.getBigInt64(at + 4, true)) : dv.getInt32(at + 4, true);
    const start = at + 4 + size;
    const bare = code === END || (code & SHORT) !== 0;
    const stop = bare ? start : start + value;
    if (!bare && (value < 0 || stop > end)) return null;
    return { code, at, start, end: stop, bare };
  };
  const crcOf = (s: number, e: number, cut: readonly (readonly [number, number])[]): number => {
    let c = 0;
    let p = s;
    for (const [a, z] of cut) {
      if (a > p) c = crc32(b.subarray(p, a), c);
      p = Math.max(p, z);
    }
    if (e > p) c = crc32(b.subarray(p, e), c);
    return c >>> 0;
  };
  /** a run of chunks from `from` that ends exactly at `e`, or an empty list */
  const runTo = (from: number, e: number): [number, number][] => {
    const run: [number, number][] = [];
    let q = from;
    while (q < e) {
      const h = head(q, e);
      if (!h || h.end <= q) return [];
      run.push([q, h.end]);
      q = h.end;
    }
    return q === e ? run : [];
  };
  /**
   * the ways of finding the chunks nested in [s, e): headers of a known typecode, anonymous chunks, a count followed by
   * records, and own bytes (up to 64) followed by chunks to the end
   */
  const nested = (s: number, e: number, known: ReadonlySet<number>): [number, number][][] => {
    const byCode: [number, number][] = [];
    const anonymous: [number, number][] = [];
    for (let k = s; k + 4 + size <= e; k++) {
      const code = dv.getUint32(k, true);
      if (!known.has(code) || code === 0 || code === END) continue;
      const h = head(k, e);
      if (!h || (!h.bare && h.end <= k + 4 + size) || (h.bare && !(code & SHORT))) continue;
      byCode.push([k, h.end]);
      k = h.end - 1;
    }
    for (let k = s; k + 4 + size <= e; k++) {
      if (dv.getUint32(k, true) !== ANONYMOUS) continue;
      const h = head(k, e);
      if (!h || h.bare || h.end <= k + 4 + size) continue;
      anonymous.push([k, h.end]);
      k = h.end - 1;
    }
    const tails: [number, number][][] = [];
    for (let k = s + 1; k <= Math.min(s + 64, e - 4 - size); k++) {
      const run = runTo(k, e);
      if (run.length) tails.push(run);
    }
    return [byCode, anonymous, runTo(s + 4, e), ...tails].filter((x) => x.length > 0);
  };
  return { dv, head, crcOf, nested };
}

// --- built bytes: a parent whose own bytes surround an anonymous chunk and a short chunk -------------------------------

{
  const parts: number[] = [];
  const u32 = (v: number): void => {
    parts.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  };
  const crcBytes = (bytes: number[]): number => crc32(Uint8Array.from(bytes)) >>> 0;
  // an anonymous chunk (archive 4: 4-byte length) of 8 bytes and its checksum
  const anonymousBody = [1, 2, 3, 4, 5, 6, 7, 8];
  const anonymous = [0x00, 0x80, 0x00, 0x40, 12, 0, 0, 0, ...anonymousBody];
  const anonymousCrc = crcBytes(anonymousBody);
  const short = [0x71, 0x00, 0x00, 0x82, 0x00, 0x80, 0, 0]; // a short chunk: its value in the length
  const own1 = [0x17, 0, 0, 0, 0, 0, 0, 0xf0, 0x3f];
  const own2 = [0xff, 0xff, 0xff, 0xff];
  const body = [...own1, ...anonymous, anonymousCrc & 0xff, (anonymousCrc >>> 8) & 0xff, (anonymousCrc >>> 16) & 0xff, anonymousCrc >>> 24, ...short, ...own2];
  const parentCrc = crcBytes([...own1, ...own2]);
  u32(0x20008134);
  u32(body.length + 4);
  parts.push(...body);
  u32(parentCrc);
  const b = Uint8Array.from(parts);
  const r = reader(b, 4);
  const h = r.head(0, b.length)!;
  const bodyEnd = h.end - 4;
  const want = r.dv.getUint32(bodyEnd, true);
  check(r.crcOf(h.start, bodyEnd, []) !== want, "built: the whole body's CRC-32 is not the stored checksum");
  const ways = r.nested(h.start, bodyEnd, new Set([ANONYMOUS, 0x82000071]));
  check(
    ways.some((cut) => r.crcOf(h.start, bodyEnd, cut) === want),
    `built: the body's own bytes, the anonymous chunk and the short chunk's header cut out, give the checksum (${ways.map((w) => w.length).join(", ")} found)`,
  );
}

// --- the public files, when RHINO_SAMPLES names them --------------------------------------------------------------

const dir = process.env.RHINO_SAMPLES;
if (dir) {
  const files: { path: string; b: Uint8Array; archive: number }[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".3dm")) {
        const b = new Uint8Array(readFileSync(p));
        if (b.length < 40 || String.fromCharCode(...b.subarray(0, 24)) !== "3D Geometry File Format ") continue;
        const archive = parseInt(String.fromCharCode(...b.subarray(24, 32)).trim(), 10);
        if (archive >= 2) files.push({ path: p, b, archive });
      }
    }
  };
  walk(dir);
  // the typecodes of the chunks that chain from the start of a body, in every file
  const known = new Set<number>();
  for (const f of files) {
    const r = reader(f.b, f.archive);
    const chain = (s: number, e: number, depth: number): void => {
      let p = s;
      while (p < e) {
        const h = r.head(p, e);
        if (!h || h.end <= p) return;
        known.add(h.code);
        if (!h.bare && depth < 8) chain(h.start, h.end - (h.code & CRC_BIT ? 4 : 0), depth + 1);
        if (h.code === END) return;
        p = h.end;
      }
    };
    chain(32, f.b.length, 0);
  }
  let total = 0;
  let plain = 0;
  let cut = 0;
  const missed = new Map<string, number>();
  for (const f of files) {
    const r = reader(f.b, f.archive);
    // the tables (depth 0) and their records (depth 1), whose bodies are known to be chains of chunks
    const visit = (s: number, e: number, depth: number): void => {
      let p = s;
      while (p < e) {
        const h = r.head(p, e);
        if (!h || h.end <= p) return;
        if (!h.bare) {
          const body = h.end - (h.code & CRC_BIT ? 4 : 0);
          if (h.code & CRC_BIT && h.end - h.start >= 4) {
            total++;
            const want = r.dv.getUint32(body, true);
            if (r.crcOf(h.start, body, []) === want) plain++;
            else if (r.nested(h.start, body, known).some((c) => r.crcOf(h.start, body, c) === want)) cut++;
            else missed.set(`0x${h.code.toString(16)}`, (missed.get(`0x${h.code.toString(16)}`) ?? 0) + 1);
          }
          if (depth < 1) visit(h.start, body, depth + 1);
        }
        if (h.code === END) return;
        p = h.end;
      }
    };
    visit(32, f.b.length, 0);
  }
  console.log(`     ${files.length} files: ${total} CRC chunks, ${plain} with no nested chunk, ${cut} with their nested chunks cut out, missed ${[...missed].map(([k, n]) => `${k} ${n}`).join(", ") || "none"}`);
  check(total > 0 && plain + cut === total, `public files: every CRC chunk's checksum is the CRC-32 of its own bytes (${plain + cut}/${total})`);
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all chunk checksum checks passed");
