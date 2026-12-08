// Checks the CATIA V5 probe (catiaProbe.ts) under Node. Run from web/:
//   npx tsx packages/mcad/src/catiaProbe.check.ts
// Built here, in code, with no environment: a V5_CFV2 file with its outer header, one inner container holding two
// streams (one in two extents, one in one), an outer directory with no streams, a FINJPL marker and the release
// markers (LastSaveVersion, MinimalVersionToRead, CATBuildLevel, CNEXTINFOS). The check also builds the same with
// the trailing words in the ordinal form and in neither form, a descriptor whose extents do not add up (it must be
// left out), two different LastSaveVersion tuples (no governing version), and a file with no V5_CFV2 magic (refused).
// CATIA_SAMPLES=<folder> also walks a folder of CATIA files (.CATPart, .CATProduct), one row per file: its save
// release, its outer and inner directories, the streams each container names and its markers. The folder is never
// committed.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { probeCatia, type CatiaDescriptor } from "./catiaProbe.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const be32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const pairs = (name: string): number[] => name.split("").flatMap((c) => [c.charCodeAt(0), 0]);

/** Joins byte arrays into one. */
function joinBytes(...parts: number[][]): Uint8Array {
  return new Uint8Array(parts.flat());
}

interface Ext {
  phys: number;
  len: number;
  logOff: number;
  logLen: number;
  word: number;
}

/**
 * One descriptor as the directory holds it: the name as UTF-16LE pairs, its terminator and padding (00 00 00), then the
 * header at ds (logical length at ds+0x0c, extent count at ds+0x50, 20-byte extents from ds+0x54), per catia.md §3.4.
 */
function descriptor(name: string, logical: number, extents: Ext[]): number[] {
  const header = new Array<number>(0x54 + 20 * extents.length).fill(0);
  header.splice(0x0c, 4, ...be32(logical));
  header.splice(0x50, 4, ...be32(extents.length));
  extents.forEach((e, i) => header.splice(0x54 + 20 * i, 20, ...be32(e.phys), ...be32(e.len), ...be32(e.logLen), ...be32(e.logOff), ...be32(e.word)));
  return [...pairs(name), 0, 0, 0, ...header];
}

const TITLE = ascii("CATIA_V5 CB0001\0");
const END = ascii("CB__END");

/**
 * A V5_CFV2 file. The outer header is 0 to 64; the inner container starts at 64, its magic, A = 96 and B, then the
 * stream data from 80 (phys 16 from the inner magic); the inner directory at 160 (inner + A); then the tail (FINJPL and
 * the markers); then the outer directory at the end, which holds no stream. The stream data is 67 bytes: MainDataStream's
 * extents at phys 16 and 43 (data 0 and 27) and Header's at phys 63 (data 47), 0xEE between.
 */
function buildFile(streams: { name: string; logical: number; extents: Ext[] }[], tail: string): Uint8Array {
  const I = 64;
  const A = 96;
  const data = new Array<number>(67).fill(0xee);
  const fill = (at: number, len: number, base: number) => {
    for (let i = 0; i < len; i++) data[at + i] = (base + i) & 255;
  };
  fill(0, 20, 0x41);
  fill(27, 20, 0x61);
  fill(47, 20, 0x81);
  // the inner directory: title, two zero bytes, then the descriptors and the end sentinel
  const dir: number[] = [...TITLE, 0, 0];
  for (const s of streams) dir.push(...descriptor(s.name, s.logical, s.extents));
  dir.push(...END);
  const B = dir.length;
  const tailBytes = ascii(tail);
  const outerDirOff = I + A + B + tailBytes.length;
  const outerDir = [...TITLE, ...END];
  const outerHeader = [
    ...ascii("V5_CFV2\0"),
    ...be32(outerDirOff),
    ...be32(outerDir.length),
    ...new Array(8).fill(0xff),
    ...new Array(32).fill(0),
    0, 0, 0, 2, 0x5f, 0x0d, 0x0a, 0,
  ];
  const inner = [...ascii("V5_CFV2\0"), ...be32(A), ...be32(B)];
  const pad = new Array(A - 16 - data.length).fill(0);
  return joinBytes(outerHeader, inner, data, pad, dir, tailBytes, outerDir);
}

// the two streams: "MainDataStream" in two extents (phys 16 and 43, 20 bytes each), "Header" in one (phys 63)
const twoExtents = (words: [number, number]): Ext[] => [
  { phys: 16, len: 20, logOff: 0, logLen: 20, word: words[0] },
  { phys: 43, len: 20, logOff: 20, logLen: 20, word: words[1] },
];
const headerStream = (word: number): Ext[] => [{ phys: 63, len: 20, logOff: 0, logLen: 20, word }];
const VALID_TAIL =
  "FINJPL  " + String.fromCharCode(...be32(0x01010003)) +
  "LastSaveVersion<Version>5/<Version><Release>31/<Release><ServicePack>5/<ServicePack><BuildDate>02-25-2022.22.30/<BuildDate><HotFix>0/<HotFix>" +
  "MinimalVersionToRead CATIAV5R31 CATBuildLevel 02-25-2022.22.30 CNEXTINFOS";

function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

// --- built bytes ---

const zeroForm = buildFile(
  [
    { name: "MainDataStream", logical: 40, extents: twoExtents([0, 0]) },
    { name: "Header", logical: 20, extents: headerStream(0) },
  ],
  VALID_TAIL,
);
const p = probeCatia(zeroForm);

check(p.outer.magicOk, "outer header: the file opens with V5_CFV2");
check(p.outer.directoryEndsFile, "outer header: directory offset + length is the file size");
check(p.outer.directoryLength === 23, "outer header: directory length is the outer directory (23 bytes here)");
check(p.outer.fillFf && p.outer.fillZero, "outer header: bytes 16 to 55 are 0xFF then zero");
check(p.outer.flagsHex === "000000025f0d0a00", "outer header: bytes 56 to 63 are read raw, as hex");
check(p.outer.directoryOk, "outer directory: starts with CATIA_V5 CB0001 and holds CB__END");
check(p.outerDescriptors.length === 0, "outer directory: no stream descriptors in this build");
check(p.inner !== null && p.inner.offset === 64, "inner container: the first V5_CFV2 after byte 8 is at 64");
check(p.inner !== null && p.inner.directoryDelta === 96, "inner container: A (directory offset delta) is read as 96");
check(p.inner !== null && p.inner.directoryOk, "inner container: directory at inner + A starts with its title");

const byName = (ds: CatiaDescriptor[], name: string) => ds.find((d) => d.name === name);
const main = byName(p.innerDescriptors, "MainDataStream");
const hdr = byName(p.innerDescriptors, "Header");
check(p.innerDescriptors.length === 2, "inner directory: two descriptors (names as written)");
check(main !== undefined && main.logicalLength === 40 && main.extents.length === 2, "MainDataStream: logical length 40 in two extents");
check(main !== undefined && main.form === "zero" && main.sumOk, "MainDataStream: trailing words 0, extents add up");
check(main !== undefined && main.extents[0].physOffset === 16 && main.extents[1].physOffset === 43, "MainDataStream: physical offsets 16 and 43 from the inner magic");
check(main !== undefined && main.extents[1].logOffset === 20, "MainDataStream: second extent starts at logical offset 20");
check(hdr !== undefined && hdr.logicalLength === 20 && hdr.extents.length === 1, "Header: logical length 20 in one extent");
check(p.governingVersion !== null && p.governingVersion.release === "31" && p.governingVersion.servicePack === "5", "LastSaveVersion: the tuple gives release 31, service pack 5");
check(p.governingVersion !== null && p.governingVersion.buildDate === "02-25-2022.22.30" && p.governingVersion.hotFix === "0", "LastSaveVersion: build date and hot fix read");
check(p.saveVersions.length === 1 && p.saveVersions[0].count === 1, "LastSaveVersion: one distinct tuple, seen once");
check(p.minimalVersionToRead === "CATIAV5R31", "MinimalVersionToRead: CATIAV5R31 read after its name");
check(p.buildLevel === "02-25-2022.22.30", "CATBuildLevel: the date read after its name");
check(p.cnextinfosOffset > 0, "CNEXTINFOS: its offset is found");
check(p.finjpl.length === 1 && p.finjpl[0].type === 0x01010003, "FINJPL: one segment marker, type word 0x01010003 (project flags)");

// trailing words in the ordinal form (extent i stores i + 1) and in neither form
const ordinal = probeCatia(
  buildFile(
    [
      { name: "MainDataStream", logical: 40, extents: twoExtents([1, 2]) },
      { name: "Header", logical: 20, extents: headerStream(1) },
    ],
    VALID_TAIL,
  ),
);
check(byName(ordinal.innerDescriptors, "MainDataStream")?.form === "ordinal", "trailing words 1, 2: the ordinal form");
const other = probeCatia(
  buildFile(
    [
      { name: "MainDataStream", logical: 40, extents: twoExtents([5, 0]) },
      { name: "Header", logical: 20, extents: headerStream(0) },
    ],
    VALID_TAIL,
  ),
);
check(byName(other.innerDescriptors, "MainDataStream")?.form === "other", "trailing words 5, 0: neither form, kept as read");

// a descriptor whose extents add to 41, not its logical length 40: left out, as catia.md §3.4 says
const bad = probeCatia(
  buildFile(
    [
      { name: "MainDataStream", logical: 41, extents: twoExtents([0, 0]) },
      { name: "Header", logical: 20, extents: headerStream(0) },
    ],
    VALID_TAIL,
  ),
);
check(byName(bad.innerDescriptors, "MainDataStream") === undefined, "a descriptor whose extents do not add to its length is left out");
check(byName(bad.innerDescriptors, "Header") !== undefined, "the descriptor beside it is still found");

// two different LastSaveVersion tuples: no governing version
const two = probeCatia(
  buildFile(
    [{ name: "Header", logical: 20, extents: headerStream(0) }],
    VALID_TAIL + "LastSaveVersion<Version>5/<Version><Release>29/<Release><ServicePack>3/<ServicePack><BuildDate>06-20-2019.20.00/<BuildDate><HotFix>0/<HotFix>",
  ),
);
check(two.saveVersions.length === 2 && two.governingVersion === null, "two distinct LastSaveVersion tuples: none governs the file");

// a file that doesn't open with the magic is refused; a damaged outer directory is reported, not thrown
check(throwsWith(() => probeCatia(new TextEncoder().encode("not a CATIA file at all, just text")), "V5_CFV2"), "no V5_CFV2 magic: the probe refuses the file");
const cut = zeroForm.slice(0, 200);
const cutProbe = probeCatia(cut);
check(!cutProbe.outer.directoryEndsFile && !cutProbe.outer.directoryOk, "a file cut short: the outer directory is reported as not read");

// --- public files ---

const folder = process.env.CATIA_SAMPLES;
if (folder) {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.cat(part|product)$/i.test(name)) found.push(path);
    }
  };
  walk(folder);
  found.sort();
  console.log(`\n${found.length} CATIA file(s) under ${folder}`);
  console.log("file\tbytes\trelease\tbuild\tinner\tstreams(main,surf)\tcnext\tfinjpl\tminRead");
  for (const path of found) {
    const bytes = new Uint8Array(readFileSync(path));
    let row: string;
    try {
      const q = probeCatia(bytes);
      const name = path.split("/").pop()!;
      const names = q.innerDescriptors.map((d) => d.name);
      const rel = q.governingVersion ? `R${q.governingVersion.release} SP${q.governingVersion.servicePack}` : "none";
      row = [name, bytes.length, rel, q.buildLevel ?? "-", q.inner ? (q.inner.directoryOk ? "ok" : "bad") : "none",
        `${names.filter((n) => n === "MainDataStream").length},${names.filter((n) => n === "SurfacicReps").length}`,
        q.cnextinfosOffset, q.finjpl.length, q.minimalVersionToRead ?? "-"].join("\t");
      check(q.outer.directoryEndsFile && q.outer.directoryOk, `${name}: outer header and directory read`);
      check(q.inner !== null && q.inner.directoryOk && names.includes("MainDataStream"), `${name}: inner directory names a MainDataStream`);
    } catch (e) {
      row = `${path.split("/").pop()}\t${bytes.length}\tERROR ${(e as Error).message}`;
      check(false, `${path}: probed`);
    }
    console.log(row);
  }
}

console.log(failures === 0 ? "\nall CATIA probe checks passed" : `\n${failures} CATIA probe check(s) FAILED`);
if (failures > 0) process.exit(1);
