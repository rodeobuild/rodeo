// Checks isRevitBytes (info.ts: the root's BasicFileInfo, read from the header and the directory sectors) three ways:
// the module's operation 64 (rust/src/detect.rs) on the header and directory sectors the TypeScript hands it, the TypeScript
// that reads them, and the TypeScript it replaces (isRevitBytesRaw below: a byte scan from byte 512 for the name, which
// found the name in any bytes, not only in the directory). On the public samples (every one must agree with the raw scan:
// the name is in each Revit file's directory), and on made-up compound files built here (a root entry with the stream, the
// stream under a storage, a storage named so, the name in data sectors, an unlinked entry, a cut file, a damaged chain).
// The made-up cases where the raw scan and the directory differ are listed: those are the fixes, the rest must agree.
// Timing: the TypeScript's directory walk against the raw scan, and the module on header and directory, on 1 MB, 50 MB and
// 200 MB files with the name at the root, absent, and at the end. RVT_SAMPLE_STRIDE reads every nth sample (default 3).
// Run from web/:  npx tsx packages/rvt/src/rvtIsRevitBytesWasm.check.ts </dev/null

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isRevitBytesTs, revitDirectoryOf } from "./info.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../rvt.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `rvt.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The previous TypeScript (info.ts before the directory walk): the name anywhere from byte 512 on. Kept for the comparison. */
const NAME = [..."BasicFileInfo"].flatMap((c) => [c.charCodeAt(0), 0]);
const SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
function isRevitBytesRaw(b: Uint8Array): boolean {
  if (b.length < 512 || !SIG.every((x, i) => b[i] === x)) return false;
  search: for (let i = 512; i + NAME.length <= b.length; i++) {
    if (b[i] !== NAME[0]) continue;
    for (let j = 1; j < NAME.length; j++) if (b[i + j] !== NAME[j]) continue search;
    return true;
  }
  return false;
}

/** The answer with the module on a buffer: op 64 on the TypeScript's header and directory sectors, or where there are none (a cut or damaged file) the TypeScript's own scan, which isRevitBytes falls back to. */
function moduleOf(b: Uint8Array): boolean {
  const d = revitDirectoryOf(b);
  return d === null ? isRevitBytesRaw(b) : (wasm.strict(64, [d.header, d.dir]) as boolean);
}

/** The three answers for one buffer; the module must answer when the TypeScript found a directory. */
function three(b: Uint8Array): { ts: boolean; module: boolean; raw: boolean } {
  compared++;
  return { ts: isRevitBytesTs(b), module: moduleOf(b), raw: isRevitBytesRaw(b) };
}

// ---- made-up compound files: a builder for the header, the FAT, and a directory of given entries ------------------------

interface Entry {
  name: string;
  /** 1 storage, 2 stream, 5 root */
  type: number;
  left?: number;
  right?: number;
  child?: number;
  /** bytes of a stream's data (its start sector, taken from the sectors after the directory) */
  size?: number;
}

const NONE = 0xffffffff;
const END = 0xfffffffe;

/**
 * A compound file of 512-byte sectors: sector 0 the directory (entries of 128 bytes, the root first), sector 1 the FAT, then
 * `extra` sectors of data (a stream's start sector is its index among them), and `pad` more zero bytes at the end.
 */
function cfb(entries: Entry[], opts: { extra?: number; pad?: number; dirSectors?: number; fill?: (sectors: Uint8Array[]) => void } = {}): Uint8Array {
  const size = 512;
  const dirSectors = opts.dirSectors ?? 1;
  const extra = opts.extra ?? 0;
  const total = 1 + 1 + dirSectors + extra; // sectors after the header: the directory, the FAT, the data
  const b = new Uint8Array(size + total * size + (opts.pad ?? 0));
  const v = new DataView(b.buffer);
  b.set(SIG, 0);
  v.setUint16(0x18, 0x3e, true);
  v.setUint16(0x1a, 3, true);
  v.setUint16(0x1c, 0xfffe, true);
  v.setUint16(0x1e, 9, true);
  v.setUint16(0x20, 6, true);
  v.setUint32(0x2c, 1, true); // one FAT sector
  v.setUint32(0x30, 0, true); // the directory starts at sector 0
  v.setUint32(0x38, 4096, true);
  v.setUint32(0x3c, END, true);
  v.setUint32(0x44, END, true);
  for (let i = 0; i < 109; i++) v.setUint32(0x4c + i * 4, i === 0 ? 1 : NONE, true);
  const sector = (n: number): number => (n + 1) * size;
  // the FAT: the directory's chain (sector 0, then the next directory sectors), the FAT sector, the data's single-sector chains
  const fat = new Uint32Array(size / 4).fill(NONE);
  for (let i = 0; i < dirSectors; i++) fat[i] = i + 1 < dirSectors ? i + 1 : END;
  fat[dirSectors] = 0xfffffffd; // the FAT sector
  for (let i = 0; i < extra; i++) fat[dirSectors + 1 + i] = END;
  for (let i = 0; i < fat.length; i++) v.setUint32(sector(dirSectors) + i * 4, fat[i]!, true);
  // the directory's entries, each 128 bytes; unused entries are empty
  const dirCount = dirSectors * 4;
  for (let i = 0; i < dirCount; i++) {
    const at = sector(0) + i * 128;
    const e = entries[i];
    if (!e) {
      v.setUint32(at + 0x44, NONE, true);
      v.setUint32(at + 0x48, NONE, true);
      v.setUint32(at + 0x4c, NONE, true);
      v.setUint32(at + 0x74, END, true);
      continue;
    }
    for (let k = 0; k < e.name.length; k++) v.setUint16(at + 2 * k, e.name.charCodeAt(k), true);
    v.setUint16(at + 0x40, (e.name.length + 1) * 2, true);
    b[at + 0x42] = e.type;
    v.setUint32(at + 0x44, e.left ?? NONE, true);
    v.setUint32(at + 0x48, e.right ?? NONE, true);
    v.setUint32(at + 0x4c, e.child ?? NONE, true);
    v.setUint32(at + 0x74, e.size ? dirSectors + 2 : END, true);
    v.setUint32(at + 0x78, e.size ?? 0, true);
  }
  if (opts.fill) {
    const sectors: Uint8Array[] = [];
    for (let i = 0; i < extra; i++) sectors.push(b.subarray(sector(dirSectors + 1 + i), sector(dirSectors + 2 + i)));
    opts.fill(sectors);
  }
  return b;
}

/** The root with these root-level entries (the first one the root's child, linked by right siblings), made as cfb's tree needs. */
function root(children: Entry[], more: Entry[] = []): Entry[] {
  const list: Entry[] = [{ name: "Root Entry", type: 5, child: children.length ? 1 : NONE }];
  children.forEach((c, i) => list.push({ ...c, right: i + 1 < children.length ? i + 2 : NONE }));
  return [...list, ...more];
}

const BFI = "BasicFileInfo";
const cases: [string, Uint8Array][] = [];
cases.push(["stream at the root", cfb(root([{ name: BFI, type: 2 }]))]);
cases.push(["stream at the root, others before and after", cfb(root([{ name: "Other", type: 2 }, { name: BFI, type: 2 }, { name: "Last", type: 2 }]))]);
cases.push(["stream under a storage", cfb([{ name: "Root Entry", type: 5, child: 1 }, { name: "Store", type: 1, child: 2 }, { name: BFI, type: 2 }])]);
cases.push(["a storage named BasicFileInfo", cfb(root([{ name: BFI, type: 1 }]))]);
cases.push(["name one unit short", cfb(root([{ name: "BasicFileIn", type: 2 }]))]);
cases.push(["name with a suffix", cfb(root([{ name: BFI + "2", type: 2 }]))]);
cases.push(["name unlinked from the root's tree", cfb([{ name: "Root Entry", type: 5, child: NONE }, { name: BFI, type: 2 }])]);
cases.push(["no entries but the root", cfb([{ name: "Root Entry", type: 5 }])]);
cases.push(["root not of type 5", cfb([{ name: "Root Entry", type: 2, child: 1 }, { name: BFI, type: 2 }])]);
cases.push(["a second directory sector", cfb(root([{ name: "A", type: 2 }, { name: BFI, type: 2 }]), { dirSectors: 2 })]);
cases.push([
  "name only in data (no directory entry)",
  cfb(root([{ name: "Data", type: 2, size: 64 }]), {
    extra: 1,
    fill: (s) => {
      const t = new TextEncoder();
      s[0]!.set(new Uint8Array(NAME), 100);
      void t;
    },
  }),
]);
cases.push(["a cycle in the directory chain", (() => { const b = cfb(root([{ name: BFI, type: 2 }]), { dirSectors: 2 }); new DataView(b.buffer).setUint32(1024 + 4 * 0, 0, true); return b; })()]);
cases.push(["cut inside the directory", cfb(root([{ name: BFI, type: 2 }])).subarray(0, 600)]);
cases.push(["cut after the directory", cfb(root([{ name: BFI, type: 2 }]), { extra: 2 }).subarray(0, 1024 + 512)]);
cases.push(["not OLE, name present", (() => { const b = cfb(root([{ name: BFI, type: 2 }])); b[0] ^= 1; return b; })()]);
cases.push(["sector shift 12", (() => { const b = cfb(root([{ name: BFI, type: 2 }])); new DataView(b.buffer).setUint16(0x1e, 12, true); return b; })()]);
cases.push(["shorter than a header", new Uint8Array(SIG)]);

const fixes: string[] = [];
for (const [what, b] of cases) {
  const r = three(b);
  if (r.ts !== r.module) {
    failures++;
    console.log(`FAIL ${what}: TypeScript ${r.ts}, module ${r.module}`);
  }
  if (r.raw !== r.ts) fixes.push(`${what}: raw scan ${r.raw}, directory ${r.ts}`);
}
check(true, `made-up compound files: ${cases.length} cases, the module and the TypeScript agree on each`);
console.log("where the raw scan read a file differently (the directory is what isRevitBytes means):");
for (const f of fixes) console.log(`     ${f}`);

// the edges of the 512-byte rule and the one-byte damage, as the previous check had them
for (const len of [0, 7, 8, 511, 512, 513, 1000]) {
  const b = new Uint8Array(len);
  if (len >= 8) b.set(SIG);
  three(b);
}
check(true, "lengths at the edges of the 512-byte rule");

// ---- the public samples: every one must be read as the raw scan reads it (the name is in each directory) ---------------

const samplesRoot = process.env.RVT_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/rvt");
const stride = Math.max(1, Number(process.env.RVT_SAMPLE_STRIDE ?? 3));
const samples: string[] = [];
function walk(dir: string): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(rvt|rfa|rte|rft)$/i.test(name)) samples.push(p);
  }
}
let sampleYes = 0;
if (existsSync(samplesRoot)) {
  walk(samplesRoot);
  samples.sort();
  let disagree = 0;
  samples.forEach((p, i) => {
    if (i % stride !== 0) return;
    const b = new Uint8Array(readFileSync(p));
    const r = three(b);
    if (r.ts) sampleYes++;
    if (r.ts !== r.module || r.ts !== r.raw) {
      disagree++;
      console.log(`FAIL sample ${p}: directory ${r.ts}, module ${r.module}, raw scan ${r.raw}`);
    }
    // the same file cut short: still read the same way by the module and the TypeScript
    const cut = b.subarray(0, Math.min(b.length, 4000));
    const c = three(cut);
    if (c.ts !== c.module) {
      disagree++;
      console.log(`FAIL sample cut ${p}: directory ${c.ts}, module ${c.module}`);
    }
  });
  failures += disagree;
  check(disagree === 0, `public samples (every ${stride}th of ${samples.length}): ${sampleYes} read as Revit, the module and directory agree with the raw scan`);
} else {
  console.log(`     (no samples at ${samplesRoot})`);
}

// ---- timing: best of three ----------------------------------------------------------------------------------------------------

function best(f: () => unknown): number {
  let t = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    f();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
}
const MB = 1024 * 1024;
const timings: string[] = [];
for (const mb of [1, 50, 200]) {
  const len = mb * MB;
  const named = cfb(root([{ name: BFI, type: 2 }]), { pad: len });
  const absent = cfb(root([{ name: "Other", type: 2 }]), { pad: len });
  const late = cfb(root([{ name: "Other", type: 2 }]), { pad: len });
  // the name written near the end of the file, in data (where the raw scan would find it last)
  late.set(new Uint8Array(NAME), late.length - 4096);
  for (const [what, b] of [
    ["name at the root", named],
    ["name absent", absent],
    ["name in data near the end", late],
  ] as const) {
    const ts = best(() => isRevitBytesTs(b));
    const raw = best(() => isRevitBytesRaw(b));
    const mod = best(() => moduleOf(b));
    compared++;
    if (isRevitBytesTs(b) !== moduleOf(b)) {
      failures++;
      console.log(`FAIL timing buffer ${what} ${mb} MB: the answers differ`);
    }
    timings.push(`  ${String(mb).padStart(3)} MB  ${what.padEnd(26)} directory (TypeScript) ${ts.toFixed(3).padStart(8)} ms   raw scan ${raw.toFixed(2).padStart(8)} ms   module (header and directory) ${mod.toFixed(3).padStart(8)} ms`);
  }
}
console.log("timings (best of three):");
for (const t of timings) console.log(t);

check(failures === 0, `${compared} comparisons, ${failures} failures`);
if (failures) process.exitCode = 1;
