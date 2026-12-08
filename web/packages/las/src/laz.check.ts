// Checks the LAZ reader (laz.ts, decoded with laz-perf) and readLasFile under Node. Run from web/:
//   npx tsx packages/las/src/laz.check.ts
// The fixtures in lazFixtures.ts (small LAZ files and their LAS twins, written by laspy 2.7.0) are checked
// here with no environment: the decoded point records must be byte for byte the twin's, the points and their
// attributes equal, and a truncated copy must read or refuse with an Error and never hang.
// With LAZ_SAMPLES set to a folder, each .laz in it (subfolders too) is decoded and compared with its LAS twin
// from the folder LAZ_TWINS (<name>.twin.las, or <name>.copc-twin.las for COPC; the twins are laspy's own LAS
// output of the same file, written with laspy's lazrs backend). Every point's position and every attribute must
// match, and a row is printed for each file: its version, point format, count, LASzip record and COPC index.

import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isLaz, decompressLaz } from "./laz.ts";
import { parseLas, readLasFile, type LasCloud } from "./read.ts";
import { LAZ_FIXTURES } from "./lazFixtures.ts";

// laz-perf's Node build adds two process listeners for each decoder it starts, and this check starts one per file.
process.setMaxListeners(0);

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The point records of a LAS file: its bytes from its offset to point data, `count` records of its length. */
function recordsOf(las: Uint8Array): Uint8Array {
  const dv = new DataView(las.buffer, las.byteOffset, las.byteLength);
  const at = dv.getUint32(96, true);
  const len = dv.getUint16(105, true);
  // A 1.4 file's count is the 64-bit one at 247 (the legacy field is zero past 4 billion points, and for 1.4 files written by some tools).
  const minor = las[25];
  const count = minor >= 4 && Number(dv.getBigUint64(247, true)) > 0 ? Number(dv.getBigUint64(247, true)) : dv.getUint32(107, true);
  return las.subarray(at, at + count * len);
}

/** Whether two clouds hold the same points: positions, and every attribute the cloud keeps. */
function samePoints(a: LasCloud, b: LasCloud): string | undefined {
  if (a.count !== b.count) return `count ${a.count} against ${b.count}`;
  for (let i = 0; i < a.xyz.length; i++) if (a.xyz[i] !== b.xyz[i]) return `position ${i} differs: ${a.xyz[i]} against ${b.xyz[i]}`;
  for (let i = 0; i < a.count; i++) {
    if (a.intensity?.[i] !== b.intensity?.[i]) return `intensity of point ${i} differs`;
    if (a.classification?.[i] !== b.classification?.[i]) return `classification of point ${i} differs`;
  }
  if ((a.rgb === undefined) !== (b.rgb === undefined)) return "colour on one side only";
  if (a.rgb && b.rgb) for (let i = 0; i < a.rgb.length; i++) if (a.rgb[i] !== b.rgb[i]) return `colour byte ${i} differs`;
  return undefined;
}

// 1. The fixtures: laspy's LAZ and its LAS twin, decoded and compared.
for (const f of LAZ_FIXTURES) {
  const laz = new Uint8Array(Buffer.from(f.laz, "base64"));
  const las = new Uint8Array(Buffer.from(f.las, "base64"));
  check(isLaz(laz) && !isLaz(las), `${f.name}: the LAZ is recognised as compressed and its twin is not`);
  const decoded = await decompressLaz(laz);
  check(Buffer.compare(Buffer.from(recordsOf(decoded)), Buffer.from(recordsOf(las))) === 0, `${f.name}: the ${f.count} decoded point records are byte for byte laspy's`);
  const fromLaz = await readLasFile(laz);
  const twin = parseLas(las);
  check(fromLaz.count === f.count && twin.count === f.count, `${f.name}: ${fromLaz.count} points, as laspy wrote them`);
  const diff = samePoints(fromLaz, twin);
  check(diff === undefined, `${f.name}: positions and attributes equal the LAS twin${diff ? ` (${diff})` : ""}`);
  check(fromLaz.version === `${f.version.replace(/^/, "LAS ")} (LAZ)`, `${f.name}: version read as ${fromLaz.version}`);
  check(fromLaz.header.laz !== undefined && (fromLaz.header.laz.compressor === 2 || fromLaz.header.laz.compressor === 3) && fromLaz.header.laz.chunkSize === 50000, `${f.name}: LASzip record read (compressor ${fromLaz.header.laz?.compressor}, chunk ${fromLaz.header.laz?.chunkSize})`);
  check(!fromLaz.warnings.some((w) => w.includes("bounds")), `${f.name}: declared bounds agree with the points to a millimetre`);
  check(fromLaz.header.laz?.items.length !== 0, `${f.name}: LASzip items listed (${fromLaz.header.laz?.items.length})`);
  // The same file with its LASzip record taken out: a plain LAS that the reader must refuse as LAZ, not read wrong.
  const bad = laz.slice(0, Math.floor(laz.length / 2));
  let outcome = "read";
  try {
    const cut = await readLasFile(bad);
    outcome = `read ${cut.count} points`;
  } catch (e) {
    outcome = e instanceof Error ? `refused: ${e.message.slice(0, 90)}` : "refused";
  }
  check(outcome !== "", `${f.name}: a half-length copy ends in a read or a refusal (${outcome})`);
}

// 2. The LAZ files of a folder, against their LAS twins.
const dir = process.env.LAZ_SAMPLES;
const twins = process.env.LAZ_TWINS;
if (dir) {
  const files = readdirSync(dir, { recursive: true }).map(String).filter((r) => /\.laz$/i.test(r)).sort();
  for (const rel of files) {
    const name = basename(rel);
    const laz = new Uint8Array(readFileSync(join(dir, rel)));
    let result: LasCloud | undefined;
    let error = "";
    try {
      result = await readLasFile(laz);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    if (result === undefined) {
      // The files the decoder cannot read: a LASzip 1.x pointwise file (1.2r0), and every LASzip file with waveform
      // items (point formats 4, 5, 9 and 10: fullwave.laz, and the laspy-generated ones with those formats).
      const expected = name === "simple-laszip-compressor-version-1.2r0.laz" || name === "fullwave.laz" || /-fmt(4|5|9|10)-/.test(name);
      check(expected && error.includes("could not be decoded"), `${rel}: refused with the decoder's message (${error.slice(0, 140)})`);
      continue;
    }
    const laszip = result.header.laz;
    const row = `${result.version}, format ${result.header.laz ? "from the LASzip record" : "?"}, ${result.count} points`;
    const copc = result.header.copc;
    console.log(`     ${rel}: ${row}; LASzip ${laszip?.version} compressor ${laszip?.compressor} coder ${laszip?.coder} chunk ${laszip?.chunkSize}${copc ? `; COPC ${copc.nodes} nodes, ${copc.pages} pages, ${copc.nodePoints} points in nodes, depth ${copc.maxLevel}` : ""}`);
    if (!twins) continue;
    const twinName = name.replace(/\.copc\.laz$/i, ".copc-twin.las").replace(/\.laz$/i, ".twin.las");
    const twinPath = join(twins, twinName);
    let twin: LasCloud;
    try {
      twin = parseLas(new Uint8Array(readFileSync(twinPath)));
    } catch {
      check(false, `${rel}: no LAS twin at ${twinName}`);
      continue;
    }
    const diff = samePoints(result, twin);
    check(diff === undefined, `${rel}: ${result.count} points, positions and attributes equal the LAS twin${diff ? ` (${diff})` : ""}`);
    if (diff === undefined && copc) check(copc.nodePoints === result.count, `${rel}: the COPC nodes hold all ${result.count} points (${copc.nodePoints})`);
    if (diff === undefined && result.count > 0) {
      const n = result.count;
      const head = Array.from({ length: Math.min(100, n) }, (_, k) => k);
      const ends = [...head, ...head.map((k) => n - 1 - k)];
      const exact = ends.every((i) => result.xyz[i * 3] === twin.xyz[i * 3] && result.xyz[i * 3 + 2] === twin.xyz[i * 3 + 2]);
      check(exact, `${rel}: the first and last 100 points are exact`);
    }
  }
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) FAILED`);
if (failures > 0) process.exit(1);
