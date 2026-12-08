// Checks the read-only record header probe (vwxHeaderProbe.ts) under Node. Run from web/:
//   npx tsx packages/vwx/src/vwxHeaderProbe.check.ts
// Built in, with no file: record headers, file words, GUID pairs and layer visibility are laid out in
// code, and a Rodeo blank drawing is probed (its own writer, 2026 layout).
// VWX_PROBE_DIRS=<folder>[:<folder>...] also walks public .vwx files under those folders (duplicates by
// hash counted once) and prints the per-year, per-type tables and the layer-visibility tallies.
// VWX_TWINS_DIR=<vwx-rosetta folder> pairs each sources/<case>.vwx with its files/<case>/*.vNNNN.vwx saves
// by GUID and tallies what the save keeps of each field.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { buildTree, Rec } from "./records.ts";
import {
  fileWords,
  objectStates,
  pairByGuid,
  probeFile,
  recordFields,
  typeTable,
  type ProbedFile,
  type TypeRow,
} from "./vwxHeaderProbe.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** a 0x50-byte record with the header fields set, as bytes */
function record(type: number, owner: number, fill: (d: Uint8Array) => void = () => {}, size = 0x50): Rec {
  const d = new Uint8Array(size);
  const dv = new DataView(d.buffer);
  dv.setBigUint64(0, 0x50n, true);
  d[0x19] = type;
  dv.setBigUint64(0x26, BigInt(owner), true);
  fill(d);
  return new Rec(d);
}

// ---- record header fields ----------------------------------------------------------------------
{
  const r = record(2, 0x1000, (d) => {
    d[0x18] = 0x22;
    d[0x1c] = 1;
    d[0x1f] = 0x41;
    d[0x2e] = 5;
    for (let i = 0; i < 8; i++) d[0x48 + i] = 0x10 * (i + 1);
  });
  const h = recordFields(r.data);
  check(h.type === 2 && h.plus18 === 0x22 && h.plus1c === 1 && h.flags === 0x41 && h.plus2e === 5, "header: +0x18, +0x1c (3 bytes), +0x1f and +0x2e read at their offsets");
  check(h.plus48 === "1020304050607080", "header: +0x48 reads as eight hex bytes");
  check(recordFields(record(0, 0x1000).data).plus48 === "0000000000000000", "header: a zero +0x48 reads as zeros");
}

// ---- file words, from the bytes of the file -----------------------------------------------------
{
  const f = new Uint8Array(0x100);
  f[0x36] = 0x00;
  f[0x37] = 0xe4;
  f[0x8f] = 0x23;
  f.set([0x00, 0x00, 0x12, 0x34], 0x54);
  f.set([0xde, 0xad, 0xbe, 0xef], 0x58);
  f.set([0x00, 0x00, 0x00, 0x07], 0x5c);
  const w = fileWords(f);
  check(w.format === 228 && w.b8f === 0x23 && w.length54 === 0x1234 && w.w58 === 0xdeadbeef && w.w5c === 7, "file words: 0x36 u16 BE, 0x8f, 0x54, 0x58 and 0x5c read big-endian");
}

// ---- GUID pairs -------------------------------------------------------------------------------
{
  const a = [record(2, 0x1000, (d) => (d[0x38] = 1)), record(3, 0x1000, (d) => { d[0x38] = 2; d[0x2e] = 9; })];
  const b = [record(3, 0x1000, (d) => { d[0x38] = 2; d[0x48] = 0x80; }), record(9, 0x1000, (d) => (d[0x38] = 7))];
  const pairs = pairByGuid(a, b);
  check(pairs.length === 1 && pairs[0].type === 3 && pairs[0].a.plus2e === 9 && pairs[0].b.plus48.startsWith("80"), "pairs: records pair by GUID; unpaired ones are left out, and each side keeps its own fields");
}

// ---- a layer's visibility reaches the records inside it ------------------------------------------
{
  const layer = record(31, 0x10, (d) => {
    d[0xd8] = 0xff;
    d[0xd9] = 0xff; // -1: hidden
  }, 0x100);
  const line = record(2, 0xaaaa);
  const term = record(0, 0xaaaa);
  const recs = [layer, line, term];
  buildTree(recs);
  const states = objectStates(recs);
  check(line.parent === layer && states.length === 1 && states[0].layerVisibility === -1 && !states[0].nested, "layer state: a line in a hidden layer reads -1 from the layer's +0xd8");
}

// ---- a Rodeo blank drawing (2026 layout, from Rodeo's own writer) ------------------------------
{
  const blank = probeFile("blank-mm", blankDrawing("mm"));
  check(blank.own && blank.words.format === 228, "blank: Rodeo's own blank drawing is a 2026 file with format 228, read as the file's own records");
  check(blank.records.some((r) => r.type === 31), "blank: its layer records are in the table");
  const rows = typeTable([blank]);
  check(rows.length > 0 && rows.every((r) => r.records > 0), "blank: the per-type table has a row for each type it holds");
}

// ---- the public corpus, when given ------------------------------------------------------------
function walk(dir: string, out: string[]): void {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(vwx|sta)$/i.test(e)) out.push(p);
  }
}

function show(rows: TypeRow[]): void {
  const top = (t: Map<string, number>, n = 4): string =>
    [...t.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k}x${v}`).join(" ");
  console.log("year  type  recs  flags(0x1f)                 +0x18!=0  +0x1c             +0x2e                       +0x48");
  for (const r of rows) {
    console.log(
      `${String(r.year).padEnd(5)} ${String(r.type).padEnd(5)} ${String(r.records).padEnd(5)} ${top(r.flags, 5).padEnd(27)} ${String(r.plus18Nonzero).padEnd(9)} ${top(r.plus1c, 3).padEnd(18)} ${top(r.plus2e, 4).padEnd(27)} ${top(r.plus48, 3)}`,
    );
  }
}

const dirs = (process.env.VWX_PROBE_DIRS ?? "").split(":").filter(Boolean);
if (dirs.length) {
  const paths: string[] = [];
  for (const d of dirs) walk(d, paths);
  const seen = new Set<string>();
  const files: ProbedFile[] = [];
  for (const p of paths.sort()) {
    const bytes = new Uint8Array(readFileSync(p));
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (seen.has(hash)) continue;
    seen.add(hash);
    const name = p.split("/").slice(-2).join("/");
    const f = probeFile(name, bytes);
    files.push(f);
    console.log(
      `file ${name}: saved "${f.savedWith}" year ${f.year ?? "?"} format ${f.words.format} 0x8f ${f.words.b8f.toString(16)} ` +
        `0x58 ${f.words.w58.toString(16)} 0x5c ${f.words.w5c.toString(16)} ${f.own ? `records ${f.records.length}` : f.note}`,
    );
  }
  console.log(`public files probed: ${files.length} (${paths.length} paths, duplicates by hash left out)`);
  console.log("\nper saved year and record type (files that hold their own records):");
  show(typeTable(files));

  // within each file: objects on a hidden layer against objects on a visible one, same type
  const tally = new Map<string, number>();
  for (const f of files.filter((x) => x.own)) {
    for (const s of objectStates(f.records)) {
      const r = recordFields(s.rec.data);
      const key = `type ${s.type} layer ${s.layerVisibility ?? "none"} nested ${s.nested}`;
      const k2 = `${key} | flags ${r.flags.toString(16)} +0x2e ${r.plus2e ? "set" : "0"} +0x48 ${r.plus48 === "0000000000000000" ? "0" : "set"} +0x18 ${r.plus18 ? "set" : "0"}`;
      tally.set(k2, (tally.get(k2) ?? 0) + 1);
    }
  }
  console.log("\nobject state within files (layer visibility, nesting, and the header fields):");
  for (const [k, v] of [...tally.entries()].sort()) console.log(`  ${v}  ${k}`);
}

const twins = process.env.VWX_TWINS_DIR;
if (twins) {
  // the same record in a 2027 source and in each save, with the layer's visibility at each end
  const stateTally = new Map<string, number>();
  const layerOf = (recs: Rec[]): Map<Rec, number | null> => {
    const m = new Map<Rec, number | null>();
    for (const s of objectStates(recs)) m.set(s.rec, s.layerVisibility);
    return m;
  };
  const tallyPairs = new Map<string, { n: number; flags: number; plus2e: number; plus48: number; plus48Dropped: number; plus18: number }>();
  const srcDir = join(twins, "sources");
  for (const e of readdirSync(srcDir)) {
    if (!e.endsWith(".vwx")) continue;
    const base = e.slice(0, -4);
    const src = probeFile(e, new Uint8Array(readFileSync(join(srcDir, e))));
    if (!src.own) continue;
    const caseDir = join(twins, "files", base);
    let saves: string[] = [];
    try {
      saves = readdirSync(caseDir).filter((s) => /\.v20\d\d\.vwx$/.test(s));
    } catch {
      continue;
    }
    for (const s of saves) {
      const save = probeFile(s, new Uint8Array(readFileSync(join(caseDir, s))));
      if (!save.own) continue;
      const label = `${src.year ?? "src"} -> ${s.match(/\.v(\d{4})\.vwx$/)?.[1] ?? "?"}`;
      const layA = layerOf(src.records);
      const layB = layerOf(save.records);
      for (const p of pairByGuid(src.records, save.records)) {
        if (label.endsWith("2023")) {
          const set = (h: string): string => (h === "0000000000000000" ? "0" : "set");
          const sk = `type ${p.type} | layer ${layA.get(p.recA) ?? "none"}->${layB.get(p.recB) ?? "none"} | +0x48 ${set(p.a.plus48)}->${set(p.b.plus48)} | flags ${p.a.flags.toString(16)}->${p.b.flags.toString(16)}`;
          stateTally.set(sk, (stateTally.get(sk) ?? 0) + 1);
        }
        const k = `${label} type ${p.type}`;
        const t = tallyPairs.get(k) ?? { n: 0, flags: 0, plus2e: 0, plus48: 0, plus48Dropped: 0, plus18: 0 };
        t.n++;
        if (p.a.flags === p.b.flags) t.flags++;
        if (p.a.plus2e === p.b.plus2e) t.plus2e++;
        if (p.a.plus48 === p.b.plus48) t.plus48++;
        if (p.a.plus48 !== "0000000000000000" && p.b.plus48 === "0000000000000000") t.plus48Dropped++;
        if (p.a.plus18 === p.b.plus18) t.plus18++;
        tallyPairs.set(k, t);
      }
    }
  }
  console.log("\nsource against its saves, paired by GUID (pairs; equal flags, +0x2e, +0x48, +0x18; +0x48 set in the source and 0 in the save):");
  for (const [k, t] of [...tallyPairs.entries()].sort()) {
    console.log(`  ${k}: ${t.n} pairs, flags ${t.flags}, +0x2e ${t.plus2e}, +0x48 ${t.plus48}, +0x48 dropped ${t.plus48Dropped}, +0x18 ${t.plus18}`);
  }
  console.log("\n2027 source against its 2023 save, by object state at each end (layer visibility, +0x48 set or 0, the flags), pairs with the same counts first:");
  for (const [k, v] of [...stateTally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(`  ${v}  ${k}`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all vwxHeaderProbe checks passed");
