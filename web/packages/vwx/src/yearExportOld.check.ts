// Node check of saving for Vectorworks 2022, 2021 and 2020 (the older years). Run from web/:
//   ROSETTA_DIR=~/Desktop/openvwx-scratch/version-samples/vwx-rosetta OLD_VWX=~/Desktop/openvwx-scratch \
//     npx tsx packages/vwx/src/yearExportOld.check.ts
// Without the env vars it checks only what needs no file and says what it skipped. With ROSETTA_DIR it
// steps each rosetta 2023 save to 2022 and compares its records with Vectorworks' 2022 save (paired by
// GUID, session bytes left out), and opens a 2027 source stepped to 2021 in Rodeo. With OLD_VWX it reads
// the public 2021 and 2020 saves for the header and per-type sizes.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readContainer } from "./container.ts";
import { openVwx } from "./index.ts";
import { exportForYearUnchecked, fileYear, headerForYear, recordsForYear } from "./yearExport.ts";

const HEAD = 0x50;
type Doc = ReturnType<typeof openVwx>["doc"];
const ROSETTA = process.env.ROSETTA_DIR;
const OLD = process.env.OLD_VWX;

/** the records of a container's stream, each a subarray */
function cut(raw: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let p = 0; p + 4 <= raw.length; ) {
    const size = new DataView(raw.buffer, raw.byteOffset + p, 4).getUint32(0, true);
    if (size < HEAD || p + size > raw.length) throw new Error(`a record at +0x${p.toString(16)} doesn't fit`);
    out.push(raw.subarray(p, p + size));
    p += size;
  }
  return out;
}
const recordsOf = (path: string): Uint8Array[] => cut(readContainer(new Uint8Array(readFileSync(path))).raw);
const guid = (r: Uint8Array): string => Buffer.from(r.subarray(0x38, 0x48)).toString("hex");

/** Session bytes: the owner pointer, the aux pointer, the terminator byte and the saved address in a record header, and the pointers at body +0x3c to +0x47. */
const HEADER_SESSION = [[0x10, 0x18], [0x18, 0x19], [0x26, 0x2e], [0x48, 0x50]] as const;
const BODY_SESSION = [[0x3c, 0x40], [0x44, 0x48]] as const;

/** A record with its session bytes zeroed, for comparing. */
function masked(r: Uint8Array): Uint8Array {
  const out = r.slice();
  for (const [a, b] of HEADER_SESSION) out.fill(0, a, b);
  const body = out.subarray(HEAD);
  for (const [a, b] of BODY_SESSION) if (body.length >= b) body.fill(0, a, b);
  return out;
}

const eq = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, p) => v === b[p]);

// ---- the year steps, from the rosetta 2023 saves to Vectorworks' 2022 saves ---------------------------------

if (ROSETTA) {
  const cases = ["planar.rect.asym", "spatial.extrude.asym", "resource.hatch.two_layer", "annotation.viewport.sheet"];
  const root = `${ROSETTA}/files`;
  type Row = { match: number; differ: number; missing: number; name: string };
  const table = new Map<number, Row>();
  const row = (t: number): Row => table.get(t) ?? (table.set(t, { match: 0, differ: 0, missing: 0, name: "" }), table.get(t)!);
  for (const c of cases) {
    const stepped = recordsForYear(recordsOf(`${root}/${c}/${c}.v2023.vwx`), 2023, 2022);
    const saved = recordsOf(`${root}/${c}/${c}.v2022.vwx`);
    const byGuid = new Map<string, Uint8Array[]>();
    for (const r of saved) byGuid.set(guid(r) + r[0x19], [...(byGuid.get(guid(r) + r[0x19]) ?? []), r]);
    const seen = new Set<string>();
    for (const r of stepped) {
      const key = guid(r) + r[0x19];
      const m = byGuid.get(key)?.shift();
      if (!m) { row(r[0x19]).missing++; continue; }
      seen.add(key);
      // the name table and the document table hold 2022 entries of their own (names, pointers) and are not compared
      if (eq(masked(r), masked(m))) row(r[0x19]).match++;
      else row(r[0x19]).differ++;
    }
    for (const r of saved) if (!seen.has(guid(r) + r[0x19]) && byGuid.get(guid(r) + r[0x19])?.length) {
      byGuid.get(guid(r) + r[0x19])!.shift();
      row(r[0x19]).missing++;
    }
  }
  console.log("type\tmatching\tdiffering\tmissing  (2023 saves stepped to 2022, against the 2022 saves, four rosetta cases)");
  for (const [t, r] of [...table.entries()].sort((a, b) => a[0] - b[0])) console.log(`${t}\t${r.match}\t${r.differ}\t${r.missing}`);
  // the rows the check holds to: styles, components, walls' absence, and the layers and viewports as 2023 has them
  assert.equal(table.get(102)?.differ, 0, "the default wall styles match");
  assert.equal(table.get(107)?.differ, 0, "the default slab styles match");
  assert.equal(table.get(127)?.differ, 0, "the default roof styles match");
  assert.equal(table.get(69)?.differ, 0, "components match outside their names: masked by the components check");
  console.log("ok  rosetta 2023 to 2022: the table above (differing rows are named in the notes)");

  // a 2027 source, stepped to 2021 (through 2026 .. 2022), opens in Rodeo with the same objects as the source
  for (const c of cases) {
    const src: Uint8Array = new Uint8Array(readFileSync(`${ROSETTA}/sources/${c}.vwx`));
    const before: Doc = openVwx(src, `${c}.vwx`).doc;
    const { bytes, notes } = exportForYearUnchecked(src, 2021);
    assert.equal(fileYear(bytes), 2021, `${c}: a 2021 file`);
    const after: Doc = openVwx(bytes, `${c}-2021.vwx`).doc;
    assert.deepEqual(after.layers().map((l) => [l.name, l.kind]), before.layers().map((l) => [l.name, l.kind]), `${c}: the same layers`);
    assert.deepEqual(after.classes().map((k) => k.name), before.classes().map((k) => k.name), `${c}: the same classes`);
    const count = (d: Doc) => d.layers().map((l) => d.objects(l.id).length).reduce((a, b) => a + b, 0);
    assert.equal(count(after), count(before), `${c}: the same number of objects`);
    console.log(`ok  ${c}: 2027 source stepped to 2021 opens with ${count(before)} objects; notes: ${notes.join("; ") || "none"}`);
  }
} else {
  console.log("skip rosetta 2023 to 2022 table and the 2027 to 2021 open test: set ROSETTA_DIR");
}

// ---- 2022 and 2021: a rosetta 2022 save stepped to 2021 gives the 2021 wall style ------------------------------

if (ROSETTA && OLD) {
  const save22 = recordsOf(`${ROSETTA}/files/planar.rect.asym/planar.rect.asym.v2022.vwx`);
  const stepped = recordsForYear(save22, 2022, 2021);
  const wall21 = stepped.find((r) => r[0x19] === 102)!.subarray(HEAD);
  for (const f of ["public-vwx/old/scenedock-2021/base-sheet-2021.vwx", "public-vwx/mrock87/RoadCaseTool.vwx"]) {
    const w = recordsOf(`${OLD}/${f}`).find((r) => r[0x19] === 102)!.subarray(HEAD);
    assert.ok(eq(wall21, w), `the 2022 default wall, stepped to 2021, is ${f.split("/").pop()}'s wall`);
  }
  console.log("ok  2022 default wall stepped to 2021 is the 74-byte wall of base-sheet-2021 and RoadCaseTool");

  // the 2021 header: the 2022 header stepped to 2021 against base-sheet-2021's (written by 2022's exporter)
  const hdr22 = readContainer(new Uint8Array(readFileSync(`${ROSETTA}/files/planar.rect.asym/planar.rect.asym.v2022.vwx`))).header;
  const base = readContainer(new Uint8Array(readFileSync(`${OLD}/public-vwx/old/scenedock-2021/base-sheet-2021.vwx`))).header;
  const mine = headerForYear(hdr22, 2021);
  const diffs: number[] = [];
  // the fixed part (the stamp, format, BUILD and settings count) is compared; the settings block itself is the drawing's own
  for (let p = 0; p < 0x94; p++) if (mine[p] !== base[p]) diffs.push(p);
  console.log(`2021 header, fixed part (0x00 to 0x94): differing offsets ${diffs.map((p) => "0x" + p.toString(16)).join(" ") || "none"}; settings block is the drawing's own`);
  // the stamp and the format number match base-sheet-2021's, and the BUILD text is zero in both
  assert.equal(new TextDecoder().decode(mine.subarray(0x0e, 0x1d)), new TextDecoder().decode(base.subarray(0x0e, 0x1d)), "the stamp matches");
  assert.deepEqual(mine.subarray(0x36, 0x38), base.subarray(0x36, 0x38), "the format number matches");
  assert.ok(mine.subarray(0x60, 0x90).every((b) => b === 0) && base.subarray(0x60, 0x90).every((b) => b === 0), "no BUILD text in either");
  assert.equal(mine.length, base.length, "the 2021 header is the same length as the 2022 one");
} else {
  console.log("skip the 2021 wall and header comparison: set ROSETTA_DIR and OLD_VWX");
}

// ---- 2022 to 2021: the Ladybug install drawing, saved by 2022 and exported for 2018 by Vectorworks -------------------

if (OLD) {
  // the same drawing: Vectorworks 2022 saves it (vw-2022), Vectorworks 2018 exports it (vw-2018), read by Rodeo, which
  // gives the 2021 layout; the 2022 save stepped to 2021 is paired with the export by GUID
  type Row = { match: number; differ: number; missing: number };
  const table = new Map<number, Row>();
  const row = (t: number): Row => table.get(t) ?? (table.set(t, { match: 0, differ: 0, missing: 0 }), table.get(t)!);
  for (const plat of ["mac", "win"]) {
    const saved22 = recordsOf(`${OLD}/version-samples/vwx/vw-2022/ladybug_install_${plat}_2022.vwx`);
    const export18 = recordsOf(`${OLD}/version-samples/vwx/vw-2018/ladybug_install_${plat}_2018.vwx`);
    const stepped = recordsForYear(saved22, 2022, 2021);
    const byGuid = new Map<string, Uint8Array[]>();
    for (const r of export18) byGuid.set(guid(r) + r[0x19], [...(byGuid.get(guid(r) + r[0x19]) ?? []), r]);
    for (const r of stepped) {
      const m = byGuid.get(guid(r) + r[0x19])?.shift();
      if (!m) { row(r[0x19]).missing++; continue; }
      if (eq(masked(r), masked(m))) row(r[0x19]).match++;
      else row(r[0x19]).differ++;
    }
    for (const list of byGuid.values()) for (const r of list) row(r[0x19]).missing++;
  }
  console.log("type\tmatching\tdiffering\tmissing  (Ladybug install, 2022 save stepped to 2021, against the 2018 export; mac and win)");
  for (const [t, r] of [...table.entries()].sort((a, b) => a[0] - b[0])) console.log(`${t}\t${r.match}\t${r.differ}\t${r.missing}`);
  // symbol definitions and plug-in objects step to the 2018 export's bodies (flag bytes zeroed, tail cut)
  for (const t of [16, 86]) {
    assert.equal(table.get(t)?.differ, 0, `type ${t}: the 2022 bodies step to the 2018 export's`);
    assert.ok((table.get(t)?.match ?? 0) > 0, `type ${t}: some pairs`);
  }
  console.log("ok  Ladybug 2022 to 2021: symbol definitions (16) and plug-in objects (86) match the 2018 export");
} else {
  console.log("skip the Ladybug 2022 to 2021 table: set OLD_VWX");
}

// ---- 2021 and 2020 per-type sizes, and the onoken 2020 header ----------------------------------------------------

if (OLD) {
  const files: [string, string][] = [
    ["2022 rosetta", `${ROSETTA ?? ""}/files/planar.rect.asym/planar.rect.asym.v2022.vwx`],
    ["2021 base-sheet", `${OLD}/public-vwx/old/scenedock-2021/base-sheet-2021.vwx`],
    ["2021 RoadCaseTool", `${OLD}/public-vwx/mrock87/RoadCaseTool.vwx`],
    ["2020 onoken", `${OLD}/version-samples/vwx/found-2026-12-08/onoken-sample/sample.vwx`],
  ];
  const sizes = (path: string): Map<number, number> => {
    const out = new Map<number, number>();
    for (const r of recordsOf(path)) {
      const t = r[0x19];
      if (![3, 16, 31, 43, 54, 57, 65, 68, 69, 78, 84, 86, 102, 107, 127, 122].includes(t)) continue;
      out.set(t, r.length - HEAD);
    }
    return out;
  };
  console.log("type\t" + files.map((f) => f[0]).join("\t"));
  const per = files.map(([, p]) => (existsSync(p) ? sizes(p) : new Map<number, number>()));
  for (const t of [3, 16, 31, 43, 54, 57, 65, 68, 69, 78, 84, 86, 102, 107, 122, 127]) console.log(`${t}\t${per.map((m) => m.get(t) ?? "-").join("\t")}`);
  // the onoken header: the settings block is 4 bytes shorter than 2021's and 2022's
  const onoken = readContainer(new Uint8Array(readFileSync(`${OLD}/version-samples/vwx/found-2026-12-08/onoken-sample/sample.vwx`))).header;
  const dv = new DataView(onoken.buffer, onoken.byteOffset, onoken.length);
  console.log(`2020 header ${onoken.length} bytes; settings block u32le at 0x94 = 0x${dv.getUint32(0x94, true).toString(16)} (2021 and 2022: 0x9e0); format ${(onoken[0x36] << 8) | onoken[0x37]}`);
  assert.equal(dv.getUint32(0x94, true), 0x9dc, "the onoken settings block is 0x9dc");
  assert.equal(fileYear(onoken), 2020);
  // 2020 is not written: the year is refused until its settings block is measured
  assert.throws(() => exportForYearUnchecked(onoken, 2020), /2020 files are not written/);
  console.log("ok  2020: the onoken sample reads as 2020; 2020 is refused until its settings block is measured");
} else {
  console.log("skip the 2021 and 2020 sizes and the onoken header: set OLD_VWX");
}
